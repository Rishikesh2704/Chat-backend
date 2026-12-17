import TokenExpiredError from "jsonwebtoken";

export const errorhandler = (err, req, res, next) => {
  console.log("Global Error Handler: ", err);
  if (
    err.name == "TokenExpiredError" ||
    err.name === "JsonWebTokenError" ||
    err.name === "NotBeforeError"
  ) {
    err.status = 401;
  }
  
  const errorStatus = err.status || 500;

  res.status(errorStatus).json({
    success: false,
    status: errorStatus,
    message: err.message,
    details: err?.details,
  });
};
