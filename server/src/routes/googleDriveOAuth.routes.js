const express = require("express");
const authenticate = require("../middleware/auth.middleware");
const authorizeRoles = require("../middleware/role.middleware");
const googleDriveOAuthController = require("../controllers/googleDriveOAuth.controller");

const router = express.Router();

// Admin-only status, consent URL generation, and Drive verification
router.get(
  "/status",
  authenticate,
  authorizeRoles("ADMIN"),
  googleDriveOAuthController.getStatus
);
router.get(
  "/oauth/url",
  authenticate,
  authorizeRoles("ADMIN"),
  googleDriveOAuthController.getAuthUrl
);
router.get(
  "/oauth/authorize",
  authenticate,
  authorizeRoles("ADMIN"),
  googleDriveOAuthController.authorizeRedirect
);
router.post(
  "/verify",
  authenticate,
  authorizeRoles("ADMIN"),
  googleDriveOAuthController.verifyConnection
);

module.exports = router;
