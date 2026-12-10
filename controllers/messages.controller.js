import dotenv from "dotenv";
import { deleteUploadedfile, uploadFile } from "../utils/cloudinary.js";

import { messageModel } from "../models/messages.model.js";
import { User } from "../models/user.model.js";
import { io } from "../utils/socket.js";
import { groupModel } from "../models/group.model.js";
import { groupMessageModel } from "../models/groupMessages.model.js";
import { Conversations } from "../models/conversation.model.js";

dotenv.config();

export const getUsersController = async (req, res) => {
  try {
    const { id } = req.user;
    const conversations = await Conversations.find({
      participants: id,
    }).populate([
      { path: "participants", select: "username profile email createdAt " },
      { path: "group", select: "groupName profile roomId admins members" },
    ]);

    const Groups = await groupModel.find({ members: id });

    return res.status(200).send({ Groups, Conversations: conversations });
  } catch (error) {
    console.log(error);
    res.status(500).json({
      message: "Internal Server Error!",
    });
  }
};

export const getMessagesController = async (req, res) => {
  try {
    const { _id: myId } = req.user;
    const { userId: messageRecieverId, skipDocuments } = req.params;
    const groupMessage = await groupMessageModel
      .find({ groupId: messageRecieverId })
      .sort({ createdAt: -1 })
      .limit(15)
      .skip(skipDocuments);

    const previousMessages = await messageModel
      .find({
        $or: [
          { senderId: myId, receiverId: messageRecieverId },
          { senderId: messageRecieverId, receiverId: myId },
        ],
      })
      .sort({ createdAt: -1 })
      .limit(15)
      .skip(skipDocuments);

    res.status(200).json({ messages: previousMessages || groupMessage });
  } catch (error) {
    console.log(error);
    res.status(500).json({
      Message: "Failed to Retreive Messages!",
      error,
    });
  }
};

export const sendMessagesController = async (req, res) => {
  try {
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
    console.log("File Type: ", typeof fileType);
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
    console.log("File Obj: ", fileObj, "\nMessage Type: ", messageType);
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
    // console.log("Receiver SocketId: ", receiverSocketId);

    await new Promise((resolve, reject) =>
      io
        .to(receiverSocketId)
        .timeout(500)
        .emit(
          "privateMessage",
          { savedMessage, conversation, key, iv },
          (err, response) => {
            if (err) {
              reject(new Error("Failed to Sent Message!"));
              console.log("Failed", err);
            } else {
              resolve(response.length > 0 ? response : [false]);
            }
          },
        ),
    );

    res.status(201).json({
      message: "Message Sent Successfully",
      newMessage,
      conversation,
    });
  } catch (error) {
    console.log("Error:", error);
    res.status(500).json({
      Message: error.message || "Couldn't Send Message",
      error,
    });
  }
};

export const deleteMessageController = async (req, res) => {
  try {
    const { _id: userId } = req.user;
    const { messageId } = req.params;
    const { receiverSocketId } = req.body;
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
                { senderId: deletedMessage.receiverId  },
                { receiverId: userId},
              ],
            },
          ],
        })
        .sort({ createdAt: -1 })
        .limit(1)
    )[0];
    console.log("Deleted Message", deletedMessage);
    console.log("Last Message After Deleting: ", lastMessage);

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
    await new Promise((resolve, reject) =>
      io
        .to(receiverSocketId)
        .timeout(500)
        .emit(
          "deletedMessage",
          { deletedMessage, conversation },
          (err, response) => {
            if (err) {
              reject(new Error("Failed to Send Message!"));
              console.log("Failed", err);
            } else {
              resolve(response.length > 0 ? response : [false]);
            }
          },
        ),
    );
    res.status(200).json({
      message: deletedMessage,
      conversation: conversation,
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Internal Server Error" });
  }
};
