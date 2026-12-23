import cookies from "cookie-parser";
import cors from "cors";
import express from "express";

import messagesRouter from "./routers/messages.js";
import authRouter from "./routers/auth.js";
import { connectDb } from "./utils/db.js";
import { io, app, server } from "./utils/socket.js";
import { messageModel } from "./models/messages.model.js";
import groupRouter from "./routers/group.js";
import { groupMessageModel } from "./models/groupMessages.model.js";
import { searchUserController } from "./controllers/auth.controllers.js";
import { verifyToken } from "./middlewares/verifyToken.js";
import { Conversations } from "./models/conversation.model.js";
import { PublicKey } from "./models/publicKeys.model.js";
import { Call } from "./models/call.model.js";
import { callRouter } from "./routers/call.js";
import { errorhandler } from "./middlewares/errorHandler.js";
import { timeoutRequest } from "./middlewares/timeoutRequest.js";

const PORT = 3000;

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim())
  : [];

const corsOptions = {
  origin: allowedOrigins,
  methods: ["GET", "POST", "DELETE", "PUT"],
  credentials: true,
};

app.use(cors(corsOptions));
app.use(express.json({ extended: false }));
app.use(cookies());

let users = {};


app.get("/", (req, res) => {
  res.send("<h2>Hello</h2>");
});


app.use(timeoutRequest(5000));
app.use("/auth", authRouter);
app.use("/messages", messagesRouter);
app.use("/call", callRouter);
app.use("/group", groupRouter);

app.get("/search", verifyToken, searchUserController);
app.get("/users/publicKey/:userId", verifyToken, async (req, res) => {
  const { userId } = req.params;
  try {
    const response = await PublicKey.findOne({ user: userId });
    return res
      .status(200)
      .send({ message: "Found Public Key", publicKey: response });
  } catch (error) {
    console.log("Failed to get public key", error);
    res.status(500).send("Internal server error");
  }
});

app.post("/users/publicKey", verifyToken, async (req, res) => {
  try {
    const user = req.user;
    const { publicKey } = req.body;
    const publicKeyResponse = new PublicKey({
      user,
      publicKey: publicKey,
    });
    
    if (publicKeyResponse) {
      await publicKeyResponse.save();
    }
    res.status(201).send("Succesfully stored public key");
  } catch (error) {
    // console.log("Failed to store public key:", error);
    res
      .status(404)
      .send({ message: "Failed to store public key", error: error });
  }
});

io.on("connection", (socket) => {
  socket.on("connected", () => {
    // console.log("Socket-before: ", users);
    users[socket.handshake.query.userId] = socket.id;
    io.emit("Online_Users", users);
    console.log("Socket-after: ", users);
  });

  socket.on("connect_error", (error) => console.log("Connect Error", error));

  socket.on("join_callRoom", async ({ roomId, username, callId }) => {
    socket.join(roomId);
    await Call.findOneAndUpdate(
      {
        _id: callId,
      },
      {
        $set: {
          callState: "answered",
        },
      },
    );
    socket
      .to(roomId)
      .emit("user_joined", { socketId: socket.id, username, callId });
  });

  socket.on("Call_Request", ({ to, roomId, user, callId, callType }) => {
    io.to(to).emit("Call_Request", {
      from: socket.id,
      roomId,
      user,
      callId,
      callType,
    });
  });

  socket.on("CallRequest_Rejected", async ({ to, user, callId }) => {
    await Call.findOneAndUpdate(
      {
        _id: callId,
      },
      {
        $set: {
          isActive: false,
          callState: "declined",
        },
      },
    );
    io.to(to).emit("CallRequest_Rejected", { from: socket.id, user });
  });

  socket.on("offer", (data) => {
    const { to, sdp } = data;
    io.to(to).emit("offer", { from: socket.id, sdp });
  });

  socket.on("answer", (data) => {
    const { to, sdp } = data;
    io.to(to).emit("answer", { from: socket.id, sdp });
  });

  socket.on("iceCandidate", (data) => {
    const { to, candidate } = data;
    io.to(to).emit("iceCandidate", { from: socket.id, candidate });
  });

  socket.on("end_Call", async ({ roomId, callId }) => {
    console.log("Call id", callId);
    const callLog = await Call.findOneAndUpdate(
      {
        _id: callId,
      },
      {
        $set: {
          isActive: false,
        },
      },
    );
    socket.to(roomId).emit("end_Call", "end call");
  });

  socket.on("Typing", (mess) => {
    if (mess.roomId) {
      io.to(mess.roomId).emit("Typing", mess);
    }
  });

  socket.on("join_group", (room) => {
    socket.join(room);
  });

  socket.on("Seen_Message", async (message) => {
    const senderId = message?.senderId;
    const socketId = Object.entries(users).find(
      ([key, value]) => key == senderId,
    );

    if (socketId?.length > 0)
      try {
        const seen = await messageModel.findOneAndUpdate(
          { _id: message._id },
          { $set: { seen: true } },
        );
        const updatedReadMessages = await Conversations.findOneAndUpdate(
          { _id: message.conversationId },
          {
            $set: {
              [`unreadMessagesCount.${message.receiverId}`]: 0,
            },
          },
        );
        io.to(socketId[1]).emit("Seen_Message", seen);
      } catch (error) {
        console.log("Seen Private Message Listener: ", error);
      }
  });

  socket.on("groupMessage_Seen", async (message, seenUser, roomId) => {
    if (!message || !seenUser || !roomId) {
      console.log("Message: ", message);
      console.log("Seen User : ", seenUser);
      console.log("RoomId : ", roomId);
      return;
    }

    try {
      const updatedMessage = await groupMessageModel.findOneAndUpdate(
        { _id: message._id },
        { $addToSet: { seen: seenUser._id } },
        { returnDocument: "after" },
      );
      io.to(roomId).emit("SeenBy_GroupMembers", updatedMessage);
    } catch (error) {
      console.log("Group Message Error: ", error);
    }
  });

  socket.on("Reacted_To_Message", async (mess) => {
    try {
      const updatedMessage = await messageModel.findOneAndUpdate(
        { _id: mess.messageId },
        { $set: { reactions: mess.reaction } },
        { returnDocument: "after" },
      );
      const ReceiversocketId = users[updatedMessage.receiverId];
      const SendersocketId = users[updatedMessage.senderId];
      io.to([ReceiversocketId, SendersocketId]).emit(
        "Reaction_Update",
        updatedMessage,
      );
    } catch (error) {
      console.log("Reaction Error: ", error);
    }
  });

  socket.on("Reacted_To_GroupMessage", async (message) => {
    if (
      !message.userId ||
      !message.messageId ||
      !message.reaction ||
      !message.roomId
    ) {
      console.log("Invalid request");
      console.log("\nMessage Id: ", message.messageId);
      console.log("\nReaction: ", message.reaction);
      console.log("\nUser: ", message.userId);
      console.log("\nRoom Id: ", message.roomId);
      return;
    }
    try {
      const { messageId, reaction: sentReaction, userId, roomId } = message;

      const updatedMessage = await groupMessageModel.findOneAndUpdate(
        { _id: messageId },
        {
          $addToSet: { reactions: { reaction: sentReaction, userId: userId } },
        },
        { returnDocument: "after" },
      );
      io.to(roomId).emit("Reaction_For_GroupMessage", updatedMessage);
    } catch (error) {
      console.log("Failed To Set Reaction : ", error);
    }
  });

  socket.on("Delete_GroupMessage_Reaction", async (message) => {
    if (!message) {
      console.log("Invalid request");
      console.log("\nMessage Id: ", message.messageId);
      console.log("\nUser: ", message.userId);
      console.log("\nRoom Id: ", message.roomId);
      return;
    }
    try {
      const { messageId, userId, roomId } = message;
      const updatedMessage = await groupMessageModel.findOneAndUpdate(
        { _id: messageId },
        {
          $pull: { reactions: { userId: userId } },
        },
        { returnDocument: "after" },
      );
      io.to(roomId).emit("Deleted_GroupMessage_Reaction", updatedMessage);
    } catch (error) {
      console.log("Failed To Remove Reaction : ", error);
    }
  });

  socket.on("Delete_Reaction", async (mess) => {
    try {
      const updatedMessage = await messageModel.findOneAndUpdate(
        { _id: mess.messageId },
        { $set: { reactions: mess.reaction } },
        { returnDocument: "after" },
      );
      const ReceiversocketId = users[updatedMessage?.receiverId];
      const SendersocketId = users[updatedMessage?.senderId];
      io.to([ReceiversocketId, SendersocketId]).emit(
        "Deleted_Reaction",
        updatedMessage,
      );
    } catch (error) {
      console.log("Reaction Error: ", error);
    }
  });

  socket.on("disconnect", (reason) => {
    // console.log("Disconnecting Reason: ", reason);
    // console.log("Before Disconnected:", users);
    delete users[socket.handshake.query.userId];
    console.log("After Disconnected:", users);
    io.emit("AfterDisconnection_Online_Users", users);
  });

  socket.on("reconnect ", (error) => console.log("ReConnect:", error));
});

app.use(errorhandler);

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception Error: ', error)
  process.exit(1);
})

process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection: ', error);
  process.exit(1);
})

server.listen(PORT, () => {
  connectDb();
  console.log(`Listening at http://localhost:${PORT}`);
});
