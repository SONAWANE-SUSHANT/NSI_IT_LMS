const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const DEFAULT_TOKEN_TTL = "2h";
const DEFAULT_ROOM_PREFIX = "nsi-lms";
const DEFAULT_JOIN_EARLY_MINUTES = 15;
const DEFAULT_JOIN_GRACE_MINUTES = 60;
const DEFAULT_EMPTY_TIMEOUT_SECONDS = 10 * 60;
const DEFAULT_DEPARTURE_TIMEOUT_SECONDS = 30;

/**
 * Parses a TTL string (e.g. "2h", "30m", "3600s", or numeric seconds) into milliseconds.
 * Returns null if invalid.
 */
const parseTtlToMs = (ttl) => {
  if (ttl === undefined || ttl === null || ttl === "") return null;
  if (typeof ttl === "number" && Number.isFinite(ttl) && ttl > 0) {
    return ttl * 1000;
  }

  const str = String(ttl).trim();
  if (/^\d+$/.test(str)) {
    const secs = Number(str);
    return secs > 0 ? secs * 1000 : null;
  }

  const match = str.match(/^(\d+)\s*(s|m|h|d)$/i);
  if (!match) return null;

  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;

  const unit = match[2].toLowerCase();
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return value * multipliers[unit];
};

/**
 * Normalizes a LiveKit URL into:
 * - clientUrl (ws:// or wss://) returned to authorized browser clients
 * - serverUrl (http:// or https://) used by backend RoomServiceClient
 */
const normalizeLiveKitUrls = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!["ws:", "wss:", "http:", "https:"].includes(protocol)) {
    return null;
  }

  const isSecure = protocol === "wss:" || protocol === "https:";
  const baseHostPath = `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;

  return {
    clientUrl: `${isSecure ? "wss" : "ws"}://${baseHostPath}`,
    serverUrl: `${isSecure ? "https" : "http"}://${baseHostPath}`,
  };
};

const sanitizeRoomPrefix = (rawPrefix) => {
  const cleaned = String(rawPrefix || DEFAULT_ROOM_PREFIX)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || DEFAULT_ROOM_PREFIX;
};

const parsePositiveInt = (rawVal, fallback) => {
  if (rawVal === undefined || rawVal === null || rawVal === "") return fallback;
  const parsed = Number(rawVal);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

/**
 * Reads and validates LiveKit configuration from environment variables.
 * Never logs or returns secret values in error details.
 */
const getLiveKitConfig = ({ requireConfigured = true } = {}) => {
  const rawUrl = process.env.LIVEKIT_URL || "";
  const apiKey = (process.env.LIVEKIT_API_KEY || "").trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || "").trim();
  const rawTtl = (process.env.LIVEKIT_TOKEN_TTL || DEFAULT_TOKEN_TTL).trim();
  const roomPrefix = sanitizeRoomPrefix(process.env.LIVEKIT_ROOM_PREFIX);

  const missing = [];
  if (!rawUrl.trim()) missing.push("LIVEKIT_URL");
  if (!apiKey) missing.push("LIVEKIT_API_KEY");
  if (!apiSecret) missing.push("LIVEKIT_API_SECRET");

  const urls = normalizeLiveKitUrls(rawUrl);
  const ttlMs = parseTtlToMs(rawTtl);

  const errors = [];
  if (missing.length > 0) {
    errors.push(`Missing required LiveKit environment variable(s): ${missing.join(", ")}`);
  } else if (!urls) {
    errors.push("LIVEKIT_URL must be a valid ws://, wss://, http://, or https:// URL");
  }

  if (!ttlMs) {
    errors.push("LIVEKIT_TOKEN_TTL must be a positive integer (seconds) or duration like 30m, 2h");
  }

  if (requireConfigured && errors.length > 0) {
    const err = new Error("Live classroom service is not properly configured");
    err.status = 503;
    err.code = "LIVEKIT_NOT_CONFIGURED";
    err.details = errors;
    throw err;
  }

  return {
    isConfigured: errors.length === 0,
    errors,
    clientUrl: urls?.clientUrl || null,
    serverUrl: urls?.serverUrl || null,
    apiKey: apiKey || null,
    apiSecret: apiSecret || null,
    tokenTtl: /^\d+$/.test(rawTtl) ? Number(rawTtl) : rawTtl,
    tokenTtlMs: ttlMs || parseTtlToMs(DEFAULT_TOKEN_TTL),
    roomPrefix,
    joinEarlyMinutes: parsePositiveInt(
      process.env.LIVEKIT_JOIN_EARLY_MINUTES,
      DEFAULT_JOIN_EARLY_MINUTES
    ),
    joinGraceMinutes: parsePositiveInt(
      process.env.LIVEKIT_JOIN_GRACE_MINUTES,
      DEFAULT_JOIN_GRACE_MINUTES
    ),
    emptyTimeoutSeconds: parsePositiveInt(
      process.env.LIVEKIT_EMPTY_TIMEOUT_SECONDS,
      DEFAULT_EMPTY_TIMEOUT_SECONDS
    ),
    departureTimeoutSeconds: parsePositiveInt(
      process.env.LIVEKIT_DEPARTURE_TIMEOUT_SECONDS,
      DEFAULT_DEPARTURE_TIMEOUT_SECONDS
    ),
    autoRecordOnStart:
      String(process.env.LIVEKIT_AUTO_RECORD_ON_START || "true").toLowerCase() !== "false",
    egressLayout: (process.env.LIVEKIT_EGRESS_LAYOUT || "grid").trim() || "grid",
    recordingTmpDir: path.resolve(
      __dirname,
      "../..",
      (process.env.LIVEKIT_RECORDING_TMP_DIR || "./storage/livekit-recordings").trim()
    ),
    egressContainerDir:
      (process.env.LIVEKIT_EGRESS_CONTAINER_DIR || "/recordings").trim().replace(/\/+$/, "") ||
      "/recordings",
    recordingStreamSecret:
      (process.env.RECORDING_STREAM_SECRET || "").trim() ||
      `${process.env.JWT_SECRET || "nsi-lms"}-recording-stream`,
    recordingStreamTtlSeconds: parsePositiveInt(process.env.RECORDING_STREAM_TTL_SECONDS, 7200),
    uploadMaxRetries: Math.max(
      1,
      parsePositiveInt(process.env.RECORDING_UPLOAD_MAX_RETRIES, 3)
    ),
  };
};

module.exports = {
  getLiveKitConfig,
  normalizeLiveKitUrls,
  parseTtlToMs,
  sanitizeRoomPrefix,
};
