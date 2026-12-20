const { Op } = require("sequelize");
const {
  Course,
  CourseBatch,
  CourseInstructor,
  CourseModule,
  Lecture,
  LectureNote,
  User,
} = require("../models");

/**
 * Verify an instructor is actively assigned to a batch (when actingInstructorId is provided)
 */
const assertInstructorBatchAccess = async (batchId, actingInstructorId) => {
  if (!actingInstructorId || !batchId) return;

  const assignment = await CourseInstructor.findOne({
    where: {
      batch_id: Number(batchId),
      instructor_id: actingInstructorId,
      status: "ACTIVE",
    },
  });

  if (!assignment) {
    const error = new Error("You are not authorized to manage sessions for this batch");
    error.status = 403;
    throw error;
  }
};

/**
 * Validate optional batch_id belongs to the same course as moduleId,
 * and if user is an instructor (non-admin), verify active assignment to that batch.
 */
const validateBatchForModule = async ({ batchId, moduleCourseId, instructorId }) => {
  if (batchId === undefined || batchId === null || batchId === "") {
    return null;
  }

  const numericBatchId = Number(batchId);
  const batch = await CourseBatch.findByPk(numericBatchId, {
    attributes: ["id", "course_id", "name", "batch_code"],
  });

  if (!batch) {
    const error = new Error("Batch not found");
    error.status = 404;
    throw error;
  }

  if (Number(batch.course_id) !== Number(moduleCourseId)) {
    const error = new Error("Selected batch and module must belong to the same course");
    error.status = 400;
    throw error;
  }

  await assertInstructorBatchAccess(numericBatchId, instructorId);

  return numericBatchId;
};

/*
 * Create Lecture / Session
 */
const createLecture = async ({
  moduleId,
  batchId,
  instructorId,
  title,
  description,
  session_type,
  lecture_type,
  status,
  display_order,
  scheduled_at,
  duration_minutes,
  session_url,
  meet_url,
  recording_url,
  recording_provider,
  recording_status,
  userId,
  actingInstructorId,
}) => {
  const module = await CourseModule.findByPk(moduleId);

  if (!module) {
    const error = new Error("Course module not found");
    error.status = 404;
    throw error;
  }

  const resolvedBatchId = await validateBatchForModule({
    batchId,
    moduleCourseId: module.course_id,
    instructorId: actingInstructorId || null,
  });

  const resolvedSessionType = session_type || lecture_type || "LIVE";
  const rawRecordingUrl = recording_url || (resolvedSessionType === "RECORDED" ? (session_url || meet_url) : null);
  const resolvedSessionUrl = resolvedSessionType === "RECORDED" ? null : (session_url || meet_url || null);
  const resolvedRecordingStatus = rawRecordingUrl
    ? (recording_status && recording_status !== "NOT_AVAILABLE" ? recording_status : "AVAILABLE")
    : (recording_status || "NOT_AVAILABLE");

  const lecture = await Lecture.create({
    module_id: moduleId,
    batch_id: resolvedBatchId,
    instructor_id: instructorId || null,
    title,
    description: description || null,
    session_type: resolvedSessionType,
    status: status || "DRAFT",
    display_order: display_order ?? 0,
    scheduled_at: scheduled_at || null,
    duration_minutes: duration_minutes || null,
    session_url: resolvedSessionUrl,
    recording_url: rawRecordingUrl || null,
    recording_provider: recording_provider || null,
    recording_status: resolvedRecordingStatus,
    published_at: status === "PUBLISHED" ? new Date() : null,
    created_by: userId || null,
    updated_by: userId || null,
  });

  return getLectureById(lecture.id);
};

/*
 * Get all lectures of a module
 */
const getLecturesByModule = async (moduleId, batchId = null) => {
  const module = await CourseModule.findByPk(moduleId, {
    attributes: ["id"],
    raw: true,
  });

  if (!module) {
    throw new Error("Course module not found");
  }

  const where = { module_id: moduleId };
  if (batchId !== null && batchId !== undefined && batchId !== "") {
    where[Op.or] = [
      { batch_id: Number(batchId) },
      { batch_id: null },
    ];
  }

  return await Lecture.findAll({
    where,
    include: [
      {
        model: CourseBatch,
        as: "batch",
        attributes: ["id", "name", "batch_code", "course_id"],
        required: false,
      },
      {
        model: LectureNote,
        as: "notes",
      },
      {
        model: User,
        as: "instructor",
        attributes: ["id", "first_name", "last_name", "email"],
      },
    ],
    order: [
      ["display_order", "ASC"],
      ["id", "ASC"],
    ],
  });
};

/*
 * Get single lecture
 */
const getLectureById = async (lectureId) => {
  const lecture = await Lecture.findByPk(lectureId, {
    include: [
      {
        model: CourseBatch,
        as: "batch",
        attributes: ["id", "name", "batch_code", "course_id"],
        required: false,
      },
      {
        model: CourseModule,
        as: "module",
        attributes: ["id", "course_id", "name", "status"],
        include: [
          {
            model: Course,
            as: "course",
            attributes: ["id", "code", "name", "status"],
          },
        ],
      },
      {
        model: LectureNote,
        as: "notes",
      },
      {
        model: User,
        as: "instructor",
        attributes: ["id", "first_name", "last_name", "email"],
      },
    ],
  });

  if (!lecture) {
    throw new Error("Lecture not found");
  }

  return lecture;
};

/*
 * Update Lecture
 */
const updateLecture = async ({
  lectureId,
  batchId,
  instructorId,
  title,
  description,
  session_type,
  lecture_type,
  status,
  display_order,
  scheduled_at,
  duration_minutes,
  session_url,
  meet_url,
  recording_url,
  recording_provider,
  recording_status,
  userId,
  actingInstructorId,
}) => {
  const lecture = await Lecture.findByPk(lectureId, {
    include: [
      {
        model: CourseModule,
        as: "module",
        attributes: ["id", "course_id"],
      },
    ],
  });

  if (!lecture) {
    const error = new Error("Lecture not found");
    error.status = 404;
    throw error;
  }

  // If existing lecture is bound to a batch and caller is an instructor, verify authorization
  await assertInstructorBatchAccess(lecture.batch_id, actingInstructorId);

  if (["LIVE", "COMPLETED"].includes(lecture.status) && actingInstructorId) {
    const error = new Error(`Cannot edit a session that is currently ${lecture.status}`);
    error.status = 409;
    throw error;
  }

  if (batchId !== undefined) {
    if (batchId === null || batchId === "") {
      lecture.batch_id = null;
    } else {
      lecture.batch_id = await validateBatchForModule({
        batchId,
        moduleCourseId: lecture.module?.course_id,
        instructorId: actingInstructorId || null,
      });
    }
  }

  if (title !== undefined) {
    lecture.title = title;
  }

  if (description !== undefined) {
    lecture.description = description;
  }

  if (session_type !== undefined || lecture_type !== undefined) {
    lecture.session_type = session_type || lecture_type;
  }

  if (instructorId !== undefined) {
    lecture.instructor_id = instructorId;
  }

  if (status !== undefined) {
    lecture.status = status;
    if (status === "PUBLISHED" && !lecture.published_at) {
      lecture.published_at = new Date();
    }
  }

  if (display_order !== undefined) {
    lecture.display_order = display_order;
  }

  if (scheduled_at !== undefined) {
    lecture.scheduled_at = scheduled_at;
  }

  if (duration_minutes !== undefined) {
    lecture.duration_minutes = duration_minutes;
  }

  const effectiveSessionType = session_type || lecture_type || lecture.session_type;

  if (session_url !== undefined || meet_url !== undefined) {
    lecture.session_url = session_url || meet_url;
  }

  if (recording_url !== undefined) {
    lecture.recording_url = recording_url;
  }

  if (recording_provider !== undefined) {
    lecture.recording_provider = recording_provider;
  }

  if (recording_status !== undefined) {
    lecture.recording_status = recording_status;
  }

  // If lecture is or became RECORDED, ensure recording_url is preserved and session_url is not a live link
  if (effectiveSessionType === "RECORDED") {
    if (!lecture.recording_url && lecture.session_url) {
      lecture.recording_url = lecture.session_url;
    }
    lecture.session_url = null;
    if (lecture.recording_url && (!lecture.recording_status || lecture.recording_status === "NOT_AVAILABLE")) {
      lecture.recording_status = "AVAILABLE";
    }
  }

  lecture.updated_by = userId || null;
  await lecture.save();

  return getLectureById(lecture.id);
};

/*
 * Update status
 */
const updateLectureStatus = async ({ lectureId, status, userId, actingInstructorId }) => {
  const lecture = await Lecture.findByPk(lectureId);

  if (!lecture) {
    const error = new Error("Lecture not found");
    error.status = 404;
    throw error;
  }

  await assertInstructorBatchAccess(lecture.batch_id, actingInstructorId);

  lecture.status = status;

  if (status === "PUBLISHED") {
    lecture.published_at = new Date();
  }

  lecture.updated_by = userId || null;
  await lecture.save();

  return getLectureById(lecture.id);
};

/*
 * Update order
 */
const updateLectureOrder = async ({ lectureId, display_order, userId, actingInstructorId }) => {
  const lecture = await Lecture.findByPk(lectureId);

  if (!lecture) {
    const error = new Error("Lecture not found");
    error.status = 404;
    throw error;
  }

  await assertInstructorBatchAccess(lecture.batch_id, actingInstructorId);

  lecture.display_order = display_order;
  lecture.updated_by = userId || null;

  await lecture.save();

  return getLectureById(lecture.id);
};

/*
 * Delete / cancel lecture
 */
const deleteLecture = async ({ lectureId, userId, actingInstructorId }) => {
  const lecture = await Lecture.findByPk(lectureId);

  if (!lecture) {
    const error = new Error("Lecture not found");
    error.status = 404;
    throw error;
  }

  await assertInstructorBatchAccess(lecture.batch_id, actingInstructorId);

  if (lecture.status === "LIVE") {
    const error = new Error("An active LIVE session must be ended rather than cancelled");
    error.status = 409;
    throw error;
  }

  if (lecture.status === "COMPLETED") {
    const error = new Error("Completed sessions cannot be cancelled");
    error.status = 409;
    throw error;
  }

  lecture.status = "CANCELLED";
  lecture.updated_by = userId || null;

  await lecture.save();

  return lecture;
};

module.exports = {
  createLecture,
  getLecturesByModule,
  getLectureById,
  updateLecture,
  updateLectureStatus,
  updateLectureOrder,
  deleteLecture,
};