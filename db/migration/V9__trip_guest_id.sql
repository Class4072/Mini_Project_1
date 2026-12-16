-- =============================================================
-- V9__trip_guest_id.sql — 비회원 소유권 식별자 추가 (이슈 #69)
-- =============================================================

ALTER TABLE trips
    ADD COLUMN guest_id VARCHAR(64);

CREATE INDEX ix_trips_guest_id
    ON trips (guest_id)
    WHERE guest_id IS NOT NULL AND deleted_at IS NULL;
