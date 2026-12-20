const { DataTypes } = require("sequelize");
const sequelize = require("../config/database");

/**
 * Idempotent Sequelize migration to add nullable batch_id, indexes,
 * and foreign key constraint to the sessions table.
 */
async function migrateSessionsBatch() {
  const queryInterface = sequelize.getQueryInterface();

  try {
    await sequelize.authenticate();
    console.log("Connected to MySQL database.");

    const tableDescription = await queryInterface.describeTable("sessions");

    if (!tableDescription.batch_id) {
      await queryInterface.addColumn("sessions", "batch_id", {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        after: "module_id",
      });
      console.log("Added batch_id column to sessions table.");
    } else {
      console.log("batch_id column already exists on sessions table.");
    }

    const existingIndexes = await queryInterface.showIndex("sessions");
    const indexNames = new Set(existingIndexes.map((idx) => idx.name));

    if (!indexNames.has("idx_sessions_batch")) {
      await queryInterface.addIndex("sessions", ["batch_id"], {
        name: "idx_sessions_batch",
      });
      console.log("Added index idx_sessions_batch on sessions(batch_id).");
    } else {
      console.log("Index idx_sessions_batch already exists.");
    }

    if (!indexNames.has("idx_sessions_batch_status")) {
      await queryInterface.addIndex("sessions", ["batch_id", "status"], {
        name: "idx_sessions_batch_status",
      });
      console.log("Added index idx_sessions_batch_status on sessions(batch_id, status).");
    } else {
      console.log("Index idx_sessions_batch_status already exists.");
    }

    const fkRefs = await queryInterface.getForeignKeyReferencesForTable("sessions");
    const hasBatchFk = fkRefs.some(
      (fk) => fk.constraintName === "fk_session_batch" || fk.columnName === "batch_id"
    );

    if (!hasBatchFk) {
      await queryInterface.addConstraint("sessions", {
        fields: ["batch_id"],
        type: "foreign key",
        name: "fk_session_batch",
        references: {
          table: "batches",
          field: "id",
        },
        onDelete: "SET NULL",
        onUpdate: "CASCADE",
      });
      console.log("Added foreign key constraint fk_session_batch on sessions(batch_id) -> batches(id).");
    } else {
      console.log("Foreign key constraint fk_session_batch already exists.");
    }

    const updatedTable = await queryInterface.describeTable("sessions");
    console.log("Verified sessions columns:", Object.keys(updatedTable));
    process.exit(0);
  } catch (error) {
    console.error("Sessions batch_id migration failed:", error);
    process.exit(1);
  }
}

migrateSessionsBatch();
