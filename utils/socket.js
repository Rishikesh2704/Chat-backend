import express from "express";
import http from "http";
import jwt from "jsonwebtoken";

import { Server } from "socket.io";
import { User } from "../models/user.model.js";

const app = express();
const server = http.createServer(app);

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",").map((origin) => origin.trim())
  : [];

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST", "DELETE", "PUT"],
    credentials: true,
  },
  connectionStateRecovery: {
    maxDisconnectionDuration: 2 * 60 * 1000,
    skipMiddlewares: false,
  },
  pingTimeout: 60000,
  pingInterval: 25000,
});

// io.use(async (socket, next) => {
//   try {
//     const token = socket.handshake.headers.cookie.split(";")[0].split("=")[1];
//     const isValid = jwt.verify(token, process.env.JWT_ACCESS_TOKEN_SECRET);
//     const { userId } = isValid;
//     await User.findOne({ _id: userId }).select("-password");
//     next();
//   } catch (error) {
//     console.log("IO:", error);
//     return next(new Error("Authentication error"));
//   }
// });

export { io, app, server };
