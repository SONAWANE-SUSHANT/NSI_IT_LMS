const { Op } = require("sequelize");
const {
  Course,
  CourseBatch,
  CourseInstructor,
  CourseStudent,
  CourseModule,
  Lecture,
  LectureNote,
  Quiz,
  User,
} = require("../models");

/**
 * Get all batches assigned to the instructor
 */
const getMyBatches = async (instructorId) => {
  const assignments = await CourseInstructor.findAll({
    where: {
      instructor_id: instructorId,
      status: "ACTIVE",
    },
    include: [
      {
        model: CourseBatch,
        as: "batch",
        include: [
          {
            model: Course,
            as: "course",
            attributes: ["id", "name", "code", "duration", "status"],
          },
        ],
      },
    ],
    order: [["assigned_at", "DESC"]],
  });

  const batchesWithStats = await Promise.all(
    assignments.map(async (a) => {
      const batch = a.batch ? a.batch.toJSON() : null;
      if (!batch) return null;

      const [studentCount, moduleCount] = await Promise.all([
        CourseStudent.count({
          where: { batch_id: batch.id, status: "ACTIVE" },
        }),
        CourseModule.count({
          where: { course_id: batch.course_id, status: "ACTIVE" },
        }),
      ]);

      return {
        ...batch,
        student_count: studentCount,
        module_count: moduleCount,
        assigned_at: a.assigned_at,
      };
    })
  );

  return batchesWithStats.filter(Boolean);
};

/**
 * Get students enrolled in an instructor's batch
 */
const getBatchStudents = async (batchId, instructorId) => {
  // Verify instructor assignment
  const assignment = await CourseInstructor.findOne({
    where: {
      batch_id: batchId,
      instructor_id: instructorId,
      status: "ACTIVE",
    },
  });

  if (!assignment) {
    throw new Error("You are not assigned to this batch");
  }

  const enrollments = await CourseStudent.findAll({
    where: {
      batch_id: batchId,
    },
    include: [
      {
        model: User,
        as: "student",
        attributes: [
          "id",
          "first_name",
          "last_name",
          "email",
          "username",
          "contact_no",
          "gender",
          "status",
        ],
      },
    ],
    order: [["enrollment_date", "DESC"]],
  });

  return enrollments.map((e) => ({
    id: e.id,
    batch_id: e.batch_id,
    student_id: e.student_id,
    status: e.status,
    enrollment_date: e.enrollment_date,
    student: e.student,
  }));
};

/**
 * Get course content (modules & lectures) for an instructor's batch
 */
const getBatchCourseContent = async (batchId, instructorId) => {
  const assignment = await CourseInstructor.findOne({
    where: {
      batch_id: batchId,
      instructor_id: instructorId,
      status: "ACTIVE",
    },
    include: [
      {
        model: CourseBatch,
        as: "batch",
        include: [{ model: Course, as: "course" }],
      },
    ],
  });

  if (!assignment || !assignment.batch) {
    throw new Error("You are not assigned to this batch");
  }

  const courseId = assignment.batch.course_id;

  const modules = await CourseModule.findAll({
    where: { course_id: courseId, status: "ACTIVE" },
    order: [
      ["display_order", "ASC"],
      ["id", "ASC"],
      [{ model: Lecture, as: "lectures" }, "display_order", "ASC"],
      [{ model: Lecture, as: "lectures" }, "id", "ASC"],
    ],
    include: [
      {
        model: Lecture,
        as: "lectures",
        where: {
          [Op.or]: [
            { batch_id: Number(batchId) },
            { batch_id: null },
          ],
        },
        required: false,
        include: [
          {
            model: CourseBatch,
            as: "batch",
            attributes: ["id", "name", "batch_code"],
            required: false,
          },
          {
            model: LectureNote,
            as: "notes",
          },
          {
            model: Quiz,
            as: "quizzes",
            required: false,
          },
        ],
      },
      {
        model: Quiz,
        as: "quizzes",
        required: false,
      },
    ],
  });

  return {
    batch: assignment.batch,
    course: assignment.batch.course,
    modules,
  };
};

/**
 * Create a new live session / lecture
 */
const createBatchSession = async (batchId, sessionData, instructorId) => {
  const numericBatchId = Number(batchId);

  const assignment = await CourseInstructor.findOne({
    where: {
      batch_id: numericBatchId,
      instructor_id: instructorId,
      status: "ACTIVE",
    },
  });

  if (!assignment) {
    const error = new Error("You are not authorized to create sessions for this batch");
    error.status = 403;
    throw error;
  }

  const batch = await CourseBatch.findByPk(numericBatchId, {
    attributes: ["id", "course_id", "name", "batch_code"],
  });

  if (!batch) {
    const error = new Error("Batch not found");
    error.status = 404;
    throw error;
  }

  if (!sessionData.module_id) {
    const error = new Error("Course module is required");
    error.status = 400;
    throw error;
  }

  const module = await CourseModule.findByPk(sessionData.module_id, {
    attributes: ["id", "course_id", "name"],
  });

  if (!module) {
    const error = new Error("Course module not found");
    error.status = 404;
    throw error;
  }

  if (Number(module.course_id) !== Number(batch.course_id)) {
    const error = new Error("Selected module does not belong to this batch's course");
    error.status = 400;
    throw error;
  }

  if (!sessionData.title || !String(sessionData.title).trim()) {
    const error = new Error("Session title is required");
    error.status = 400;
    throw error;
  }

  const isRecorded = sessionData.session_type === "RECORDED";
  const recordingUrl = sessionData.recording_url || (isRecorded ? sessionData.session_url : null);
  const sessionUrl = isRecorded ? null : (sessionData.session_url || null);

  const session = await Lecture.create({
    module_id: module.id,
    batch_id: numericBatchId,
    instructor_id: instructorId,
    title: sessionData.title.trim(),
    description: sessionData.description || null,
    session_type: sessionData.session_type || "LIVE",
    status: sessionData.status || "PUBLISHED",
    display_order: sessionData.display_order || 0,
    scheduled_at: sessionData.scheduled_at || new Date(),
    duration_minutes: sessionData.duration_minutes || 60,
    session_url: sessionUrl,
    recording_url: recordingUrl,
    recording_status: recordingUrl ? "AVAILABLE" : "NOT_AVAILABLE",
    created_by: instructorId,
    updated_by: instructorId,
  });

  return await Lecture.findByPk(session.id, {
    include: [
      {
        model: CourseBatch,
        as: "batch",
        attributes: ["id", "name", "batch_code", "course_id"],
      },
      {
        model: CourseModule,
        as: "module",
        attributes: ["id", "name", "course_id"],
      },
    ],
  });
};

module.exports = {
  getMyBatches,
  getBatchStudents,
  getBatchCourseContent,
  createBatchSession,
};
