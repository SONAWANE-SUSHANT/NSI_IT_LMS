const sequelize = require("../config/database");
const { getLiveKitConfig } = require("../config/livekit");
const livekitService = require("./livekit.service");
const recordingService = require("./recording.service");
const {
  createHttpError,
  assertNotProxyViewing,
  loadAuthenticatedUser,
  evaluateJoinWindow,
  authorizeInstructorOrAdminSession,
  authorizeStudentSession,
} = require("./liveSessionAuth.service");
const {
  Course,
  CourseBatch,
  CourseInstructor,
  CourseModule,
  CourseStudent,
  Lecture,
  User,
} = require("../models");

/**
 * Computes non-secret join eligibility hint for a session without minting tokens.
 */
const computeJoinEligibility = (session, { isStudent = true } = {}) => {
  const config = getLiveKitConfig({ requireConfigured: false });
  if (session.session_type !== "LIVE") {
    return { canJoin: false, joinReason: "INVALID_SESSION_TYPE", joinMessage: "Session is not a live class" };
  }
  if (session.status === "CANCELLED") {
    return { canJoin: false, joinReason: "SESSION_CANCELLED", joinMessage: "This live session has been cancelled" };
  }
  if (session.status === "COMPLETED") {
    return { canJoin: false, joinReason: "SESSION_COMPLETED", joinMessage: "This live session has already ended" };
  }
  if (session.status !== "LIVE") {
    return { canJoin: false, joinReason: "SESSION_NOT_LIVE", joinMessage: "This live session has not started yet" };
  }
  if (isStudent) {
    const windowCheck = evaluateJoinWindow(session, config);
    if (!windowCheck.allowed) {
      return {
        canJoin: false,
        joinReason: windowCheck.code,
        joinMessage: windowCheck.message,
        earliestJoinAt: windowCheck.earliestJoinAt,
        latestJoinAt: windowCheck.latestJoinAt,
      };
    }
  }
  return {
    canJoin: true,
    joinReason: null,
    joinMessage: null,
  };
};

/**
 * Starts a scheduled/published LIVE session, idempotently creates its LiveKit room,
 * and transitions status to LIVE inside an atomic transaction.
 */
const startLiveSession = async ({ sessionId, batchId = null, req }) => {
  assertNotProxyViewing(req);
  getLiveKitConfig({ requireConfigured: true });

  const actor = await loadAuthenticatedUser(req.user);

  const result = await sequelize.transaction(async (t) => {
    const session = await authorizeInstructorOrAdminSession({
      sessionId,
      batchId,
      user: actor,
      transaction: t,
      lock: true,
    });

    if (session.status === "LIVE") {
      throw createHttpError(
        "Live session is already in progress",
        409,
        "SESSION_ALREADY_LIVE"
      );
    }

    if (!["SCHEDULED", "PUBLISHED"].includes(session.status)) {
      throw createHttpError(
        `Session with status ${session.status} cannot be started`,
        409,
        "INVALID_SESSION_TRANSITION"
      );
    }

    const previousStatus = session.status;
    const roomName =
      session.livekit_room_name ||
      livekitService.buildDeterministicRoomName({
        sessionId: session.id,
        batchId: session.batch_id,
      });

    // Initialize room on LiveKit before committing LIVE status so failures don't leave inconsistent DB state
    const room = await livekitService.ensureRoom(roomName, {
      metadata: {
        sessionId: session.id,
        batchId: session.batch_id,
        courseId: session.module?.course_id || session.batch?.course_id || null,
      },
    });

    session.livekit_room_name = roomName;
    session.status = "LIVE";
    if (!session.live_started_at) {
      session.live_started_at = new Date();
    }
    session.updated_by = actor.id;
    await session.save({ transaction: t });

    console.info(
      `[LiveSessionService] Transitioned session=${session.id} batch=${session.batch_id} ${previousStatus}->LIVE room=${roomName} actor=${actor.id}`
    );

    return { session, room };
  });

  const config = getLiveKitConfig({ requireConfigured: true });

  // Automatically start 720p MP4 Egress recording when a live lecture begins
  let recording = null;
  if (config.autoRecordOnStart) {
    try {
      const recRes = await recordingService.startSessionRecording({
        sessionId: result.session.id,
        batchId: result.session.batch_id,
        req,
        triggeredAutomatically: true,
      });
      recording = recRes.recording;
    } catch (recErr) {
      console.warn(
        `[LiveSessionService] Auto-recording failed to start for session=${result.session.id}: ${recErr.message}`
      );
      await Lecture.update(
        {
          recording_status: "FAILED",
          recording_error: recErr.message || "Failed to start LiveKit Egress recording",
        },
        { where: { id: result.session.id } }
      ).catch(() => {});
      recording = {
        sessionId: result.session.id,
        status: "FAILED",
        error: recErr.message || "Failed to start LiveKit Egress recording",
      };
    }
  }

  return {
    session: {
      id: result.session.id,
      title: result.session.title,
      batch_id: result.session.batch_id,
      module_id: result.session.module_id,
      status: result.session.status,
      session_type: result.session.session_type,
      scheduled_at: result.session.scheduled_at,
      duration_minutes: result.session.duration_minutes,
      livekit_room_name: result.session.livekit_room_name,
      live_started_at: result.session.live_started_at,
      recording_status: recording?.status || result.session.recording_status,
      egress_id: recording?.egressId || result.session.egress_id || null,
    },
    room: {
      name: result.session.livekit_room_name,
      sid: result.room?.sid || null,
      url: config.clientUrl,
    },
    ...(recording ? { recording } : {}),
  };
};

/**
 * Ends an active LIVE session, marks it COMPLETED in DB, and cleans up the LiveKit room.
 * LiveKit room cleanup failures are logged without corrupting the COMPLETED LMS state.
 */
const endLiveSession = async ({ sessionId, batchId = null, req }) => {
  assertNotProxyViewing(req);
  const actor = await loadAuthenticatedUser(req.user);

  const session = await sequelize.transaction(async (t) => {
    const locked = await authorizeInstructorOrAdminSession({
      sessionId,
      batchId,
      user: actor,
      transaction: t,
      lock: true,
    });

    if (locked.status !== "LIVE") {
      throw createHttpError(
        `Only an active LIVE session can be ended (current status: ${locked.status})`,
        409,
        "INVALID_SESSION_TRANSITION"
      );
    }

    locked.status = "COMPLETED";
    locked.live_ended_at = new Date();
    locked.updated_by = actor.id;
    await locked.save({ transaction: t });

    console.info(
      `[LiveSessionService] Transitioned session=${locked.id} batch=${locked.batch_id} LIVE->COMPLETED actor=${actor.id}`
    );

    return locked;
  });

  let roomCleanup = { attempted: false, closed: false };

  await recordingService.stopActiveEgressIfNeeded(session);

  if (session.livekit_room_name) {
    const config = getLiveKitConfig({ requireConfigured: false });
    if (config.isConfigured) {
      try {
        roomCleanup = await livekitService.closeRoom(session.livekit_room_name);
      } catch (cleanupErr) {
        console.error(
          `[LiveSessionService] Room cleanup failed after ending session=${session.id} room=${session.livekit_room_name}: ${cleanupErr.message}`
        );
        roomCleanup = {
          attempted: true,
          closed: false,
          warning: "Session marked completed, but media room cleanup encountered an error",
        };
      }
    } else {
      roomCleanup = {
        attempted: false,
        closed: false,
        warning: "LiveKit is not configured; skipped media room cleanup",
      };
    }
  }

  return {
    session: {
      id: session.id,
      title: session.title,
      batch_id: session.batch_id,
      status: session.status,
      live_started_at: session.live_started_at,
      live_ended_at: session.live_ended_at,
      livekit_room_name: session.livekit_room_name,
      egress_id: session.egress_id || null,
      recording_status: session.recording_status || "NOT_AVAILABLE",
      recording_provider: session.recording_provider || null,
      recording_url: session.recording_url || null,
      recording_started_at: session.recording_started_at || null,
      recording_ended_at: session.recording_ended_at || null,
      recording_error: session.recording_error || null,
      canRetryRecording:
        session.recording_status === "FAILED" && Boolean(session.recording_file_path),
    },
    roomCleanup,
  };
};

/**
 * Issues short-lived LiveKit connection credentials for an authorized participant
 * (STUDENT, assigned INSTRUCTOR, or ADMIN).
 */
const requestParticipantToken = async ({ sessionId, batchId = null, req }) => {
  assertNotProxyViewing(req);
  getLiveKitConfig({ requireConfigured: true });

  const actor = await loadAuthenticatedUser(req.user);
  let session;
  let participantRole;

  if (actor.role === "STUDENT") {
    session = await authorizeStudentSession({
      sessionId,
      user: actor,
      requireJoinableState: true,
    });
    participantRole = "STUDENT";
  } else {
    session = await authorizeInstructorOrAdminSession({
      sessionId,
      batchId,
      user: actor,
    });

    if (session.status === "CANCELLED") {
      throw createHttpError(
        "This live session has been cancelled",
        409,
        "SESSION_CANCELLED"
      );
    }
    if (session.status === "COMPLETED") {
      throw createHttpError(
        "This live session has already ended",
        409,
        "SESSION_COMPLETED"
      );
    }
    if (session.status !== "LIVE") {
      throw createHttpError(
        "Start the live session before requesting join credentials",
        409,
        "SESSION_NOT_LIVE"
      );
    }

    participantRole = actor.role === "ADMIN" ? "ADMIN" : "INSTRUCTOR";
  }

  // Ensure deterministic room name exists and room is present on LiveKit (safe for reconnects)
  let roomName = session.livekit_room_name;
  if (!roomName) {
    roomName = livekitService.buildDeterministicRoomName({
      sessionId: session.id,
      batchId: session.batch_id,
    });
    await Lecture.update(
      { livekit_room_name: roomName },
      { where: { id: session.id, livekit_room_name: null } }
    );
    await session.reload();
    roomName = session.livekit_room_name || roomName;
  }

  await livekitService.ensureRoom(roomName, {
    metadata: {
      sessionId: session.id,
      batchId: session.batch_id,
      courseId: session.module?.course_id || session.batch?.course_id || null,
    },
  });

  const credentials = await livekitService.createParticipantToken({
    roomName,
    user: actor,
    participantRole,
  });

  return {
    ...credentials,
    session: {
      id: session.id,
      title: session.title,
      batch_id: session.batch_id,
      batch_name: session.batch?.name || null,
      batch_code: session.batch?.batch_code || null,
      module_id: session.module_id,
      module_name: session.module?.name || null,
      status: session.status,
      scheduled_at: session.scheduled_at,
      duration_minutes: session.duration_minutes,
      live_started_at: session.live_started_at,
      recording_status: session.recording_status,
      egress_id: session.egress_id || null,
    },
  };
};

/**
 * Returns connection status and non-secret room metadata for an authorized participant.
 */
const getLiveSessionMetadata = async ({ sessionId, batchId = null, req }) => {
  assertNotProxyViewing(req);
  const actor = await loadAuthenticatedUser(req.user);

  let session;
  if (actor.role === "STUDENT") {
    session = await authorizeStudentSession({
      sessionId,
      user: actor,
      requireJoinableState: false,
    });
  } else {
    session = await authorizeInstructorOrAdminSession({
      sessionId,
      batchId,
      user: actor,
    });
  }

  const config = getLiveKitConfig({ requireConfigured: false });
  let activeRoom = null;

  if (config.isConfigured && session.livekit_room_name && session.status === "LIVE") {
    try {
      activeRoom = await livekitService.getRoom(session.livekit_room_name);
    } catch {
      // Non-fatal: return LMS metadata even if media server probe fails
      activeRoom = null;
    }
  }

  const eligibility = computeJoinEligibility(session, { isStudent: actor.role === "STUDENT" });

  return {
    session: {
      id: session.id,
      title: session.title,
      description: session.description,
      batch_id: session.batch_id,
      batch_name: session.batch?.name || null,
      batch_code: session.batch?.batch_code || null,
      module_id: session.module_id,
      module_name: session.module?.name || null,
      course_id: session.module?.course?.id || session.batch?.course_id || null,
      course_name: session.module?.course?.name || null,
      course_code: session.module?.course?.code || null,
      instructor: session.instructor
        ? {
            id: session.instructor.id,
            first_name: session.instructor.first_name,
            last_name: session.instructor.last_name,
          }
        : null,
      session_type: session.session_type,
      status: session.status,
      scheduled_at: session.scheduled_at,
      duration_minutes: session.duration_minutes,
      live_started_at: session.live_started_at,
      live_ended_at: session.live_ended_at,
      livekit_room_name: session.livekit_room_name,
      egress_id: session.egress_id || null,
      recording_status: session.recording_status || "NOT_AVAILABLE",
      recording_provider: session.recording_provider || null,
      recording_url: session.recording_url || null,
      recording_started_at: session.recording_started_at || null,
      recording_ended_at: session.recording_ended_at || null,
      recording_error: session.recording_error || null,
      canRetryRecording:
        session.recording_status === "FAILED" && Boolean(session.recording_file_path),
    },
    livekit: {
      configured: config.isConfigured,
      url: config.clientUrl,
      roomName: session.livekit_room_name,
      roomActive: Boolean(activeRoom),
      numParticipants: activeRoom?.numParticipants ?? 0,
    },
    canJoin: eligibility.canJoin,
    joinReason: eligibility.joinReason,
    joinMessage: eligibility.joinMessage,
    canStart:
      (actor.role === "INSTRUCTOR" || actor.role === "ADMIN") &&
      ["SCHEDULED", "PUBLISHED"].includes(session.status),
    canEnd:
      (actor.role === "INSTRUCTOR" || actor.role === "ADMIN") &&
      session.status === "LIVE",
  };
};

/**
 * Lists batch-scoped LIVE sessions for an authenticated instructor (or admin).
 */
const listInstructorLiveSessions = async ({ instructorId, role, status = null, batchId = null }) => {
  const { Op } = require("sequelize");
  let allowedBatchIds = null;

  if (role !== "ADMIN") {
    const assignments = await CourseInstructor.findAll({
      where: { instructor_id: instructorId, status: "ACTIVE" },
      attributes: ["batch_id"],
    });
    allowedBatchIds = [...new Set(assignments.map((a) => a.batch_id).filter(Boolean))];
    if (!allowedBatchIds.length) return [];
  }

  const where = {
    session_type: "LIVE",
  };

  if (batchId) {
    const numBatchId = Number(batchId);
    if (allowedBatchIds && !allowedBatchIds.includes(numBatchId)) {
      throw createHttpError(
        "You are not authorized to access sessions for this batch",
        403,
        "FORBIDDEN_BATCH_SESSION"
      );
    }
    where.batch_id = numBatchId;
  } else if (allowedBatchIds) {
    where.batch_id = { [Op.in]: allowedBatchIds };
  } else {
    where.batch_id = { [Op.ne]: null };
  }

  if (status && status !== "ALL") {
    where.status = status;
  }

  const sessions = await Lecture.findAll({
    where,
    include: [
      {
        model: CourseBatch,
        as: "batch",
        attributes: ["id", "name", "batch_code", "course_id", "status"],
        required: true,
      },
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
        model: User,
        as: "instructor",
        attributes: ["id", "first_name", "last_name"],
      },
    ],
    order: [
      ["scheduled_at", "ASC"],
      ["created_at", "DESC"],
    ],
  });

  return sessions.map((s) => {
    const json = s.toJSON();
    const canRetryRecording =
      json.recording_status === "FAILED" && Boolean(json.recording_file_path);
    delete json.recording_file_path;
    return {
      ...json,
      course: s.module?.course || null,
      module_name: s.module?.name || "Module",
      batch_name: s.batch?.name || "Batch",
      batch_code: s.batch?.batch_code || "",
      canStart: ["SCHEDULED", "PUBLISHED"].includes(s.status),
      canEnd: s.status === "LIVE",
      canEdit: ["DRAFT", "SCHEDULED", "PUBLISHED"].includes(s.status),
      canCancel: ["DRAFT", "SCHEDULED", "PUBLISHED"].includes(s.status),
      canRetryRecording,
    };
  });
};

/**
 * Lists batch-scoped LIVE sessions across a student's actively enrolled batches.
 */
const listStudentLiveSessions = async ({ studentId, status = null }) => {
  const { Op } = require("sequelize");
  const enrollments = await CourseStudent.findAll({
    where: { student_id: studentId, status: "ACTIVE" },
    attributes: ["batch_id"],
  });

  const batchIds = [...new Set(enrollments.map((e) => e.batch_id).filter(Boolean))];
  if (!batchIds.length) return [];

  const where = {
    batch_id: { [Op.in]: batchIds },
    session_type: "LIVE",
    status:
      status && status !== "ALL"
        ? status
        : { [Op.in]: ["SCHEDULED", "LIVE", "PUBLISHED", "COMPLETED", "CANCELLED"] },
  };

  const sessions = await Lecture.findAll({
    where,
    include: [
      {
        model: CourseBatch,
        as: "batch",
        attributes: ["id", "name", "batch_code", "course_id"],
        required: true,
      },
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
        model: User,
        as: "instructor",
        attributes: ["id", "first_name", "last_name"],
      },
    ],
    order: [
      ["scheduled_at", "ASC"],
      ["created_at", "DESC"],
    ],
  });

  return sessions.map((s) => {
    const eligibility = computeJoinEligibility(s, { isStudent: true });
    const json = s.toJSON();
    delete json.recording_file_path;
    delete json.recording_error;
    return {
      ...json,
      course: s.module?.course || null,
      course_name: s.module?.course?.name || null,
      course_code: s.module?.course?.code || null,
      module_name: s.module?.name || "Module",
      batch_name: s.batch?.name || "Batch",
      batch_code: s.batch?.batch_code || "",
      canJoin: eligibility.canJoin,
      joinReason: eligibility.joinReason,
      joinMessage: eligibility.joinMessage,
    };
  });
};

module.exports = {
  startLiveSession,
  endLiveSession,
  requestParticipantToken,
  getLiveSessionMetadata,
  listInstructorLiveSessions,
  listStudentLiveSessions,
  computeJoinEligibility,
  authorizeInstructorOrAdminSession,
  authorizeStudentSession,
};
