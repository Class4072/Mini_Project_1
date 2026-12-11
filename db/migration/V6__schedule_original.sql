-- =============================================================
-- V6: 일정 원본(AI 생성본) 보관 (DATABASE.md 4.9·4.15, 이슈 #45, decisions/0026)
--
-- PLAN-001은 하루 방문 장소를 통째로 덮어써서, 편집하면 AI가 처음 만든 일정으로 돌아갈 방법이 없었다.
-- TR-001이 일정을 저장할 때 일차마다 장소 목록(순서·시각·추천 이유)과 동선 설명을 원본으로 한 번 복사해 둔다.
--   - 원본 조회: GET /api/v1/schedules/{scheduleId}/original (편집 화면 [처음 일정으로 되돌리기])
--   - PLAN-001로 원본과 같은 장소·순서를 저장하면 동선 설명·이동 정보를 원본 값으로 되살린다.
-- 이동 정보(move_*)는 그 순서로 계산될 때(TR-001 직후 등) 채운다.
-- V6 전에 만든 일정은 원본이 없다 (original_saved_at IS NULL). 지금 일정이 이미 편집됐을 수 있어 채우지 않는다.
-- =============================================================

ALTER TABLE schedules
    ADD COLUMN original_saved_at          TIMESTAMPTZ,  -- 원본을 보관한 시각 (NULL = 원본 없음)
    ADD COLUMN original_route_description TEXT;         -- 원본의 AI 동선 설명

-- 4.15 schedule_original_places — 일정 원본의 방문 장소 (schedule_places와 같은 모양, 메모 없음)
CREATE TABLE schedule_original_places (
    id                    BIGSERIAL   PRIMARY KEY,
    schedule_id           BIGINT      NOT NULL REFERENCES schedules (id) ON DELETE CASCADE,
    place_id              BIGINT      NOT NULL REFERENCES tour_places (id),
    visit_order           SMALLINT    NOT NULL CHECK (visit_order >= 1),
    start_time            TIME,
    end_time              TIME,
    reason                TEXT,
    move_distance_meters  INTEGER     CHECK (move_distance_meters >= 0),
    move_duration_minutes INTEGER     CHECK (move_duration_minutes >= 0),
    move_source           VARCHAR(10) CHECK (move_source IN ('KAKAO', 'ESTIMATE')),
    CONSTRAINT uk_schedule_original_places_order UNIQUE (schedule_id, visit_order)
);

-- 6.4 권한: 원본은 TR-001에서 넣고 이동 정보만 고친다. 지금은 일정을 지우는 기능이 없어 DELETE는 주지 않는다.
-- 일정을 지우면 JPA가 원본 행에도 DELETE를 직접 보내므로(cascade), 그런 기능을 넣을 때 DELETE도 준다.
GRANT SELECT, INSERT, UPDATE ON schedule_original_places TO tp_backend;
GRANT USAGE, SELECT ON SEQUENCE schedule_original_places_id_seq TO tp_backend;
