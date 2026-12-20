const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Op } = require("sequelize");
const sequelize = require("../config/database");
const { getLiveKitConfig } = require("../config/livekit");
const livekitService = require("./livekit.service");
const googleDriveService = require("./googleDrive.service");
const {
  createHttpError,
  assertNotProxyViewing,
  loadAuthenticatedUser,
  authorizeInstructorOrAdminSession,
  authorizeStudentSession,
} = require("./liveSessionAuth.service");
const { Course, CourseBatch, CourseModule, Lecture } = require("../models");

let egressClientFactoryOverride = null;
let webhookReceiverFactoryOverride = null;
const inFlightUploads = new Map();

/**
 * Allows automated integration tests to inject a mock EgressClient factory.
 */
const setEgressClientFactory = (factory) => {
  egressClientFactoryOverride = factory || null;
};

/**
 * Allows automated integration tests to inject a mock WebhookReceiver factory.
 */
const setWebhookReceiverFactory = (factory) => {
  webhookReceiverFactoryOverride = factory || null;
};

const getEgressClient = async (config) => {
  if (egressClientFactoryOverride) {
    return egressClientFactoryOverride(config);
  }
  const { EgressClient } = await livekitService.loadLiveKitSdk();
  return new EgressClient(config.serverUrl, config.apiKey, config.apiSecret);
};

const getWebhookReceiver = async (config) => {
  if (webhookReceiverFactoryOverride) {
    return webhookReceiverFactoryOverride(config);
  }
  const { WebhookReceiver } = await livekitService.loadLiveKitSdk();
  return new WebhookReceiver(config.apiKey, config.apiSecret);
};

const isActiveEgressStatus = (status) => {
  // EgressStatus enum: 0=EGRESS_STARTING, 1=EGRESS_ACTIVE, 2=EGRESS_ENDING
  if (typeof status === "number") {
    return status === 0 || status === 1 || status === 2;
  }
  const norm = String(status || "").toUpperCase();
  return ["EGRESS_STARTING", "EGRESS_ACTIVE", "EGRESS_ENDING"].includes(norm);
};

const isFailedEgressInfo = (egressInfo) => {
  if (!egressInfo) return true;
  if (egressInfo.error && String(egressInfo.error).trim() !== "") return true;
  const s = egressInfo.status;
  if (typeof s === "number") {
    // 4=EGRESS_FAILED, 5=EGRESS_ABORTED, 6=EGRESS_LIMIT_REACHED
    return s >= 4;
  }
  const norm = String(s || "").toUpperCase();
  return ["EGRESS_FAILED", "EGRESS_ABORTED", "EGRESS_LIMIT_REACHED"].includes(norm);
};

const sanitizeFilenameSlug = (raw, fallback) => {
  const cleaned = String(raw || fallback || "lecture")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return cleaned || fallback || "lecture";
};

/**
 * Computes consistent container output path and host temporary file path for a session recording.
 */
const buildRecordingFilePaths = (session, config) => {
  const slug = sanitizeFilenameSlug(session.title, `session-${session.id}`);
  const stamp = Date.now();
  const filename = `session-${session.id}-b${session.batch_id || 0}-${slug}-${stamp}.mp4`;
  return {
    filename,
    containerFilepath: `${config.egressContainerDir}/${filename}`,
    hostFilepath: path.resolve(config.recordingTmpDir, filename),
  };
};

/**
 * Resolves host filesystem path for a recording from EgressInfo or stored session.recording_file_path.
 */
const resolveHostRecordingPath = (egressInfo, session, config) => {
  const candidates = [];
  const fileResults = Array.isArray(egressInfo?.fileResults) ? egressInfo.fileResults : [];
  if (fileResults[0]?.filename) {
    candidates.push(fileResults[0].filename);
  }
  if (egressInfo?.file?.filename) {
    candidates.push(egressInfo.file.filename);
  }
  if (session?.recording_file_path) {
    candidates.push(session.recording_file_path);
  }

  for (const rawPath of candidates) {
    if (!rawPath) continue;
    if (path.isAbsolute(rawPath) && fs.existsSync(rawPath)) {
      return rawPath;
    }
    const base = path.basename(String(rawPath));
    const mapped = path.resolve(config.recordingTmpDir, base);
    if (fs.existsSync(mapped)) {
      return mapped;
    }
  }

  // Fallback: return mapped filename even before creation check so caller sees exact expected path
  if (candidates[0]) {
    return path.resolve(config.recordingTmpDir, path.basename(String(candidates[0])));
  }
  return session?.recording_file_path || null;
};

const formatRecordingState = (session) => ({
  sessionId: session.id,
  egressId: session.egress_id || null,
  status: session.recording_status || "NOT_AVAILABLE",
  provider: session.recording_provider || null,
  recordingUrl: session.recording_url || null,
  driveFileId: session.drive_file_id || null,
  driveFolderId: session.drive_folder_id || null,
  startedAt: session.recording_started_at || null,
  endedAt: session.recording_ended_at || null,
  error: session.recording_error || null,
  canRetry:
    session.recording_status === "FAILED" && Boolean(session.recording_file_path),
});

/**
 * Starts a 720p MP4 Room Composite Egress job for an active LIVE session.
 * Prevents duplicate Egress jobs via DB row locks and LiveKit active Egress checks.
 */
const startSessionRecording = async ({
  sessionId,
  batchId = null,
  req = null,
  triggeredAutomatically = false,
}) => {
  if (req) assertNotProxyViewing(req);
  const config = getLiveKitConfig({ requireConfigured: true });
  const actor = req?.user ? await loadAuthenticatedUser(req.user) : null;

  await fs.promises.mkdir(config.recordingTmpDir, { recursive: true });

  return sequelize.transaction(async (t) => {
    const session = actor
      ? await authorizeInstructorOrAdminSession({
          sessionId,
          batchId,
          user: actor,
          transaction: t,
          lock: true,
        })
      : await Lecture.findByPk(Number(sessionId), {
          transaction: t,
          lock: t.LOCK.UPDATE,
        });

    if (!session) {
      throw createHttpError("Session not found", 404, "SESSION_NOT_FOUND");
    }

    if (session.session_type !== "LIVE" || session.status !== "LIVE") {
      throw createHttpError(
        "Recording can only be started while the live session is in progress",
        409,
        "SESSION_NOT_LIVE"
      );
    }

    if (!session.livekit_room_name) {
      throw createHttpError(
        "LiveKit room is not initialized for this session",
        409,
        "ROOM_NOT_INITIALIZED"
      );
    }

    const egressClient = await getEgressClient(config);

    // Duplicate guard 1: existing DB egress_id in PROCESSING state
    if (session.egress_id && session.recording_status === "PROCESSING") {
      console.info(
        `[RecordingService] Reusing active recording egress=${session.egress_id} for session=${session.id}`
      );
      return {
        recording: formatRecordingState(session),
        duplicatePrevented: true,
      };
    }

    // Duplicate guard 2: query LiveKit for any active Egress on this room
    try {
      const existingEgresses = await egressClient.listEgress({
        roomName: session.livekit_room_name,
        active: true,
      });
      const activeJob = Array.isArray(existingEgresses)
        ? existingEgresses.find((job) => isActiveEgressStatus(job.status))
        : null;

      if (activeJob?.egressId) {
        session.egress_id = activeJob.egressId;
        session.recording_status = "PROCESSING";
        session.recording_error = null;
        if (!session.recording_started_at) {
          session.recording_started_at = new Date();
        }
        await session.save({ transaction: t });

        console.info(
          `[RecordingService] Prevented duplicate Egress; attached active egress=${activeJob.egressId} session=${session.id}`
        );
        return {
          recording: formatRecordingState(session),
          duplicatePrevented: true,
        };
      }
    } catch (listErr) {
      // Non-fatal if listEgress is temporarily unavailable; proceed with start
      console.warn(
        `[RecordingService] Could not pre-check active egress for room=${session.livekit_room_name}: ${listErr.message}`
      );
    }

    const { EncodedFileOutput, EncodedFileType, EncodingOptionsPreset } =
      await livekitService.loadLiveKitSdk();

    const { containerFilepath, hostFilepath } = buildRecordingFilePaths(session, config);

    const fileOutput = new EncodedFileOutput({
      fileType: EncodedFileType.MP4,
      filepath: containerFilepath,
      disableManifest: true,
    });

    const egressInfo = await egressClient.startRoomCompositeEgress(
      session.livekit_room_name,
      { file: fileOutput },
      {
        layout: config.egressLayout || "grid",
        encodingOptions: EncodingOptionsPreset.H264_720P_30,
      }
    );

    session.egress_id = egressInfo.egressId;
    session.recording_status = "PROCESSING";
    session.recording_started_at = new Date();
    session.recording_ended_at = null;
    session.recording_file_path = hostFilepath;
    session.recording_error = null;
    if (actor) {
      session.updated_by = actor.id;
    }
    await session.save({ transaction: t });

    console.info(
      `[RecordingService] Started Egress egress=${egressInfo.egressId} session=${session.id} room=${session.livekit_room_name} auto=${triggeredAutomatically}`
    );

    return {
      recording: formatRecordingState(session),
      duplicatePrevented: false,
    };
  });
};

/**
 * Stops an active recording Egress job cleanly without ending the live classroom itself.
 */
const stopSessionRecording = async ({ sessionId, batchId = null, req = null }) => {
  if (req) assertNotProxyViewing(req);
  const config = getLiveKitConfig({ requireConfigured: true });
  const actor = req?.user ? await loadAuthenticatedUser(req.user) : null;

  const session = actor
    ? await authorizeInstructorOrAdminSession({
        sessionId,
        batchId,
        user: actor,
      })
    : await Lecture.findByPk(Number(sessionId));

  if (!session) {
    throw createHttpError("Session not found", 404, "SESSION_NOT_FOUND");
  }

  if (!session.egress_id) {
    throw createHttpError("No recording job exists for this session", 409, "NO_ACTIVE_RECORDING");
  }

  const egressClient = await getEgressClient(config);

  try {
    await egressClient.stopEgress(session.egress_id);
    console.info(
      `[RecordingService] Stop requested for egress=${session.egress_id} session=${session.id}`
    );
  } catch (err) {
    const msg = String(err?.message || "").toLowerCase();
    // Treat already-completed/not-found egress cleanly so end-lecture isn't blocked
    if (!msg.includes("not found") && !msg.includes("cannot be stopped") && err?.status !== 404) {
      throw err;
    }
  }

  return {
    recording: formatRecordingState(session),
    stopRequested: true,
  };
};

/**
 * Safely attempts to stop an active Egress job when a lecture is ended.
 */
const stopActiveEgressIfNeeded = async (session) => {
  if (!session?.egress_id || session.recording_status !== "PROCESSING") {
    return { attempted: false };
  }
  const config = getLiveKitConfig({ requireConfigured: false });
  if (!config.isConfigured) {
    return { attempted: false };
  }
  try {
    const egressClient = await getEgressClient(config);
    await egressClient.stopEgress(session.egress_id);
    return { attempted: true, stopped: true };
  } catch (err) {
    const msg = String(err?.message || "").toLowerCase();
    if (msg.includes("not found") || msg.includes("cannot be stopped") || err?.status === 404) {
      return { attempted: true, stopped: true };
    }
    console.warn(
      `[RecordingService] Stop Egress warning on endSession session=${session.id}: ${err.message}`
    );
    return { attempted: true, stopped: false, warning: err.message };
  }
};

/**
 * Uploads a completed local MP4 recording to Google Drive (Course -> Batch folder)
 * using chunked resumable upload + retries, and deletes the temporary local file
 * ONLY after upload completion and DB persistence succeed.
 */
const uploadSessionRecordingToDrive = async (sessionId) => {
  const numericId = Number(sessionId);
  if (inFlightUploads.has(numericId)) {
    return inFlightUploads.get(numericId);
  }

  const task = (async () => {
    const config = getLiveKitConfig({ requireConfigured: false });

    const session = await Lecture.findByPk(numericId, {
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
          attributes: ["id", "name", "batch_code", "course_id"],
        },
      ],
    });

    if (!session) {
      throw createHttpError("Session not found for recording upload", 404, "SESSION_NOT_FOUND");
    }

    if (session.recording_status === "AVAILABLE" && session.drive_file_id) {
      return {
        session,
        alreadyUploaded: true,
        recording: formatRecordingState(session),
      };
    }

    const filePath = session.recording_file_path;
    if (!filePath || !fs.existsSync(filePath)) {
      const msg = "Temporary recording MP4 file was not found on disk";
      session.recording_status = "FAILED";
      session.recording_error = msg;
      await session.save();
      throw createHttpError(msg, 404, "RECORDING_FILE_MISSING");
    }

    session.recording_status = "PROCESSING";
    session.recording_error = null;
    await session.save();

    const maxRetries = Math.max(1, config.uploadMaxRetries || 3);
    let lastError = null;
    let resumableSessionUri = null;
    let uploadResult = null;
    let folders = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        if (!folders) {
          folders = await googleDriveService.ensureCourseAndBatchFolders({
            courseName: session.module?.course?.name || "Course",
            courseCode: session.module?.course?.code || "",
            batchName: session.batch?.name || "Batch",
            batchCode: session.batch?.batch_code || "",
          });
        }

        const safeTitle = sanitizeFilenameSlug(session.title, `lecture-${session.id}`);
        const uploadName = `${safeTitle}-session-${session.id}.mp4`;

        uploadResult = await googleDriveService.uploadVideoResumable({
          filePath,
          fileName: uploadName,
          folderId: folders.batchFolderId,
          sessionUri: resumableSessionUri,
          onSessionUri: (uri) => {
            resumableSessionUri = uri;
          },
        });
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        if (err.sessionUri) {
          resumableSessionUri = err.sessionUri;
        }
        console.warn(
          `[RecordingService] Google Drive upload attempt ${attempt}/${maxRetries} failed for session=${session.id}: ${err.message}`
        );
        if (attempt < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, 250 * Math.pow(2, attempt - 1)));
        }
      }
    }

    if (lastError || !uploadResult?.fileId) {
      session.recording_status = "FAILED";
      session.recording_error =
        lastError?.message || "Google Drive upload failed without confirmation";
      await session.save();
      throw lastError || new Error(session.recording_error);
    }

    // Confirm and persist Drive IDs & playback URL BEFORE cleaning up temp MP4 file
    session.drive_file_id = uploadResult.fileId;
    session.drive_folder_id = folders.batchFolderId;
    session.recording_provider = "GOOGLE_DRIVE";
    session.recording_url = `/api/recordings/sessions/${session.id}/stream.mp4`;
    session.recording_status = "AVAILABLE";
    session.recording_error = null;
    session.recording_file_path = null;
    await session.save();

    // Safe cleanup of temporary MP4 file ONLY after confirmed Drive upload & DB commit
    try {
      await fs.promises.unlink(filePath);
      console.info(
        `[RecordingService] Uploaded Drive file=${uploadResult.fileId} & cleaned temp file for session=${session.id}`
      );
    } catch (unlinkErr) {
      if (unlinkErr.code !== "ENOENT") {
        console.warn(
          `[RecordingService] Failed to remove temp recording ${filePath}: ${unlinkErr.message}`
        );
      }
    }

    return {
      session,
      alreadyUploaded: false,
      recording: formatRecordingState(session),
    };
  })().finally(() => {
    inFlightUploads.delete(numericId);
  });

  inFlightUploads.set(numericId, task);
  return task;
};

/**
 * Verifies LiveKit webhook signature via WebhookReceiver and processes egress events.
 */
const handleLiveKitWebhook = async ({ rawBody, authHeader }) => {
  const config = getLiveKitConfig({ requireConfigured: true });
  const receiver = await getWebhookReceiver(config);

  const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody || "");
  if (!bodyString.trim()) {
    throw createHttpError("Empty webhook payload", 400, "INVALID_WEBHOOK_BODY");
  }

  let event;
  try {
    event = await receiver.receive(bodyString, authHeader);
  } catch (verifyErr) {
    console.warn(`[RecordingService] Invalid LiveKit webhook signature: ${verifyErr.message}`);
    throw createHttpError("Invalid webhook signature", 401, "INVALID_WEBHOOK_SIGNATURE");
  }

  const eventName = event?.event;
  const egressInfo = event?.egressInfo || null;
  const egressId = egressInfo?.egressId || null;
  const roomName = egressInfo?.roomName || event?.room?.name || null;

  if (!["egress_started", "egress_ended", "egress_updated"].includes(eventName)) {
    return { handled: false, event: eventName || "unknown" };
  }

  const session = await Lecture.findOne({
    where: egressId
      ? {
          [Op.or]: [
            { egress_id: egressId },
            ...(roomName ? [{ livekit_room_name: roomName }] : []),
          ],
        }
      : { livekit_room_name: roomName },
  });

  if (!session) {
    console.warn(
      `[RecordingService] Webhook ${eventName} received for unknown session egress=${egressId} room=${roomName}`
    );
    return { handled: false, event: eventName, reason: "SESSION_NOT_FOUND" };
  }

  if (eventName === "egress_started") {
    if (egressId && !session.egress_id) {
      session.egress_id = egressId;
    }
    if (session.recording_status !== "AVAILABLE") {
      session.recording_status = "PROCESSING";
      session.recording_error = null;
      if (!session.recording_started_at) {
        session.recording_started_at = new Date();
      }
      await session.save();
    }
    return { handled: true, event: eventName, sessionId: session.id };
  }

  if (eventName === "egress_ended") {
    session.recording_ended_at = new Date();

    if (isFailedEgressInfo(egressInfo)) {
      session.recording_status = "FAILED";
      session.recording_error =
        egressInfo?.error || "LiveKit Egress recording ended with an error";
      await session.save();
      console.error(
        `[RecordingService] Egress failed for session=${session.id} egress=${egressId}: ${session.recording_error}`
      );
      return {
        handled: true,
        event: eventName,
        sessionId: session.id,
        status: "FAILED",
      };
    }

    const resolvedPath = resolveHostRecordingPath(egressInfo, session, config);
    if (resolvedPath) {
      session.recording_file_path = resolvedPath;
    }
    await session.save();

    try {
      const uploaded = await uploadSessionRecordingToDrive(session.id);
      return {
        handled: true,
        event: eventName,
        sessionId: session.id,
        status: "AVAILABLE",
        driveFileId: uploaded?.recording?.driveFileId || null,
      };
    } catch (uploadErr) {
      return {
        handled: true,
        event: eventName,
        sessionId: session.id,
        status: "FAILED",
        error: uploadErr.message,
      };
    }
  }

  return { handled: true, event: eventName, sessionId: session.id };
};

/**
 * Allows an authorized instructor or admin to retry a failed Google Drive upload
 * (or finalize an already-completed Egress file).
 */
const retryRecordingUpload = async ({ sessionId, batchId = null, req }) => {
  assertNotProxyViewing(req);
  const actor = await loadAuthenticatedUser(req.user);

  const session = await authorizeInstructorOrAdminSession({
    sessionId,
    batchId,
    user: actor,
  });

  const config = getLiveKitConfig({ requireConfigured: false });
  const resolved = resolveHostRecordingPath(null, session, config);
  if (resolved && !session.recording_file_path) {
    session.recording_file_path = resolved;
    await session.save();
  }

  const result = await uploadSessionRecordingToDrive(session.id);
  return {
    recording: result.recording,
  };
};

/**
 * Signs a short-lived HMAC token authorizing HTML5 <video> streaming for a specific user and session.
 */
const signStreamToken = (sessionId, userId, configOverride = null) => {
  const config = configOverride || getLiveKitConfig({ requireConfigured: false });
  const exp = Math.floor(Date.now() / 1000) + (config.recordingStreamTtlSeconds || 7200);
  const payload = Buffer.from(
    JSON.stringify({ sid: Number(sessionId), uid: Number(userId), exp }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", config.recordingStreamSecret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
};

const verifyStreamToken = (sessionId, token, configOverride = null) => {
  if (!token || typeof token !== "string" || !token.includes(".")) {
    throw createHttpError("Unauthorized recording stream access", 401, "INVALID_STREAM_TOKEN");
  }
  const config = configOverride || getLiveKitConfig({ requireConfigured: false });
  const [payload, sig] = token.split(".");
  if (!payload || !sig) {
    throw createHttpError("Unauthorized recording stream access", 401, "INVALID_STREAM_TOKEN");
  }

  const expectedSig = crypto
    .createHmac("sha256", config.recordingStreamSecret)
    .update(payload)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw createHttpError("Invalid recording stream signature", 401, "INVALID_STREAM_TOKEN");
  }

  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw createHttpError("Invalid recording stream payload", 401, "INVALID_STREAM_TOKEN");
  }

  if (Number(parsed.sid) !== Number(sessionId)) {
    throw createHttpError("Stream token does not match session", 403, "FORBIDDEN_STREAM_SESSION");
  }
  if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
    throw createHttpError("Recording stream token has expired", 401, "EXPIRED_STREAM_TOKEN");
  }

  return parsed;
};

/**
 * Authorizes a student, instructor, or admin for a session recording and returns
 * a scoped playback URL (short-lived signed LMS proxy URL for private Drive files,
 * or existing external URL for legacy manual recordings).
 */
const getAuthorizedPlaybackInfo = async ({ sessionId, req }) => {
  const actor = await loadAuthenticatedUser(req.user);

  const session =
    actor.role === "STUDENT"
      ? await authorizeStudentSession({
          sessionId,
          user: actor,
          requireJoinableState: false,
          allowedSessionTypes: ["LIVE", "RECORDED"],
        })
      : await authorizeInstructorOrAdminSession({
          sessionId,
          user: actor,
          allowedSessionTypes: ["LIVE", "RECORDED"],
        });

  if (session.recording_status === "PROCESSING") {
    throw createHttpError(
      "Recording is currently processing and uploading to Google Drive",
      409,
      "RECORDING_PROCESSING"
    );
  }

  if (session.recording_status === "FAILED") {
    throw createHttpError(
      session.recording_error || "Recording failed to process or upload",
      409,
      "RECORDING_FAILED"
    );
  }

  if (session.drive_file_id && session.recording_status === "AVAILABLE") {
    const streamToken = signStreamToken(session.id, actor.id);
    return {
      sessionId: session.id,
      title: session.title,
      recordingStatus: session.recording_status,
      recordingProvider: session.recording_provider,
      playbackUrl: `/api/recordings/sessions/${session.id}/stream.mp4?st=${encodeURIComponent(
        streamToken
      )}`,
      expiresInSeconds: getLiveKitConfig({ requireConfigured: false }).recordingStreamTtlSeconds,
    };
  }

  // Backward compatibility for manually linked external recordings
  if (session.recording_url && (session.recording_status === "AVAILABLE" || session.session_type === "RECORDED")) {
    return {
      sessionId: session.id,
      title: session.title,
      recordingStatus: session.recording_status || "AVAILABLE",
      recordingProvider: session.recording_provider || null,
      playbackUrl: session.recording_url,
    };
  }

  throw createHttpError("Recording is not available for this session", 404, "RECORDING_NOT_AVAILABLE");
};

const getHeaderValue = (headers, name) => {
  if (!headers) return undefined;
  if (typeof headers.get === "function") {
    return headers.get(name) ?? headers.get(name.toLowerCase()) ?? undefined;
  }
  return headers[name] ?? headers[name.toLowerCase()] ?? headers[name.toUpperCase()];
};

/**
 * Streams a private Google Drive recording through the LMS backend after validating
 * the signed stream token and HTTP Byte-Range headers.
 */
const streamAuthorizedRecording = async ({ sessionId, streamToken, rangeHeader, res }) => {
  verifyStreamToken(sessionId, streamToken);

  const session = await Lecture.findByPk(Number(sessionId));
  if (!session || session.recording_status !== "AVAILABLE" || !session.drive_file_id) {
    throw createHttpError("Recording is not available", 404, "RECORDING_NOT_AVAILABLE");
  }

  const driveStream = await googleDriveService.openDriveVideoStream({
    fileId: session.drive_file_id,
    rangeHeader,
  });

  const statusCode = driveStream.statusCode || (rangeHeader ? 206 : 200);
  const contentRange = getHeaderValue(driveStream.headers, "content-range");
  const contentLength = getHeaderValue(driveStream.headers, "content-length");

  const headers = {
    "Content-Type": driveStream.mimeType || "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  };

  if (contentRange) {
    headers["Content-Range"] = contentRange;
  } else if (statusCode === 206 && driveStream.fileSize > 0) {
    headers["Content-Range"] = `bytes 0-${driveStream.fileSize - 1}/${driveStream.fileSize}`;
  }

  if (contentLength) {
    headers["Content-Length"] = String(contentLength);
  } else if (driveStream.fileSize > 0 && (!rangeHeader || !contentRange)) {
    headers["Content-Length"] = String(driveStream.fileSize);
  }

  res.status(statusCode);
  res.set(headers);

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    driveStream.stream.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    driveStream.stream.on("end", finish);
    res.on("close", () => {
      settled = true;
      if (typeof driveStream.stream.destroy === "function") {
        driveStream.stream.destroy();
      }
      resolve();
    });
    driveStream.stream.pipe(res);
  });
};

module.exports = {
  setEgressClientFactory,
  setWebhookReceiverFactory,
  startSessionRecording,
  stopSessionRecording,
  stopActiveEgressIfNeeded,
  handleLiveKitWebhook,
  uploadSessionRecordingToDrive,
  retryRecordingUpload,
  getAuthorizedPlaybackInfo,
  streamAuthorizedRecording,
  signStreamToken,
  verifyStreamToken,
  formatRecordingState,
};
