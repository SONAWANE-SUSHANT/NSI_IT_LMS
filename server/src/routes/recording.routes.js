const express = require("express");
const authenticate = require("../middleware/auth.middleware");
const authorizeRoles = require("../middleware/role.middleware");
const recordingController = require("../controllers/recording.controller");
const { validateSessionIdParam } = require("../validators/liveSession.validator");

const router = express.Router();

// Authorized playback URL resolver (JWT + batch enrollment/instructor verified)
router.get(
  "/sessions/:sessionId/playback",
  authenticate,
  authorizeRoles("STUDENT", "INSTRUCTOR", "ADMIN"),
  validateSessionIdParam,
  recordingController.getPlayback
);

// Short-lived HMAC-signed stream proxy for HTML5 <video> playback (never unrestricted)
router.get(
  "/sessions/:sessionId/stream.mp4",
  validateSessionIdParam,
  recordingController.streamRecording
);

module.exports = router;
