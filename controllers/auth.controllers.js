import { body, matchedData, validationResult } from "express-validator";
import bcrypt from "bcryptjs";
import { User } from "../models/user.model.js";
import { createToken, refreshToken } from "../utils/createToken.js";
import jwt from "jsonwebtoken";
import { deleteUploadedfile, uploadFile } from "../utils/cloudinary.js";
import { sessionModel } from "../models/session.model.js";
import crypto from "crypto";
import { PublicKey } from "../models/publicKeys.model.js";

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
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      console.log(errors.array());
      return res.status(400).send(errors.array());
    }
    try {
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
      const existingUser = await User.findOne({ email: email });
      if (existingUser) {
        return res.status(400).json({ message: "User Already Exists!" });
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
      const token = await createToken(NewUser.id, res);
      const refToken = await refreshToken(NewUser.id, res);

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
        message: "User Created Successfully!",
        User: NewUser,
      });
    } catch (error) {
      console.log(error);
      res.status(500).send(error);
    }
  },
];

export const loginContoller = [
  validateLogInUser,
  async (req, res) => {
    const errors = validationResult(req);
    const receivedRefreshToken = req.cookies.refreshToken;

    if (!errors.isEmpty()) {
      console.log(errors);
      return res.status(400).send(errors.array());
    }

    try {
      const { email, password } = matchedData(req);
      const user = await User.findOne({ email: email });
      if (!user) {
        return res.status(404).json({ message: "user doesn't exist" });
      }

      const comparePassword = await bcrypt.compare(password, user.password);
      if (!comparePassword) {
        return res.status(400).send({ message: "wrong password" });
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
        message: "Logged In!",
        user: user,
        refreshToken: refToken,
      });
    } catch (error) {
      console.log(error);
      res.status(500).send({ error: error });
    }
  },
];

export const logOutController = async (req, res) => {
  const refreshToken = req.cookies.refreshToken;
  if (!refreshToken) res.status(404).send("Not logged in");

  try {
    const refreshTokenHash = crypto
      .createHash("sha256")
      .update(refreshToken)
      .digest("hex");
    const found = await sessionModel.findOneAndUpdate(
      { refreshTokenHash },
      { $set: { revoked: true } },
      { returnDocument: "after" },
    );

    res.clearCookie("accessToken", {
      httpOnly: true,
      secure: true,
      sameSite: "none",
    });

    console.log("Logged Out");
    return res.status(200).send({ message: "Logged Out Successfully!" });
  } catch (error) {
    console.log(error);
    res.status(500).send(error);
  }
};

export const refreshTokenController = async (req, res) => {
  const incomingRefreshToken = req.cookies.refreshToken;
  if (!incomingRefreshToken) {
    return res
      .status(401)
      .json({ message: "Unauthorized - Empty Refresh Token", cookies: req.cookies });
  }

  try {
    const decodedToken = jwt.verify(
      incomingRefreshToken,
      process.env.JWT_REFRESH_TOKEN_SECRET,
    );
    if (!decodedToken) {
      return res
      .status(401)
      .json({ message: "Unauthorized - Invalid refresh token", cookies: req.cookies });
    }
    const refreshTokenHash = crypto
      .createHash("sha256")
      .update(incomingRefreshToken)
      .digest("hex")

    const accessToken = await createToken(decodedToken.userId, res);
    const newRefreshToken = await refreshToken(decodedToken.userId, res);

    const newRefreshTokenHash = crypto
      .createHash("sha256")
      .update(newRefreshToken)
      .digest("hex");
    const isRevoked = await sessionModel.findOne({
      refreshTokenHash,
      revoked: false,
    });
    if (!isRevoked) {
      return res.status(401).send("Unauthroized - Revoked Refresh Token");
    }
    isRevoked.refreshTokenHash = newRefreshTokenHash;
    await isRevoked.save()

    res.cookie("accessToken", accessToken,
       {
    maxAge: 1000 * 60 * 60 * 24,
    httpOnly: true,
    sameSite: "none",
    secure: true,
  }
    );
    res.cookie("refreshToken", newRefreshToken,{
    httpOnly: true,
    sameSite: "none",
    secure: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
    return res.status(200).send({
      message: "Created New AccessToken",
      accessToken,
      refreshTOken: newRefreshToken,
    });
  } catch (error) {
    console.log(error);
    return res
      .status(500)
      .send({ message: "Internal Server Error" } || error.message);
  }
};

export const uploadProfileController = async (req, res) => {
  try {
    const { id: userId } = req.user;
    const { oldProfile } = req.body;
    console.log("user id", userId);
    if (!req.file) {
      res.status(404).send({ message: "No Image Found!" });
    }
    if (oldProfile) {
      const image = oldProfile.split("/");
      const length = image.length;
      const publicId = image[length - 1].split(".")[0];
      const deletedFile = await deleteUploadedfile(publicId);
    }
    const { secure_url: profileUrl } = await uploadFile(req.file.buffer);
    const user = await User.findOneAndUpdate(
      { _id: userId },
      { $set: { profile: profileUrl } },
      { returnDocument: "after" },
    );
    res.status(201).send({ message: "Updated Profile", user: user });
  } catch (error) {
    console.log("Error: ", error);
    res.status(500).send({ message: "Internal Server Error!", error: error });
  }
};

export const searchUserController = async (req, res) => {
  try {
    const requestedUser = req.user;
    const { u, page } = req.query;
    const LIMIT = 10;
    const SKIP = LIMIT * page;

    if (!u) {
      res.status(404).send("Empty query");
      return;
    }

    const searchResponse = await User.find({
      username: { $regex: u, $options: "i" },
      _id: { $ne: requestedUser._id },
    });
    // .sort({ createdAt: -1 })
    // .limit(LIMIT)
    // .skip(SKIP);

    res.status(200).json({
      users: searchResponse,
    });
  } catch (error) {
    console.log("Error", error);
    res.status(500).send("Internal Server Error");
  }
};
