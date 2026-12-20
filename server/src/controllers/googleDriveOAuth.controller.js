const googleDriveOAuthService = require("../services/googleDriveOAuth.service");
const googleDriveService = require("../services/googleDrive.service");

const escapeHtml = (str = "") =>
  String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const getStatus = (req, res) => {
  return res.status(200).json({
    success: true,
    data: googleDriveOAuthService.getOAuthStatus(),
  });
};

const getAuthUrl = (req, res) => {
  try {
    const data = googleDriveOAuthService.buildAuthorizationUrl();
    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: error.message || "Failed to build Google Drive OAuth URL",
    });
  }
};

const authorizeRedirect = (req, res) => {
  try {
    const { authUrl } = googleDriveOAuthService.buildAuthorizationUrl();
    return res.redirect(authUrl);
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: error.message || "Failed to initiate Google Drive OAuth flow",
    });
  }
};

const oauthCallback = async (req, res) => {
  try {
    const result = await googleDriveOAuthService.handleOAuthCallback({
      code: req.query.code,
      state: req.query.state,
      error: req.query.error,
    });

    const msg = result.savedRefreshToken
      ? "Google Drive OAuth2 connected and refresh token saved securely on the LMS server."
      : "Google Drive OAuth2 authorization confirmed (existing refresh token retained).";

    return res.status(200).send(
      `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>NSI IT LMS - Google Drive Connected</title></head>
<body style="font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;">
  <div style="max-width:520px;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:28px;">
    <h1 style="margin:0 0 10px;font-size:20px;color:#34d399;">Google Drive Authorization Successful</h1>
    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#cbd5e1;">${escapeHtml(msg)}</p>
    <p style="margin:0;font-size:12px;color:#94a3b8;">You can close this browser tab and return to your terminal or LMS admin portal.</p>
  </div>
</body>
</html>`
    );
  } catch (error) {
    const status = error.status || 400;
    return res.status(status).send(
      `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>NSI IT LMS - Google Drive Authorization Failed</title></head>
<body style="font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;">
  <div style="max-width:520px;background:#1e293b;border:1px solid #7f1d1d;border-radius:16px;padding:28px;">
    <h1 style="margin:0 0 10px;font-size:20px;color:#f87171;">Google Drive Authorization Failed</h1>
    <p style="margin:0;font-size:14px;line-height:1.6;color:#fecaca;">${escapeHtml(error.message || "Unable to complete OAuth callback.")}</p>
  </div>
</body>
</html>`
    );
  }
};

const verifyConnection = async (req, res) => {
  try {
    const data = await googleDriveService.verifyDriveConnection();
    return res.status(200).json({
      success: true,
      message: "Google Drive connection verified",
      data,
    });
  } catch (error) {
    return res.status(error.status || 502).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: error.message || "Google Drive verification failed",
    });
  }
};

module.exports = {
  getStatus,
  getAuthUrl,
  authorizeRedirect,
  oauthCallback,
  verifyConnection,
};
