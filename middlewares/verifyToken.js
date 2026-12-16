import jwt from "jsonwebtoken";
import { User } from "../models/user.model.js";
import { asyncTryCatch } from "../utils/asyncTryCatch.js";

export const verifyToken = asyncTryCatch(async (req, res, next) => {
    var token = req.cookies.accessToken;
    const isValid = jwt.verify(token, process.env.JWT_ACCESS_TOKEN_SECRET);

    if(!isValid) {
        console.log('Verify Token: ', isValid);
        throw new AppError('Unauthorized - Expired Access Token', 401);
    }

    const { userId } = isValid;
    const user = await User.findOne({ _id: userId }).select("-password");

    if(!user){
        console.log('Verify Token - User: ', user)
        throw new AppError('Unauthorized - User not found', 401)
    }

    req.user = user;
    next();
 
});
