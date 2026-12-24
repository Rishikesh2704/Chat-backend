import { Call } from "../models/call.model.js";
import { asyncTryCatch } from "../utils/asyncTryCatch.js";
import { AppError } from "../utils/customError.js";

export const audioCallController = asyncTryCatch(async (req, res) => {
  const user = req.user;
  const { userId } = req.params;
  const { conversationId, callType } = req.body;

  if (!userId) throw new AppError("Invalid Request- Empty Receiver id", 400);
  if (!conversationId) throw new AppError("Invalid Request - Empty conversation id", 400);
  if (!callType) throw new AppError("Invalid Request - Empty call type", 400);

  const newCall = new Call({
    conversationId,
    callerId: user._id,
    receiverId: userId,
    callType,
    isActive: true,
    callState: "missed",
  });
  await newCall.save();
  return res.status(201).send({
    success: true,
    status: 201,
    message: "Call log created",
    callId: newCall._id,
  });
});

export const getCallLogsController = asyncTryCatch(async (req, res) => {
  const { _id } = req.user;

  const callLog = await Call.find({
    $or: [{ callerId: _id }, { receiverId: _id }],
  }).populate([
    { path: "receiverId", select: "username profile " },
    { path: "callerId", select: "username profile " },
  ]).setOptions({ signal: req.abortSignal });

  return res
    .status(200)
    .send({ success: true, status: 200, callLogs: callLog });
});
