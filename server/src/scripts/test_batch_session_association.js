/**
 * Verification Suite for Batch-to-Session Association & Isolation
 *
 * Verifies:
 * 1. Instructor batch session creation stores batch_id properly.
 * 2. Instructor authorization prevents creating sessions for unassigned batches.
 * 3. Module and batch must belong to the same course (service + Sequelize model hook).
 * 4. Student upcoming-sessions returns only sessions for actively enrolled batches with accurate batch metadata.
 * 5. Batch-specific sessions do not leak across batches in upcoming-sessions, batch content, or progress endpoints.
 * 6. Historical / course-wide recorded lectures (batch_id = null) continue to work seamlessly.
 */

require("dotenv").config();
const http = require("http");
const jwt = require("jsonwebtoken");
const app = require("../app");
const sequelize = require("../config/database");
const {
  User,
  UserRole,
  Course,
  CourseBatch,
  CourseInstructor,
  CourseStudent,
  CourseModule,
  Lecture,
  SessionProgress,
  CourseProgress,
} = require("../models");

const makeToken = (user, roleName) =>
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

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
};

async function run() {
  console.log("==================================================");
  console.log("🧪 BATCH-TO-SESSION ASSOCIATION VERIFICATION SUITE");
  console.log("==================================================");

  await sequelize.authenticate();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const API_BASE = `http://127.0.0.1:${port}/api`;

  const ts = Date.now();
  const created = {
    users: [],
    courses: [],
    batches: [],
    modules: [],
    lectures: [],
  };

  try {
    const [adminRole, instructorRole, studentRole] = await Promise.all([
      UserRole.findOne({ where: { name: "ADMIN" } }),
      UserRole.findOne({ where: { name: "INSTRUCTOR" } }),
      UserRole.findOne({ where: { name: "STUDENT" } }),
    ]);

    // Create isolated test users
    const adminUser = await User.create({
      first_name: "TestAdmin",
      last_name: `Batch${ts}`,
      email: `test_admin_bs_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: adminRole.id,
      status: "ACTIVE",
      contact_no: "9000000001",
      gender: "OTHER",
    });
    created.users.push(adminUser.id);

    const instructor1 = await User.create({
      first_name: "TestInstOne",
      last_name: `Batch${ts}`,
      email: `test_inst1_bs_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: instructorRole.id,
      status: "ACTIVE",
      contact_no: "9000000002",
      gender: "MALE",
    });
    created.users.push(instructor1.id);

    const student1 = await User.create({
      first_name: "TestStudOne",
      last_name: `Batch${ts}`,
      email: `test_stud1_bs_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: studentRole.id,
      status: "ACTIVE",
      contact_no: "9000000003",
      gender: "FEMALE",
    });
    created.users.push(student1.id);

    const student2 = await User.create({
      first_name: "TestStudTwo",
      last_name: `Batch${ts}`,
      email: `test_stud2_bs_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: studentRole.id,
      status: "ACTIVE",
      contact_no: "9000000004",
      gender: "MALE",
    });
    created.users.push(student2.id);

    const studentDual = await User.create({
      first_name: "TestStudDual",
      last_name: `Batch${ts}`,
      email: `test_studdual_bs_${ts}@nsiit.com`,
      password: "hashed_dummy_password",
      role_id: studentRole.id,
      status: "ACTIVE",
      contact_no: "9000000005",
      gender: "OTHER",
    });
    created.users.push(studentDual.id);

    // Reload to get MySQL generated usernames
    await Promise.all([
      adminUser.reload(),
      instructor1.reload(),
      student1.reload(),
      student2.reload(),
      studentDual.reload(),
    ]);

    const adminToken = makeToken(adminUser, "ADMIN");
    const inst1Token = makeToken(instructor1, "INSTRUCTOR");
    const stud1Token = makeToken(student1, "STUDENT");
    const stud2Token = makeToken(student2, "STUDENT");
    const studDualToken = makeToken(studentDual, "STUDENT");

    // Create 2 courses
    const course1 = await Course.create({
      code: `BS1-${ts.toString().slice(-6)}`,
      name: `Batch Session Course 1 ${ts}`,
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    created.courses.push(course1.id);

    const course2 = await Course.create({
      code: `BS2-${ts.toString().slice(-6)}`,
      name: `Batch Session Course 2 ${ts}`,
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    created.courses.push(course2.id);

    // Create modules for Course 1 and Course 2
    const module1 = await CourseModule.create({
      course_id: course1.id,
      name: `Module C1 ${ts}`,
      display_order: 1,
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    created.modules.push(module1.id);

    const module2 = await CourseModule.create({
      course_id: course2.id,
      name: `Module C2 ${ts}`,
      display_order: 1,
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    created.modules.push(module2.id);

    // Create Batches: Batch 1A (Course 1), Batch 1B (Course 1), Batch 2A (Course 2)
    const batch1A = await CourseBatch.create({
      course_id: course1.id,
      name: `Alpha${ts}`,
      start_date: "2026-06-01",
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    await batch1A.reload();
    created.batches.push(batch1A.id);

    const batch1B = await CourseBatch.create({
      course_id: course1.id,
      name: `Beta${ts}`,
      start_date: "2026-07-01",
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    await batch1B.reload();
    created.batches.push(batch1B.id);

    const batch2A = await CourseBatch.create({
      course_id: course2.id,
      name: `Gamma${ts}`,
      start_date: "2026-08-01",
      status: "ACTIVE",
      created_by: adminUser.id,
    });
    await batch2A.reload();
    created.batches.push(batch2A.id);

    // Assign Instructor 1 ONLY to Batch 1A
    await CourseInstructor.create({
      batch_id: batch1A.id,
      instructor_id: instructor1.id,
      status: "ACTIVE",
      assigned_by: adminUser.id,
    });

    // Enroll Student 1 in Batch 1A, Student 2 in Batch 1B, StudentDual in BOTH 1A and 1B
    await CourseStudent.bulkCreate([
      {
        batch_id: batch1A.id,
        student_id: student1.id,
        enrollment_date: "2026-06-01",
        status: "ACTIVE",
        created_by: adminUser.id,
      },
      {
        batch_id: batch1B.id,
        student_id: student2.id,
        enrollment_date: "2026-07-01",
        status: "ACTIVE",
        created_by: adminUser.id,
      },
      {
        batch_id: batch1A.id,
        student_id: studentDual.id,
        enrollment_date: "2026-06-01",
        status: "ACTIVE",
        created_by: adminUser.id,
      },
      {
        batch_id: batch1B.id,
        student_id: studentDual.id,
        enrollment_date: "2026-07-01",
        status: "ACTIVE",
        created_by: adminUser.id,
      },
    ]);

    // Historical / course-wide recorded lecture (batch_id: null)
    const recordedLecture = await Lecture.create({
      module_id: module1.id,
      batch_id: null,
      title: `Historical Recorded Lecture ${ts}`,
      session_type: "RECORDED",
      status: "PUBLISHED",
      recording_url: "https://example.com/recorded.mp4",
      recording_status: "AVAILABLE",
      created_by: adminUser.id,
    });
    created.lectures.push(recordedLecture.id);

    // ------------------------------------------------------------
    // TEST 1: Instructor creates session for assigned Batch 1A
    // ------------------------------------------------------------
    console.log("\n--- TEST 1: Create session with assigned batch ---");
    const res1 = await fetch(`${API_BASE}/instructor/batches/${batch1A.id}/sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${inst1Token}`,
      },
      body: JSON.stringify({
        module_id: module1.id,
        title: `Live Class Batch 1A ${ts}`,
        session_type: "LIVE",
        scheduled_at: "2026-12-20T10:00:00Z",
        duration_minutes: 60,
        session_url: "https://meet.example.com/batch1a",
      }),
    });
    const body1 = await res1.json();
    assert(res1.status === 201, `Expected 201, got ${res1.status}: ${body1.message}`);
    assert(body1.data?.batch_id === batch1A.id, `Expected batch_id=${batch1A.id}, got ${body1.data?.batch_id}`);
    const session1AId = body1.data.id;
    created.lectures.push(session1AId);
    console.log("✔ TEST 1 PASSED: Session created with correct batch_id.");

    // ------------------------------------------------------------
    // TEST 2: Instructor unauthorized for Batch 1B
    // ------------------------------------------------------------
    console.log("\n--- TEST 2: Instructor authorization for unassigned batch ---");
    const res2 = await fetch(`${API_BASE}/instructor/batches/${batch1B.id}/sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${inst1Token}`,
      },
      body: JSON.stringify({
        module_id: module1.id,
        title: `Unauthorized Session ${ts}`,
        session_type: "LIVE",
      }),
    });
    assert(res2.status === 403, `Expected 403, got ${res2.status}`);
    console.log("✔ TEST 2 PASSED: Unassigned batch rejected with 403.");

    // ------------------------------------------------------------
    // TEST 3: Module & batch course mismatch rejected in API
    // ------------------------------------------------------------
    console.log("\n--- TEST 3: Module & batch course consistency check (API) ---");
    const res3 = await fetch(`${API_BASE}/instructor/batches/${batch1A.id}/sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${inst1Token}`,
      },
      body: JSON.stringify({
        module_id: module2.id,
        title: `Cross-Course Mismatch ${ts}`,
        session_type: "LIVE",
      }),
    });
    const body3 = await res3.json();
    assert(res3.status === 400, `Expected 400, got ${res3.status}: ${body3.message}`);
    console.log("✔ TEST 3 PASSED: Cross-course module/batch rejected with 400.");

    // ------------------------------------------------------------
    // TEST 4: Direct Sequelize model hook blocks course mismatch
    // ------------------------------------------------------------
    console.log("\n--- TEST 4: Sequelize model hook enforces module-batch course match ---");
    let hookRejected = false;
    try {
      const badLec = await Lecture.create({
        module_id: module2.id,
        batch_id: batch1A.id,
        title: "Invalid Direct Create",
        session_type: "LIVE",
        status: "PUBLISHED",
      });
      created.lectures.push(badLec.id);
    } catch (err) {
      hookRejected = true;
    }
    assert(hookRejected, "Expected Lecture.create to reject mismatched batch/module courses");
    console.log("✔ TEST 4 PASSED: Sequelize beforeSave hook blocked course mismatch.");

    // Create Batch 1B session via Admin (/api/modules/:moduleId/lectures)
    const resBatch1BSess = await fetch(`${API_BASE}/modules/${module1.id}/lectures`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        batch_id: batch1B.id,
        title: `Live Class Batch 1B ${ts}`,
        session_type: "LIVE",
        status: "PUBLISHED",
        scheduled_at: "2026-12-21T10:00:00Z",
        duration_minutes: 60,
        session_url: "https://meet.example.com/batch1b",
      }),
    });
    const body1B = await resBatch1BSess.json();
    assert(resBatch1BSess.status === 201, `Expected 201 for Batch 1B lecture, got ${resBatch1BSess.status}: ${body1B.message}`);
    const session1BId = body1B.data.id;
    created.lectures.push(session1BId);

    // ------------------------------------------------------------
    // TEST 5: Student upcoming-sessions strictly scoped to enrolled batches
    // ------------------------------------------------------------
    console.log("\n--- TEST 5: Student upcoming-sessions isolation ---");
    const resUp1 = await fetch(`${API_BASE}/student/upcoming-sessions`, {
      headers: { Authorization: `Bearer ${stud1Token}` },
    });
    const up1 = await resUp1.json();
    const up1Ids = (up1.data || []).map((s) => s.id);
    assert(up1Ids.includes(session1AId), "Student 1 should see Batch 1A session");
    assert(!up1Ids.includes(session1BId), "Student 1 must NOT see Batch 1B session");
    assert(!up1Ids.includes(recordedLecture.id), "Historical batch_id=null recorded lecture should not appear as batch-upcoming session");
    const up1Item = up1.data.find((s) => s.id === session1AId);
    assert(up1Item.batch_name === batch1A.name && up1Item.batch_code === batch1A.batch_code, "Batch metadata must match Batch 1A");

    const resUp2 = await fetch(`${API_BASE}/student/upcoming-sessions`, {
      headers: { Authorization: `Bearer ${stud2Token}` },
    });
    const up2 = await resUp2.json();
    const up2Ids = (up2.data || []).map((s) => s.id);
    assert(up2Ids.includes(session1BId), "Student 2 should see Batch 1B session");
    assert(!up2Ids.includes(session1AId), "Student 2 must NOT see Batch 1A session");
    const up2Item = up2.data.find((s) => s.id === session1BId);
    assert(up2Item.batch_name === batch1B.name && up2Item.batch_code === batch1B.batch_code, "Batch metadata must match Batch 1B");
    console.log("✔ TEST 5 PASSED: Upcoming sessions isolated per batch with exact batch metadata.");

    // ------------------------------------------------------------
    // TEST 6: Dual-batch student sees accurate per-session batch info (no courseBatchMap overwrite)
    // ------------------------------------------------------------
    console.log("\n--- TEST 6: Student enrolled in 2 batches of same course ---");
    const resUpDual = await fetch(`${API_BASE}/student/upcoming-sessions`, {
      headers: { Authorization: `Bearer ${studDualToken}` },
    });
    const upDual = await resUpDual.json();
    const dual1A = (upDual.data || []).find((s) => s.id === session1AId);
    const dual1B = (upDual.data || []).find((s) => s.id === session1BId);
    assert(dual1A && dual1A.batch_id === batch1A.id && dual1A.batch_name === batch1A.name, "Session 1A must map to Batch 1A");
    assert(dual1B && dual1B.batch_id === batch1B.id && dual1B.batch_name === batch1B.name, "Session 1B must map to Batch 1B");
    console.log("✔ TEST 6 PASSED: Dual-batch student sees accurate batch_id/name on each session.");

    // ------------------------------------------------------------
    // TEST 7: Student batch content includes batch sessions + recorded lectures, excludes other batches
    // ------------------------------------------------------------
    console.log("\n--- TEST 7: Student batch content isolation & recorded lecture preservation ---");
    const resContent1 = await fetch(`${API_BASE}/student/batches/${batch1A.id}/content`, {
      headers: { Authorization: `Bearer ${stud1Token}` },
    });
    const content1 = await resContent1.json();
    const content1LecIds = (content1.data?.modules || []).flatMap((m) => (m.lectures || []).map((l) => l.id));
    assert(content1LecIds.includes(session1AId), "Batch 1A content must include Session 1A");
    assert(content1LecIds.includes(recordedLecture.id), "Batch 1A content must include course-wide recorded lecture (batch_id=null)");
    assert(!content1LecIds.includes(session1BId), "Batch 1A content must NOT include Session 1B");
    console.log("✔ TEST 7 PASSED: Batch content isolates batch-specific sessions and preserves recorded lectures.");

    // ------------------------------------------------------------
    // TEST 8: Instructor batch content excludes other batches' sessions
    // ------------------------------------------------------------
    console.log("\n--- TEST 8: Instructor batch content isolation ---");
    const resInstContent = await fetch(`${API_BASE}/instructor/batches/${batch1A.id}/content`, {
      headers: { Authorization: `Bearer ${inst1Token}` },
    });
    const instContent = await resInstContent.json();
    const instLecIds = (instContent.data?.modules || []).flatMap((m) => (m.lectures || []).map((l) => l.id));
    assert(instLecIds.includes(session1AId), "Instructor Batch 1A content must include Session 1A");
    assert(instLecIds.includes(recordedLecture.id), "Instructor Batch 1A content must include recorded lecture");
    assert(!instLecIds.includes(session1BId), "Instructor Batch 1A content must NOT include Batch 1B session");
    console.log("✔ TEST 8 PASSED: Instructor batch content properly scoped.");

    // ------------------------------------------------------------
    // TEST 9: Progress/access endpoints block cross-batch access, allow course-wide recorded
    // ------------------------------------------------------------
    console.log("\n--- TEST 9: Progress access check prevents cross-batch access ---");
    const resCrossAccess = await fetch(`${API_BASE}/student/sessions/${session1AId}/access`, {
      method: "POST",
      headers: { Authorization: `Bearer ${stud2Token}` },
    });
    assert(resCrossAccess.status === 403, `Expected 403 for Student 2 accessing Batch 1A session, got ${resCrossAccess.status}`);

    const resRecAccess = await fetch(`${API_BASE}/student/sessions/${recordedLecture.id}/access`, {
      method: "POST",
      headers: { Authorization: `Bearer ${stud2Token}` },
    });
    assert(resRecAccess.status === 200, `Expected 200 for Student 2 accessing course-wide recorded lecture, got ${resRecAccess.status}`);

    // Student 1 course progress total_sessions should be 2 (recordedLecture + session1A), NOT 3
    assert(content1.data?.course_progress?.total_sessions === 2, `Expected total_sessions=2, got ${content1.data?.course_progress?.total_sessions}`);
    console.log("✔ TEST 9 PASSED: Cross-batch session access blocked and course_progress excludes other batches.");

    // ------------------------------------------------------------
    // TEST 10: Admin/Instructor lecture endpoints reject unauthorized batch_id & preserve course-wide
    // ------------------------------------------------------------
    console.log("\n--- TEST 10: Lecture API batch validation & backward compatibility ---");
    const resInstUpdateOther = await fetch(`${API_BASE}/lectures/${session1BId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${inst1Token}`,
      },
      body: JSON.stringify({ title: "Tampered Title" }),
    });
    assert(resInstUpdateOther.status === 403, `Expected 403 when instructor updates another batch's session, got ${resInstUpdateOther.status}`);

    const resCrossCourseUpdate = await fetch(`${API_BASE}/lectures/${session1AId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ batch_id: batch2A.id }),
    });
    assert(resCrossCourseUpdate.status === 400, `Expected 400 when assigning batch from Course 2 to Module in Course 1, got ${resCrossCourseUpdate.status}`);
    console.log("✔ TEST 10 PASSED: Lecture endpoints enforce batch authorization and course consistency.");

    console.log("\n==================================================");
    console.log("🎉 ALL 10 BATCH-SESSION TESTS PASSED SUCCESSFULLY!");
    console.log("==================================================");
  } finally {
    // Cleanup all test artifacts cleanly
    if (created.lectures.length) {
      await SessionProgress.destroy({ where: { session_id: created.lectures } }).catch(() => {});
      await Lecture.destroy({ where: { id: created.lectures } }).catch(() => {});
    }
    if (created.courses.length) {
      await CourseProgress.destroy({ where: { course_id: created.courses } }).catch(() => {});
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
