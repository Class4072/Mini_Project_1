# 편집 저장 후 AI 동선 설명·추천 이유 비동기 재생성 규칙 (이슈 #46)

- 작성: 조재오 (2026-12-07)
- 관련 이슈: #30, #46

## 1. 처리 방식 (`PLAN-001` 저장 후 비동기 갱신)

1. `POST /api/v1/schedules`(PLAN-001)에서 **방문 장소나 순서가 변경**(`orderBefore != orderAfter`)되면 기존처럼 즉시 `routeDescription = null`로 저장하고 `200 OK`를 반환합니다. (저장 응답 지연 없음)
2. 저장 트랜잭션 커밋 직후(`afterCommit`) 백그라운드 스레드(`@Async`)가 AI 서비스 `POST /api/v1/ai/reasons`를 호출해 바뀐 순서·방문 시각·날씨에 맞는 `routeDescription`과 `reason`을 생성합니다.
3. FE는 저장 직후 `routeDescription`이 `null`이면 해당 영역을 숨기다가, 이후 재조회(`GET /api/v1/trips/{id}`) 시 채워진 문구를 표시합니다.

## 2. `reason` 유지 vs 재생성 기준

| 조건 | 처리 |
| :--- | :--- |
| 사용자가 요청 본문에 기존 DB 값과 다른 `reason`을 직접 입력한 경우 | **유지** (사용자 작성 문구 보호) |
| 같은 장소가 같은 위치(`visitOrder`)에 유지되고 기존 `reason`이 있는 경우 | **유지** |
| 새로 추가된 장소(`reason` 비어 있음) 또는 순서/위치가 바뀐 장소 | **재생성** (AI 문구로 갱신) |

## 3. 동시 편집 및 장애 안전장치

- 비동기 AI 응답이 돌아왔을 때 현재 DB의 `schedule.places` 순서가 요청 시점(`expectedOrder`)과 다르면, 사용자가 그사이 다시 편집한 것이므로 **늦게 끝난 AI 결과는 버립니다**.
- AI 서비스 오류·타임아웃 시에도 일정 저장은 이미 커밋되어 있으며, 경고 로그만 남기고 `routeDescription = null` 상태를 안전하게 유지합니다.

