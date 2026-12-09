-- =============================================================
-- V7: 여행 조건 변경 권한 (DATABASE.md 6.2·6.4, 이슈 #43, decisions/0027)
--
-- PUT /api/v1/trips/{tripId}/conditions 로 지역·일자·동행·인원·이동수단을 바꿀 수 있게 한다.
--   - 지역을 바꾸면 trip_regions 행을 모두 지우고 새로 넣는다 (V2에서는 만들 때만 넣었다). 제자리에서 고치지 않아 UPDATE는 주지 않는다.
--   - 지역·일자를 바꾸면 일정을 다시 만든다. 기존 일차를 지울 때 일정 원본(V6)의 행도 함께 지운다.
-- 테이블 변경은 없다.
-- =============================================================

GRANT DELETE ON trip_regions TO tp_backend;
GRANT DELETE ON schedule_original_places TO tp_backend;
