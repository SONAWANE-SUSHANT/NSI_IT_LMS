/**
 * Prints the Google Drive OAuth2 consent URL for local setup.
 * Requires GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in server/.env.
 */
require("dotenv").config();
const googleDriveOAuthService = require("../services/googleDriveOAuth.service");

try {
  const status = googleDriveOAuthService.getOAuthStatus();
  console.log("Google Drive OAuth Configuration Status:");
  console.log({
    enabled: status.enabled,
    authMode: status.authMode,
    hasClientId: status.hasClientId,
    hasClientSecret: status.hasClientSecret,
    hasRefreshToken: status.hasRefreshToken,
    hasRootFolderId: status.hasRootFolderId,
    redirectUri: status.redirectUri,
  });

  const { authUrl, redirectUri, scopes } = googleDriveOAuthService.buildAuthorizationUrl();
  console.log("\nScopes:", scopes.join(", "));
  console.log("Redirect URI:", redirectUri);
  console.log("\nOpen this URL in your browser while the LMS server is running on port 5001:\n");
  console.log(authUrl);
  console.log("");
} catch (error) {
  console.error("Cannot generate Google Drive OAuth URL:", error.message);
  process.exit(1);
}
