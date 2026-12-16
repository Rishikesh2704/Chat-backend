export const errorhandler = (err, req, res, next) => {
  console.log("Global Error Handler: ", err);
  res.status(err.status || 500).json({
    success: false,
    status: err.status,
    message: "Internal Server Error",
    data: err.data,
  });
}
