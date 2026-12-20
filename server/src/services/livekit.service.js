const crypto = require("crypto");
const { getLiveKitConfig } = require("../config/livekit");

let sdkPromise = null;
let roomServiceClientOverride = null;

/**
 * Loads the ESM-only livekit-server-sdk package once from CommonJS.
 */
const loadLiveKitSdk = async () => {
  if (!sdkPromise) {
    sdkPromise = import("livekit-server-sdk");
  }
  return sdkPromise;
};

/**
 * Allows tests to inject a mock RoomServiceClient factory without hitting a live server.
 */
const setRoomServiceClientFactory = (factory) => {
  roomServiceClientOverride = factory || null;
};

const getRoomServiceClient = async (config) => {
  if (roomServiceClientOverride) {
    return roomServiceClientOverride(config);
  }
  const { RoomServiceClient } = await loadLiveKitSdk();
  return new RoomServiceClient(config.serverUrl, config.apiKey, config.apiSecret);
};

/**
 * Determines whether an upstream LiveKit error is transient and safe to retry.
 */
const isTransientError = (error) => {
  if (!error) return false;
  const status = error.status || error.statusCode;
  if (status && status >= 400 && status < 500) {
    return false;
  }
  const msg = String(error.message || "").toLowerCase();
  const code = String(error.code || error.cause?.code || "").toUpperCase();
  if (
    ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(
      code
    )
  ) {
    return true;
  }
  if (msg.includes("fetch failed") || msg.includes("network") || msg.includes("timeout")) {
    return true;
  }
  return status >= 500;
};

/**
 * Executes an async LiveKit operation with bounded exponential backoff retries.
 */
const withRetry = async (operationName, fn, maxRetries = 2) => {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt === maxRetries || !isTransientError(error)) {
        break;
      }
      const delayMs = 150 * Math.pow(2, attempt);
      console.warn(
        `[LiveKitService] Transient error on ${operationName} (attempt ${attempt + 1}/${
          maxRetries + 1
        }): ${error.message}. Retrying in ${delayMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
};

const isAlreadyExistsError = (error) => {
  const msg = String(error?.message || "").toLowerCase();
  const code = String(error?.code || "").toLowerCase();
  return (
    error?.status === 409 ||
    code === "already_exists" ||
    msg.includes("already exists")
  );
};

const isNotFoundError = (error) => {
  const msg = String(error?.message || "").toLowerCase();
  const code = String(error?.code || "").toLowerCase();
  return (
    error?.status === 404 ||
    code === "not_found" ||
    msg.includes("not found") ||
    msg.includes("does not exist")
  );
};

/**
 * Builds an opaque, deterministic, non-PII room identifier for a batch session.
 * Format: <prefix>-b<batchId>-s<sessionId>-<hmac8>
 */
const buildDeterministicRoomName = ({ sessionId, batchId }) => {
  const config = getLiveKitConfig({ requireConfigured: false });
  const hmacKey = config.apiSecret || "nsi-lms-room-seed";
  const digest = crypto
    .createHmac("sha256", hmacKey)
    .update(`batch:${Number(batchId)}:session:${Number(sessionId)}`)
    .digest("hex")
    .slice(0, 8);

  return `${config.roomPrefix}-b${Number(batchId)}-s${Number(sessionId)}-${digest}`.slice(0, 150);
};

/**
 * Idempotently ensures a LiveKit room exists on the media server.
 */
const ensureRoom = async (roomName, { metadata = null } = {}) => {
  const config = getLiveKitConfig({ requireConfigured: true });
  const roomService = await getRoomServiceClient(config);

  try {
    const room = await withRetry(`createRoom(${roomName})`, async () => {
      try {
        return await roomService.createRoom({
          name: roomName,
          emptyTimeout: config.emptyTimeoutSeconds,
          departureTimeout: config.departureTimeoutSeconds,
          ...(metadata ? { metadata: JSON.stringify(metadata) } : {}),
        });
      } catch (err) {
        if (isAlreadyExistsError(err)) {
          const existing = await roomService.listRooms([roomName]);
          if (Array.isArray(existing) && existing.length > 0) {
            return existing[0];
          }
        }
        throw err;
      }
    });

    console.info(`[LiveKitService] Room ready: ${roomName}`);
    return room;
  } catch (error) {
    console.error(`[LiveKitService] Failed to ensure room ${roomName}: ${error.message}`);
    const wrapped = new Error("Failed to initialize live classroom room");
    wrapped.status = 502;
    wrapped.code = "LIVEKIT_ROOM_INIT_FAILED";
    throw wrapped;
  }
};

/**
 * Retrieves active room metadata from LiveKit if the room currently exists.
 */
const getRoom = async (roomName) => {
  const config = getLiveKitConfig({ requireConfigured: true });
  const roomService = await getRoomServiceClient(config);

  try {
    const rooms = await withRetry(`listRooms(${roomName})`, () =>
      roomService.listRooms([roomName])
    );
    return Array.isArray(rooms) && rooms.length > 0 ? rooms[0] : null;
  } catch (error) {
    console.error(`[LiveKitService] Failed to query room ${roomName}: ${error.message}`);
    const wrapped = new Error("Failed to query live classroom status");
    wrapped.status = 502;
    wrapped.code = "LIVEKIT_ROOM_QUERY_FAILED";
    throw wrapped;
  }
};

/**
 * Safely closes/deletes a LiveKit room. Treats non-existent rooms as already closed.
 */
const closeRoom = async (roomName) => {
  const config = getLiveKitConfig({ requireConfigured: true });
  const roomService = await getRoomServiceClient(config);

  try {
    await withRetry(`deleteRoom(${roomName})`, () => roomService.deleteRoom(roomName));
    console.info(`[LiveKitService] Room closed: ${roomName}`);
    return { attempted: true, closed: true, alreadyClosed: false };
  } catch (error) {
    if (isNotFoundError(error)) {
      console.info(`[LiveKitService] Room already closed: ${roomName}`);
      return { attempted: true, closed: true, alreadyClosed: true };
    }
    console.error(`[LiveKitService] Failed to close room ${roomName}: ${error.message}`);
    const wrapped = new Error("Failed to close live classroom room");
    wrapped.status = 502;
    wrapped.code = "LIVEKIT_ROOM_CLOSE_FAILED";
    throw wrapped;
  }
};

/**
 * Generates a short-lived LiveKit AccessToken JWT scoped to a specific room and role.
 * Never returns or logs API secrets or raw token strings.
 */
const createParticipantToken = async ({ roomName, user, participantRole }) => {
  const config = getLiveKitConfig({ requireConfigured: true });
  const { AccessToken, TrackSource } = await loadLiveKitSdk();

  const isModerator = participantRole === "INSTRUCTOR" || participantRole === "ADMIN";
  const identity = `user_${Number(user.id)}`;
  const displayName =
    `${user.first_name || ""} ${user.last_name || ""}`.trim() ||
    user.username ||
    `User ${user.id}`;

  const allowedSources = isModerator
    ? [
        TrackSource.CAMERA,
        TrackSource.MICROPHONE,
        TrackSource.SCREEN_SHARE,
        TrackSource.SCREEN_SHARE_AUDIO,
      ]
    : [TrackSource.CAMERA, TrackSource.MICROPHONE];

  const grant = {
    roomJoin: true,
    room: roomName,
    roomCreate: false,
    roomAdmin: isModerator,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: allowedSources,
  };

  const at = new AccessToken(config.apiKey, config.apiSecret, {
    identity,
    name: displayName,
    ttl: config.tokenTtl,
    metadata: JSON.stringify({
      userId: Number(user.id),
      role: participantRole,
    }),
  });

  at.addGrant(grant);
  const token = await at.toJwt();
  const expiresAt = new Date(Date.now() + config.tokenTtlMs).toISOString();

  console.info(
    `[LiveKitService] Token issued: room=${roomName} identity=${identity} role=${participantRole} expiresAt=${expiresAt}`
  );

  return {
    token,
    url: config.clientUrl,
    roomName,
    identity,
    name: displayName,
    role: participantRole,
    expiresAt,
    permissions: {
      roomAdmin: isModerator,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canScreenShare: isModerator,
    },
  };
};

module.exports = {
  loadLiveKitSdk,
  setRoomServiceClientFactory,
  buildDeterministicRoomName,
  ensureRoom,
  getRoom,
  closeRoom,
  createParticipantToken,
};
