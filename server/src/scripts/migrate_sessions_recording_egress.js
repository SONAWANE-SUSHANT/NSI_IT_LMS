const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

/**
 * Idempotent migration adding LiveKit Egress recording and Google Drive
 * tracking fields to the sessions table while preserving existing records.
 */
async function migrateSessionsRecordingEgress() {
  const queryInterface = sequelize.getQueryInterface();

  try {
    await sequelize.authenticate();
    console.log("Connected to MySQL database.");

    // Expand recording_status ENUM cleanly preserving NOT_AVAILABLE / AVAILABLE rows
    await sequelize.query(`
      ALTER TABLE sessions
      MODIFY COLUMN recording_status ENUM('NOT_AVAILABLE','PROCESSING','AVAILABLE','FAILED')
      NOT NULL DEFAULT 'NOT_AVAILABLE';
    `);
    console.log("Updated recording_status ENUM on sessions.");

    const tableDesc = await queryInterface.describeTable("sessions");

    const columns = [
      {
        name: "egress_id",
        def: { type: DataTypes.STRING(150), allowNull: true, after: "livekit_room_name" },
      },
      {
        name: "recording_started_at",
        def: { type: DataTypes.DATE, allowNull: true, after: "live_ended_at" },
      },
      {
        name: "recording_ended_at",
        def: { type: DataTypes.DATE, allowNull: true, after: "recording_started_at" },
      },
      {
        name: "recording_file_path",
        def: { type: DataTypes.STRING(1000), allowNull: true, after: "recording_url" },
      },
      {
        name: "drive_file_id",
        def: { type: DataTypes.STRING(200), allowNull: true, after: "recording_provider" },
      },
      {
        name: "drive_folder_id",
        def: { type: DataTypes.STRING(200), allowNull: true, after: "drive_file_id" },
      },
      {
        name: "recording_error",
        def: { type: DataTypes.TEXT, allowNull: true, after: "recording_status" },
      },
    ];

    for (const col of columns) {
      if (!tableDesc[col.name]) {
        await queryInterface.addColumn("sessions", col.name, col.def);
        console.log(`Added ${col.name} column to sessions.`);
      } else {
        console.log(`${col.name} column already exists.`);
      }
    }

    const indexes = await queryInterface.showIndex("sessions");
    const indexNames = new Set(indexes.map((idx) => idx.name));

    if (!indexNames.has("idx_sessions_egress_id")) {
      await queryInterface.addIndex("sessions", ["egress_id"], {
        name: "idx_sessions_egress_id",
      });
      console.log("Added index idx_sessions_egress_id.");
    }

    if (!indexNames.has("idx_sessions_recording_status")) {
      await queryInterface.addIndex("sessions", ["recording_status"], {
        name: "idx_sessions_recording_status",
      });
      console.log("Added index idx_sessions_recording_status.");
    }

    process.exit(0);
  } catch (error) {
    console.error("Recording egress migration failed:", error);
    process.exit(1);
  }
}

migrateSessionsRecordingEgress();
