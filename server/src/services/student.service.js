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
  QuizAttempt,
  User,
  SessionProgress,
  CourseProgress,
} = require("../models");
const { recalculateCourseProgress } = require("./progress.service");
const { computeJoinEligibility } = require("./liveSession.service");

/**
 * Get all batches the student is enrolled in
 */
const getMyBatches = async (studentId) => {
  const enrollments = await CourseStudent.findAll({
    where: {
      student_id: studentId,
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
          {
            model: CourseInstructor,
            as: "instructors",
            where: { status: "ACTIVE" },
            required: false,
            include: [
              {
                model: User,
                as: "instructor",
                attributes: ["id", "first_name", "last_name", "email", "photo"],
              },
            ],
          },
        ],
      },
    ],
    order: [["enrollment_date", "DESC"]],
  });

  const batchesWithDetails = await Promise.all(
    enrollments.map(async (e) => {
      const batch = e.batch ? e.batch.toJSON() : null;
      if (!batch) return null;

      const moduleCount = await CourseModule.count({
        where: { course_id: batch.course_id, status: "ACTIVE" },
      });

      let progress = null;
      try {
        progress = await recalculateCourseProgress(studentId, batch.course_id);
      } catch {
        progress = null;
      }

      return {
        enrollment_id: e.id,
        enrollment_date: e.enrollment_date,
        enrollment_status: e.status,
        ...batch,
        module_count: moduleCount,
        course_progress: progress,
      };
    })
  );

  return batchesWithDetails.filter(Boolean);
};

/**
 * Get course content, modules, sessions and notes for an enrolled student batch
 */
const getBatchCourseContent = async (batchId, studentId) => {
  const enrollment = await CourseStudent.findOne({
    where: {
      batch_id: batchId,
      student_id: studentId,
      status: "ACTIVE",
    },
    include: [
      {
        model: CourseBatch,
        as: "batch",
        include: [
          { model: Course, as: "course" },
          {
            model: CourseInstructor,
            as: "instructors",
            where: { status: "ACTIVE" },
            required: false,
            include: [
              {
                model: User,
                as: "instructor",
                attributes: ["id", "first_name", "last_name", "email"],
              },
            ],
          },
        ],
      },
    ],
  });

  if (!enrollment || !enrollment.batch) {
    throw new Error("You are not enrolled in this batch");
  }

  const courseId = enrollment.batch.course_id;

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
          status: { [Op.in]: ["SCHEDULED", "LIVE", "COMPLETED", "PUBLISHED"] },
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
            where: { status: "ACTIVE" },
            required: false,
          },
          {
            model: SessionProgress,
            as: "sessionProgress",
            where: { student_id: studentId },
            required: false,
          },
          {
            model: Quiz,
            as: "quizzes",
            where: { status: "PUBLISHED" },
            required: false,
            include: [
              {
                model: QuizAttempt,
                as: "attempts",
                where: { student_id: studentId },
                required: false,
              },
            ],
          },
        ],
      },
      {
        model: Quiz,
        as: "quizzes",
        where: { status: "PUBLISHED" },
        required: false,
        include: [
          {
            model: QuizAttempt,
            as: "attempts",
            where: { student_id: studentId },
            required: false,
          },
        ],
      },
    ],
  });

  let courseProgress = null;
  try {
    courseProgress = await recalculateCourseProgress(studentId, courseId);
  } catch {
    courseProgress = null;
  }

  return {
    enrollment: {
      id: enrollment.id,
      enrollment_date: enrollment.enrollment_date,
      status: enrollment.status,
    },
    batch: enrollment.batch,
    course: enrollment.batch.course,
    instructors: enrollment.batch.instructors?.map((bi) => bi.instructor).filter(Boolean) || [],
    modules,
    course_progress: courseProgress,
  };
};

/**
 * Get all upcoming live sessions for the student across their active batches
 */
const getMyUpcomingSessions = async (studentId) => {
  const enrollments = await CourseStudent.findAll({
    where: {
      student_id: studentId,
      status: "ACTIVE",
    },
    attributes: ["batch_id"],
  });

  const batchIds = [...new Set(enrollments.map((e) => e.batch_id).filter(Boolean))];
  if (!batchIds.length) return [];

  const sessions = await Lecture.findAll({
    where: {
      batch_id: { [Op.in]: batchIds },
      session_type: "LIVE",
      status: { [Op.in]: ["SCHEDULED", "LIVE", "PUBLISHED"] },
    },
    include: [
      {
        model: User,
        as: "instructor",
        attributes: ["id", "first_name", "last_name", "email"],
      },
      {
        model: CourseModule,
        as: "module",
        attributes: ["id", "name", "course_id"],
        required: false,
        include: [
          {
            model: Course,
            as: "course",
            attributes: ["id", "code", "name"],
            required: false,
          },
        ],
      },
      {
        model: CourseBatch,
        as: "batch",
        attributes: ["id", "name", "batch_code", "course_id"],
        required: true,
      },
    ],
    order: [["scheduled_at", "ASC"], ["created_at", "DESC"]],
    limit: 10,
  });

  return sessions.map((s) => {
    const eligibility = computeJoinEligibility(s, { isStudent: true });
    return {
      ...s.toJSON(),
      course_name: s.module?.course?.name || null,
      course_code: s.module?.course?.code || null,
      module_name: s.module?.name || "Module",
      batch_name: s.batch?.name || "Batch",
      batch_code: s.batch?.batch_code || "",
      canJoin: eligibility.canJoin,
      joinReason: eligibility.joinReason,
      joinMessage: eligibility.joinMessage,
    };
  });
};

module.exports = {
  getMyBatches,
  getBatchCourseContent,
  getMyUpcomingSessions,
};
