const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { google } = require("googleapis");
const {
  getGoogleDriveConfig,
  getGoogleOAuthClientCredentials,
} = require("../config/googleDrive");
const { DRIVE_SCOPES } = require("./googleDrive.service");

const DEFAULT_ENV_PATH = path.resolve(__dirname, "../../.env");
const STATE_TTL_SECONDS = 15 * 60;
const consumedNonces = new Set();

let oauth2ClientFactoryOverride = null;

/**
 * Allows tests to inject a mock OAuth2 client without talking to Google endpoints.
 */
const setOAuth2ClientFactory = (factory) => {
  oauth2ClientFactoryOverride = factory || null;
};

/**
 * Resets in-memory consumed OAuth state nonces (for test isolation).
 */
const resetConsumedOAuthStates = () => {
  consumedNonces.clear();
};

const getStateSigningSecret = () =>
  (process.env.RECORDING_STREAM_SECRET || process.env.JWT_SECRET || "nsi-lms-gdrive-oauth-state").trim();

const createOAuth2Client = () => {
  const creds = getGoogleOAuthClientCredentials();
  if (oauth2ClientFactoryOverride) {
    return {
      creds,
      oauth2Client: oauth2ClientFactoryOverride(creds),
    };
  }
  const oauth2Client = new google.auth.OAuth2(
    creds.clientId,
    creds.clientSecret,
    creds.redirectUri
  );
  return { creds, oauth2Client };
};

/**
 * Signs a short-lived single-use OAuth CSRF state parameter.
 */
const generateOAuthState = () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    nonce: crypto.randomBytes(16).toString("hex"),
    purpose: "google_drive_oauth",
    iat: nowSec,
    exp: nowSec + STATE_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getStateSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
};

/**
 * Verifies cryptographic signature, purpose, expiry, and single-use replay status of OAuth state.
 */
const verifyAndConsumeOAuthState = (state) => {
  if (!state || typeof state !== "string" || !state.includes(".")) {
    const err = new Error("Missing or malformed OAuth state parameter");
    err.status = 400;
    err.code = "INVALID_OAUTH_STATE";
    throw err;
  }

  const [encoded, sig] = state.split(".");
  if (!encoded || !sig) {
    const err = new Error("Malformed OAuth state parameter");
    err.status = 400;
    err.code = "INVALID_OAUTH_STATE";
    throw err;
  }

  const expectedSig = crypto
    .createHmac("sha256", getStateSigningSecret())
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    const err = new Error("Invalid OAuth state signature");
    err.status = 400;
    err.code = "INVALID_OAUTH_STATE";
    throw err;
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    const err = new Error("Unreadable OAuth state payload");
    err.status = 400;
    err.code = "INVALID_OAUTH_STATE";
    throw err;
  }

  if (payload?.purpose !== "google_drive_oauth" || !payload?.nonce) {
    const err = new Error("Unexpected OAuth state purpose");
    err.status = 400;
    err.code = "INVALID_OAUTH_STATE";
    throw err;
  }

  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
    const err = new Error("OAuth state has expired. Please restart Google Drive authorization.");
    err.status = 400;
    err.code = "EXPIRED_OAUTH_STATE";
    throw err;
  }

  if (consumedNonces.has(payload.nonce)) {
    const err = new Error("OAuth state has already been consumed");
    err.status = 400;
    err.code = "REPLAYED_OAUTH_STATE";
    throw err;
  }

  consumedNonces.add(payload.nonce);
  return payload;
};

/**
 * Generates an offline Google OAuth2 authorization URL with forced consent to receive a refresh token.
 */
const buildAuthorizationUrl = () => {
  const { creds, oauth2Client } = createOAuth2Client();
  const state = generateOAuthState();

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: DRIVE_SCOPES,
    state,
  });

  return {
    authUrl,
    redirectUri: creds.redirectUri,
    scopes: [...DRIVE_SCOPES],
  };
};

/**
 * Safely updates or inserts a single KEY=VALUE entry inside an .env file without clobbering other keys.
 */
const upsertEnvVariable = (key, value, envFilePath = DEFAULT_ENV_PATH) => {
  const targetPath = path.resolve(envFilePath);
  const existingContent = fs.existsSync(targetPath)
    ? fs.readFileSync(targetPath, "utf8")
    : "";

  const sanitizedValue = String(value || "").replace(/[\r\n]/g, "");
  const linePattern = new RegExp(`^${key}=.*$`, "m");

  let nextContent;
  if (linePattern.test(existingContent)) {
    nextContent = existingContent.replace(linePattern, `${key}=${sanitizedValue}`);
  } else {
    const needsNewline = existingContent.length > 0 && !existingContent.endsWith("\n");
    nextContent = `${existingContent}${needsNewline ? "\n" : ""}${key}=${sanitizedValue}\n`;
  }

  fs.writeFileSync(targetPath, nextContent, "utf8");
  process.env[key] = sanitizedValue;
};

/**
 * Validates OAuth callback state, exchanges the authorization code for tokens,
 * persists the refresh token safely on the server, and returns non-secret status.
 */
const handleOAuthCallback = async ({
  code,
  state,
  error = null,
  envFilePath = DEFAULT_ENV_PATH,
}) => {
  if (error) {
    const err = new Error(`Google OAuth consent failed: ${error}`);
    err.status = 400;
    err.code = "GOOGLE_OAUTH_DENIED";
    throw err;
  }

  verifyAndConsumeOAuthState(state);

  if (!code || typeof code !== "string") {
    const err = new Error("Missing Google OAuth authorization code");
    err.status = 400;
    err.code = "MISSING_OAUTH_CODE";
    throw err;
  }

  const { oauth2Client } = createOAuth2Client();
  const { tokens } = await oauth2Client.getToken(code);

  const hasNewRefreshToken = Boolean(tokens?.refresh_token);
  if (hasNewRefreshToken) {
    upsertEnvVariable("GOOGLE_OAUTH_REFRESH_TOKEN", tokens.refresh_token, envFilePath);
    console.info("[GoogleDriveOAuth] Stored new Google Drive OAuth2 refresh token cleanly.");
  } else if (!process.env.GOOGLE_OAUTH_REFRESH_TOKEN) {
    const err = new Error(
      "Google did not return a refresh_token. Ensure prompt=consent and access_type=offline, or revoke previous app access in Google Account permissions and retry."
    );
    err.status = 400;
    err.code = "MISSING_REFRESH_TOKEN";
    throw err;
  }

  return {
    authorized: true,
    savedRefreshToken: hasNewRefreshToken,
    hasRefreshToken: Boolean(process.env.GOOGLE_OAUTH_REFRESH_TOKEN),
    hasAccessToken: Boolean(tokens?.access_token),
    scopes: [...DRIVE_SCOPES],
  };
};

/**
 * Returns non-secret configuration readiness status for Google Drive OAuth integration.
 */
const getOAuthStatus = () => {
  const cfg = getGoogleDriveConfig({ requireConfigured: false });
  const missingFields = [];
  if (!cfg.oauth.clientId) missingFields.push("GOOGLE_OAUTH_CLIENT_ID");
  if (!cfg.oauth.clientSecret) missingFields.push("GOOGLE_OAUTH_CLIENT_SECRET");
  if (!cfg.oauth.refreshToken) missingFields.push("GOOGLE_OAUTH_REFRESH_TOKEN");
  if (!cfg.rootFolderId) missingFields.push("GOOGLE_DRIVE_ROOT_FOLDER_ID");

  return {
    enabled: cfg.enabled,
    authMode: cfg.authMode,
    isConfigured: cfg.isConfigured,
    hasClientId: Boolean(cfg.oauth.clientId),
    hasClientSecret: Boolean(cfg.oauth.clientSecret),
    hasRefreshToken: Boolean(cfg.oauth.refreshToken),
    hasRootFolderId: Boolean(cfg.rootFolderId),
    redirectUri: cfg.oauth.redirectUri,
    scopes: [...DRIVE_SCOPES],
    missingFields,
  };
};

module.exports = {
  setOAuth2ClientFactory,
  resetConsumedOAuthStates,
  generateOAuthState,
  verifyAndConsumeOAuthState,
  buildAuthorizationUrl,
  upsertEnvVariable,
  handleOAuthCallback,
  getOAuthStatus,
};
