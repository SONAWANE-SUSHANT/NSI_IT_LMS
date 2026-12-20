const liveSessionService = require("../services/liveSession.service");

const resolveParams = (req) => ({
  sessionId: Number(req.params.sessionId ?? req.params.lectureId),
  batchId: req.params.batchId !== undefined ? Number(req.params.batchId) : null,
});

const handleLiveSessionError = (res, error, contextLabel) => {
  const status = error.status || 500;
  if (status >= 500) {
    console.error(`[LiveSessionController] ${contextLabel}:`, error.message);
  }
  return res.status(status).json({
    success: false,
    ...(error.code ? { code: error.code } : {}),
    message: error.message || "Live session operation failed",
  });
};

const startSession = async (req, res) => {
  try {
    const { sessionId, batchId } = resolveParams(req);
    const data = await liveSessionService.startLiveSession({ sessionId, batchId, req });
    return res.status(200).json({
      success: true,
      message: "Live session started successfully",
      data,
    });
  } catch (error) {
    return handleLiveSessionError(res, error, "startSession");
  }
};

const endSession = async (req, res) => {
  try {
    const { sessionId, batchId } = resolveParams(req);
    const data = await liveSessionService.endLiveSession({ sessionId, batchId, req });
    return res.status(200).json({
      success: true,
      message: "Live session ended successfully",
      data,
    });
  } catch (error) {
    return handleLiveSessionError(res, error, "endSession");
  }
};

const requestToken = async (req, res) => {
  try {
    const { sessionId, batchId } = resolveParams(req);
    const data = await liveSessionService.requestParticipantToken({ sessionId, batchId, req });
    return res.status(200).json({
      success: true,
      message: "LiveKit connection credentials issued",
      data,
    });
  } catch (error) {
    return handleLiveSessionError(res, error, "requestToken");
  }
};

const getMetadata = async (req, res) => {
  try {
    const { sessionId, batchId } = resolveParams(req);
    const data = await liveSessionService.getLiveSessionMetadata({ sessionId, batchId, req });
    return res.status(200).json({
      success: true,
      message: "Live session metadata retrieved",
      data,
    });
  } catch (error) {
    return handleLiveSessionError(res, error, "getMetadata");
  }
};

const getInstructorLiveSessions = async (req, res) => {
  try {
    const isAdminWithoutProxy =
      req.user?.role === "ADMIN" &&
      !req.query.instructor_id &&
      !req.headers["x-instructor-id"];

    let instructorId = req.user.id;
    if (req.user?.role === "ADMIN") {
      const overrideId = req.query.instructor_id || req.headers["x-instructor-id"];
      if (overrideId) {
        const parsed = parseInt(overrideId, 10);
        if (!isNaN(parsed) && parsed > 0) instructorId = parsed;
      }
    }

    const data = await liveSessionService.listInstructorLiveSessions({
      instructorId,
      role: isAdminWithoutProxy ? "ADMIN" : "INSTRUCTOR",
      status: req.query.status || null,
      batchId: req.query.batch_id || null,
    });

    return res.status(200).json({
      success: true,
      data,
      count: data.length,
    });
  } catch (error) {
    return handleLiveSessionError(res, error, "getInstructorLiveSessions");
  }
};

const getStudentLiveSessions = async (req, res) => {
  try {
    let studentId = req.user.id;
    if (req.user?.role === "ADMIN") {
      const overrideId = req.query.student_id || req.headers["x-student-id"];
      if (overrideId) {
        const parsed = parseInt(overrideId, 10);
        if (!isNaN(parsed) && parsed > 0) studentId = parsed;
      }
    }

    const data = await liveSessionService.listStudentLiveSessions({
      studentId,
      status: req.query.status || null,
    });

    return res.status(200).json({
      success: true,
      data,
      count: data.length,
    });
  } catch (error) {
    return handleLiveSessionError(res, error, "getStudentLiveSessions");
  }
};

module.exports = {
  startSession,
  endSession,
  requestToken,
  getMetadata,
  getInstructorLiveSessions,
  getStudentLiveSessions,
};
