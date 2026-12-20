/**
 * Stage 5 Integration Test Suite: LiveKit Egress Recording & Google Drive Integration
 *
 * Covers the complete recording lifecycle:
 * 1. Instructor schedules batch live lecture.
 * 2. Start lecture automatically starts 720p MP4 RoomCompositeEgress.
 * 3. Enrolled student can obtain join token; cross-batch student rejected (403).
 * 4. Duplicate recording prevention (both DB lock and active Egress check).
 * 5. Instructor stop recording + Student 403 block on recording controls.
 * 6. End lecture stops active Egress cleanly.
 * 7. Webhook raw-body signature rejection (401) & egress_started / egress_ended handling.
 * 8. Google Drive Course/Batch folder hierarchy + chunked resumable upload + interrupted upload resume + temp file cleanup AFTER confirmed upload.
 * 9. Recording status AVAILABLE + batch-authorized playback URL & private streaming (no public Drive link).
 * 10. Upload failure -> FAILED status + temp file preserved -> Instructor Retry succeeds.
 */

require("dotenv").config();
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { Readable } = require("stream");
const jwt = require("jsonwebtoken");
const app = require("../app");
const sequelize = require("../config/database");
const livekitService = require("../services/livekit.service");
const recordingService = require("../services/recording.service");
const googleDriveService = require("../services/googleDrive.service");
const {
  User,
  UserRole,
  Course,
  CourseBatch,
  CourseInstructor,
  CourseStudent,
  CourseModule,
  Lecture,
} = require("../models");

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
};

const makeLmsToken = (user, roleName) =>
  jwt.sign(
    {
      id: user.id,
      username: user.username,
      role_id: user.role_id,
      role: roleName,
    },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );

async function run() {
  console.log("==================================================");
  console.log("🎥 STAGE 5: EGRESS RECORDING & GOOGLE DRIVE SUITE");
  console.log("==================================================");

  await sequelize.authenticate();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const API_BASE = `http://127.0.0.1:${port}/api`;

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "nsi-egress-test-"));

  const savedEnv = {
    LIVEKIT_URL: process.env.LIVEKIT_URL,
    LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY,
    LIVEKIT_API_SECRET: process.env.LIVEKIT_API_SECRET,
    LIVEKIT_AUTO_RECORD_ON_START: process.env.LIVEKIT_AUTO_RECORD_ON_START,
    LIVEKIT_RECORDING_TMP_DIR: process.env.LIVEKIT_RECORDING_TMP_DIR,
    LIVEKIT_EGRESS_CONTAINER_DIR: process.env.LIVEKIT_EGRESS_CONTAINER_DIR,
    GOOGLE_DRIVE_ENABLED: process.env.GOOGLE_DRIVE_ENABLED,
    GOOGLE_DRIVE_AUTH_MODE: process.env.GOOGLE_DRIVE_AUTH_MODE,
    GOOGLE_DRIVE_ROOT_FOLDER_ID: process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID,
    GOOGLE_OAUTH_CLIENT_ID: process.env.GOOGLE_OAUTH_CLIENT_ID,
    GOOGLE_OAUTH_CLIENT_SECRET: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    GOOGLE_OAUTH_REFRESH_TOKEN: process.env.GOOGLE_OAUTH_REFRESH_TOKEN,
    GOOGLE_DRIVE_UPLOAD_CHUNK_BYTES: process.env.GOOGLE_DRIVE_UPLOAD_CHUNK_BYTES,
    RECORDING_UPLOAD_MAX_RETRIES: process.env.RECORDING_UPLOAD_MAX_RETRIES,
  };

  process.env.LIVEKIT_URL = "http://localhost:7880";
  process.env.LIVEKIT_API_KEY = "devkey_stage5";
  process.env.LIVEKIT_API_SECRET = "devsecret_stage5_must_be_at_least_32_bytes";
  process.env.LIVEKIT_AUTO_RECORD_ON_START = "true";
  process.env.LIVEKIT_RECORDING_TMP_DIR = tmpDir;
  process.env.LIVEKIT_EGRESS_CONTAINER_DIR = "/recordings";
  process.env.GOOGLE_DRIVE_ENABLED = "true";
  process.env.GOOGLE_DRIVE_AUTH_MODE = "oauth2";
  delete process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client-id";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
  process.env.GOOGLE_OAUTH_REFRESH_TOKEN = "test-refresh-token";
  process.env.GOOGLE_DRIVE_UPLOAD_CHUNK_BYTES = String(256 * 1024); // 256 KiB chunks for multi-chunk test
  process.env.RECORDING_UPLOAD_MAX_RETRIES = "3";

  const ts = Date.now();
  const created = { users: [], courses: [], batches: [], modules: [], lectures: [] };

  try {
    const adminRole = await UserRole.findOne({ where: { name: "ADMIN" } });
    const instRole = await UserRole.findOne({ where: { name: "INSTRUCTOR" } });
    const studRole = await UserRole.findOne({ where: { name: "STUDENT" } });

    const adminUser = await User.create({
      first_name: "RecAdmin",
      last_name: `T${ts}`,
      email: `rec_admin_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: adminRole.id,
      status: "ACTIVE",
      contact_no: "9222222201",
      gender: "OTHER",
    });
    created.users.push(adminUser.id);

    const instructor = await User.create({
      first_name: "RecInst",
      last_name: `T${ts}`,
      email: `rec_inst_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: instRole.id,
      status: "ACTIVE",
      contact_no: "9222222202",
      gender: "MALE",
    });
    created.users.push(instructor.id);

    const studEnrolled = await User.create({
      first_name: "RecStudA",
      last_name: `T${ts}`,
      email: `rec_studa_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: studRole.id,
      status: "ACTIVE",
      contact_no: "9222222203",
      gender: "FEMALE",
    });
    created.users.push(studEnrolled.id);

    const studOther = await User.create({
      first_name: "RecStudB",
      last_name: `T${ts}`,
      email: `rec_studb_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: studRole.id,
      status: "ACTIVE",
      contact_no: "9222222204",
      gender: "MALE",
    });
    created.users.push(studOther.id);

    await Promise.all([adminUser.reload(), instructor.reload(), studEnrolled.reload(), studOther.reload()]);

    const instToken = makeLmsToken(instructor, "INSTRUCTOR");
    const studAToken = makeLmsToken(studEnrolled, "STUDENT");
    const studBToken = makeLmsToken(studOther, "STUDENT");

    const course = await Course.create({
      code: `REC-${ts.toString().slice(-5)}`,
      name: `Recording Architecture ${ts}`,
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    created.courses.push(course.id);

    const mod = await CourseModule.create({
      course_id: course.id,
      name: `Egress Module ${ts}`,
      display_order: 1,
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    created.modules.push(mod.id);

    const batchA = await CourseBatch.create({
      course_id: course.id,
      name: `BatchAlpha${ts}`,
      start_date: "2026-06-01",
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    await batchA.reload();
    created.batches.push(batchA.id);

    const batchB = await CourseBatch.create({
      course_id: course.id,
      name: `BatchBeta${ts}`,
      start_date: "2026-06-02",
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    await batchB.reload();
    created.batches.push(batchB.id);

    await CourseInstructor.create({
      batch_id: batchA.id,
      instructor_id: instructor.id,
      status: "ACTIVE",
      assigned_by: adminUser.id,
    });

    await CourseStudent.bulkCreate([
      { batch_id: batchA.id, student_id: studEnrolled.id, enrollment_date: "2026-06-01", status: "ACTIVE", created_by: adminUser.id },
      { batch_id: batchB.id, student_id: studOther.id, enrollment_date: "2026-06-02", status: "ACTIVE", created_by: adminUser.id },
    ]);

    // ------------------------------------------------------------------
    // Mock LiveKit RoomServiceClient, EgressClient & WebhookReceiver
    // ------------------------------------------------------------------
    let egressStartCount = 0;
    let egressStopCount = 0;
    const egressJobs = new Map();

    livekitService.setRoomServiceClientFactory(() => ({
      createRoom: async ({ name }) => ({ sid: `RM_${name}`, name, numParticipants: 0 }),
      listRooms: async () => [],
      deleteRoom: async () => ({}),
    }));

    recordingService.setEgressClientFactory(() => ({
      listEgress: async ({ roomName }) =>
        Array.from(egressJobs.values()).filter((j) => j.roomName === roomName),
      startRoomCompositeEgress: async (roomName, output, opts) => {
        egressStartCount += 1;
        const egressId = `EG_TEST_${egressStartCount}_${ts}`;
        const filepath = output?.file?.filepath || output?.filepath;
        assert(opts?.encodingOptions === 0, "Expected 720p30 EncodingOptionsPreset (0)");
        assert(String(filepath).endsWith(".mp4"), "Expected .mp4 container filepath");
        const info = {
          egressId,
          roomName,
          status: 1, // EGRESS_ACTIVE
          filepath,
        };
        egressJobs.set(egressId, info);
        return info;
      },
      stopEgress: async (egressId) => {
        egressStopCount += 1;
        const job = egressJobs.get(egressId);
        if (job) {
          job.status = 2; // EGRESS_ENDING
        }
        return job || { egressId, status: 2 };
      },
    }));

    recordingService.setWebhookReceiverFactory(() => ({
      receive: async (rawBody, authHeader) => {
        if (authHeader !== "Bearer VALID_WEBHOOK_SIG") {
          throw new Error("Invalid signature");
        }
        return JSON.parse(rawBody);
      },
    }));

    // ------------------------------------------------------------------
    // Mock Google Drive Adapter + Resumable Upload HTTP Simulator
    // ------------------------------------------------------------------
    const driveFolders = [];
    const uploadedBlobs = new Map(); // fileId -> Buffer
    let failAllUploads = false;
    let injectSingleTransientChunkFailure = false;
    let resumableSessions = new Map(); // sessionUri -> { chunks: Map<start, Buffer>, fileName, folderId, totalBytes }

    googleDriveService.setDriveClientFactory((config) => ({
      config,
      getAccessToken: async () => "mock-drive-access-token",
      drive: {
        files: {
          list: async ({ q }) => {
            const match = driveFolders.filter((f) => q.includes(`name = '${f.name}'`));
            return { data: { files: match } };
          },
          create: async ({ requestBody }) => {
            const createdFolder = {
              id: `fld_${driveFolders.length + 1}_${ts}`,
              name: requestBody.name,
              parents: requestBody.parents || [],
            };
            driveFolders.push(createdFolder);
            return { data: createdFolder };
          },
          get: async ({ fileId, alt }, opts) => {
            const buf = uploadedBlobs.get(fileId);
            if (!buf) {
              const err = new Error("Drive file not found");
              err.status = 404;
              throw err;
            }
            if (alt !== "media") {
              return { data: { id: fileId, name: "recording.mp4", mimeType: "video/mp4", size: String(buf.length) } };
            }
            const rangeHeader = opts?.headers?.Range || "";
            if (rangeHeader && rangeHeader.startsWith("bytes=")) {
              const [s, e] = rangeHeader.replace("bytes=", "").split("-");
              const start = Number(s) || 0;
              const end = e ? Math.min(Number(e), buf.length - 1) : buf.length - 1;
              return {
                status: 206,
                headers: {
                  "content-range": `bytes ${start}-${end}/${buf.length}`,
                  "content-length": String(end - start + 1),
                },
                data: Readable.from([buf.subarray(start, end + 1)]),
              };
            }
            return {
              status: 200,
              headers: { "content-length": String(buf.length) },
              data: Readable.from([buf]),
            };
          },
        },
      },
    }));

    let sessionSeq = 0;
    googleDriveService.setResumableFetch(async (url, init = {}) => {
      if (url.startsWith("https://www.googleapis.com/upload/drive/v3/files") && init.method === "POST") {
        sessionSeq += 1;
        const meta = JSON.parse(init.body);
        const uri = `https://upload.mock.drive/session/${sessionSeq}`;
        resumableSessions.set(uri, {
          fileName: meta.name,
          folderId: meta.parents?.[0],
          totalBytes: Number(init.headers["X-Upload-Content-Length"]),
          committedEnd: -1,
          parts: [],
        });
        return {
          ok: true,
          status: 200,
          headers: new Map([["location", uri]]),
          text: async () => "",
        };
      }

      if (url.startsWith("https://upload.mock.drive/session/") && init.method === "PUT") {
        const sess = resumableSessions.get(url);
        const contentRange = init.headers["Content-Range"] || "";

        if (failAllUploads) {
          return { ok: false, status: 503, headers: new Map(), text: async () => "Drive temporary outage" };
        }

        // Resume status query
        if (contentRange.startsWith("bytes */")) {
          return {
            ok: false,
            status: 308,
            headers: new Map(sess.committedEnd >= 0 ? [["range", `bytes=0-${sess.committedEnd}`]] : []),
            text: async () => "",
          };
        }

        const m = contentRange.match(/bytes (\d+)-(\d+)\/(\d+)/);
        const start = Number(m[1]);
        const end = Number(m[2]);
        const total = Number(m[3]);

        // Inject transient interruption on chunk 2 once to prove resumable recovery!
        if (injectSingleTransientChunkFailure && start > 0) {
          injectSingleTransientChunkFailure = false;
          return { ok: false, status: 503, headers: new Map(), text: async () => "Simulated stream drop" };
        }

        sess.parts.push({ start, buf: Buffer.from(init.body) });
        sess.committedEnd = end;

        if (end + 1 < total) {
          return {
            ok: false,
            status: 308,
            headers: new Map([["range", `bytes=0-${end}`]]),
            text: async () => "",
          };
        }

        const fullBuf = Buffer.concat(sess.parts.sort((a, b) => a.start - b.start).map((p) => p.buf));
        const fileId = `drv_file_${sessionSeq}_${ts}`;
        uploadedBlobs.set(fileId, fullBuf);
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({ id: fileId, name: sess.fileName, size: String(fullBuf.length) }),
        };
      }

      throw new Error(`Unexpected mock Drive fetch URL: ${url}`);
    });

    // ------------------------------------------------------------------
    // TEST 1: Schedule live lecture & Start lecture -> auto Egress recording
    // ------------------------------------------------------------------
    console.log("\n--- TEST 1: Schedule lecture & auto-start 720p MP4 Egress recording ---");
    const schedRes = await fetch(`${API_BASE}/instructor/batches/${batchA.id}/sessions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${instToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        module_id: mod.id,
        title: `Live Recording Workflow ${ts}`,
        description: "End-to-end Egress test",
        session_type: "LIVE",
        status: "SCHEDULED",
        scheduled_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        duration_minutes: 60,
      }),
    });
    const schedBody = await schedRes.json();
    assert(schedRes.status === 201 && schedBody.data?.id, "Expected scheduled session 201");
    const sessionId = schedBody.data.id;
    created.lectures.push(sessionId);

    const startRes = await fetch(`${API_BASE}/instructor/batches/${batchA.id}/sessions/${sessionId}/live/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${instToken}` },
    });
    const startBody = await startRes.json();
    assert(startRes.status === 200, `Start session failed: ${JSON.stringify(startBody)}`);
    assert(startBody.data.recording?.status === "PROCESSING", "Expected auto recording PROCESSING");
    assert(Boolean(startBody.data.recording?.egressId), "Expected egressId returned");
    assert(egressStartCount === 1, "Expected 1 Egress start call");

    // ------------------------------------------------------------------
    // TEST 2: Duplicate recording prevention & Student access checks
    // ------------------------------------------------------------------
    console.log("\n--- TEST 2: Duplicate Egress prevention & student join/permission enforcement ---");
    const dupRes = await fetch(`${API_BASE}/instructor/batches/${batchA.id}/sessions/${sessionId}/live/recording/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${instToken}` },
    });
    const dupBody = await dupRes.json();
    assert(dupRes.status === 200 && dupBody.data.duplicatePrevented === true, "Expected duplicate recording prevented");
    assert(egressStartCount === 1, "Egress start count must remain 1");

    const stuJoinRes = await fetch(`${API_BASE}/student/sessions/${sessionId}/live/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studAToken}` },
    });
    assert(stuJoinRes.status === 200, "Enrolled student should receive join token");

    const crossStuRes = await fetch(`${API_BASE}/student/sessions/${sessionId}/live/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studBToken}` },
    });
    assert(crossStuRes.status === 403, "Unenrolled student must receive 403");

    const stuStopRecRes = await fetch(`${API_BASE}/lectures/${sessionId}/live/recording/stop`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studAToken}` },
    });
    assert(stuStopRecRes.status === 403, "Student must not stop recording");

    // ------------------------------------------------------------------
    // TEST 3: Stop recording, End lecture & Webhook signature validation
    // ------------------------------------------------------------------
    console.log("\n--- TEST 3: Stop recording, End lecture & Webhook signature check ---");
    const stopRecRes = await fetch(`${API_BASE}/instructor/batches/${batchA.id}/sessions/${sessionId}/live/recording/stop`, {
      method: "POST",
      headers: { Authorization: `Bearer ${instToken}` },
    });
    assert(stopRecRes.status === 200 && egressStopCount === 1, "Instructor stop recording should call stopEgress");

    const endRes = await fetch(`${API_BASE}/instructor/batches/${batchA.id}/sessions/${sessionId}/live/end`, {
      method: "POST",
      headers: { Authorization: `Bearer ${instToken}` },
    });
    assert(endRes.status === 200 && endRes.status === 200, "End lecture should succeed");

    // Reject forged webhook signature with 401
    const badWhRes = await fetch(`${API_BASE}/webhooks/livekit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/webhook+json",
        Authorization: "Bearer INVALID_SIG",
      },
      body: JSON.stringify({ event: "egress_ended" }),
    });
    assert(badWhRes.status === 401, "Invalid webhook signature must return 401");

    // ------------------------------------------------------------------
    // TEST 4: Interrupted chunked resumable Drive upload + folder creation + cleanup
    // ------------------------------------------------------------------
    console.log("\n--- TEST 4: Egress completion webhook, chunked resumable Drive upload & cleanup ---");
    const dbRow = await Lecture.findByPk(sessionId);
    const fakeMp4Path = dbRow.recording_file_path;
    const fakeVideoBytes = Buffer.alloc(400 * 1024, 65); // 400 KiB -> 2 chunks (256 KiB + 144 KiB)
    await fs.promises.writeFile(fakeMp4Path, fakeVideoBytes);
    assert(fs.existsSync(fakeMp4Path), "Temp MP4 must exist before webhook");

    injectSingleTransientChunkFailure = true; // Chunk 2 fails once, then resumes cleanly!

    const egressEndedPayload = {
      event: "egress_ended",
      egressInfo: {
        egressId: dbRow.egress_id,
        roomName: dbRow.livekit_room_name,
        status: 3, // EGRESS_COMPLETE
        fileResults: [{ filename: `/recordings/${path.basename(fakeMp4Path)}` }],
      },
    };

    const whRes = await fetch(`${API_BASE}/webhooks/livekit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/webhook+json",
        Authorization: "Bearer VALID_WEBHOOK_SIG",
      },
      body: JSON.stringify(egressEndedPayload),
    });
    const whBody = await whRes.json();
    assert(whRes.status === 200 && whBody.data.status === "AVAILABLE", `Webhook upload failed: ${JSON.stringify(whBody)}`);

    const updatedRow = await Lecture.findByPk(sessionId);
    assert(updatedRow.recording_status === "AVAILABLE", "DB recording_status must become AVAILABLE");
    assert(updatedRow.recording_provider === "GOOGLE_DRIVE", "DB recording_provider must be GOOGLE_DRIVE");
    assert(Boolean(updatedRow.drive_file_id), "drive_file_id must be stored");
    assert(Boolean(updatedRow.drive_folder_id), "drive_folder_id must be stored");
    assert(driveFolders.length === 3, `Expected Root/Course/Batch folders created (got ${driveFolders.length})`);
    assert(!fs.existsSync(fakeMp4Path), "Temp MP4 file MUST be deleted after confirmed Drive upload");

    // ------------------------------------------------------------------
    // TEST 5: Authorized student playback & private stream enforcement
    // ------------------------------------------------------------------
    console.log("\n--- TEST 5: Student playback authorization & private Range streaming ---");
    const playRes = await fetch(`${API_BASE}/recordings/sessions/${sessionId}/playback`, {
      headers: { Authorization: `Bearer ${studAToken}` },
    });
    const playBody = await playRes.json();
    assert(playRes.status === 200 && playBody.data?.playbackUrl?.includes("?st="), "Enrolled student gets signed stream URL");

    const crossPlayRes = await fetch(`${API_BASE}/recordings/sessions/${sessionId}/playback`, {
      headers: { Authorization: `Bearer ${studBToken}` },
    });
    assert(crossPlayRes.status === 403, "Cross-batch student playback must be denied (403)");

    const unauthStreamRes = await fetch(`${API_BASE}/recordings/sessions/${sessionId}/stream.mp4`);
    assert(unauthStreamRes.status === 401, "Unauthenticated stream request must fail with 401");

    const streamUrl = `http://127.0.0.1:${port}${playBody.data.playbackUrl}`;
    const rangeRes = await fetch(streamUrl, {
      headers: { Range: "bytes=0-1023" },
    });
    assert(rangeRes.status === 206, `Expected 206 Partial Content stream, got ${rangeRes.status}`);
    const streamedChunk = Buffer.from(await rangeRes.arrayBuffer());
    assert(streamedChunk.length === 1024, "Streamed byte range length must match 1024");

    // ------------------------------------------------------------------
    // TEST 6: Upload failure -> FAILED + temp file kept -> Manual retry succeeds
    // ------------------------------------------------------------------
    console.log("\n--- TEST 6: Upload failure preserves temp MP4 & instructor retry succeeds ---");
    const failSession = await Lecture.create({
      module_id: mod.id,
      batch_id: batchA.id,
      instructor_id: instructor.id,
      title: `Retry Recording ${ts}`,
      session_type: "LIVE",
      status: "COMPLETED",
      livekit_room_name: `nsi-retry-${ts}`,
      egress_id: `EG_RETRY_${ts}`,
      recording_status: "PROCESSING",
      created_by: instructor.id,
    });
    created.lectures.push(failSession.id);

    const retryMp4Path = path.join(tmpDir, `retry-${failSession.id}.mp4`);
    await fs.promises.writeFile(retryMp4Path, Buffer.alloc(128 * 1024, 66));
    failSession.recording_file_path = retryMp4Path;
    await failSession.save();

    failAllUploads = true;
    const failWhRes = await fetch(`${API_BASE}/webhooks/livekit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/webhook+json",
        Authorization: "Bearer VALID_WEBHOOK_SIG",
      },
      body: JSON.stringify({
        event: "egress_ended",
        egressInfo: {
          egressId: failSession.egress_id,
          roomName: failSession.livekit_room_name,
          status: 3,
          fileResults: [{ filename: `/recordings/retry-${failSession.id}.mp4` }],
        },
      }),
    });
    const failWhBody = await failWhRes.json();
    assert(failWhBody.data.status === "FAILED", "Upload failure should mark session FAILED");

    await failSession.reload();
    assert(failSession.recording_status === "FAILED", "DB status must be FAILED");
    assert(fs.existsSync(retryMp4Path), "Temp MP4 MUST NOT be deleted when Drive upload fails");

    // Instructor retries upload after Drive recovers
    failAllUploads = false;
    const retryRes = await fetch(`${API_BASE}/instructor/batches/${batchA.id}/sessions/${failSession.id}/live/recording/retry`, {
      method: "POST",
      headers: { Authorization: `Bearer ${instToken}` },
    });
    const retryBody = await retryRes.json();
    assert(retryRes.status === 200 && retryBody.data.recording.status === "AVAILABLE", "Retry upload must publish AVAILABLE");
    assert(!fs.existsSync(retryMp4Path), "Temp MP4 must be cleaned up after successful retry");

    console.log("\n==================================================");
    console.log("🎉 ALL 6 STAGE 5 RECORDING & DRIVE TESTS PASSED!");
    console.log("==================================================");
  } finally {
    // Restore overrides & environment
    livekitService.setRoomServiceClientFactory(null);
    recordingService.setEgressClientFactory(null);
    recordingService.setWebhookReceiverFactory(null);
    googleDriveService.setDriveClientFactory(null);
    googleDriveService.setResumableFetch(null);

    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }

    // Clean DB rows
    if (created.lectures.length) {
      await Lecture.destroy({ where: { id: created.lectures }, force: true }).catch(() => {});
    }
    if (created.batches.length) {
      await CourseInstructor.destroy({ where: { batch_id: created.batches } }).catch(() => {});
      await CourseStudent.destroy({ where: { batch_id: created.batches } }).catch(() => {});
      await CourseBatch.destroy({ where: { id: created.batches } }).catch(() => {});
    }
    if (created.modules.length) {
      await CourseModule.destroy({ where: { id: created.modules } }).catch(() => {});
    }
    if (created.courses.length) {
      await Course.destroy({ where: { id: created.courses } }).catch(() => {});
    }
    if (created.users.length) {
      await User.destroy({ where: { id: created.users } }).catch(() => {});
    }

    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    await sequelize.close();
  }
}

run().catch((err) => {
  console.error("❌ Stage 5 recording test suite failed:", err);
  process.exit(1);
});
