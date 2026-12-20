-- Migration 024: sessions batch association
-- Adds nullable batch_id to sessions with indexes and foreign key to batches

ALTER TABLE sessions
    ADD COLUMN batch_id INT UNSIGNED DEFAULT NULL AFTER module_id,
    ADD KEY idx_sessions_batch (batch_id),
    ADD KEY idx_sessions_batch_status (batch_id, status),
    ADD CONSTRAINT fk_session_batch FOREIGN KEY (batch_id)
        REFERENCES batches (id) ON DELETE SET NULL ON UPDATE CASCADE;
