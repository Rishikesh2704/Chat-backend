import mongoose from "mongoose";
import { User } from "./user.model.js";
import { Conversations } from "./conversation.model.js";

const messagesSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: Conversations,
    },
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: User,
      required: true,
    },
    receiverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: User,
      required: true,
    },
    messageType: {
      type: String,
      enum: ["text", "image", "video", "document", 'text/image'],
      default: "text",
      required: true,
    },
    messageContent: {
      type: String,
    },
    iv: {
      type: String,
    },
    seen: {
      type: Boolean,
      default: false,
    },
    file: {
      name: { type: String },
      url: { type: String },
      type: { type: String },
      size: { type: Number },
      default: {},
    },
    reactions: {
      type: String,
    },
  },
  {
    timestamps: true,
  },
);

export const messageModel = new mongoose.model("Messages", messagesSchema);
