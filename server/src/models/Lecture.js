const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

const Lecture = sequelize.define(
  "Lecture",
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },

    module_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
    },

    batch_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
    },

    instructor_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
    },

    title: {
      type: DataTypes.STRING(250),
      allowNull: false,
    },

    description: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    session_type: {
      type: DataTypes.ENUM("RECORDED", "LIVE"),
      allowNull: false,
      defaultValue: "LIVE",
    },

    // Backward-compatibility alias
    lecture_type: {
      type: DataTypes.VIRTUAL,
      get() {
        return this.getDataValue("session_type");
      },
      set(val) {
        if (val) this.setDataValue("session_type", val);
      },
    },

    status: {
      type: DataTypes.ENUM(
        "DRAFT",
        "SCHEDULED",
        "LIVE",
        "COMPLETED",
        "CANCELLED",
        "PUBLISHED"
      ),
      allowNull: false,
      defaultValue: "DRAFT",
    },

    display_order: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },

    scheduled_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    duration_minutes: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
    },

    session_url: {
      type: DataTypes.STRING(1000),
      allowNull: true,
    },

    livekit_room_name: {
      type: DataTypes.STRING(150),
      allowNull: true,
      unique: true,
    },

    egress_id: {
      type: DataTypes.STRING(150),
      allowNull: true,
    },

    // Backward-compatibility alias
    meet_url: {
      type: DataTypes.VIRTUAL,
      get() {
        return this.getDataValue("session_url");
      },
      set(val) {
        if (val) this.setDataValue("session_url", val);
      },
    },

    recording_url: {
      type: DataTypes.STRING(1000),
      allowNull: true,
    },

    recording_file_path: {
      type: DataTypes.STRING(1000),
      allowNull: true,
    },

    recording_provider: {
      type: DataTypes.ENUM("GOOGLE_DRIVE", "S3"),
      allowNull: true,
    },

    drive_file_id: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },

    drive_folder_id: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },

    recording_status: {
      type: DataTypes.ENUM("NOT_AVAILABLE", "PROCESSING", "AVAILABLE", "FAILED"),
      allowNull: false,
      defaultValue: "NOT_AVAILABLE",
    },

    recording_error: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    published_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    live_started_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    live_ended_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    recording_started_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    recording_ended_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    created_by: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
    },

    updated_by: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
    },
  },
  {
    tableName: "sessions",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    hooks: {
      beforeSave: async (lecture, options) => {
        if (lecture.batch_id === null || lecture.batch_id === undefined) {
          return;
        }
        const { CourseBatch, CourseModule } = sequelize.models;
        if (!CourseBatch || !CourseModule) return;

        const [batch, mod] = await Promise.all([
          CourseBatch.findByPk(lecture.batch_id, {
            attributes: ["id", "course_id"],
            transaction: options.transaction,
          }),
          CourseModule.findByPk(lecture.module_id, {
            attributes: ["id", "course_id"],
            transaction: options.transaction,
          }),
        ]);

        if (!batch) {
          throw new Error("Associated batch not found");
        }
        if (!mod) {
          throw new Error("Associated course module not found");
        }
        if (Number(batch.course_id) !== Number(mod.course_id)) {
          throw new Error("Session batch and module must belong to the same course");
        }
      },
    },
  }
);

module.exports = Lecture;