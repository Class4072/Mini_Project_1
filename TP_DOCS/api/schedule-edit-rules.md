# 일정 편집 미리보기 · 동선 최적화 · AI 문구 규칙

- 작성: 조재오 (2026-12-07)
- 관련 이슈: #30, #31, #41, #42, #43
- 관련 PR: #50, #51, #52, #53

이 문서는 일정 편집 화면에서 **동선 최적화(#42) → 편집 미리보기(#41) → 저장(PLAN-001)** 및 **여행 정보 편집(#43)** 시 FE·BE·AI 사이에 적용되는 세부 규칙을 정리합니다.

---

## 1. 전체 편집 흐름 (이슈 #41, #42)

```text
[편집 화면 카드 드래그 / 추가 / 삭제]
   ├─ (선택) [동선 최적화 다시 하기] → POST /api/v1/schedules/{scheduleId}/optimize (저장 안 함)
   │                                → BE → AI POST /api/v1/ai/optimize
   │                                → 제안 순서(places[]) + suggestion 반영
   ▼
[미리보기 계산] → POST /api/v1/schedules/preview (저장 안 함)
   │            → 구간 이동 정보(moveToNext) + 방문 시각(startTime/endTime) 재계산
   ▼
[사용자 저장]   → POST /api/v1/schedules (PLAN-001) → DB 반영
```

---

## 2. 일정 편집 미리보기 규칙 (이슈 #41)

- **엔드포인트**: `POST /api/v1/schedules/preview` (`PLAN-001`과 동일한 요청 본문 `scheduleId`, `places[]`, DB 저장 없음)

### 2.1 방문 시각(`startTime` / `endTime`) 재계산 규칙
1. **첫 번째 장소 시작 시각 (`places[0].startTime`)**:
   - 요청의 `places[0].startTime`이 있으면 그 값을 유지합니다.
   - 없으면 기존 DB 일정의 첫 장소 `startTime`을 유지하고, 기존 일정도 비어 있으면 기본 `10:00`을 사용합니다.
2. **장소별 체류 시간 (`stayTimeMinutes`)**:
   - 요청 항목에 `startTime`과 `endTime`이 모두 있으면 그 차이(`endTime - startTime`)를 사용합니다.
   - 없으면 기존 DB 일정에 있던 같은 장소의 체류 시간을 유지합니다.
   - 새로 추가된 장소 등으로 기존 정보가 없으면 기본 **60분**을 적용합니다.
3. **두 번째 장소 이후 시각 계산**:
   - `시작 시각 = 직전 장소 endTime + 직전 장소 moveToNext.durationMinutes`
   - `종료 시각 = 시작 시각 + stayTimeMinutes` (`23:59`를 넘지 않도록 상한 클램핑)

### 2.2 구간 이동 정보(`moveToNext`) 및 캐시·되돌아감(`backtrack`) 규칙
- 계산은 저장(PLAN-001)과 같습니다 ([decisions/0018](../decisions/0018-구간-이동-정보-계산과-저장.md), 이슈 #61). 미리보기한 순서를 저장하면 같은 값이 저장됩니다.
  - `CAR`: 카카오모빌리티 길찾기(`KAKAO`)
  - `PUBLIC_TRANSIT`: 카카오맵 대중교통 경로(`KAKAO`). 길 기준 1km 이하 구간은 카카오맵 도보 경로
  - `WALK`: 카카오맵 도보 경로(`KAKAO`)
  - 키가 없거나 실패·시간 초과·직선거리 `20m` 미만 구간은 직선거리 기반 추정(`ESTIMATE`). 분은 초를 올림합니다.
- **구간 캐시**: 같은 구간(두 지점 좌표·이동수단)의 카카오 결과를 서버 메모리에 10분 동안 기억합니다(최대 1,000건). 추정·실패는 기억하지 않습니다. 드래그 중 같은 구간을 다시 묻지 않고, 미리보기 뒤 저장할 때도 카카오를 다시 부르지 않습니다.
- **되돌아감(`backtrack`) 판별**: 연속 세 장소 `A → B → C`에서 `A→B`와 `B→C`가 각각 `200m` 이상이고 진행 방향 각도가 약 `110°` 이상 꺾이면(`cosθ < -0.35`) `moveToNext.backtrack = true`로 표시합니다.

---

## 3. 하루 동선 최적화 및 고정 장소 규칙 (이슈 #42)

- **엔드포인트**: FE → BE `POST /api/v1/schedules/{scheduleId}/optimize` → AI `POST /api/v1/ai/optimize` (DB 저장 없음)

### 3.1 고정 장소 처리 규칙
1. **`pinFirst` (기본 `true`)**:
   - 여행의 시작 거점/첫 방문지 흐름을 유지하기 위해 첫 번째 장소(인덱스 0)의 위치를 고정합니다.
   - `pinFirst: false`로 요청하면 첫 장소까지 포함해 전체를 재배치합니다.
2. **`places[].fixed` (기본 `false`)**:
   - 예약 식당·특정 시간대 방문지 등 사용자가 고정하려는 장소에 `fixed: true`를 지정하면 해당 장소는 원래 순서 인덱스에 고정됩니다.
3. **최적화 알고리즘 및 이동 수치·제안 문구(`suggestion`) (이슈 #42, #74, #75)**:
   - 요청 `places`에는 현재 DB에 저장된 해당 일정(`schedule.places`)의 장소만 포함할 수 있습니다 (다른 일차·미소속 장소 포함 시 `400 INVALID_REQUEST`, 새로 추가·대체한 장소는 먼저 저장 필요). 같은 장소 중복은 `PLAN-001` 저장과 동일하게 허용하되 중복 시 `suggestion`은 `null`을 반환합니다.
   - AI(`TP_AI`)는 고정 슬롯을 제외한 자유 장소를 하버사인 직선거리 기반 `Nearest Neighbor + 자유 슬롯 맞바꾸기(pair swap)`로 정렬해 후보 순서를 제안합니다.
   - BE(`TP_BE`)는 AI 응답의 장소 구성이 요청과 다르면 `502 AI_INVALID_RESPONSE`를 반환하고, 같으면 미리보기(`POST /api/v1/schedules/preview`)와 동일한 `RouteLegCalculator`(카카오 길찾기 우선, 실패 시 추정식 · 10분 구간 캐시)로 최적화 전·후 이동 시간(`beforeTotalMoveMinutes`, `afterTotalMoveMinutes`)과 거리(`beforeTotalDistanceMeters`, `afterTotalDistanceMeters`)를 계산합니다. 따라서 `after*`는 같은 순서의 미리보기 `totalMoveMinutes`·`totalDistanceMeters`와 항상 같습니다.
   - 장소가 2곳 이하이거나, 이동 가능한 자유 슬롯이 1개 이하이거나, `RouteLegCalculator` 기준 실제 이동 개선이 없으면 원래 순서를 유지하고 `suggestion`은 `null`을 반환합니다 (장소 2곳일 때는 1개 구간의 이동 시간·거리를 `before*`·`after*`에 동일하게 채움).
   - 개선이 발생하면 BE가 전후 순서 변화가 가장 큰 구간과 `beforeTotalMoveMinutes - afterTotalMoveMinutes` 차이로 템플릿 한 문장 제안(예: `"섭지코지은(는) 광치기해변 바로 다음 순서가 28분 더 짧아요"`)을 생성합니다.

---

## 4. 여행 정보 편집 및 추천 이유·날씨 표현 규칙 (이슈 #30, #31, #43)

1. **여행 정보 편집 분기 (이슈 #43)**:
   - **여행지(`regionCodes`) 또는 일자(`startDate`/`endDate`) 변경**: BE가 기존 `POST /api/v1/ai/schedule`을 호출해 일정을 전체 재추천합니다.
   - **인원(`travelerCount`, `adultCount`, `childCount`)·동행(`companionType`)·이동수단(`transport`)만 변경**: 기존 방문 장소와 순서는 유지하고, AI `POST /api/v1/ai/reasons`를 호출해 장소별 `reason`과 일자별 `routeDescription`만 새로 작성합니다. (LLM 오류/누락 시에도 `day`·`step`·`placeId` 순서를 100% 보존하며 Fallback 문구로 보완)
2. **일자별 동선 설명(`routeDescription`, 이슈 #30)**:
   - `dailySchedules[].routeDescription`에 날씨와 방문 순서의 이유를 담은 1~2문장 한국어 설명을 포함합니다.
3. **날씨 코드 한국어 표현 원칙 (이슈 #31)**:
   - `reason`과 `weatherSummary`에는 `SUNNY`, `CLOUDY`, `RAIN`, `SNOW` 등 영문 날씨 코드를 그대로 노출하지 않고 `"맑은"`, `"흐린"`, `"비 오는"`, `"눈 오는"` 등 한국어 표현만 사용합니다.
   - Fallback 일정에서도 장소마다 같은 문구를 반복하지 않고 카테고리·시간대·실내 여부·직전 장소를 반영해 개별 문구를 생성합니다.
