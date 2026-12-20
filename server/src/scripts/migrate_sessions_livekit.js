const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

/**
 * Idempotent Sequelize migration adding livekit_room_name (unique),
 * live_started_at, and live_ended_at to the sessions table.
 */
async function migrateSessionsLivekit() {
  const queryInterface = sequelize.getQueryInterface();

  try {
    await sequelize.authenticate();
    console.log("Connected to MySQL database.");

    const tableDesc = await queryInterface.describeTable("sessions");

    if (!tableDesc.livekit_room_name) {
      await queryInterface.addColumn("sessions", "livekit_room_name", {
        type: DataTypes.STRING(150),
        allowNull: true,
        after: "session_url",
      });
      console.log("Added livekit_room_name column to sessions.");
    } else {
      console.log("livekit_room_name column already exists.");
    }

    if (!tableDesc.live_started_at) {
      await queryInterface.addColumn("sessions", "live_started_at", {
        type: DataTypes.DATE,
        allowNull: true,
        after: "published_at",
      });
      console.log("Added live_started_at column to sessions.");
    } else {
      console.log("live_started_at column already exists.");
    }

    if (!tableDesc.live_ended_at) {
      await queryInterface.addColumn("sessions", "live_ended_at", {
        type: DataTypes.DATE,
        allowNull: true,
        after: "live_started_at",
      });
      console.log("Added live_ended_at column to sessions.");
    } else {
      console.log("live_ended_at column already exists.");
    }

    const indexes = await queryInterface.showIndex("sessions");
    const indexNames = new Set(indexes.map((idx) => idx.name));

    if (!indexNames.has("uk_sessions_livekit_room")) {
      await queryInterface.addIndex("sessions", ["livekit_room_name"], {
        name: "uk_sessions_livekit_room",
        unique: true,
      });
      console.log("Added unique index uk_sessions_livekit_room on sessions(livekit_room_name).");
    } else {
      console.log("Unique index uk_sessions_livekit_room already exists.");
    }

    process.exit(0);
  } catch (error) {
    console.error("LiveKit sessions migration failed:", error);
    process.exit(1);
  }
}

migrateSessionsLivekit();
