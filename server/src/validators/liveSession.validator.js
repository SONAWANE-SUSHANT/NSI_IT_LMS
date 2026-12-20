const isPositiveInt = (val) => {
  if (val === undefined || val === null || val === "") return false;
  const num = Number(val);
  return Number.isInteger(num) && num > 0;
};

const validateSessionIdParam = (req, res, next) => {
  const rawId = req.params.sessionId !== undefined ? req.params.sessionId : req.params.lectureId;
  if (!isPositiveInt(rawId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid session ID",
    });
  }
  next();
};

const validateBatchIdParam = (req, res, next) => {
  const { batchId } = req.params;
  if (!isPositiveInt(batchId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid batch ID",
    });
  }
  next();
};

module.exports = {
  validateSessionIdParam,
  validateBatchIdParam,
};
