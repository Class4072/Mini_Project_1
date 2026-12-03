-- =============================================================
-- V4: 일자별 AI 동선 설명 (DATABASE.md 4.9, 이슈 #30)
--
-- AI 일정 응답의 dailySchedules[].routeDescription(그날 방문 순서와 날씨를 설명하는 1~2문장)을 저장한다.
-- 일정 편집(PLAN-001)으로 방문 장소나 순서가 바뀌면 설명이 맞지 않으므로 NULL로 비운다.
-- schedules 권한은 V1 그대로 (tp_backend SELECT·INSERT·UPDATE·DELETE).
-- =============================================================

ALTER TABLE schedules ADD COLUMN route_description TEXT;  -- AI 동선 설명 (화면 동선 설명 카드)
