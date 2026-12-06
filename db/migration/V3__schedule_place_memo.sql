-- =============================================================
-- V3: 방문 장소별 메모 (DATABASE.md 4.10, 이슈 #28)
--
-- 타임라인 카드에 장소마다 메모(예: "썰물 시간 확인")를 둔다.
-- 여행 전체 메모는 trips.memo 그대로다. 일정 편집(PLAN-001)으로 쓰고 지운다.
-- schedule_places 권한은 V1 그대로 (tp_backend SELECT·INSERT·UPDATE·DELETE).
-- =============================================================

ALTER TABLE schedule_places ADD COLUMN memo TEXT;  -- 사용자가 쓴 장소 메모 (공유 화면에서는 뺌)
