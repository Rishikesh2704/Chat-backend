import dotenv from "dotenv";
import { deleteUploadedfile, uploadFile } from "../utils/cloudinary.js";

import { messageModel } from "../models/messages.model.js";
import { io } from "../utils/socket.js";
import { groupModel } from "../models/group.model.js";
import { groupMessageModel } from "../models/groupMessages.model.js";
import { Conversations } from "../models/conversation.model.js";
import { asyncTryCatch } from "../utils/asyncTryCatch.js";
import { AppError } from "../utils/customError.js";

dotenv.config();

export const getUsersController = asyncTryCatch(async (req, res) => {
  const { id } = req.user;
  const conversations = await Conversations.find({
    participants: id,
  }).populate([
    { path: "participants", select: "username profile email createdAt " },
    { path: "group", select: "groupName profile roomId admins members" },
  ]);

  const Groups = await groupModel.find({ members: id });

  return res.status(200).send({
    success: true,
    status: 200,
    Groups,
    Conversations: conversations,
  });
});

export const getMessagesController = asyncTryCatch(async (req, res) => {
  const { _id: myId } = req.user;
  const { userId: messageRecieverId } = req.params;
  const { beforeId } = req.query;
  const LIMIT = 15;
  // const skip = (page - 1) * limit;

  if (!messageRecieverId) {
    console.log("Message receiver id: ", messageRecieverId);
    throw new AppError("Invalid Request - Empty message receiver id", "404");
  }

  // const groupMessage = await groupMessageModel
  //   .find({ groupId: messageRecieverId })
  //   .sort({ createdAt: -1 })
  //   .skip(skip)
  //   .limit(limit)
  //   .lean();

  // const messageFilter = {
  //   $or: [
  //     { senderId: myId, receiverId: messageRecieverId },
  //     { senderId: messageRecieverId, receiverId: myId },
  //   ],
  // };
  // const [messageDocs, total] = await Promise.all([
  //   await messageModel
  //     .find(messageFilter)
  //     .sort({ createdAt: -1 })
  //     .skip(skip)
  //     .limit(limit)
  //     .lean(),

  //   await messageModel.countDocuments(messageFilter),
  // ]);

  let query = {
    $or: [
      { senderId: myId, receiverId: messageRecieverId },
      { senderId: messageRecieverId, receiverId: myId },
    ],
  };

  if (beforeId) {
    query= {_id :{ $lt: beforeId }};
  }
  
  const messageDocs = await messageModel
    .find(query)
    .sort({ _id: -1 })
    .limit(LIMIT+1)
    .lean();
  const hasNextPage = messageDocs.length > LIMIT;
  if (hasNextPage) messageDocs.pop();
  const nextCursor = messageDocs.at(-1 );
  
  return res.status(200).json({
    success: true,
    status: 200,
    messages: messageDocs || groupMessage,
    nextCursor: hasNextPage ? nextCursor._id : null,
  });
});

export const sendMessagesController = asyncTryCatch(async (req, res) => {
  const { _id: senderId } = req.user;
  const { userId: receiverId } = req.params;
  const {
    message,
    key,
    iv,
    receiverSocketId,
    conversationId = null,
    fileType,
    fileName,
    fileSize,
  } = req.body;

  if (!message && !req.file) {
    console.log("message: ", message);
    throw new AppError("Invalid Request - Empty Message", 400);
  }

  let fileObj;
  if (req.file) {
    const response = await uploadFile(req.file?.buffer);
    fileObj = {
      name: fileName,
      url: response.secure_url,
      type: fileType,
      size: +fileSize,
    };
  }
  let messageType = req.file ? fileType.split("/")[0] : "text";
  if (message && req.file) {
    messageType = `text/${fileType.split("/")[0]}`;
  }

  let conversation = new Conversations({
    participants: [senderId, receiverId],
    lastMessage: {
      senderId: senderId,
      message: message,
      messageType,
      messageIv: iv,
    },
    unreadMessagesCount: { [senderId]: 0, [receiverId]: 1 },
  });

  if (conversationId) {
    conversation = await Conversations.findOneAndUpdate(
      { _id: conversationId },
      {
        $set: {
          lastMessage: {
            message: message,
            senderId: senderId,
            messageType: messageType,
            messageIv: iv,
          },
        },
        $inc: {
          [`unreadMessagesCount.${receiverId}`]: 1,
        },
      },
      { returnDocument: "after" },
    );
  }

  conversation.populate("participants", "username profile");
  await conversation.save();
  const newMessage = new messageModel({
    senderId,
    receiverId,
    conversationId: conversation._id,
    messageType,
    messageContent: message,
    iv,
    seen: false,
    file: fileObj,
    reactions: "",
  });

  const savedMessage = await newMessage.save();

  await new Promise((resolve, reject) =>
    io
      .to(receiverSocketId)
      .timeout(1000)
      .emit(
        "privateMessage",
        { savedMessage, conversation, key, iv },
        (err, response) => {
          if (err) {
            reject(
              new AppError("Socket Timeout: Failed to Send Message!", 408),
            );
            console.log("Failed", err);
          } else {
            resolve(response.length > 0 ? response : [false]);
          }
        },
      ),
  );

  res.status(201).json({
    success: true,
    status: 201,
    message: "Message Sent Successfully",
    newMessage,
    conversation,
  });
});

export const deleteMessageController = asyncTryCatch(async (req, res) => {
  const { _id: userId } = req.user;
  const { messageId } = req.params;
  const { receiverSocketId } = req.body;

  if (!messageId) {
    console.log("message id:", messageId);
    throw new AppError("Invalid Request - Empty message id", 400);
  }

  const deletedMessage = await messageModel.findOneAndDelete(
    {
      $and: [{ senderId: userId }, { _id: messageId }],
    },
    { returnDocument: "after" },
  );

  if (deletedMessage && deletedMessage.image) {
    const image = deletedMessage.image.split("/");
    const length = image.length;
    const publicId = image[length - 1].split(".")[0];
    await deleteUploadedfile(publicId);
  }

  const lastMessage = (
    await messageModel
      .find({
        $or: [
          {
            $or: [
              { senderId: userId },
              { receiverId: deletedMessage.receiverId },
            ],
          },
          {
            $or: [
              { senderId: deletedMessage.receiverId },
              { receiverId: userId },
            ],
          },
        ],
      })
      .sort({ createdAt: -1 })
      .limit(1)
  )[0];

  const conversation = await Conversations.findOneAndUpdate(
    { _id: deletedMessage.conversationId },
    {
      $set: {
        lastMessage: {
          message: lastMessage.messageContent,
          senderId: lastMessage.senderId,
          messageType: lastMessage.messageType,
          messageIv: lastMessage.iv,
        },
      },
    },
    { returnDocument: "after" },
  ).populate("participants", "username profile");

  receiverSocketId &&
    (await new Promise((resolve, reject) =>
      io
        .to(receiverSocketId)
        .timeout(500)
        .emit(
          "deletedMessage",
          { deletedMessage, conversation },
          (err, response) => {
            if (err) {
              reject(
                new AppError("Socket TimeOut: Failed to Send Message", 408),
              );
            } else {
              resolve(response.length > 0 ? response : [false]);
            }
          },
        ),
    ));
  res.status(200).json({
    success: true,
    status: 200,
    message: deletedMessage,
    conversation: conversation,
  });
});
