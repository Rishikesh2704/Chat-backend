import { body, matchedData, validationResult } from "express-validator";
import bcrypt from "bcryptjs";
import { User } from "../models/user.model.js";
import { createToken, refreshToken } from "../utils/createToken.js";
import jwt from "jsonwebtoken";
import { deleteUploadedfile, uploadFile } from "../utils/cloudinary.js";
import { sessionModel } from "../models/session.model.js";
import crypto from "crypto";
import { PublicKey } from "../models/publicKeys.model.js";
import { asyncTryCatch } from "../utils/asyncTryCatch.js";
import { AppError } from "../utils/customError.js";

const validateSignInUser = [
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Please Enter An Email")
    .isEmail()
    .withMessage("Value should be an email"),

  body("username").trim().notEmpty().withMessage("Username is Required"),

  body("password")
    .trim()
    .notEmpty()
    .withMessage("Please Enter An Password")
    .isLength({ min: 8 })
    .withMessage("Password should be atleast 8 characters long"),

  body("publicKey").trim().notEmpty().withMessage("PublicKey not provided"),

  body("encryptedPrivateKey")
    .trim()
    .notEmpty()
    .withMessage("EncryptedPrivateKey not provided"),

  body("salt").trim().notEmpty().withMessage("Salt not provided"),

  body("iv").trim().notEmpty().withMessage("IV not provided"),
];

const validateLogInUser = [
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Please Enter An Email")
    .isEmail()
    .withMessage("Value should be an email"),

  body("password")
    .trim()
    .notEmpty()
    .withMessage("Please Enter An Password")
    .isLength({ min: 8 })
    .withMessage("Incorrect Password "),
];

export const signUpController = [
  validateSignInUser,
  asyncTryCatch(async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      console.log("Invalid sign up input: ", errors.array());
      throw new AppError("Validation Error", 400, errors.array());
    }
    const {
      email,
      username,
      password,
      profile,
      publicKey,
      encryptedPrivateKey,
      salt: privateKeySalt,
      iv,
    } = matchedData(req);

    const existingUser = await User.findOne({ email: email }).setOptions({ signal: req.abortSignal });

    if (existingUser) {
      throw new AppError("user already exists", 400);
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const privateKeyObject = {
      key: encryptedPrivateKey,
      salt: privateKeySalt,
      iv: iv,
    };
    const NewUser = new User({
      email,
      username,
      password: hashedPassword,
      profile,
      encryptedKey: privateKeyObject,
    });

    await NewUser.save();
    NewUser["password"] = "";
    const addPublic = new PublicKey({
      user: NewUser.id,
      publicKey: publicKey,
    });
    await addPublic.save();
    await createToken(NewUser.id, res);
    await refreshToken(NewUser.id, res);

    const refreshTokenHash = crypto
      .createHash("sha256")
      .update(refToken)
      .digest("hex");

    const Session = new sessionModel({
      userId: NewUser.id,
      refreshTokenHash,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
    });

    await Session.save();

    return res.status(201).send({
      success: true,
      status: 201,
      message: "user created successfully",
      user: NewUser,
    });
  }),
];

export const loginContoller = [
  validateLogInUser,
  asyncTryCatch(async (req, res) => {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      console.log("Invalid login input: ", errors.array());
      throw new AppError("Validation Error", 400, errors.array());
    }

    const { email, password } = matchedData(req);
    const user = await User.findOne({ email: email }).setOptions({ signal: req.abortSignal });
    if (!user) {
      throw new AppError("user not found", 400);
    }

    const comparePassword = await bcrypt.compare(password, user.password);
    if (!comparePassword) {
      console.log("Login - wrong password: ", comparePassword);
      throw new AppError("wrong password", 400);
    }

    user["password"] = "";
    await createToken(user.id, res);
    const refToken = await refreshToken(user.id, res);

    const refreshTokenHash = crypto
      .createHash("sha256")
      .update(refToken)
      .digest("hex");

    const Session = new sessionModel({
      userId: user.id,
      refreshTokenHash,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
    });

    await Session.save();

    return res.status(200).send({
      success: true,
      status: 200,
      message: "logged in",
      user: user,
      refreshToken: refToken,
    });
  }),
];

export const logOutController = async (req, res) => {
  const refreshToken = req.cookies.refreshToken;
  if (!refreshToken) throw new AppError("Unauthorized - Not logged in", 400);

  const refreshTokenHash = crypto
    .createHash("sha256")
    .update(refreshToken)
    .digest("hex");

  const found = await sessionModel.findOneAndUpdate(
    { refreshTokenHash },
    { $set: { revoked: true } },
    { returnDocument: "after" },
  ).setOptions({ signal: req.abortSignal });

  res.clearCookie("accessToken", {
    httpOnly: true,
    secure: true,
    sameSite: "none",
  });

  return res
    .status(200)
    .send({ success: true, status: 200, message: "logged out successfully" });
};

export const refreshTokenController = asyncTryCatch(async (req, res) => {
  const incomingRefreshToken = req.cookies.refreshToken;

  if (!incomingRefreshToken) {
    throw new AppError("Unauthorized - Empty Refresh Token", 400);
  }

  const decodedToken = jwt.verify(
    incomingRefreshToken,
    process.env.JWT_REFRESH_TOKEN_SECRET,
  );

  if (!decodedToken) {
    throw new AppError("Unauthorized - Invalid refresh token", 401);
  }

  const refreshTokenHash = crypto
    .createHash("sha256")
    .update(incomingRefreshToken)
    .digest("hex");

  const accessToken = await createToken(decodedToken.userId, res);
  const newRefreshToken = await refreshToken(decodedToken.userId, res);

  const newRefreshTokenHash = crypto
    .createHash("sha256")
    .update(newRefreshToken)
    .digest("hex");

  const isRevoked = await sessionModel.findOne({
    refreshTokenHash,
    revoked: false,
  }).setOptions({ signal: req.abortSignal });

  if (!isRevoked) {
    throw new AppError("Unauthroized - Revoked Refresh Token", 401);
  }
  isRevoked.refreshTokenHash = newRefreshTokenHash;
  await isRevoked.save();

  res.cookie("accessToken", accessToken, {
    maxAge: 1000 * 60 * 60 * 24,
    httpOnly: true,
    sameSite: "none",
    secure: true,
  });
  res.cookie("refreshToken", newRefreshToken, {
    httpOnly: true,
    sameSite: "none",
    secure: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return res.status(200).send({
    success: true,
    status: 200,
    message: "generated new access token",
    accessToken,
    refreshTOken: newRefreshToken,
  });
});

export const uploadProfileController = asyncTryCatch(async (req, res) => {
  const { id: userId } = req.user;
  const { oldProfile } = req.body;

  if (!req.file) {
    throw new AppError("Invalid Request - Empty file", 400);
  }

  if (oldProfile) {
    const image = oldProfile.split("/");
    const length = image.length;
    const publicId = image[length - 1].split(".")[0];
    const deletedFile = await deleteUploadedfile(publicId);
  }
  const { secure_url: profileUrl } = await uploadFile(req.file.buffer);
  if (!profileUrl) {
    throw new AppError("Failed to update profile");
  }
  const user = await User.findOneAndUpdate(
    { _id: userId },
    { $set: { profile: profileUrl } },
    { returnDocument: "after" },
  ).setOptions({ signal: req.abortSignal });

  res.status(201).send({
    success: true,
    status: 201,
    message: "Updated Profile",
    user: user,
  });
});

export const searchUserController = asyncTryCatch(async (req, res) => {
  const requestedUser = req.user;
  const { u, page } = req.query;
  const LIMIT = 10;
  const SKIP = LIMIT * page;

  if (!u) {
    console.log("Query: ", u);
    throw new AppError("Invalid Request - Empty query", 400);
  }

  const searchResponse = await User.find({
    username: { $regex: u, $options: "i" },
    _id: { $ne: requestedUser._id },
  }).setOptions({ signal: req.abortSignal });
  // .sort({ createdAt: -1 })
  // .limit(LIMIT)
  // .skip(SKIP);

  res.status(200).json({
    success: true, 
    status:200,
    users: searchResponse,
  });
});
