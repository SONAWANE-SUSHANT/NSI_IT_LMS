const express = require("express");
const webhookController = require("../controllers/webhook.controller");

const router = express.Router();

// Raw body parser MUST be used on LiveKit webhook route so SHA-256 signature validation succeeds
router.post(
  "/livekit",
  express.raw({
    type: ["application/webhook+json", "application/json"],
    limit: "2mb",
  }),
  webhookController.receiveLiveKitWebhook
);

module.exports = router;
