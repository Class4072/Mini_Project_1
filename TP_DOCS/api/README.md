# api

서비스 사이의 API 계약을 둡니다.

- FE ↔ BE: 화면별로 필요한 API, 요청·응답 예시(JSON), 오류 형태
- BE ↔ AI: 일정 생성 요청·응답 스키마
- FE 개발 중 BE 에 요청할 API 는 GitHub 이슈로 만들고, 확정된 계약은 이 폴더에 정리합니다.

BE 이슈에 적을 항목: 관련 화면·기능, 메서드·경로, 요청·응답 예시(JSON), 우선순위(필수/권장/추후), 연결된 FE 이슈 링크

---

## 확정된 계약 (2026-12-03 기준)

자세한 필드·규칙은 각 서비스 문서가 기준입니다. 여기에는 서비스 사이에서 꼭 맞아야 하는 부분만 요약합니다.

| 구간 | 계약 | 기준 문서 |
| :--- | :--- | :--- |
| FE → BE | REST API (일정 생성·편집 미리보기·동선 최적화·대체 추천 등), 공통 응답 `ApiResponse` | [BACKEND.md 3장](../../TP_BE/BACKEND.md#3-rest-api-전체-명세-service-api) |
| BE → AI | `POST /api/v1/ai/schedule` (생성) · `/optimize` (동선) · `/reasons` (이유) · `/alternatives` (대체) | [TP_AI/API_SPEC.md](../../TP_AI/API_SPEC.md) |
| 편집·추천 규칙 | [편집·최적화 규칙](./schedule-edit-rules.md) · [E-23 대체 추천](./alternatives-spec.md) · [편집 후 비동기 재생성](./post-edit-refresh-rules.md) | 이슈 #30, #31, #39, #41, #42, #43, #46 |

### FE → BE 공통 응답 (`ApiResponse`)

성공과 실패 모두 같은 모양으로 감쌉니다. 실제 데이터는 `data`에 있습니다.

```json
{
  "success": true,
  "code": "SUCCESS",
  "message": "요청이 성공적으로 처리되었습니다.",
  "data": { "tripId": 12 },
  "timestamp": "2026-11-30T10:15:30.123456"
}
```

- 실패하면 `success: false`, `code`에 오류 코드(예: `INVALID_REQUEST`, `REGION_NOT_FOUND`, `AI_SERVICE_TIMEOUT`), `message`에 화면에 그대로 보여 줘도 되는 한국어 문구가 오고 `data`는 `null`입니다. 오류 코드 전체: [BACKEND.md 3.2](../../TP_BE/BACKEND.md#32-공통-규칙)
- 엑셀·PDF 다운로드(PLAN-003·004)만 감싸지 않고 파일을 그대로 보냅니다.
- 모든 응답 헤더에 `X-Trace-Id`가 있습니다. 오류를 알릴 때 같이 주면 서버 로그에서 바로 찾을 수 있습니다.

### FE → BE 일정 생성 `POST /api/v1/trips`

```json
{
  "regionCodes": ["38", "5"],
  "startDate": "2026-12-05",
  "endDate": "2026-12-06",
  "companionType": "FRIENDS",
  "travelerCount": 3,
  "transport": "PUBLIC_TRANSIT",
  "themes": ["FOOD", "NATURE"],
  "placesPerDay": "NORMAL",
  "startTime": "NORMAL"
}
```

- `regionCodes`: 1~5개. 첫 지역이 대표 지역입니다. 서로 다른 지역(부산+서울 `["6", "1"]`)도, 한 지역의 코드 여러 개(전남광주 `["38", "5"]`)도 됩니다.
- 응답 `data`는 만들어진 여행 전체(`TripDetailResponse`)이고, 여행 ID는 `data.tripId`입니다. 고른 지역은 `data.regions`에 순서대로 옵니다.
- AI 응답을 기다리므로 최대 100초 걸립니다. FE 타임아웃은 120초입니다.
- 실패: 400(요청 값), 502·504(AI). 실패한 여행은 `FAILED`로 남고, 다시 요청하면 새 여행이 만들어집니다.

### 지역 코드 형식 (요청과 응답이 다름, 의도한 것)

| 어디 | 형식 | 예 |
| :--- | :--- | :--- |
| 요청 `regionCodes` (TR-001), `regionCode` (MAP-001) | TourAPI 숫자 코드 또는 `region_code` 이름. 둘 다 받음 | `"39"`, `"38"`, `"PUSAN"` |
| 응답 `regionCode`, `regions[].regionCode` (TR-001·002, 공유) | 항상 `region_code` 이름 | `"JEJU"`, `"PUSAN"`, `"JEONNAM_GWANGJU"` |
| 응답 `regionName`, `regions[].regionName` | 화면에 보여 줄 지역 이름 | `"제주특별자치도"` |

- 요청 코드 여러 개가 한 지역으로 합쳐질 수 있어서(전남광주 `["38", "5"]` → `JEONNAM_GWANGJU` 한 지역) 응답에는 DB의 지역 키(`region_code`)를 그대로 돌려줍니다.
- 응답의 `regionCode`는 MAP-001(`/api/v1/map/places?regionCode=JEJU`)에 그대로 넣을 수 있습니다. 여러 지역은 `regionCode=PUSAN&regionCode=SEOUL` 또는 `regionCode=PUSAN,SEOUL`.
- 숫자 코드가 필요하면 FE가 고른 값을 따로 들고 있어야 합니다. 응답에서 숫자 코드로 되돌리지는 않습니다.

### FE → BE 일정 조회에 추가된 필드 (2026-12-03)

`GET /api/v1/trips/{id}`(그리고 PLAN-001 응답)의 `dailySchedules[]`에 아래가 추가됐습니다. 모두 비어 있을 수 있고(`null`), 비어 있으면 FE는 그 영역을 숨깁니다.

| 필드 | 형식 | 설명 | 이슈 |
| :--- | :--- | :--- | :--- |
| `routeDescription` | `String?` | AI 동선 설명 1~2문장. PLAN-001로 장소·순서를 바꾸면 `null` | #30 |
| `totalMoveMinutes`, `totalDistanceMeters` | `Int?` | 그날 `moveToNext` 합계. 장소 1곳 이하이거나 빈 구간이 있으면 `null` | #27 |
| `places[].memo` | `String?` | 장소 메모. PLAN-001 `places[].memo`로 저장 (500자). 공유 조회에서는 `null` | #28 |
| `places[].moveToNext` | `{ durationMinutes, distanceMeters, source } \| null` | 다음 장소까지 이동, 여행 `transport` 기준. 마지막 장소는 `null`. `source`: `KAKAO`(카카오 길찾기: 자동차·대중교통·도보) / `ESTIMATE`(직선거리 추정) | #27 |

이동 정보 계산 방식(이동수단별 카카오 길찾기, 쓸 수 없으면 추정)과 저장 시점(생성·편집 때 계산해 저장): [decisions/0018](../decisions/0018-구간-이동-정보-계산과-저장.md)

### BE → AI 일정 생성 `POST /api/v1/ai/schedule`

- 요청: FE가 보낸 일정 생성 필드를 **그대로** 넘기고, BE가 대표 지역의 `weather_forecast`에서 찾은 날씨만 `dailyWeathers`로 붙입니다.
  ```json
  "dailyWeathers": [
    { "date": "2026-12-05", "condition": "RAIN", "temp": 8.0, "precipitationProbability": 70 }
  ]
  ```
  예보가 있는 날짜만 담습니다. 예보가 없는 날은 AI가 계절로 추론합니다.
- 응답: `tripName`, `weatherSummary`, `dailySchedules[]`(`day`, `date`, `weatherCondition`, `routeDescription`, `places[]`). 장소는 `placeId`, `placeName`, `startTime`, `endTime`, `reason`입니다.
- `routeDescription`(이슈 #30): 그날 동선 설명 1~2문장, 한국어, 날씨와 방문 순서의 이유 포함. BE는 받으면 저장하고, 없거나 빈 문자열이면 `null`로 둡니다. AI 쪽 추가(`TP_AI/API_SPEC.md`, 응답 스키마·프롬프트)는 AI 담당이 반영합니다.
- `placeId`는 `tour_places.id`와 맞아야 저장됩니다. 맞는 장소가 하나도 없으면 BE는 `AI_INVALID_RESPONSE`(502)를 돌려줍니다.

## 계약이 바뀐 기록

| 날짜 | 바뀐 것 | 관련 |
| :--- | :--- | :--- |
| 2026-11-19 | BE가 부르는 AI API를 `/api/v1/ai/schedule`(PR #2)로 정함 | [decisions/0008](../decisions/0008-AI-일정-API-기준.md) |
| 2026-11-24 | `regionCodes`가 서로 다른 지역도 최대 5개 받음 (전에는 한 지역만). 응답에 `regions` 추가 | PR #16, 이슈 #14, [decisions/0011](../decisions/0011-여러-지역-저장.md) |
| 2026-12-07 | 일정 편집 미리보기(`/schedules/preview`), 동선 최적화(`/optimize`), 추천 이유 재생성(`/reasons`), 맞춤 대체 추천(`/alternatives`), 편집 후 비동기 재생성 추가 및 규칙 문서화 | 이슈 #30, #31, #39, #41, #42, #43, #46, [schedule-edit-rules.md](./schedule-edit-rules.md) |
| 2026-11-24 | FE 일정 생성 주소를 BE에 없던 임시 주소(`/api/v1/itinerary/itineraries/generate`)에서 `POST /api/v1/trips`로 바꾸고, 응답의 `data.tripId`를 씀 | PR #17 |
| 2026-12-03 | MAP-001 `regionCode`를 최대 5개까지 받음 (반복 또는 쉼표). 응답 `regionCode`가 `region_code` 이름 형식인 것을 계약으로 확정 | 이슈 #29, [decisions/0011](../decisions/0011-여러-지역-저장.md) |
| 2026-12-03 | TR-002·PLAN-001 응답에 `places[].memo`, PLAN-001 요청에 `places[].memo` 추가 (V3) | 이슈 #28 |
| 2026-12-03 | AI 응답 `dailySchedules[].routeDescription`을 저장해 TR-002 `dailySchedules[].routeDescription`으로 전달 (V4). AI 쪽 필드 추가는 AI 담당 | 이슈 #30 |
| 2026-12-03 | TR-002·PLAN-001 응답에 `places[].moveToNext`, `totalMoveMinutes`, `totalDistanceMeters` 추가 (V5) | 이슈 #27, [decisions/0018](../decisions/0018-구간-이동-정보-계산과-저장.md) |
| 2026-12-09 | 처음 만든 일정(AI 생성본) 조회 `GET /api/v1/schedules/{scheduleId}/original` 추가. PLAN-001로 원본과 같은 장소·순서를 저장하면 `routeDescription`·이동 정보를 원본 값으로 되살림 (V6) | 이슈 #45, [decisions/0026](../decisions/0026-일정-원본-보관.md) |
| 2026-12-09 | 여행 조건 변경 `PUT /api/v1/trips/{tripId}/conditions` 추가 (지역·일자는 일정 다시 만들기, 동행·인원·이동수단은 추천 이유·동선 설명 다시 쓰기, 응답 `change`·`descriptionsRefreshed`) (V7) | 이슈 #43, [decisions/0027](../decisions/0027-여행-조건-변경.md) |
| 2026-12-14 | 여행 조건 변경이 AI를 기다리는 사이 다른 조건 변경이 먼저 끝났거나, 일정을 다시 만드는 중 일정이 편집되면 `409 TRIP_CONDITIONS_CONFLICT` (아무것도 바꾸지 않음, FE는 다시 불러오기 안내) | 이슈 #67 |
