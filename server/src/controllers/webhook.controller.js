const recordingService = require("../services/recording.service");

const receiveLiveKitWebhook = async (req, res) => {
  try {
    const authHeader = req.get("Authorization") || req.get("Authorize") || "";
    const result = await recordingService.handleLiveKitWebhook({
      rawBody: req.body,
      authHeader,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    const status = error.status || 400;
    return res.status(status).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: error.message || "Webhook processing failed",
    });
  }
};

module.exports = {
  receiveLiveKitWebhook,
};
