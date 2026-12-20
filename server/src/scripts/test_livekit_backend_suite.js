/**
 * Comprehensive Backend Verification Suite for Stage 2 LiveKit Infrastructure
 *
 * Tests:
 * 1. Configuration validation (missing vars -> 503, invalid URL/TTL, ws/http normalization).
 * 2. Deterministic & opaque room name consistency (no PII, consistent across retries).
 * 3. Room creation idempotency, transient retry, and transaction rollback on upstream failure.
 * 4. Concurrent start safety (prevents duplicate LIVE transitions).
 * 5. Cryptographic LiveKit JWT verification (TokenVerifier): expiration, identity, and role permissions.
 * 6. Client payload tampering prevention (ignores client identity, role, roomName, permissions).
 * 7. Cross-batch isolation, unassigned instructor rejection, proxy mode block, and time-window checks.
 * 8. End-session room cleanup & non-corrupting failure handling.
 */

require("dotenv").config();
const http = require("http");
const jwt = require("jsonwebtoken");
const app = require("../app");
const sequelize = require("../config/database");
const { getLiveKitConfig, normalizeLiveKitUrls } = require("../config/livekit");
const livekitService = require("../services/livekit.service");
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
  console.log("🎥 STAGE 2: LIVEKIT BACKEND INFRASTRUCTURE SUITE");
  console.log("==================================================");

  await sequelize.authenticate();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const API_BASE = `http://127.0.0.1:${port}/api`;

  // Save original env vars to restore cleanly
  const savedEnv = {
    LIVEKIT_URL: process.env.LIVEKIT_URL,
    LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY,
    LIVEKIT_API_SECRET: process.env.LIVEKIT_API_SECRET,
    LIVEKIT_TOKEN_TTL: process.env.LIVEKIT_TOKEN_TTL,
    LIVEKIT_ROOM_PREFIX: process.env.LIVEKIT_ROOM_PREFIX,
    LIVEKIT_JOIN_EARLY_MINUTES: process.env.LIVEKIT_JOIN_EARLY_MINUTES,
    LIVEKIT_JOIN_GRACE_MINUTES: process.env.LIVEKIT_JOIN_GRACE_MINUTES,
  };

  const TEST_API_KEY = "devkey_nsi_test";
  const TEST_API_SECRET = "devsecret_nsi_test_must_be_at_least_32_bytes_long";

  const ts = Date.now();
  const created = {
    users: [],
    courses: [],
    batches: [],
    modules: [],
    lectures: [],
  };

  try {
    // ------------------------------------------------------------------
    // TEST 1: Configuration Validation & URL Normalization
    // ------------------------------------------------------------------
    console.log("\n--- TEST 1: LiveKit configuration validation ---");
    delete process.env.LIVEKIT_URL;
    delete process.env.LIVEKIT_API_KEY;
    delete process.env.LIVEKIT_API_SECRET;

    let missingCfgErr = null;
    try {
      getLiveKitConfig({ requireConfigured: true });
    } catch (e) {
      missingCfgErr = e;
    }
    assert(missingCfgErr && missingCfgErr.status === 503, "Missing config must throw 503");

    process.env.LIVEKIT_URL = "ftp://invalid.example.com";
    process.env.LIVEKIT_API_KEY = TEST_API_KEY;
    process.env.LIVEKIT_API_SECRET = TEST_API_SECRET;
    process.env.LIVEKIT_TOKEN_TTL = "invalid_ttl";

    const invalidCfg = getLiveKitConfig({ requireConfigured: false });
    assert(!invalidCfg.isConfigured && invalidCfg.errors.length >= 2, "Invalid URL and TTL must fail validation");

    const normWss = normalizeLiveKitUrls("https://livekit.nsiit.test/");
    assert(normWss.clientUrl === "wss://livekit.nsiit.test" && normWss.serverUrl === "https://livekit.nsiit.test", "HTTPS should normalize to wss:// client and https:// server");
    const normWs = normalizeLiveKitUrls("ws://localhost:7880");
    assert(normWs.clientUrl === "ws://localhost:7880" && normWs.serverUrl === "http://localhost:7880", "WS should normalize to ws:// client and http:// server");

    // Set valid test config
    process.env.LIVEKIT_URL = "wss://livekit.nsiit.test";
    process.env.LIVEKIT_API_KEY = TEST_API_KEY;
    process.env.LIVEKIT_API_SECRET = TEST_API_SECRET;
    process.env.LIVEKIT_TOKEN_TTL = "1h";
    process.env.LIVEKIT_ROOM_PREFIX = "nsi-test";
    process.env.LIVEKIT_JOIN_EARLY_MINUTES = "15";
    process.env.LIVEKIT_JOIN_GRACE_MINUTES = "60";

    const validCfg = getLiveKitConfig({ requireConfigured: true });
    assert(validCfg.isConfigured && validCfg.tokenTtlMs === 3600000, "Valid config should parse 1h TTL to 3600000ms");
    console.log("✔ TEST 1 PASSED: Configuration validation & URL normalization verified.");

    // ------------------------------------------------------------------
    // Seed Isolated Test Entities
    // ------------------------------------------------------------------
    const [adminRole, instructorRole, studentRole] = await Promise.all([
      UserRole.findOne({ where: { name: "ADMIN" } }),
      UserRole.findOne({ where: { name: "INSTRUCTOR" } }),
      UserRole.findOne({ where: { name: "STUDENT" } }),
    ]);

    const adminUser = await User.create({
      first_name: "LkAdmin",
      last_name: `T${ts}`,
      email: `lk_admin_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: adminRole.id,
      status: "ACTIVE",
      contact_no: "9111111101",
      gender: "OTHER",
    });
    created.users.push(adminUser.id);

    const instructor1 = await User.create({
      first_name: "LkInstOne",
      last_name: `T${ts}`,
      email: `lk_inst1_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: instructorRole.id,
      status: "ACTIVE",
      contact_no: "9111111102",
      gender: "MALE",
    });
    created.users.push(instructor1.id);

    const instructor2 = await User.create({
      first_name: "LkInstTwo",
      last_name: `T${ts}`,
      email: `lk_inst2_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: instructorRole.id,
      status: "ACTIVE",
      contact_no: "9111111103",
      gender: "FEMALE",
    });
    created.users.push(instructor2.id);

    const studentA = await User.create({
      first_name: "LkStudA",
      last_name: `T${ts}`,
      email: `lk_studa_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: studentRole.id,
      status: "ACTIVE",
      contact_no: "9111111104",
      gender: "FEMALE",
    });
    created.users.push(studentA.id);

    const studentB = await User.create({
      first_name: "LkStudB",
      last_name: `T${ts}`,
      email: `lk_studb_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: studentRole.id,
      status: "ACTIVE",
      contact_no: "9111111105",
      gender: "MALE",
    });
    created.users.push(studentB.id);

    await Promise.all([
      adminUser.reload(),
      instructor1.reload(),
      instructor2.reload(),
      studentA.reload(),
      studentB.reload(),
    ]);

    const adminToken = makeLmsToken(adminUser, "ADMIN");
    const inst1Token = makeLmsToken(instructor1, "INSTRUCTOR");
    const inst2Token = makeLmsToken(instructor2, "INSTRUCTOR");
    const studAToken = makeLmsToken(studentA, "STUDENT");
    const studBToken = makeLmsToken(studentB, "STUDENT");

    const course = await Course.create({
      code: `LK-${ts.toString().slice(-6)}`,
      name: `LiveKit Test Course ${ts}`,
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    created.courses.push(course.id);

    const mod = await CourseModule.create({
      course_id: course.id,
      name: `LK Module ${ts}`,
      display_order: 1,
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    created.modules.push(mod.id);

    const batchA = await CourseBatch.create({
      course_id: course.id,
      name: `LKBatchA${ts}`,
      start_date: "2026-06-01",
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    await batchA.reload();
    created.batches.push(batchA.id);

    const batchB = await CourseBatch.create({
      course_id: course.id,
      name: `LKBatchB${ts}`,
      start_date: "2026-07-01",
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    await batchB.reload();
    created.batches.push(batchB.id);

    await CourseInstructor.bulkCreate([
      { batch_id: batchA.id, instructor_id: instructor1.id, status: "ACTIVE", assigned_by: adminUser.id },
      { batch_id: batchB.id, instructor_id: instructor2.id, status: "ACTIVE", assigned_by: adminUser.id },
    ]);

    await CourseStudent.bulkCreate([
      { batch_id: batchA.id, student_id: studentA.id, enrollment_date: "2026-06-01", status: "ACTIVE", created_by: adminUser.id },
      { batch_id: batchB.id, student_id: studentB.id, enrollment_date: "2026-07-01", status: "ACTIVE", created_by: adminUser.id },
    ]);

    const now = Date.now();
    const liveSessionA = await Lecture.create({
      module_id: mod.id,
      batch_id: batchA.id,
      instructor_id: instructor1.id,
      title: `SecretCourseTitleShouldNotBeInRoomName ${ts}`,
      session_type: "LIVE",
      status: "SCHEDULED",
      scheduled_at: new Date(now + 5 * 60 * 1000), // starts in 5m (inside 15m early window)
      duration_minutes: 60,
      created_by: instructor1.id,
    });
    created.lectures.push(liveSessionA.id);

    const earlySessionA = await Lecture.create({
      module_id: mod.id,
      batch_id: batchA.id,
      instructor_id: instructor1.id,
      title: `Future Session ${ts}`,
      session_type: "LIVE",
      status: "LIVE",
      scheduled_at: new Date(now + 120 * 60 * 1000), // 2h in future (outside 15m window)
      duration_minutes: 60,
      livekit_room_name: `nsi-test-b${batchA.id}-s-future-${ts}`,
      created_by: instructor1.id,
    });
    created.lectures.push(earlySessionA.id);

    const recordedSessionA = await Lecture.create({
      module_id: mod.id,
      batch_id: batchA.id,
      instructor_id: instructor1.id,
      title: `Recorded Session ${ts}`,
      session_type: "RECORDED",
      status: "PUBLISHED",
      recording_url: "https://example.com/rec.mp4",
      recording_status: "AVAILABLE",
      created_by: instructor1.id,
    });
    created.lectures.push(recordedSessionA.id);

    // ------------------------------------------------------------------
    // Mock RoomServiceClient to verify idempotency, retries, cleanup
    // ------------------------------------------------------------------
    const activeRooms = new Map();
    let createAttempts = 0;
    let simulateNextCreateTransientFailure = false;
    let simulatePermanentCreateFailure = false;
    let simulateDeleteFailure = false;
    let deleteCallCount = 0;

    livekitService.setRoomServiceClientFactory(() => ({
      createRoom: async ({ name, emptyTimeout, departureTimeout, metadata }) => {
        createAttempts += 1;
        if (simulatePermanentCreateFailure) {
          const err = new Error("LiveKit upstream unavailable");
          err.status = 502;
          throw err;
        }
        if (simulateNextCreateTransientFailure) {
          simulateNextCreateTransientFailure = false;
          const err = new Error("fetch failed");
          err.code = "ECONNRESET";
          throw err;
        }
        if (activeRooms.has(name)) {
          const dupErr = new Error("room already exists");
          dupErr.status = 409;
          throw dupErr;
        }
        const room = {
          sid: `RM_${name.slice(-8)}`,
          name,
          emptyTimeout,
          departureTimeout,
          metadata,
          numParticipants: 0,
        };
        activeRooms.set(name, room);
        return room;
      },
      listRooms: async (names) => {
        if (!Array.isArray(names) || names.length === 0) {
          return Array.from(activeRooms.values());
        }
        return names.map((n) => activeRooms.get(n)).filter(Boolean);
      },
      deleteRoom: async (name) => {
        deleteCallCount += 1;
        if (simulateDeleteFailure) {
          const err = new Error("Cleanup connection timeout");
          err.status = 500;
          throw err;
        }
        if (!activeRooms.has(name)) {
          const notFound = new Error("requested room does not exist");
          notFound.status = 404;
          throw notFound;
        }
        activeRooms.delete(name);
      },
    }));

    // ------------------------------------------------------------------
    // TEST 2: Deterministic & Opaque Room Name Consistency
    // ------------------------------------------------------------------
    console.log("\n--- TEST 2: Deterministic room name consistency ---");
    const rName1 = livekitService.buildDeterministicRoomName({
      sessionId: liveSessionA.id,
      batchId: batchA.id,
    });
    const rName2 = livekitService.buildDeterministicRoomName({
      sessionId: liveSessionA.id,
      batchId: batchA.id,
    });
    assert(rName1 === rName2, "Room name must be deterministic across calls");
    assert(rName1.startsWith("nsi-test-"), `Room name must use LIVEKIT_ROOM_PREFIX, got ${rName1}`);
    assert(!rName1.includes("SecretCourseTitle"), "Room name must not leak session title/PII");

    // Verify room creation idempotency + transient retry
    simulateNextCreateTransientFailure = true;
    const roomRes1 = await livekitService.ensureRoom(rName1);
    const roomRes2 = await livekitService.ensureRoom(rName1); // already exists -> listRooms fallback
    assert(roomRes1.name === rName1 && roomRes2.name === rName1, "ensureRoom must be idempotent");
    assert(createAttempts === 3, `Expected 3 createRoom calls (1 transient retry + 1 idempotent call), got ${createAttempts}`);
    activeRooms.clear();
    console.log("✔ TEST 2 PASSED: Room naming consistency, transient retry, and idempotency verified.");

    // ------------------------------------------------------------------
    // TEST 3: Missing Config Fails Safely on Endpoint (503) & Upstream Rollback
    // ------------------------------------------------------------------
    console.log("\n--- TEST 3: Missing config 503 & upstream failure rollback ---");
    process.env.LIVEKIT_API_SECRET = "";
    const resMissingCfg = await fetch(
      `${API_BASE}/instructor/batches/${batchA.id}/sessions/${liveSessionA.id}/live/start`,
      { method: "POST", headers: { Authorization: `Bearer ${inst1Token}` } }
    );
    const bodyMissingCfg = await resMissingCfg.json();
    assert(resMissingCfg.status === 503, `Expected 503 when secret missing, got ${resMissingCfg.status}`);
    assert(!JSON.stringify(bodyMissingCfg).includes(TEST_API_SECRET), "Response must never contain secrets");

    process.env.LIVEKIT_API_SECRET = TEST_API_SECRET;
    simulatePermanentCreateFailure = true;
    const resUpstreamFail = await fetch(
      `${API_BASE}/instructor/batches/${batchA.id}/sessions/${liveSessionA.id}/live/start`,
      { method: "POST", headers: { Authorization: `Bearer ${inst1Token}` } }
    );
    assert(resUpstreamFail.status === 502, `Expected 502 on LiveKit upstream failure, got ${resUpstreamFail.status}`);
    await liveSessionA.reload();
    assert(liveSessionA.status === "SCHEDULED", `Session must remain SCHEDULED after rollback, got ${liveSessionA.status}`);
    simulatePermanentCreateFailure = false;
    console.log("✔ TEST 3 PASSED: Missing config returns 503 and LiveKit failure rolls back session state.");

    // ------------------------------------------------------------------
    // TEST 4: Student Cannot Join Before Instructor Starts (409) & Record Type Check
    // ------------------------------------------------------------------
    console.log("\n--- TEST 4: Pre-start student rejection & RECORDED session rejection ---");
    const resNotStarted = await fetch(`${API_BASE}/student/sessions/${liveSessionA.id}/live/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studAToken}` },
    });
    assert(resNotStarted.status === 409, `Expected 409 before session starts, got ${resNotStarted.status}`);

    const resRecorded = await fetch(`${API_BASE}/student/sessions/${recordedSessionA.id}/live/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studAToken}` },
    });
    assert(resRecorded.status === 409, `Expected 409 for RECORDED session, got ${resRecorded.status}`);
    console.log("✔ TEST 4 PASSED: Unstarted and RECORDED sessions blocked cleanly.");

    // ------------------------------------------------------------------
    // TEST 5: Concurrent Start Safety & Unassigned Instructor Block
    // ------------------------------------------------------------------
    console.log("\n--- TEST 5: Concurrent start safety & unassigned instructor rejection ---");
    const resWrongInstStart = await fetch(
      `${API_BASE}/instructor/batches/${batchA.id}/sessions/${liveSessionA.id}/live/start`,
      { method: "POST", headers: { Authorization: `Bearer ${inst2Token}` } }
    );
    assert(resWrongInstStart.status === 403, `Expected 403 for unassigned instructor, got ${resWrongInstStart.status}`);

    const [startResA, startResB] = await Promise.all([
      fetch(`${API_BASE}/instructor/batches/${batchA.id}/sessions/${liveSessionA.id}/live/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${inst1Token}` },
      }),
      fetch(`${API_BASE}/instructor/batches/${batchA.id}/sessions/${liveSessionA.id}/live/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${inst1Token}` },
      }),
    ]);
    const statuses = [startResA.status, startResB.status].sort();
    assert(statuses[0] === 200 && statuses[1] === 409, `Expected one 200 and one 409 on concurrent start, got ${statuses}`);
    await liveSessionA.reload();
    assert(liveSessionA.status === "LIVE" && liveSessionA.livekit_room_name, "Session must be LIVE with persisted room name");
    console.log("✔ TEST 5 PASSED: Concurrent starts serialized safely and unassigned instructor blocked.");

    // ------------------------------------------------------------------
    // TEST 6: Token Generation, Expiration, Permissions & Tamper Resistance
    // ------------------------------------------------------------------
    console.log("\n--- TEST 6: Token verification, expiration & role permissions ---");
    const { TokenVerifier } = await livekitService.loadLiveKitSdk();
    const verifier = new TokenVerifier(TEST_API_KEY, TEST_API_SECRET);

    // Instructor token request with malicious client overrides (must be ignored!)
    const resInstTok = await fetch(
      `${API_BASE}/instructor/batches/${batchA.id}/sessions/${liveSessionA.id}/live/token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${inst1Token}`,
        },
        body: JSON.stringify({
          identity: "spoofed_admin",
          role: "ADMIN",
          roomName: "hacked_room",
          batch_id: batchB.id,
        }),
      }
    );
    const instTokBody = await resInstTok.json();
    assert(resInstTok.status === 200, `Expected 200 for instructor token, got ${resInstTok.status}`);
    assert(!JSON.stringify(instTokBody).includes(TEST_API_SECRET), "Response must never include API secret");
    assert(!JSON.stringify(instTokBody).includes(TEST_API_KEY), "Response must never include API key");

    const instClaims = await verifier.verify(instTokBody.data.token);
    assert(instClaims.sub === `user_${instructor1.id}`, `Expected identity user_${instructor1.id}, got ${instClaims.sub}`);
    assert(instClaims.video.room === liveSessionA.livekit_room_name, "Instructor token room mismatch");
    assert(instClaims.video.roomAdmin === true, "Instructor must have roomAdmin=true");
    assert(instClaims.video.canPublish === true && instClaims.video.canSubscribe === true, "Instructor publish/subscribe required");
    assert(instClaims.video.canPublishSources.includes("screen_share"), "Instructor must be allowed to screen share");
    assert(instClaims.video.canPublishSources.includes("camera") && instClaims.video.canPublishSources.includes("microphone"), "Instructor must be allowed camera and microphone");
    assert(instClaims.exp - instClaims.nbf === 3600, `Expected 3600s TTL (1h), got ${instClaims.exp - instClaims.nbf}`);

    // Student A token request (also trying to spoof instructor privileges)
    const resStudATok = await fetch(`${API_BASE}/student/sessions/${liveSessionA.id}/live/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${studAToken}`,
      },
      body: JSON.stringify({
        identity: `user_${instructor1.id}`,
        role: "INSTRUCTOR",
        roomAdmin: true,
        roomName: "arbitrary_room",
      }),
    });
    const studATokBody = await resStudATok.json();
    assert(resStudATok.status === 200, `Expected 200 for Student A token, got ${resStudATok.status}`);
    assert(studATokBody.data.url === "wss://livekit.nsiit.test", "Client URL must be wss://");

    const studClaims = await verifier.verify(studATokBody.data.token);
    assert(studClaims.sub === `user_${studentA.id}`, `Expected identity user_${studentA.id}, got ${studClaims.sub}`);
    assert(studClaims.video.room === liveSessionA.livekit_room_name, "Student token room mismatch");
    assert(!studClaims.video.roomAdmin, "Student MUST NOT receive roomAdmin privilege");
    assert(!studClaims.video.roomCreate, "Student MUST NOT receive roomCreate privilege");
    assert(studClaims.video.canPublish === true && studClaims.video.canSubscribe === true, "Student publish/subscribe required");
    assert(!studClaims.video.canPublishSources.includes("screen_share"), "Student MUST NOT have SCREEN_SHARE source by default");
    assert(studClaims.video.canPublishSources.includes("camera") && studClaims.video.canPublishSources.includes("microphone"), "Student should have camera and microphone sources");
    assert(studClaims.exp - studClaims.nbf === 3600, `Expected 3600s TTL (1h), got ${studClaims.exp - studClaims.nbf}`);
    console.log("✔ TEST 6 PASSED: LiveKit JWT signatures, TTL, and strict role permissions verified.");

    // ------------------------------------------------------------------
    // TEST 7: Cross-Batch Token Rejection, Join Window & Proxy Mode Block
    // ------------------------------------------------------------------
    console.log("\n--- TEST 7: Cross-batch token rejection, join window & proxy guard ---");
    const resCrossBatch = await fetch(`${API_BASE}/student/sessions/${liveSessionA.id}/live/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studBToken}` },
    });
    const crossBody = await resCrossBatch.json();
    assert(resCrossBatch.status === 403, `Expected 403 for Student B on Batch A session, got ${resCrossBatch.status}`);
    assert(!crossBody.message.includes(batchA.name), "403 must not reveal private batch name");

    const resTooEarly = await fetch(`${API_BASE}/student/sessions/${earlySessionA.id}/live/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studAToken}` },
    });
    assert(resTooEarly.status === 403, `Expected 403 outside join window, got ${resTooEarly.status}`);

    const resProxyBlocked = await fetch(`${API_BASE}/student/sessions/${liveSessionA.id}/live/token`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "x-student-id": String(studentA.id),
      },
    });
    assert(resProxyBlocked.status === 403, `Expected 403 when admin uses x-student-id proxy header, got ${resProxyBlocked.status}`);

    // Metadata retrieval check
    const resMeta = await fetch(`${API_BASE}/student/sessions/${liveSessionA.id}/live`, {
      headers: { Authorization: `Bearer ${studAToken}` },
    });
    const metaBody = await resMeta.json();
    assert(resMeta.status === 200 && metaBody.data?.canJoin === true && metaBody.data?.livekit?.roomActive === true, "Metadata must reflect active room");
    console.log("✔ TEST 7 PASSED: Cross-batch access, join window, proxy block, and metadata verified.");

    // ------------------------------------------------------------------
    // TEST 8: Ending Lecture, Room Cleanup & Post-End Token Denial
    // ------------------------------------------------------------------
    console.log("\n--- TEST 8: End lecture, room cleanup & post-end token refusal ---");
    // Verify delete failure does not corrupt COMPLETED DB state
    simulateDeleteFailure = true;
    const resEnd = await fetch(
      `${API_BASE}/instructor/batches/${batchA.id}/sessions/${liveSessionA.id}/live/end`,
      { method: "POST", headers: { Authorization: `Bearer ${inst1Token}` } }
    );
    const endBody = await resEnd.json();
    assert(resEnd.status === 200, `Expected 200 even if room cleanup warns, got ${resEnd.status}`);
    assert(endBody.data?.session?.status === "COMPLETED", "Session must transition to COMPLETED");
    assert(endBody.data?.roomCleanup?.closed === false && endBody.data?.roomCleanup?.warning, "Cleanup failure must be reported safely");
    simulateDeleteFailure = false;

    // Subsequent end attempt -> 409
    const resEndAgain = await fetch(
      `${API_BASE}/instructor/batches/${batchA.id}/sessions/${liveSessionA.id}/live/end`,
      { method: "POST", headers: { Authorization: `Bearer ${inst1Token}` } }
    );
    assert(resEndAgain.status === 409, `Expected 409 ending already COMPLETED session, got ${resEndAgain.status}`);

    // Post-end student token request -> 409
    const resPostEndToken = await fetch(`${API_BASE}/student/sessions/${liveSessionA.id}/live/token`, {
      method: "POST",
      headers: { Authorization: `Bearer ${studAToken}` },
    });
    assert(resPostEndToken.status === 409, `Expected 409 requesting token after class ended, got ${resPostEndToken.status}`);

    // Also test clean deleteRoom path on earlySessionA via Admin /api/lectures/:id/live/end
    activeRooms.set(earlySessionA.livekit_room_name, { name: earlySessionA.livekit_room_name });
    const resAdminEnd = await fetch(`${API_BASE}/lectures/${earlySessionA.id}/live/end`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const adminEndBody = await resAdminEnd.json();
    assert(resAdminEnd.status === 200 && adminEndBody.data?.roomCleanup?.closed === true, "Admin end must cleanly delete room");
    assert(!activeRooms.has(earlySessionA.livekit_room_name), "Room must be removed from activeRooms");
    assert(deleteCallCount >= 2, "deleteRoom should have been invoked");
    console.log("✔ TEST 8 PASSED: End session, cleanup resilience, and post-end credential denial verified.");

    console.log("\n==================================================");
    console.log("🎉 ALL 8 LIVEKIT BACKEND TESTS PASSED SUCCESSFULLY!");
    console.log("==================================================");
  } finally {
    livekitService.setRoomServiceClientFactory(null);
    Object.entries(savedEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });

    if (created.lectures.length) {
      await Lecture.destroy({ where: { id: created.lectures } }).catch(() => {});
    }
    if (created.batches.length) {
      await CourseStudent.destroy({ where: { batch_id: created.batches } }).catch(() => {});
      await CourseInstructor.destroy({ where: { batch_id: created.batches } }).catch(() => {});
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
    server.close();
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ TEST RUN FAILED:", err);
    process.exit(1);
  });
