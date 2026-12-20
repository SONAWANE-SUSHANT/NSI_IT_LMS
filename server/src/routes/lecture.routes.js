const express = require("express");

const router = express.Router();

const lectureController = require("../controllers/lecture.controller");
const liveSessionController = require("../controllers/liveSession.controller");
const recordingController = require("../controllers/recording.controller");
const authenticate = require("../middleware/auth.middleware");
const authorizeRoles = require("../middleware/role.middleware");
const { validateSessionIdParam } = require("../validators/liveSession.validator");

const {
  validateCreateLecture,
  validateUpdateLecture,
  validateLectureId,
  validateModuleId,
  validateLectureStatus,
  validateLectureOrder,
} = require("../validators/lecture.validator");

const auth = [authenticate, authorizeRoles("ADMIN", "INSTRUCTOR")];

/*
 * Create lecture
 */
router.post(
  "/modules/:moduleId/lectures",
  auth,
  validateModuleId,
  validateCreateLecture,
  lectureController.createLecture
);

/*
 * Get all lectures of a module
 */
router.get(
  "/modules/:moduleId/lectures",
  auth,
  validateModuleId,
  lectureController.getLecturesByModule
);

/*
 * Get single lecture
 */
router.get(
  "/lectures/:lectureId",
  auth,
  validateLectureId,
  lectureController.getLectureById
);

/*
 * Update lecture
 */
router.put(
  "/lectures/:lectureId",
  auth,
  validateLectureId,
  validateUpdateLecture,
  lectureController.updateLecture
);

/*
 * Update lecture status
 */
router.patch(
  "/lectures/:lectureId/status",
  auth,
  validateLectureId,
  validateLectureStatus,
  lectureController.updateLectureStatus
);

/*
 * Update lecture order
 */
router.patch(
  "/lectures/:lectureId/order",
  auth,
  validateLectureId,
  validateLectureOrder,
  lectureController.updateLectureOrder
);

/*
 * Archive lecture
 */
router.delete(
  "/lectures/:lectureId",
  auth,
  validateLectureId,
  lectureController.deleteLecture
);

/*
 * LiveKit live session lifecycle & credentials (admin / assigned instructor)
 */
router.get(
  "/lectures/:lectureId/live",
  auth,
  validateSessionIdParam,
  liveSessionController.getMetadata
);
router.post(
  "/lectures/:lectureId/live/start",
  auth,
  validateSessionIdParam,
  liveSessionController.startSession
);
router.post(
  "/lectures/:lectureId/live/end",
  auth,
  validateSessionIdParam,
  liveSessionController.endSession
);
router.post(
  "/lectures/:lectureId/live/token",
  auth,
  validateSessionIdParam,
  liveSessionController.requestToken
);
router.post(
  "/lectures/:lectureId/live/recording/start",
  auth,
  validateSessionIdParam,
  recordingController.startRecording
);
router.post(
  "/lectures/:lectureId/live/recording/stop",
  auth,
  validateSessionIdParam,
  recordingController.stopRecording
);
router.post(
  "/lectures/:lectureId/live/recording/retry",
  auth,
  validateSessionIdParam,
  recordingController.retryUpload
);

module.exports = router;