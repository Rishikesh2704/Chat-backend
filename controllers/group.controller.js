import { groupModel } from "../models/group.model.js";
import { randomUUID } from "crypto";
import { groupMessageModel } from "../models/groupMessages.model.js";
import { io } from "../utils/socket.js";
import { User } from "../models/user.model.js";
import { Conversations } from "../models/conversation.model.js";
import { asyncTryCatch } from "../utils/asyncTryCatch.js";
import { AppError } from "../utils/customError.js";

export const getMemberDetails = asyncTryCatch(async (req, res) => {
  const { groupId } = req.params;

  if (!groupId) {
    console.log("Group id: ", groupId);
    throw new AppError("Invalid Request - Invalid group id", 400);
  }

  const groupMembers = (
    await groupModel
      .findOne({ _id: groupId }, { members: 1, _id: 0 })
      .setOptions({ signal: req.abortSignal })
  ).members;

  if (!groupMembers) throw new AppError("Group does not exist", 404);

  const memberDetails = await Promise.all(
    groupMembers
      .map((member) => {
        const request = User.findOne(
          { _id: member },
          { username: 1, profile: 1, _id: 1 },
        );
        return request;
      })
      .setOptions({ signal: req.abortSignal }),
  );

  return res
    .status(200)
    .json({ success: true, status: 200, members: memberDetails });
});

export const createGroupController = asyncTryCatch(async (req, res) => {
  const { groupName, members, admin } = req.body;

  if (!groupName || !members || !admin) {
    console.log("GroupName: ", groupName);
    console.log("Members: ", members);
    console.log("Admin: ", admin);
    throw new AppError("Invalid Request - Invalid create group arguments", 400);
  }
  const group = new groupModel({
    groupName: groupName,
    members: [admin, ...members],
    admins: [admin],
    roomId: randomUUID(),
  });

  await group.save();

  res.status(200).send({
    success: true,
    status: 200,
    message: "Created Group Successfully",
  });
});

export const addMemberController = asyncTryCatch(async (req, res) => {
  const { id: userId } = req.user;
  const { groupId, members } = req.body;
  if (!groupId || members.length < 1) {
    console.log("Group id: ", groupId, "\nMemeber to be added: ", members);
    throw new AppError(
      "Invalid Request - Invalid add group member arguments",
      400,
    );
  }
  const group = await groupModel
    .findOne({
      $and: [{ _id: groupId }, { admins: userId }],
    })
    .setOptions({ signal: req.abortSignal });

  if (!group) {
    throw new AppError("Group not found", 404);
  }

  const doesExist = group.members.forEach((member) => {
    if (members.includes(member)) return true;
  });

  if (doesExist) {
    throw new AppError("Member already exists", 400);
  }

  const afterAddingGroup = await groupModel.findOneAndUpdate(
    { _id: groupId },
    { $addToSet: { members: { $each: members } } },
    { returnDocument: "after" },
  );

  res.status(200).send({
    success: true,
    status: 200,
    message: "Added Group Member",
    group: afterAddingGroup,
  });
});

export const removeMemberController = asyncTryCatch(async (req, res) => {
  const { id: userId } = req.user;
  const { groupId, memberId } = req.body;

  if (!groupId || memberId) {
    console.log("Group id: ", groupId, "\n member id: ", memberId);
    throw new AppError(
      "Invalid Request - Invalid remove group member arguments",
      400,
    );
  }

  const group = await groupModel
    .findOne({
      $and: [{ _id: groupId }, { admins: userId }],
    })
    .setOptions({ signal: req.abortSignal });

  if (!group) {
    throw new AppError("Group not found", 404);
  }

  const afterRemovingMember = await groupModel
    .updateOne(
      { _id: groupId },
      { $pullAll: { members: memberId } },
      { returnDocument: "after" },
    )
    .setOptions({ signal: req.abortSignal });

  return res.status(200).send({
    succes: true,
    status: 200,
    message: "Removed Group Member",
    afterRemovingMember,
  });
});

export const leaveGroupController = asyncTryCatch(async (req, res) => {
  const { id: userId } = req.user;
  const { groupId } = req.param;

  if (!groupId) {
    console.log("Group Id: ", groupId);
    throw new AppError("Invalid Request - Invalid group id", 404);
  }

  const afterLeavingGroup = await groupModel
    .updateOne({ _id: groupId }, { $pull: { members: userId } })
    .setOptions({ signal: req.abortSignal });

  return res.status(201).json({
    success: true,
    status: 201,
    updatedGroup: afterLeavingGroup,
  });
});

export const sendGroupMessageController = asyncTryCatch(async (req, res) => {
  const { groupId } = req.params;

  if (!groupId) {
    console.log("Group id: ", groupId);
    throw new AppError("Invalid Request - Invalid group id", 400);
  }

  const { _id: senderId } = req.user;
  const { message, room, conversationId = null } = req.body;

  if (!message && !req.file)
    throw new AppError("Invalid Request - Empty message", 400);

  let imageUrl;

  if (req.file) {
    const response = await uploadFile(req.file?.path);
    imageUrl = response.secure_url;
  }

  const messageType = imageUrl !== undefined ? "image" : "text";

  const groupMembers = await groupModel
    .find({ _id: groupId }, { members: 1, _id: 0 })
    .setOptions({ signal: req.abortSignal });

  if (!groupMembers) throw new AppError("Group not found", 404);

  let conversation = new Conversations({
    participants: groupMembers[0].members,
    lastMessage: {
      senderId: senderId,
      message: message,
      messageType,
    },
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
          },
        },
      },
      { returnDocument: "after" },
    ).setOptions({ signal: req.abortSignal });
  }

  conversation.populate("participants", "username profile");
  await conversation.save();

  const groupMessage = new groupMessageModel({
    conversationId: conversation._id,
    groupId,
    senderId: senderId,
    messageType,
    messageContent: message,
    image: imageUrl,
  });

  const savedMessage = await groupMessage.save();
  await new Promise((resolve, reject) => {
    io.to(room)
      .timeout(500)
      .emit("groupMessage", savedMessage, (error, response) => {
        if (error) {
          reject(new AppError("Timeout - Message Not Acknowledged", 408));
          console.log("Failed: ", error);
        }
        resolve(response.length > 0 ? response : [false]);
      });
  });

  return res.status(201).json({
    success: true,
    status: 201,
    message: "sent message successfully",
    newMessage: savedMessage,
    conversation: conversation,
  });
});

export const deleteGroupMessageController = asyncTryCatch(async (req, res) => {
  const { messageId } = req.params;

  if (!messageId) {
    console.log("Message id: ", messageId);
    throw new AppError("Invalid Request - invalid messageId", 400);
  }

  await groupMessageModel
    .findOneAndDelete({
      _id: messageId,
    })
    .setOptions({ signal: req.abortSignal });

  return res.status(200).json("Deleted Message Successfully");
});
