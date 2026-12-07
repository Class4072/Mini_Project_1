# E-23 일정 편집 장소 대체 추천 기준 및 API 계약

- 작성: 조재오 (2026-12-07)
- 관련 이슈: #39

## 1. 기준 결정 (MAP-004 단독 vs AI·BE 맞춤 대체 추천)

- **결론**: 단순 거리순(`MAP-004 /api/v1/map/nearby`) 대신, **여행 맥락(중복 제외·날씨·실내 여부·테마·운영시간·거리)을 반영한 대체 추천 API**를 제공합니다.
- **FE 호환성**: 응답 형식을 기존 `PlaceSummaryResponse`와 동일하게 맞추고 선택 필드 `reason`만 추가해, FE가 기존 `MAP-004` 자리에서 호출 경로만 교체해 바로 사용할 수 있도록 설계했습니다.

## 2. 추천 스코어링 기준 (`POST /api/v1/ai/alternatives`)

LLM을 호출하지 않고 `tour_places` + `tour_place_details`를 조회해 빠르게 정렬합니다(추후 `tour_embeddings` 적재 시 동일 API 내부에서 벡터 유사도 점수를 합산할 수 있습니다).

1. **중복 제외 (`excludePlaceIds`)**: 현재 여행의 모든 일차(`schedule.trip.schedules`)에 이미 포함된 장소 ID와 대체 대상 `placeId`를 결과에서 제외합니다.
2. **카테고리 일치**: 요청 `category`(생략 시 대체 대상 장소의 카테고리)와 일치하는 장소를 우선 필터링합니다. (`ACCOMMODATION` 별도 요청이 아니면 숙소는 제외)
3. **날씨·실내 가중치**: 당일 날씨가 `RAIN`/`SNOW`/`TYPHOON`이면 `is_indoor = true` 장소에 높은 가중치(`+3.0`)를 부여합니다.
4. **테마·운영시간·거리**: 여행 `themes`와 일치하는 카테고리(`+1.5`), `tour_place_details` 운영시간 보유(`+0.3`), 기준 좌표와의 직선거리 근접도(`0.0 ~ +2.0`)를 합산해 정렬합니다.
5. **장애 폴백**: AI 서비스 오류·타임아웃 시 BE가 `MAP-004` 주변 장소 조회 결과에서 `excludePlaceIds`를 제거한 목록을 반환합니다.

## 3. 엔드포인트 요약

| 구간 | Method | URL | 응답 |
| :--- | :---: | :--- | :--- |
| FE → BE | `GET` | `/api/v1/schedules/{scheduleId}/alternatives` | `ApiResponse<List<PlaceSummaryResponse>>` |
| BE → AI | `POST` | `/api/v1/ai/alternatives` | `AIAlternativesResponse` |

