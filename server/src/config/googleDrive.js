const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const DEFAULT_CHUNK_BYTES = 5 * 1024 * 1024; // 5 MiB (multiple of 256 KiB required by Drive resumable API)

const alignChunkBytes = (rawVal) => {
  const num = Number(rawVal);
  if (!Number.isFinite(num) || num < 256 * 1024) {
    return DEFAULT_CHUNK_BYTES;
  }
  const unit = 256 * 1024;
  return Math.max(unit, Math.floor(num / unit) * unit);
};

/**
 * Loads Google Drive API configuration from environment variables without logging secrets.
 */
const getGoogleDriveConfig = ({ requireConfigured = true } = {}) => {
  const enabled = String(process.env.GOOGLE_DRIVE_ENABLED || "false").toLowerCase() === "true";
  const authMode = (process.env.GOOGLE_DRIVE_AUTH_MODE || "oauth2").trim().toLowerCase();
  const rootFolderId = (process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID || "").trim() || null;
  const chunkBytes = alignChunkBytes(process.env.GOOGLE_DRIVE_UPLOAD_CHUNK_BYTES);

  const oauthClientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
  const oauthClientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET || "").trim();
  const oauthRedirectUri =
    (process.env.GOOGLE_OAUTH_REDIRECT_URI || "http://localhost:5001/oauth2callback").trim();
  const oauthRefreshToken = (process.env.GOOGLE_OAUTH_REFRESH_TOKEN || "").trim();

  const serviceAccountKeyFile = (process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE || "").trim();
  const serviceAccountEmail = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || "").trim();
  const serviceAccountPrivateKey = (process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || "")
    .replace(/\\n/g, "\n")
    .trim();

  const errors = [];

  if (!enabled) {
    errors.push("GOOGLE_DRIVE_ENABLED is not enabled");
  } else if (authMode === "service_account") {
    const hasKeyFile = Boolean(serviceAccountKeyFile);
    const hasInline = Boolean(serviceAccountEmail && serviceAccountPrivateKey);
    if (!hasKeyFile && !hasInline) {
      errors.push(
        "Google Drive service_account mode requires GOOGLE_SERVICE_ACCOUNT_KEY_FILE or GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY"
      );
    }
  } else if (authMode === "oauth2") {
    if (!oauthClientId || !oauthClientSecret || !oauthRefreshToken) {
      errors.push(
        "Google Drive oauth2 mode requires GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, and GOOGLE_OAUTH_REFRESH_TOKEN"
      );
    }
  } else {
    errors.push("GOOGLE_DRIVE_AUTH_MODE must be 'oauth2' or 'service_account'");
  }

  if (requireConfigured && errors.length > 0) {
    const err = new Error(errors[0]);
    err.status = 503;
    err.code = "GOOGLE_DRIVE_NOT_CONFIGURED";
    err.details = errors;
    throw err;
  }

  return {
    enabled,
    isConfigured: enabled && errors.length === 0,
    authMode,
    rootFolderId,
    chunkBytes,
    oauth: {
      clientId: oauthClientId || null,
      clientSecret: oauthClientSecret || null,
      redirectUri: oauthRedirectUri,
      refreshToken: oauthRefreshToken || null,
    },
    serviceAccount: {
      keyFile: serviceAccountKeyFile || null,
      email: serviceAccountEmail || null,
      privateKey: serviceAccountPrivateKey || null,
    },
    errors,
  };
};

/**
 * Validates only the OAuth2 client credentials needed to initiate consent and exchange tokens.
 */
const getGoogleOAuthClientCredentials = () => {
  const clientId = (process.env.GOOGLE_OAUTH_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET || "").trim();
  const redirectUri = (
    process.env.GOOGLE_OAUTH_REDIRECT_URI || "http://localhost:5001/oauth2callback"
  ).trim();

  const missing = [];
  if (!clientId) missing.push("GOOGLE_OAUTH_CLIENT_ID");
  if (!clientSecret) missing.push("GOOGLE_OAUTH_CLIENT_SECRET");
  if (!redirectUri) missing.push("GOOGLE_OAUTH_REDIRECT_URI");

  if (missing.length > 0) {
    const err = new Error(
      `Missing Google OAuth client credential(s): ${missing.join(", ")}`
    );
    err.status = 503;
    err.code = "GOOGLE_OAUTH_CLIENT_MISSING";
    err.missing = missing;
    throw err;
  }

  return { clientId, clientSecret, redirectUri };
};

module.exports = {
  getGoogleDriveConfig,
  getGoogleOAuthClientCredentials,
  alignChunkBytes,
};
