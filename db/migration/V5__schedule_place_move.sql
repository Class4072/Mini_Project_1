-- =============================================================
-- V5: 다음 장소까지 이동 시간·거리 (DATABASE.md 4.10, 이슈 #27, decisions/0018)
--
-- 방문 장소 행에 "이 장소에서 다음 장소까지" 이동을 둔다. 그날 마지막 장소는 NULL이다.
-- 백엔드가 일정을 만들 때(TR-001)와 일정을 편집할 때(PLAN-001) 여행의 이동수단 기준으로 계산해 저장한다.
--   자동차: 카카오모빌리티 길찾기 / 대중교통·도보: 카카오맵 경로 조회. 쓸 수 없으면 직선거리 기반 추정
-- 일자별 합계는 저장하지 않고 조회할 때 더한다.
-- V5 전에 만든 일정은 NULL로 두고, 다음 편집 때 채운다.
-- schedule_places 권한은 V1 그대로 (tp_backend SELECT·INSERT·UPDATE·DELETE).
-- =============================================================

ALTER TABLE schedule_places
    ADD COLUMN move_distance_meters  INTEGER CHECK (move_distance_meters >= 0),
    ADD COLUMN move_duration_minutes INTEGER CHECK (move_duration_minutes >= 0),
    ADD COLUMN move_source           VARCHAR(10) CHECK (move_source IN ('KAKAO', 'ESTIMATE'));
