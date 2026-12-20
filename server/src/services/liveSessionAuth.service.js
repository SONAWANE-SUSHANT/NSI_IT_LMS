const { getLiveKitConfig } = require("../config/livekit");
const {
  Course,
  CourseBatch,
  CourseInstructor,
  CourseModule,
  CourseStudent,
  Lecture,
  User,
} = require("../models");

const createHttpError = (message, status, code) => {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
};

/**
 * Prevents live classroom actions from running inside Admin impersonation/proxy headers.
 */
const assertNotProxyViewing = (req) => {
  if (
    req?.headers?.["x-instructor-id"] ||
    req?.headers?.["x-student-id"] ||
    req?.query?.instructor_id ||
    req?.query?.student_id
  ) {
    throw createHttpError(
      "Live classroom actions are not permitted while proxying another user's portal",
      403,
      "PROXY_MODE_FORBIDDEN"
    );
  }
};

/**
 * Loads authenticated user profile needed for token metadata safely from DB.
 */
const loadAuthenticatedUser = async (reqUser) => {
  const dbUser = await User.findByPk(reqUser.id, {
    attributes: ["id", "first_name", "last_name", "username", "status", "role_id"],
  });
  if (!dbUser || dbUser.status !== "ACTIVE") {
    throw createHttpError("User account is not active", 401, "ACCOUNT_INACTIVE");
  }
  return {
    id: dbUser.id,
    first_name: dbUser.first_name,
    last_name: dbUser.last_name,
    username: dbUser.username,
    role: reqUser.role,
  };
};

/**
 * Evaluates whether current time falls inside the configured join window.
 */
const evaluateJoinWindow = (session, configOverride = null) => {
  if (!session?.scheduled_at) {
    return { allowed: true, code: null, message: null };
  }
  const config = configOverride || getLiveKitConfig({ requireConfigured: false });
  const nowMs = Date.now();
  const scheduledMs = new Date(session.scheduled_at).getTime();
  const durationMs = (Number(session.duration_minutes) || 60) * 60 * 1000;
  const earliestMs = scheduledMs - config.joinEarlyMinutes * 60 * 1000;
  const latestMs = scheduledMs + durationMs + config.joinGraceMinutes * 60 * 1000;

  if (nowMs < earliestMs) {
    return {
      allowed: false,
      code: "JOIN_WINDOW_NOT_OPEN",
      message: "The joining window for this live session has not opened yet",
      earliestJoinAt: new Date(earliestMs).toISOString(),
      latestJoinAt: new Date(latestMs).toISOString(),
    };
  }

  if (nowMs > latestMs) {
    return {
      allowed: false,
      code: "JOIN_WINDOW_EXPIRED",
      message: "The joining window for this live session has expired",
      earliestJoinAt: new Date(earliestMs).toISOString(),
      latestJoinAt: new Date(latestMs).toISOString(),
    };
  }

  return {
    allowed: true,
    code: null,
    message: null,
    earliestJoinAt: new Date(earliestMs).toISOString(),
    latestJoinAt: new Date(latestMs).toISOString(),
  };
};

/**
 * Authorizes an INSTRUCTOR or ADMIN to manage or join a batch-scoped session.
 * Checks batch assignment BEFORE exposing session details to avoid cross-batch probing.
 */
const authorizeInstructorOrAdminSession = async ({
  sessionId,
  batchId = null,
  user,
  transaction = null,
  lock = false,
  allowedSessionTypes = ["LIVE"],
}) => {
  const numericSessionId = Number(sessionId);
  const numericBatchId = batchId !== null && batchId !== undefined ? Number(batchId) : null;

  if (user.role === "INSTRUCTOR" && numericBatchId) {
    const preAssignment = await CourseInstructor.findOne({
      where: {
        batch_id: numericBatchId,
        instructor_id: user.id,
        status: "ACTIVE",
      },
      transaction,
    });
    if (!preAssignment) {
      throw createHttpError(
        "You are not authorized to access this live session",
        403,
        "FORBIDDEN_BATCH_SESSION"
      );
    }
  }

  const session = await Lecture.findByPk(numericSessionId, {
    include: [
      {
        model: CourseModule,
        as: "module",
        attributes: ["id", "name", "course_id"],
        include: [
          {
            model: Course,
            as: "course",
            attributes: ["id", "code", "name"],
          },
        ],
      },
      {
        model: CourseBatch,
        as: "batch",
        attributes: ["id", "name", "batch_code", "course_id", "status"],
      },
      {
        model: User,
        as: "instructor",
        attributes: ["id", "first_name", "last_name"],
      },
    ],
    transaction,
    ...(lock && transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });

  if (!session) {
    throw createHttpError("Session not found", 404, "SESSION_NOT_FOUND");
  }

  if (numericBatchId && Number(session.batch_id) !== numericBatchId) {
    throw createHttpError(
      "You are not authorized to access this live session",
      403,
      "FORBIDDEN_BATCH_SESSION"
    );
  }

  if (user.role === "INSTRUCTOR") {
    if (!session.batch_id) {
      throw createHttpError(
        "You are not authorized to access this live session",
        403,
        "FORBIDDEN_BATCH_SESSION"
      );
    }

    const assignment = await CourseInstructor.findOne({
      where: {
        batch_id: session.batch_id,
        instructor_id: user.id,
        status: "ACTIVE",
      },
      transaction,
    });

    if (!assignment) {
      throw createHttpError(
        "You are not authorized to access this live session",
        403,
        "FORBIDDEN_BATCH_SESSION"
      );
    }
  }

  if (!allowedSessionTypes.includes(session.session_type)) {
    throw createHttpError(
      "LiveKit rooms are only available for LIVE sessions",
      409,
      "INVALID_SESSION_TYPE"
    );
  }

  if (session.session_type === "LIVE" && !session.batch_id) {
    throw createHttpError(
      "Session must be associated with a batch to use LiveKit classrooms",
      409,
      "MISSING_SESSION_BATCH"
    );
  }

  return session;
};

/**
 * Authorizes an actively enrolled STUDENT for a batch-scoped session.
 * For LIVE sessions, strictly enforces batch enrollment (never authorizes by course ID alone).
 */
const authorizeStudentSession = async ({
  sessionId,
  user,
  requireJoinableState = true,
  allowedSessionTypes = ["LIVE"],
}) => {
  const numericSessionId = Number(sessionId);

  const session = await Lecture.findByPk(numericSessionId, {
    include: [
      {
        model: CourseModule,
        as: "module",
        attributes: ["id", "name", "course_id"],
        include: [
          {
            model: Course,
            as: "course",
            attributes: ["id", "code", "name"],
          },
        ],
      },
      {
        model: CourseBatch,
        as: "batch",
        attributes: ["id", "name", "batch_code", "course_id", "status"],
      },
      {
        model: User,
        as: "instructor",
        attributes: ["id", "first_name", "last_name"],
      },
    ],
  });

  if (!session) {
    throw createHttpError("Session not found", 404, "SESSION_NOT_FOUND");
  }

  if (!session.batch_id && session.session_type === "LIVE") {
    throw createHttpError(
      "You are not authorized to access this live session",
      403,
      "FORBIDDEN_BATCH_SESSION"
    );
  }

  if (session.batch_id) {
    const enrollment = await CourseStudent.findOne({
      where: {
        batch_id: session.batch_id,
        student_id: user.id,
        status: "ACTIVE",
      },
    });

    if (!enrollment) {
      throw createHttpError(
        "You are not authorized to access this live session",
        403,
        "FORBIDDEN_BATCH_SESSION"
      );
    }
  } else {
    // Legacy batch-less RECORDED session: require active enrollment in a batch of that course
    const courseId = session.module?.course_id;
    const courseBatches = courseId
      ? await CourseBatch.findAll({ where: { course_id: courseId }, attributes: ["id"] })
      : [];
    const batchIds = courseBatches.map((b) => b.id);
    const enrollment = batchIds.length
      ? await CourseStudent.findOne({
          where: {
            batch_id: batchIds,
            student_id: user.id,
            status: "ACTIVE",
          },
        })
      : null;

    if (!enrollment) {
      throw createHttpError(
        "You are not authorized to access this lecture",
        403,
        "FORBIDDEN_BATCH_SESSION"
      );
    }
  }

  if (!allowedSessionTypes.includes(session.session_type)) {
    throw createHttpError(
      "This session is not a live interactive classroom",
      409,
      "INVALID_SESSION_TYPE"
    );
  }

  if (requireJoinableState) {
    if (session.status === "CANCELLED") {
      throw createHttpError("This live session has been cancelled", 409, "SESSION_CANCELLED");
    }
    if (session.status === "COMPLETED") {
      throw createHttpError("This live session has already ended", 409, "SESSION_COMPLETED");
    }
    if (session.status !== "LIVE") {
      throw createHttpError(
        "This live session has not started yet",
        409,
        "SESSION_NOT_LIVE"
      );
    }

    const windowCheck = evaluateJoinWindow(session);
    if (!windowCheck.allowed) {
      throw createHttpError(windowCheck.message, 403, windowCheck.code);
    }
  }

  return session;
};

module.exports = {
  createHttpError,
  assertNotProxyViewing,
  loadAuthenticatedUser,
  evaluateJoinWindow,
  authorizeInstructorOrAdminSession,
  authorizeStudentSession,
};
