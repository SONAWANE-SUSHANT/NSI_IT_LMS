const recordingService = require("../services/recording.service");

const resolveParams = (req) => ({
  sessionId: Number(req.params.sessionId ?? req.params.lectureId),
  batchId: req.params.batchId !== undefined ? Number(req.params.batchId) : null,
});

const handleRecordingError = (res, error, contextLabel) => {
  const status = error.status || 500;
  if (status >= 500) {
    console.error(`[RecordingController] ${contextLabel}:`, error.message);
  }
  return res.status(status).json({
    success: false,
    ...(error.code ? { code: error.code } : {}),
    message: error.message || "Recording operation failed",
  });
};

const startRecording = async (req, res) => {
  try {
    const { sessionId, batchId } = resolveParams(req);
    const data = await recordingService.startSessionRecording({ sessionId, batchId, req });
    return res.status(200).json({
      success: true,
      message: data.duplicatePrevented
        ? "Live recording is already active"
        : "Live recording started",
      data,
    });
  } catch (error) {
    return handleRecordingError(res, error, "startRecording");
  }
};

const stopRecording = async (req, res) => {
  try {
    const { sessionId, batchId } = resolveParams(req);
    const data = await recordingService.stopSessionRecording({ sessionId, batchId, req });
    return res.status(200).json({
      success: true,
      message: "Live recording stop requested",
      data,
    });
  } catch (error) {
    return handleRecordingError(res, error, "stopRecording");
  }
};

const retryUpload = async (req, res) => {
  try {
    const { sessionId, batchId } = resolveParams(req);
    const data = await recordingService.retryRecordingUpload({ sessionId, batchId, req });
    return res.status(200).json({
      success: true,
      message: "Recording uploaded to Google Drive",
      data,
    });
  } catch (error) {
    return handleRecordingError(res, error, "retryUpload");
  }
};

const getPlayback = async (req, res) => {
  try {
    const { sessionId } = resolveParams(req);
    const data = await recordingService.getAuthorizedPlaybackInfo({ sessionId, req });
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    return handleRecordingError(res, error, "getPlayback");
  }
};

const streamRecording = async (req, res) => {
  try {
    const { sessionId } = resolveParams(req);
    const streamToken = req.query.st;
    const rangeHeader = req.headers.range || null;
    await recordingService.streamAuthorizedRecording({
      sessionId,
      streamToken,
      rangeHeader,
      res,
    });
  } catch (error) {
    if (!res.headersSent) {
      return handleRecordingError(res, error, "streamRecording");
    }
    res.end();
  }
};

module.exports = {
  startRecording,
  stopRecording,
  retryUpload,
  getPlayback,
  streamRecording,
};
