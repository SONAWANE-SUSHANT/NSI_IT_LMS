-- Migration 025: LiveKit room association & lifecycle timestamps on sessions
-- Adds nullable livekit_room_name (unique), live_started_at, and live_ended_at

ALTER TABLE sessions
    ADD COLUMN livekit_room_name VARCHAR(150) DEFAULT NULL AFTER session_url,
    ADD COLUMN live_started_at TIMESTAMP NULL DEFAULT NULL AFTER published_at,
    ADD COLUMN live_ended_at TIMESTAMP NULL DEFAULT NULL AFTER live_started_at,
    ADD UNIQUE KEY uk_sessions_livekit_room (livekit_room_name);
