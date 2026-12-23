import { AppError } from "../utils/customError.js";

export const timeoutRequest = (delay = 5000) => {
  return (req, res, next) => {
    const clientAbortController = new AbortController();
    const timeoutSignal = AbortSignal.timeout(delay);

    const onClientClose = () => {
      if (!res.writableEnded) {
        clientAbortController.abort(new AppError("Client Disconnected", 500));
      }
    };

    res.on("close", onClientClose);
    res.on("finish", () => res.off("close", onClientClose));

    req.abortSignal = AbortSignal.any([clientAbortController.signal, timeoutSignal]);
    timeoutSignal.addEventListener(
      "abort",  
      () => {
        if (!res.headersSent) {
          throw new AppError("Request timed out", 504);
        }
      },
      { once: true },
    );

    next();
  };
};
