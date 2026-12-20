-- Migration 026: LiveKit Egress recording & Google Drive archival metadata on sessions

ALTER TABLE sessions
    MODIFY COLUMN recording_status ENUM('NOT_AVAILABLE','PROCESSING','AVAILABLE','FAILED')
        NOT NULL DEFAULT 'NOT_AVAILABLE',
    ADD COLUMN egress_id VARCHAR(150) DEFAULT NULL AFTER livekit_room_name,
    ADD COLUMN recording_started_at TIMESTAMP NULL DEFAULT NULL AFTER live_ended_at,
    ADD COLUMN recording_ended_at TIMESTAMP NULL DEFAULT NULL AFTER recording_started_at,
    ADD COLUMN recording_file_path VARCHAR(1000) DEFAULT NULL AFTER recording_url,
    ADD COLUMN drive_file_id VARCHAR(200) DEFAULT NULL AFTER recording_provider,
    ADD COLUMN drive_folder_id VARCHAR(200) DEFAULT NULL AFTER drive_file_id,
    ADD COLUMN recording_error TEXT DEFAULT NULL AFTER recording_status,
    ADD KEY idx_sessions_egress_id (egress_id),
    ADD KEY idx_sessions_recording_status (recording_status);
