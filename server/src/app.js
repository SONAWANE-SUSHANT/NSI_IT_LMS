const path = require("path");
const fs = require("fs");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");

const authRoutes = require("./routes/auth.routes");
const adminUserRoutes = require("./routes/adminUser.routes");
const courseRoutes = require("./routes/course.routes");
const testRoutes = require("./routes/test.routes");
const courseBatchRoutes = require("./routes/courseBatch.routes");
const courseInstructorRoutes = require("./routes/courseInstructor.routes");
const courseStudentRoutes = require("./routes/courseStudent.routes");
const courseModuleRoutes = require("./routes/courseModule.routes");
const lectureRoutes = require("./routes/lecture.routes");
const lectureNoteRoutes = require("./routes/lectureNote.routes");
const instructorRoutes = require("./routes/instructor.routes");
const studentRoutes = require("./routes/student.routes");
const adminInstructorPortalRoutes = require("./routes/adminInstructorPortal.routes");
const adminStudentPortalRoutes = require("./routes/adminStudentPortal.routes");
const quizRoutes = require("./routes/quiz.routes");
const studentQuizRoutes = require("./routes/studentQuiz.routes");
const adminAnnouncementRoutes = require("./routes/adminAnnouncement.routes");
const notificationRoutes = require("./routes/notification.routes");
const adminCourseReviewRoutes = require("./routes/adminCourseReview.routes");
const adminReportRoutes = require("./routes/adminReport.routes");
const adminSettingRoutes = require("./routes/adminSetting.routes");
const profileRoutes = require("./routes/profile.routes");
const webhookRoutes = require("./routes/webhook.routes");
const recordingRoutes = require("./routes/recording.routes");
const googleDriveOAuthRoutes = require("./routes/googleDriveOAuth.routes");
const googleDriveOAuthController = require("./controllers/googleDriveOAuth.controller");

const app = express();

// Security HTTP headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

// Disable x-powered-by header for security and small bandwidth reduction
app.disable("x-powered-by");

// Enable Gzip/Deflate compression for all responses
app.use(
  compression({
    level: 6, // optimal balance of CPU and compression ratio
    threshold: 1024, // only compress responses > 1KB
  })
);

// CORS configuration (supports Vercel, localhost, and custom CLIENT_URL)
const defaultOrigins = [
  "https://nsi-it-lms-theta.vercel.app",
  "http://localhost:5173",
  "http://localhost:3000",
];

const envOrigins = process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(",").map((url) => url.trim().replace(/\/+$/, ""))
  : [];

const allowedOrigins = [...new Set([...defaultOrigins, ...envOrigins])];

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (mobile apps, curl, Postman, server-to-server)
      if (!origin) return callback(null, true);
      const cleanOrigin = origin.replace(/\/+$/, "");
      if (
        allowedOrigins.includes("*") ||
        allowedOrigins.includes(cleanOrigin) ||
        cleanOrigin.endsWith(".vercel.app") ||
        cleanOrigin.includes("localhost") ||
        cleanOrigin.includes("192.168.") ||
        cleanOrigin.includes("10.") ||
        cleanOrigin.includes("172.") ||
        cleanOrigin.endsWith(".local") ||
        cleanOrigin.includes("127.0.0.1") ||
        process.env.NODE_ENV !== "production"
      ) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
  })
);

// LiveKit webhooks MUST be mounted BEFORE global express.json() to preserve raw payload signature
app.use("/api/webhooks", webhookRoutes);

app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true, limit: "5mb" }));

const swaggerUi = require("swagger-ui-express");
const YAML = require("yamljs");

// Static file serving for user uploads (profile photos, etc.)
app.use("/uploads", express.static(path.join(__dirname, "../uploads")));

// Serve Swagger UI at /api-docs
const openapiDocPath = path.resolve(__dirname, "../../openapi/openapi.yaml");
if (fs.existsSync(openapiDocPath)) {
  const swaggerDocument = YAML.load(openapiDocPath);
  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocument));
}

// Root / Welcome route
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "NSI IT LMS Backend API is online and running",
    environment: process.env.NODE_ENV || "production",
    healthCheck: "/api/health",
    apiDocumentation: "/api-docs",
    uptime: process.uptime(),
    timestamp: Date.now(),
  });
});

// Fast Health Check
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "NSI IT LMS API is running",
    uptime: process.uptime(),
    timestamp: Date.now(),
  });
});

// Mount Routes
app.use("/api/auth", authRoutes);
app.use("/api/admin/users", adminUserRoutes);
app.use("/api/admin", adminCourseReviewRoutes);
app.use("/api/admin/courses", courseRoutes);
app.use("/api/courses", courseRoutes);
app.use("/api/test", testRoutes);
app.use("/api/admin", courseBatchRoutes);
app.use("/api/admin", courseInstructorRoutes);
app.use("/api/admin", courseStudentRoutes);
app.use("/api/admin", adminInstructorPortalRoutes);
app.use("/api/admin", adminStudentPortalRoutes);
app.use("/api", courseModuleRoutes);
app.use("/api", lectureRoutes);
app.use("/api", lectureNoteRoutes);
app.use("/api/instructor", instructorRoutes);
app.use("/api/student", studentRoutes);
app.use("/api", quizRoutes);
app.use("/api/student", studentQuizRoutes);
app.use("/api/admin/announcements", adminAnnouncementRoutes);
app.use("/api/admin/reports", adminReportRoutes);
app.use("/api/admin/settings", adminSettingRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/recordings", recordingRoutes);
app.use("/api/admin/integrations/google-drive", googleDriveOAuthRoutes);

// Google OAuth2 browser redirect target matching GOOGLE_OAUTH_REDIRECT_URI=http://localhost:5001/oauth2callback
app.get("/oauth2callback", googleDriveOAuthController.oauthCallback);

// Catch 404 for undefined routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Resource not found: ${req.method} ${req.originalUrl}`,
  });
});

// Centralized Global Error Handler
app.use((err, req, res, next) => {
  const isProduction = process.env.NODE_ENV === "production";
  console.error("Unhandled Error:", err);

  res.status(err.status || 500).json({
    success: false,
    message: isProduction ? "An unexpected server error occurred" : err.message,
    ...(isProduction ? {} : { stack: err.stack }),
  });
});

module.exports = app;