export const asyncTryCatch = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
