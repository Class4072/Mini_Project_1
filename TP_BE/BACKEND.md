# 🛠 Trp Backend Service Specification (BACKEND.md)
> **Kotlin & Spring Boot 기반 3-Tier Layered 아키텍처, 여행 REST API 및 AI 오케스트레이션 서버**

```markdown
# 🔗 백엔드 서비스 Git 저장소 (Repository URL)
GIT_BACKEND_REPO="https://github.com/<ORGANIZATION_OR_USER>/trp-backend"
```

---

## 📌 목차
1. [백엔드 서비스 개요](#1-백엔드-서비스-개요)
2. [멀티모듈 및 시스템 아키텍처](#2-멀티모듈-및-시스템-아키텍처)
3. [REST API 전체 명세 (Service API)](#3-rest-api-전체-명세-service-api)
4. [AI 서비스 오케스트레이션 흐름 (Thin Backend)](#4-ai-서비스-오케스트레이션-흐름-thin-backend)
5. [공통 응답 규격 및 전역 예외 처리](#5-공통-응답-규격-및-전역-예외-처리)
6. [데이터베이스 스키마 및 JPA 엔티티](#6-데이터베이스-스키마-및-jpa-엔티티)
7. [Kotlin 코드 스타일 가이드](#7-kotlin-코드-스타일-가이드)
8. [표준 로깅(Logging) 가이드](#8-표준-로깅logging-가이드)
9. [프로젝트 관리 및 Git 협업 규약](#9-프로젝트-관리-및-git-협업-규약)
10. [환경 설정 규격 (application.yml & .env)](#10-환경-설정-규격-applicationyml--env)

---

## 1. 백엔드 서비스 개요

Trp 백엔드 서버는 **Kotlin과 Spring Boot**를 기반으로 개발된 멀티모듈 애플리케이션으로, 프론트엔드(React/Kakao Maps)의 여행 요청을 처리하고, 회원/일정/장소 데이터를 관리하며, **기상청 날씨 데이터 매핑 후 AI 마이크로서비스에 일정을 위임·오케스트레이션**하여 최종 응답을 제공합니다.

- **기반 기술**: Kotlin (1.9+), Spring Boot (3.x), Java (21 LTS, [decisions/0025](../TP_DOCS/decisions/0025-JDK-21로-통일.md)), Spring Data JPA, QueryDSL, Kotlin Coroutines
- **설계 철학 (Thin Backend & Clean Architecture)**:
  - 3-Tier Layered Architecture (`Controller` ➡️ `Service` ➡️ `Repository`)
  - AI 내부 로직(임베딩, 프롬프트, 벡터 검색)은 AI 서비스에 위임하고, 백엔드는 비즈니스 오케스트레이션 및 데이터 영속화에 집중
  - 코루틴(`Dispatchers.IO`) 및 비동기 WebClient를 활용한 외부 통신 성능 최적화

---

## 2. 멀티모듈 및 시스템 아키텍처

의존성 꼬임 방지와 코드 재사용성을 위해 Gradle 멀티모듈 구조를 채택합니다.

```mermaid
flowchart TD
    subgraph MultiModule["Trp Project Modules"]
        Core["tour-core<br/>(JPA Entity, Repository, Domain Models)"]
        API["tour-api<br/>(REST Controller, Service, DTO, WebConfig)"]
        Batch["tour-batch (Python)<br/>(독립 배치 서비스 / 동일 DB 공유)"]

        API --> Core
    end

    subgraph ExternalServices["외부 연동"]
        AIService["AI Service (Python/FastAPI)<br/>POST /api/v1/ai/schedule"]
        PG[("PostgreSQL 16")]
        RedisCache[("Redis")]
    end

    API <-->|REST WebClient| AIService
    Core <-->|JPA / QueryDSL| PG
    API <-->|Spring Data Redis| RedisCache
```

- **`tour-core`**: JPA 엔티티, Repository 인터페이스, 공통 비즈니스 도메인 모델만 순수하게 격리
- **`tour-api`**: 웹 계층(`@RestController`), DTO 매핑, 보안, 전역 예외 처리, 비즈니스 서비스 로직 전담

---

## 3. REST API 전체 명세 (Service API)

모든 API는 `/api/v1` 프리픽스를 사용하며, 일관된 JSON 래퍼 구조로 응답합니다.
일정 생성 요청의 필드와 코드값은 FE·AI의 일정 생성 요청 초안을 따릅니다 ([DATABASE.md 3장](../TP_DOCS/database/DATABASE.md#3-공통-코드-enum)).

### 3.1 한눈에 보기

| 기능 | Method | URL | FE에서 쓰는 곳 |
| :--- | :--- | :--- | :--- |
| **TR-001** 일정 생성 (AI) | `POST` | `/api/v1/trips` | 메인 질문 흐름의 [일정 만들기] |
| **E-24 내 여행 목록** | `GET` | `/api/v1/trips` | 내 여행 목록 화면 `/my-trips` |
| **TR-002** 여행·일정 조회 | `GET` | `/api/v1/trips/{tripId}` | 일정 화면 `/itinerary/:id` |
| **TR-003** 여행 이름·메모 수정 | `PUT` | `/api/v1/trips/{tripId}` | 일정 화면의 제목·메모 편집 |
| **TR-003 조건** 여행 조건 변경 | `PUT` | `/api/v1/trips/{tripId}/conditions` | 일정 화면 [여행 정보 편집] (지역·일자·동행·인원·이동수단) |
| **TR-004** 여행 삭제 | `DELETE` | `/api/v1/trips/{tripId}` | 여행 삭제 |
| **PLAN-001** 하루 일정 편집 저장 | `POST` | `/api/v1/schedules` | 일정 편집 (순서 변경, 장소 추가·삭제, 시간 수정) |
| **PLAN-001 미리보기** 편집 미리보기 | `POST` | `/api/v1/schedules/preview` | 일정 편집 중 저장 전 이동 시간·거리·방문 시각 재계산 |
| **PLAN-001 최적화** 하루 동선 최적화 | `POST` | `/api/v1/schedules/{scheduleId}/optimize` | [동선 최적화 다시 하기]·이동 절감 템플릿 제안 문구 조회 |
| **PLAN-001 원본** 처음 만든 일정 조회 | `GET` | `/api/v1/schedules/{scheduleId}/original` | [처음 일정으로 되돌리기]의 기준 (AI 생성본) |
| **E-23 대체 추천** 대체 장소 추천 | `GET` | `/api/v1/schedules/{scheduleId}/alternatives` | 일정 편집 [대체] 화면 맞춤 장소 후보 조회 |
| **PLAN-002** 공유 링크 만들기 | `POST` | `/api/v1/schedules/share` | [일정 공유 링크 복사] |
| **공유 조회** (추가) | `GET` | `/api/v1/shares/{token}` | 공유 링크를 연 사람의 화면 |
| **PLAN-003** 엑셀 다운로드 | `GET` | `/api/v1/schedules/{scheduleId}/export/excel` | [엑셀 다운로드] |
| **PLAN-004** PDF 다운로드 | `GET` | `/api/v1/schedules/{scheduleId}/export/pdf` | [PDF 다운로드] |
| **MAP-001** 지도 마커용 장소 | `GET` | `/api/v1/map/places` | 지도에 지역의 장소 마커 표시 |
| **MAP-002** 일차별 동선 | `GET` | `/api/v1/map/route` | 일차별 Polyline |
| **MAP-003** 길찾기 | `GET` | `/api/v1/map/navigation` | 두 장소 사이 이동 시간·거리 |
| **MAP-004** 주변 장소 | `GET` | `/api/v1/map/nearby` | 대체 장소 찾기, 내 주변 |
| **MAP-005** 장소 검색 | `GET` | `/api/v1/map/search` | 장소 이름 검색 (추가·대체) |
| **A-01** 소셜 로그인 시작 | `GET` | `/api/v1/auth/oauth2/{provider}` | 카카오·네이버·구글 OAuth2 로그인 |
| **A-02** 내 정보·토큰 갱신·로그아웃 | `GET`/`POST` | `/api/v1/auth/me`, `/refresh`, `/logout` | 로그인 상태 확인, Access 재발급, 쿠키 삭제 |
| **A-03** 회원 탈퇴 | `DELETE` | `/api/v1/users/me` | 회원 soft delete 및 인증 쿠키 삭제 |

공유 조회는 표에 없던 API로, PLAN-002로 만든 링크를 열려면 필요해서 추가했습니다.

### 3.2 공통 규칙

- **응답 형식**: 성공·실패 모두 [5.1 `ApiResponse`](#51-공통-응답-wrapper-apiresponset)로 감쌉니다. 실제 데이터는 `data`에 있습니다. 실패하면 `success: false`와 함께 `code`(오류 코드)와 `message`(화면에 그대로 보여 줘도 되는 한국어 문구)가 오고 `data`는 `null`입니다. 파일 다운로드(PLAN-003·004)만 감싸지 않고 파일을 그대로 보냅니다.
- **날짜·시간**: 날짜는 `"2026-11-14"`, 시각은 `"10:30"`입니다 (요청에서는 `"10:30:00"`도 받음). 생성 시각은 한국 시간 ISO-8601 `"2026-11-11T13:59:51.176126+09:00"`입니다 (초 아래 자리는 길이가 달라질 수 있음).
- **이름**: JSON 필드는 camelCase, 코드값은 영문 대문자 그대로입니다 (예: `"PUBLIC_TRANSIT"`).
- **소유권 검사 & 비회원 쿠키**: 여행·일정 조회/수정/삭제 API는 로그인 회원(`userId`) 또는 비회원 생성 시 발급되는 서명된 `HttpOnly` 쿠키(`tp_guest_id`, 30일)로 소유권을 검증합니다. 회원 소유 여행에 비로그인(토큰 만료 포함)으로 접근하면 `401 UNAUTHORIZED`(FE가 refresh 후 재시도)를, 다른 회원이나 비회원 쿠키 불일치·미보유 시에는 `403 FORBIDDEN`을 반환합니다. `tp_guest_id`는 새 여행을 만들 때마다 같은 `guestId`로 만료가 30일 연장되며, 쿠키가 브라우저에 저장되므로 다른 브라우저·기기에서는 비회원 여행을 열 수 없습니다. 공유 링크 조회(`GET /api/v1/shares/{token}`)는 쿠키 없이 공개 조회되며, `user_id`·`guest_id`가 모두 없는 기존 레거시 데이터는 이슈 #92 확정 전까지 임시 허용합니다.
- **로그인**: 소셜 로그인(`A-01~03`, 이슈 #70)으로 `HttpOnly` 쿠키(`tp_access_token`, `tp_refresh_token`)를 발급합니다. 로그인 성공 시 유효한 `tp_guest_id` 쿠키가 있으면 해당 비회원 여행(`user_id IS NULL`)을 로그인 계정으로 자동 이관하고 `tp_guest_id` 쿠키를 삭제합니다(이슈 #91). 무상태(Stateless) JWT 구조상 로그아웃·탈퇴로 쿠키가 삭제되더라도 이미 발급된 access 토큰은 만료(기본 30분) 전까지 유효합니다.
- **내 여행 목록 (`GET /api/v1/trips`, 이슈 #38)**: 로그인 필수(비로그인 시 `401 UNAUTHORIZED`), `FAILED` 상태 제외(`COMPLETED`·`GENERATING` 포함), `updatedAt desc, id desc` 정렬, 페이지네이션 없이 전체 배열을 반환합니다.
- **추적 ID**: 모든 응답 헤더에 `X-Trace-Id`가 있습니다. 오류를 알릴 때 이 값을 같이 주면 서버 로그에서 바로 찾을 수 있습니다.
- **페이지**: `page`는 0부터 셉니다. 목록 API는 전체 개수를 주지 않으므로, 받은 개수가 `size`보다 적으면 마지막 페이지입니다.

| 오류 코드 | HTTP | 언제 |
| :--- | :--- | :--- |
| `INVALID_REQUEST` | 400 | 필수값 누락, 형식·코드값 오류, 날짜·인원 규칙 위반 (`message`에 필드와 이유) |
| `UNAUTHORIZED` | 401 | 인증이 필요한 API에 미인증 요청 |
| `INVALID_TOKEN` | 401 | 유효하지 않거나 만료된 토큰으로 갱신(`/auth/refresh`) 시도 |
| `REGION_NOT_FOUND` | 400 | 모르는 지역 코드 |
| `PLACE_NOT_FOUND` | 400 | 일정 편집에 없는(또는 폐업한) 장소가 들어 있음 |
| `FORBIDDEN` | 403 | 다른 회원·비회원의 여행·일정에 접근하거나 위조된 게스트 쿠키 사용 |
| `TRIP_NOT_FOUND` | 404 | 없는 여행, 삭제된 여행 |
| `SCHEDULE_NOT_FOUND` | 404 | 없는 일정, 삭제된 여행의 일정 |
| `SHARE_NOT_FOUND` | 404 | 없는 공유 링크, 삭제된 여행의 링크 |
| `SHARE_EXPIRED` | 410 | 만료된 공유 링크. 지금은 링크에 만료 시각을 넣지 않아 나지 않음 (#94) |
| `TRIP_CONDITIONS_CONFLICT` | 409 | 여행 조건 변경(TR-003 조건)이 AI를 기다리는 사이 다른 조건 변경이 먼저 끝났거나, 일정을 다시 만드는 중 그 여행의 일정이 편집됨 |
| `AI_SERVICE_ERROR` | 502 | AI 서비스 오류, 연결 실패 |
| `AI_INVALID_RESPONSE` | 502 | AI가 장소 목록에 없는 장소만 돌려줌 |
| `AI_SERVICE_TIMEOUT` | 504 | AI가 100초 안에 답하지 않음 |
| `NOT_FOUND`, `METHOD_NOT_ALLOWED` | 404, 405 | 없는 URL, 잘못된 메서드 |
| `EXPORT_FAILED`, `INTERNAL_SERVER_ERROR` | 500 | 서버 오류 |

### 3.3 여행 API

#### TR-001 `POST /api/v1/trips` — 일정 생성

여행 조건에 여행 기간의 날씨를 붙여 AI에 일정 생성을 맡기고, 저장한 결과를 돌려줍니다. AI 응답을 기다리므로 **최대 100초**까지 걸릴 수 있습니다 (FE 타임아웃은 120초).

요청 `TripCreateRequest` (FE `toTripRequest()` 결과 그대로):

```json
{
  "regionCodes": ["6"],
  "startDate": "2026-11-14",
  "endDate": "2026-11-15",
  "companionType": "FRIENDS",
  "travelerCount": 3,
  "transport": "PUBLIC_TRANSIT",
  "themes": ["FOOD", "NATURE"],
  "placesPerDay": "NORMAL",
  "startTime": "NORMAL"
}
```

| 필드 | 필수 | 규칙 |
| :--- | :--- | :--- |
| `regionCodes` | O | 1~5개. TourAPI 지역코드(예: 부산 `"6"`) 또는 `region_code`(예: `"PUSAN"`). 서로 다른 지역을 여러 개 골라도 되고(부산+서울 `["6", "1"]`), 첫 지역이 대표 지역이다. 한 지역을 코드 여러 개로 보내면 한 지역으로 본다 (전남광주 `["38", "5"]`). 날씨는 대표 지역 예보를 붙이고, AI에는 받은 코드를 그대로 넘긴다 |
| `startDate`, `endDate` | O | 출발일은 오늘(한국 시간) 이후, 도착일은 출발일과 같거나 뒤, 최대 14일 |
| `companionType` | O | `SOLO`, `COUPLE`, `FRIENDS`, `FAMILY_WITH_KIDS`, `FAMILY_WITH_PARENTS`, `GROUP` |
| `travelerCount` | O | `SOLO`면 1, 그 외에는 2~100 |
| `transport` | O | `CAR`, `PUBLIC_TRANSIT`, `WALK` |
| `themes` | | 0~3개, 빈 배열이면 '골고루'. `NATURE`, `HISTORY_CULTURE`, `FOOD`, `CAFE`, `ACTIVITY`, `SHOPPING`, `FESTIVAL`, `HEALING` |
| `placesPerDay` | | `RELAXED`, `NORMAL`(기본), `PACKED` |
| `startTime` | | `EARLY`, `NORMAL`(기본), `LATE` |

응답 `data`: [`TripDetailResponse`](#36-응답-객체). 만들어진 여행 ID는 `data.tripId`입니다.

실패하면 400(요청 값) 또는 502·504(AI)입니다. 실패한 여행은 `FAILED` 상태로 남고, 다시 요청하면 새 여행이 만들어집니다. AI를 기다리는 사이 그 여행이 삭제되면 일정을 저장하지 않고 `404 TRIP_NOT_FOUND`입니다 (이슈 #67).

#### TR-002 `GET /api/v1/trips/{tripId}` — 여행·일정 조회

일정 화면에 필요한 데이터 전부입니다 (일자별 일정, 장소 좌표·이미지·추천 이유 포함). 응답 `data`: [`TripDetailResponse`](#36-응답-객체). 삭제된 여행은 404입니다.

#### TR-003 `PUT /api/v1/trips/{tripId}` — 여행 이름·메모 수정

```json
{ "title": "우리 부산 여행", "memo": "KTX 9시 출발" }
```

- `title`은 필수(100자 이하), `memo`는 2000자 이하입니다.
- PUT이라 보낸 값으로 바꿉니다. `memo`를 빼거나 비우면 메모가 지워지므로, 제목만 바꿀 때도 기존 메모를 같이 보냅니다.

응답 `data`: `TripResponse` (일정 목록 없이 여행 정보만).

#### TR-003 조건 `PUT /api/v1/trips/{tripId}/conditions` — 여행 조건 변경

일정 화면 [여행 정보 편집]에서 지역·일자·동행·인원·이동수단을 바꿉니다 (이슈 #43, [decisions/0027](../TP_DOCS/decisions/0027-여행-조건-변경.md)). 바꾸지 않는 값도 지금 값으로 **통째로** 보냅니다. 검증 규칙은 TR-001과 같습니다.

```json
{
  "regionCodes": ["6"],
  "startDate": "2026-12-20",
  "endDate": "2026-12-21",
  "companionType": "FAMILY_WITH_KIDS",
  "travelerCount": 4,
  "transport": "WALK"
}
```

BE가 지금 조건과 비교해 할 일을 고르고, 응답 `data`는 TR-002 여행 상세에 아래 두 필드를 더한 모양입니다.

| `change` | 언제 | 하는 일 |
| :--- | :--- | :--- |
| `REGENERATED` | 지역이나 일자가 바뀜 | TR-001처럼 AI로 일정을 **다시 만듭니다.** 요청이 AI 응답까지 기다리므로(최대 약 2분) FE는 생성 중 화면(F-25)을 씁니다. 일차·장소 ID가 새로 생기고, 새 일정이 새 원본(PLAN-001 원본)이 됩니다. 여행 이름·날씨 요약은 AI가 새로 준 값으로 바뀝니다(사용자가 바꾼 이름도 바뀌며, TR-003으로 다시 고칠 수 있음). 메모는 그대로입니다. |
| `REWRITTEN` | 동행·인원·이동수단만 바뀜 | 장소·순서·시각·메모는 그대로 두고 **추천 이유와 동선 설명을 AI로 다시 씁니다** (모든 장소의 이유를 새로 씀). 이동수단이 바뀌면 이동 정보도 다시 계산합니다. 지금 순서가 원본과 같은 일차는 원본 문구도 새 조건 문구로 바꿉니다. |
| `UNCHANGED` | 바뀐 것이 없음 | 아무것도 하지 않습니다 (AI를 부르지 않음). |

- `descriptionsRefreshed`: 추천 이유·동선 설명을 새 조건으로 다시 썼는지입니다. `REWRITTEN`인데 `false`면 AI가 실패했거나 그 사이 편집된 일차가 있어 일부 문구가 옛 조건 그대로입니다 (조건과 이동 정보는 바뀌었음). 그 사이 편집된 일차는 BE가 새 조건으로 비동기로 다시 쓰므로, PLAN-001 저장 뒤처럼 잠시 뒤 다시 불러오면 채워집니다 (이슈 #67).
- 요청이 AI를 기다리는 사이 다른 탭 등에서 조건 변경이 먼저 끝났거나, 일정을 다시 만드는(`REGENERATED`) 중 그 여행의 일정이 편집되면 **아무것도 바꾸지 않고 `409 TRIP_CONDITIONS_CONFLICT`**입니다. 그대로 적용하면 먼저 끝난 변경을 옛 값으로 되돌리거나 편집한 일정을 알리지 않고 지우기 때문입니다. FE는 여행을 다시 불러온 뒤 다시 시도하도록 안내합니다 (이슈 #67).
- 다시 만들다 AI가 실패하면 `502 AI_SERVICE_ERROR` 등 TR-001과 같은 오류이고, **여행과 일정은 바뀌지 않습니다** (조건 변경과 일정 교체는 AI 응답을 받은 뒤 한 번에 합니다).
- 일정이 만들어진(`COMPLETED`) 여행만 바꿀 수 있습니다. 다시 만들 때는 출발일이 오늘 이후여야 하는 등 TR-001의 기간 규칙을 다시 보고, 문구만 다시 쓸 때는 인원 규칙만 봅니다.
- 취향·하루 장소 수·시작 시각은 이 API로 바꾸지 않습니다.

#### TR-004 `DELETE /api/v1/trips/{tripId}` — 여행 삭제

응답 `data`: `{ "id": 12, "result": true }`. 이후 이 여행과 공유 링크는 404입니다 (DB에서 지우지 않고 `deleted_at`만 기록).

### 3.4 일정·공유·내보내기 API

#### PLAN-001 `POST /api/v1/schedules` — 하루 일정 편집 저장

하루(일차)의 방문 장소를 **통째로 바꿉니다.** 목록 순서가 방문 순서(`step` 1, 2, 3…)가 됩니다. 순서 변경, 추가, 삭제, 시간 수정 모두 바뀐 전체 목록을 보내면 됩니다.

```json
{
  "scheduleId": 101,
  "places": [
    { "placeId": 2, "startTime": "12:00", "endTime": "13:00" },
    { "placeId": 4, "startTime": "13:10", "endTime": "14:00", "memo": "창가 자리 예약" },
    { "placeId": 1 }
  ]
}
```

- `scheduleId`: `TripDetailResponse.dailySchedules[].scheduleId`
- `placeId`: 장소 ID. TR-002 응답이나 MAP-001·004·005 응답의 `placeId`
- `startTime`·`endTime`·`memo`는 생략할 수 있고, 하루 최대 20곳입니다. 빈 배열을 보내면 그날 일정을 비웁니다.
- `memo`: 장소 메모 (500자 이하). 장소 목록을 통째로 다시 쓰므로 **기존 메모도 같이 보내야 남습니다.** 빼거나 비우면 지워집니다.
- `reason`(추천 이유)은 서버가 관리합니다. 요청에 보내도 쓰지 않고, 그 장소의 지금 이유를 그대로 옮깁니다 (이슈 #68). FE에는 이유를 고치는 화면이 없고, 저장 뒤 AI가 새로 쓴 이유를 다시 읽지 않아 옛 이유를 보낼 수 있기 때문입니다.
- 방문 순서가 바뀌면 바뀐 순서로 구간 이동 정보(`moveToNext`, 일자별 합계)를 다시 계산해 응답에 담습니다 ([decisions/0018](../TP_DOCS/decisions/0018-구간-이동-정보-계산과-저장.md)). 카카오 길찾기를 부르므로 조금 더 걸릴 수 있습니다 (최대 `KAKAO_ROUTE_BUDGET_SECONDS`, 기본 10초).
- 순서가 그대로면(시간·메모만 고친 저장) 이전 이동 정보를 그대로 두고 길찾기를 부르지 않습니다. 이전 값이 비어 있으면(V5 전에 만든 일정 등) 이번에 계산합니다.
- **다른 순서에서 원본(AI 생성본)과 같은 장소·순서로 되돌려 저장하면** 동선 설명(`routeDescription`)·이동 정보·추천 이유를 원본 값으로 되살리고, 길찾기와 AI 문구 재생성을 부르지 않습니다 (이슈 #45). [처음 일정으로 되돌리기] 뒤 저장이 여기에 해당합니다. 순서를 바꾸지 않은 저장은 원본과 순서가 같아도 원본 설명으로 되살리지 않습니다 (여행 조건 변경으로 다시 쓴 설명 등 지금 설명이 더 새것일 수 있음).
- 방문 장소나 순서가 바뀌었거나 아래 기준으로 이유를 다시 쓸 장소가 있으면, AI 동선 설명(`routeDescription`)을 즉시 `null`로 저장하고 저장 트랜잭션 커밋 이후 **비동기로 AI(`/api/v1/ai/reasons`)를 호출해 `routeDescription`과 아래 장소의 `reason`을 다시 채웁니다** (이슈 #46, #68, #119). 저장 응답의 `routeDescription`이 `null`이면 AI 결과를 기다리는 중이므로, FE는 그런 일차만 다시 조회하면 됩니다.
  - 새 장소, 위치가 바뀐 장소, 앞 장소가 바뀐 장소, 방문 시작 시각의 시간대가 바뀐 장소 (오전 ~11:30, 점심 ~14:00, 오후 ~17:30, 저녁. 앞뒤 시각이 다 있을 때만 비교)
  - 나머지 장소는 지금 이유를 그대로 둡니다 (비어 있으면 채움). AI 결과가 오기 전까지는 다시 쓸 장소도 지금 이유이고, 새 장소는 비어 있습니다.
  - 순서가 그대로여도 시간대가 바뀐 장소가 있으면 AI를 부르고 `routeDescription`도 비웁니다. 편집 저장이 부른 갱신은 원본 문구를 바꾸지 않습니다.
  - AI 응답 전에 다시 저장하면 늦게 온 결과는 버립니다. 그래서 저장 전 `routeDescription`이 비어 있으면(앞선 갱신이 아직 안 끝났거나 실패) 순서가 같아도 AI를 다시 불러 모든 장소의 이유를 다시 씁니다 (이슈 #119). 그러지 않으면 그 일차는 설명이 빈 채로 남습니다.
  - 위에 해당하지 않는 저장(시간대가 그대로인 시간·메모 수정)은 AI를 부르지 않고 기존 `routeDescription`을 그대로 둡니다.

응답 `data`: `ScheduleResponse` (`tripId`와 그날 일정). 오류: 400 `PLACE_NOT_FOUND`(없는·폐업한 장소), 400 `INVALID_REQUEST`(끝 시각이 시작보다 앞, 메모·추천 이유 500자 초과), 404 `SCHEDULE_NOT_FOUND`.

#### PLAN-001 미리보기 `POST /api/v1/schedules/preview` — 일정 편집 미리보기 (저장 안 함)

요청 본문은 **PLAN-001(`ScheduleSaveRequest`)과 동일**합니다(`scheduleId`, `places[]`). DB에 저장하지 않고 바뀐 순서·장소에 대한 구간 이동 정보와 방문 시각을 다시 계산해 `ScheduleResponse` 모양으로 돌려줍니다.

- **이동 정보 (`moveToNext`, `totalMoveMinutes`, `totalDistanceMeters`)**:
  - 각 장소의 `moveToNext`: `{ durationMinutes, distanceMeters, source, backtrack }` (마지막 장소는 `null`).
  - 계산은 **저장(PLAN-001)과 같습니다** ([decisions/0018](../TP_DOCS/decisions/0018-구간-이동-정보-계산과-저장.md), 이슈 #61). 자동차는 카카오모빌리티, 대중교통·도보는 카카오맵 경로(`KAKAO`)이고, 키가 없거나 실패·시간 초과·20m 미만 구간은 추정(`ESTIMATE`)입니다. 분은 초를 올림합니다. 그래서 미리보기한 순서를 저장하면 같은 값이 저장됩니다.
  - 같은 구간(두 지점 좌표·이동수단)의 카카오 결과는 서버 메모리에 10분 동안 기억합니다(최대 1,000건, 추정·실패는 기억하지 않음). 편집 중 같은 구간을 다시 묻지 않고, 미리보기한 순서를 저장할 때도 카카오를 다시 부르지 않습니다.
  - `backtrack`: 직전 진행 방향(`A → B`) 대비 `B → C`가 되돌아가는 구간(각 200m 이상, 각도 > ~110°)이면 `true`.
- **방문 시각 재계산 규칙 (`startTime` / `endTime`)**:
  1. 첫 장소의 시작 시각은 요청 `places[0].startTime` → 기존 일정 첫 장소 `startTime` → 기본 `10:00` 순으로 유지합니다.
  2. 각 장소의 체류 시간(`stayTimeMinutes`)은 요청에 `startTime`·`endTime`이 모두 있으면 그 차이를, 없으면 기존 일정에서 해당 장소의 체류 시간을, 신규 추가 장소는 기본 `60분`을 사용합니다.
  3. 두 번째 장소부터는 도착 시각(`직전 장소 endTime + 직전 장소 moveToNext.durationMinutes`)을 기준으로 하되, 순서가 그대로이거나 요청에 `startTime`이 있으면 그 시각보다 앞당기지 않고 도착이 더 늦을 때만 미룹니다(`max(기준 시작 시각, 도착 시각)`, `23:59` 상한, 이슈 #112).

#### PLAN-001 원본 `GET /api/v1/schedules/{scheduleId}/original` — 처음 만든 일정 (AI 생성본)

TR-001로 AI가 처음 만든 그날 일정을 돌려줍니다 (이슈 #45, V6). PLAN-001로 편집해도 바뀌지 않아서, 편집 화면의 [처음 일정으로 되돌리기]가 새로고침 뒤에도 같은 기준을 씁니다. 응답은 PLAN-001과 같은 `ScheduleResponse` 모양입니다.

- 장소·순서·추천 이유·동선 설명은 AI가 처음 준 값이고, 방문 시각은 TR-001 직후 도착이 AI 시작 시각보다 늦을 때만 구간 이동 시간에 맞춰 미룬 값입니다(여유가 있는 빈 시간은 유지, 자정을 넘기는 날은 AI가 준 시각 유지, 이슈 #97, #112). 날씨는 지금 일정과 같습니다.
- `moveToNext`·일자 합계는 원본 순서로 계산한 이동 정보입니다 (TR-001 직후 계산이 기록됨).
- `memo`는 원본에 없습니다. 지금 일정에서 같은 장소의 메모를 넣어 줍니다. 원본으로 되돌려 저장해도 메모가 지워지지 않게 하려는 것입니다.
- 다른 순서에서 원본과 같은 장소·순서로 되돌려 PLAN-001로 저장하면 동선 설명·이동 정보·추천 이유가 원본 값으로 돌아옵니다.
- 미리보기(`POST /api/v1/schedules/preview`)는 원본 순서를 모르고 늘 새로 계산합니다. 원본 순서로 되돌린 draft를 미리 보면 저장 뒤 돌아오는 원본 이동 정보와 다를 수 있으므로, FE는 원본과 같은 순서면 미리보기를 부르지 않고 원본 응답 값을 그대로 보여 줍니다 (PR #65 리뷰).
- V6 전에 만든 일정은 원본이 없어 `404 SCHEDULE_ORIGINAL_NOT_FOUND`입니다. 없는 일정은 `404 SCHEDULE_NOT_FOUND`입니다.

#### PLAN-001 최적화 `POST /api/v1/schedules/{scheduleId}/optimize` — 하루 동선 최적화 제안 (저장 안 함)

편집 화면에서 [동선 최적화 다시 하기]를 눌렀을 때 `TP_AI`(`POST /api/v1/ai/optimize`)로 가장 짧은 방문 순서를 받은 뒤, BE가 미리보기(`POST /api/v1/schedules/preview`)와 동일한 `RouteLegCalculator`(카카오 길찾기 우선, 실패 시 추정식 · 10분 구간 캐시)로 최적화 전·후 이동 시간·거리(`before*`, `after*`)와 제안 문구(`suggestion`)를 계산해 돌려줍니다 (이슈 #74). **DB에 저장하지 않으므로** FE가 제안 순서를 적용한 뒤 미리보기·저장을 이어서 진행합니다.

- 요청 본문(선택): `{ "pinFirst": true, "places": [{ "placeId": 1, "fixed": false }] }`
  - `places`를 보내면 현재 화면의 장소 순서를 기준으로 최적화하고, 생략하면 DB에 저장된 해당 일차 장소를 기준으로 최적화합니다. **단, 현재 DB에 저장된 해당 일차 장소만 보낼 수 있으므로**, 새로 추가하거나 대체한 장소가 있으면 먼저 `PLAN-001`로 저장한 뒤 호출해야 합니다.
  - **고정 규칙**: `pinFirst`(기본 `true`)면 첫 번째 장소가 고정되고, 개별 항목에 `fixed: true`를 주면 해당 위치가 고정됩니다.
- 응답 `data`: `{ scheduleId, places: [{ step, placeId, placeName }], beforeTotalMoveMinutes, beforeTotalDistanceMeters, afterTotalMoveMinutes, afterTotalDistanceMeters, suggestion }`.
  - 실제 도로/추정 계산 기준으로도 이동이 줄어들지 않거나 장소가 2곳 이하이면 원래 순서를 유지하고 `suggestion`은 `null`입니다 (장소 2곳일 때 `before*`·`after*`에는 1개 구간 이동 합계를 동일하게 채움).
  - 같은 장소가 하루에 두 번 이상 포함된 일정도 최적화할 수 있으며, 이 경우 `suggestion`은 `null`을 반환합니다 (`PLAN-001` 저장·FE 규칙과 동일).
- 요청 검증 및 오류 코드:
  - `places`에는 현재 해당 일정(`schedule.places`)에 속한 장소만 포함할 수 있습니다.
  - `404 SCHEDULE_NOT_FOUND`: 존재하지 않거나 삭제된 일정
  - `400 PLACE_NOT_FOUND`: 존재하지 않거나 삭제된 장소 ID 포함
  - `400 INVALID_REQUEST`: `placeId` 누락, 21곳 초과, 현재 일정에 속하지 않은 장소 ID 포함
  - `502 AI_SERVICE_ERROR` / `AI_INVALID_RESPONSE`: AI 서비스 호출 실패 또는 요청과 다른 장소 구성 반환·응답 파싱 오류
  - `504 AI_SERVICE_TIMEOUT`: AI 서비스 응답 시간 초과(`AI_SERVICE_TIMEOUT_SECONDS`)

#### E-23 대체 추천 `GET /api/v1/schedules/{scheduleId}/alternatives` — 장소 대체 추천

일정 편집 [대체] 화면에서 기존 `MAP-004`(`PlaceSummaryResponse[]`)와 동일한 응답 모양으로 맞춤 대체 장소 목록을 돌려줍니다. BE가 해당 여행의 모든 일차에 이미 포함된 장소(`excludePlaceIds`)를 제외하고 당일 날씨·테마를 담아 `TP_AI`(`POST /api/v1/ai/alternatives`)를 호출하며, AI 호출 실패 시 `MAP-004` 주변 조회(중복 제외)로 자동 폴백합니다.

- 쿼리 파라미터: `placeId`(선택, 대체할 장소 ID — 생략 시 `lat`·`lng` 또는 첫 장소 기준), `lat`·`lng`(선택), `category`(선택, 생략 시 대체 대상 장소의 카테고리), `radiusMeter`(기본 5000, 100~20000), `size`(기본 10, 1~30)
- 응답 `data`: `PlaceSummaryResponse` 목록 (`placeId`, `name`, `category`, `address`, `latitude`, `longitude`, `isIndoor`, `imageUrl`, `distanceMeters`, `reason`)

#### PLAN-002 `POST /api/v1/schedules/share` — 공유 링크 만들기

요청은 `{ "scheduleId": 101 }`입니다. 여행의 아무 일차 ID나 보내면 **여행 전체**를 공유합니다 ([DATABASE.md 팀 합의 4번](../TP_DOCS/database/DATABASE.md#팀-합의가-필요한-것) 제안).

응답 `data`: `{ "shareUrl": "http://localhost:5173/s/Pxt1ytUX…", "token": "Pxt1ytUX…" }`. `shareUrl`의 앞부분은 서버 설정 `SHARE_BASE_URL`입니다. 기본값은 로컬 FE 주소 `http://localhost:5173/s`이고, 배포(맥미니)는 `https://tp.ricebug.dev/s`입니다.

링크에는 만료가 없고, 링크를 취소하는 API도 없습니다. 그래서 같은 여행은 몇 번 불러도 같은 링크이고, 여행을 지우기 전까지 열립니다 (#94).

오류: 400 `INVALID_REQUEST`(`scheduleId` 없음), 401 `UNAUTHORIZED`·403 `FORBIDDEN`([3.2 소유권 검사](#32-공통-규칙)), 404 `SCHEDULE_NOT_FOUND`(없는 일정, 삭제된 여행의 일정).

#### 공유 조회 `GET /api/v1/shares/{token}`

공유 링크를 연 사람의 화면(`/s/{token}`)이 쓰는 데이터입니다. 응답 `data`: [`TripDetailResponse`](#36-응답-객체) (읽기 전용, 여행 `memo`와 장소별 `memo`는 항상 `null`). 오류: 404 `SHARE_NOT_FOUND`(없는 토큰, 64자를 넘는 토큰, 삭제된 여행), 410 `SHARE_EXPIRED`(지금은 나지 않음).

#### PLAN-003·004 `GET /api/v1/schedules/{scheduleId}/export/excel`, `/export/pdf` — 파일 다운로드

여행 전체 일정을 엑셀(.xlsx) 또는 PDF로 받습니다. `ApiResponse`로 감싸지 않고 파일을 그대로 보내며, 파일 이름은 `Content-Disposition` 헤더에 있습니다 (예: `우리 부산 여행_2026-11-14.xlsx`).

- 가장 간단한 방법은 링크입니다: `<a href="/api/v1/schedules/101/export/excel">`. 브라우저가 파일 이름까지 알아서 저장합니다.
- axios로 받을 때는 `responseType: "blob"`을 씁니다.
- 오류(없는 일정 등)는 파일 대신 JSON(`ApiResponse`)으로 옵니다.

### 3.5 지도·장소 API

#### MAP-001 `GET /api/v1/map/places` — 지도 마커용 장소

| 파라미터 | 필수 | 설명 |
| :--- | :--- | :--- |
| `regionCode` | O | TourAPI 지역코드(`6`) 또는 `region_code`(`PUSAN`). 시도를 고르면 하위 시군구 장소까지. 전남광주는 `38`·`5` 어느 쪽이든 전체가 나온다. **여러 지역**은 최대 5개까지 반복(`regionCode=6&regionCode=1`)하거나 쉼표로 이어서(`regionCode=6,1`) 보내면 모든 지역의 장소를 합쳐서 준다. TR-002 응답의 `regions[].regionCode`(`region_code` 형식)를 그대로 넣어도 된다 |
| `category` | | `TOUR_SPOT`, `CULTURE`, `FESTIVAL`, `LEISURE`, `ACCOMMODATION`, `SHOPPING`, `RESTAURANT`, `CAFE` |
| `page`, `size` | | 0부터, 기본 100개 (최대 500) |

응답 `data`:

```json
[{ "placeId": 3, "name": "해운대해수욕장", "category": "TOUR_SPOT", "latitude": 35.1587, "longitude": 129.1604, "isIndoor": false }]
```

#### MAP-002 `GET /api/v1/map/route?tripId=12&dayNumber=1` — 일차별 동선

응답 `data`:

```json
{ "tripId": 12, "dayNumber": 1, "coordinates": [{ "step": 1, "placeId": 1, "lat": 35.0784, "lng": 129.0807 }] }
```

방문 순서대로라 그대로 `kakao.maps.Polyline`의 `path`로 쓰면 됩니다. TR-002 응답에도 장소 좌표가 있으므로 일정 화면에서는 이 API 없이 그려도 됩니다.

#### MAP-003 `GET /api/v1/map/navigation?startLat=…&startLng=…&endLat=…&endLng=…` — 길찾기

응답 `data`:

```json
{ "distanceMeters": 15322, "durationSeconds": 1839, "source": "KAKAO", "path": [{ "lat": 35.1152, "lng": 129.0422 }] }
```

- `source: "KAKAO"`: 카카오모빌리티 자동차 경로입니다. `path`는 실제 도로 좌표입니다.
- `source: "ESTIMATE"`: 서버에 카카오 키가 없거나 호출이 실패한 경우의 추정값입니다 (직선거리 × 1.3, 시속 30km). `path`는 출발·도착 두 점입니다.
- 지금은 자동차 기준만 있습니다.

#### MAP-004 `GET /api/v1/map/nearby` — 주변 장소

| 파라미터 | 필수 | 설명 |
| :--- | :--- | :--- |
| `lat`, `lng` | O | 기준 좌표 |
| `radiusMeter` | | 반경(m), 기본 3000 (100~20000) |
| `category` | | MAP-001과 같음 |
| `size` | | 기본 30개 (최대 100) |

응답 `data`: `PlaceSummaryResponse` 목록. **가까운 순**이고 `distanceMeters`가 채워집니다.

#### MAP-005 `GET /api/v1/map/search?keyword=해운대` — 장소 이름 검색

`keyword`는 필수(1~50자)이고, `page`(0부터)·`size`(기본 20, 최대 100)를 쓸 수 있습니다. 응답 `data`: `PlaceSummaryResponse` 목록 (이름순, `distanceMeters`는 `null`).

### 3.6 응답 객체

**`TripDetailResponse`** (TR-001, TR-002, 공유 조회)

```json
{
  "tripId": 12,
  "title": "부산 미식·바다 1박 2일",
  "status": "COMPLETED",
  "regionCode": "PUSAN",
  "regionName": "부산광역시",
  "regions": [
    { "regionCode": "PUSAN", "regionName": "부산광역시" }
  ],
  "startDate": "2026-11-14",
  "endDate": "2026-11-15",
  "companionType": "FRIENDS",
  "travelerCount": 3,
  "transport": "PUBLIC_TRANSIT",
  "themes": ["FOOD", "NATURE"],
  "placesPerDay": "NORMAL",
  "startTime": "NORMAL",
  "weatherSummary": "1일차 비 예보로 실내 위주",
  "memo": null,
  "createdAt": "2026-11-11T13:59:51.176126+09:00",
  "dailySchedules": [
    {
      "scheduleId": 101,
      "dayNumber": 1,
      "date": "2026-11-14",
      "weatherCondition": "RAIN",
      "temperature": 16.0,
      "precipitationProbability": 80,
      "routeDescription": "비 예보라 실내 박물관부터 보고, 가까운 남포동에서 점심을 먹는 순서예요.",
      "totalMoveMinutes": 23,
      "totalDistanceMeters": 4210,
      "places": [
        {
          "step": 1,
          "placeId": 1,
          "placeName": "국립해양박물관",
          "category": "CULTURE",
          "isIndoor": true,
          "address": "부산 영도구 해양로301번길 45",
          "imageUrl": null,
          "latitude": 35.0784,
          "longitude": 129.0807,
          "startTime": "10:00",
          "endTime": "11:30",
          "stayTimeMinutes": 90,
          "reason": "비를 피해 둘러보기 좋은 실내 전시",
          "memo": "입장권 온라인 예매",
          "moveToNext": { "durationMinutes": 23, "distanceMeters": 4210, "source": "ESTIMATE" }
        },
        {
          "step": 2,
          "placeId": 7,
          "placeName": "남포동 돼지국밥",
          "…": "…",
          "memo": null,
          "moveToNext": null
        }
      ]
    }
  ]
}
```

- `regions`: 고른 지역 전부, 고른 순서대로. `regionCode`·`regionName`은 그중 첫 지역(대표 지역)입니다.
- 응답의 `regionCode`는 요청에 보낸 TourAPI 숫자 코드(`"39"`)가 아니라 **`region_code` 이름 형식**(`"JEJU"`, `"PUSAN"`, `"JEONNAM_GWANGJU"`)입니다. 요청 코드 여러 개가 한 지역으로 합쳐질 수 있어서(전남광주 `["38", "5"]` → `JEONNAM_GWANGJU`) DB의 지역 키를 그대로 돌려줍니다. 이 값은 MAP-001 `regionCode`에 그대로 넣을 수 있고, 화면에 보여 줄 이름은 `regionName`을 씁니다.
- `status`: `GENERATING`(생성 중), `COMPLETED`, `FAILED`. 생성 중이거나 실패한 여행은 `dailySchedules`가 빈 배열입니다.
- `title`·`weatherSummary`: AI가 지은 값입니다. `title`은 TR-003으로 바꿀 수 있습니다.
- 여행의 `startTime`은 코드값(`EARLY`·`NORMAL`·`LATE`)이고, 장소의 `startTime`·`endTime`은 시각(`"10:00"`)입니다.
- `weatherCondition`: `SUNNY`, `CLOUDY`, `RAIN`, `SNOW` 또는 `null`. 예보가 있던 날은 `temperature`(℃)와 `precipitationProbability`(%)도 채워지고, 예보가 없던 날은 AI가 가정한 날씨만 있습니다.
- `stayTimeMinutes`: `endTime - startTime`(분). 시각이 없으면 `null`입니다.
- `isIndoor`: 실내 장소 여부 (비 오는 날 표시 등).
- `routeDescription`: AI가 쓴 그날 동선 설명 (1~2문장). AI가 주지 않았거나, PLAN-001로 방문 장소·순서를 바꿨으면 `null`입니다 (이슈 #30).
- `memo`(장소): 사용자가 PLAN-001로 쓴 장소 메모. 여행 전체 메모는 위의 `memo`입니다. 공유 조회에서는 둘 다 `null`입니다 (이슈 #28).
- `moveToNext`: 이 장소에서 다음 장소까지 이동. 여행의 `transport` 기준이고, 그날 마지막 장소는 `null`입니다. `source`가 `KAKAO`면 카카오 길찾기 값(자동차는 카카오모빌리티, 대중교통·도보는 카카오맵 경로 조회), `ESTIMATE`면 키가 없거나 실패·무료 쿼터 초과로 직선거리 기반 추정한 값입니다. 계산 방식: [decisions/0018](../TP_DOCS/decisions/0018-구간-이동-정보-계산과-저장.md) (이슈 #27)
- `totalMoveMinutes`·`totalDistanceMeters`: 그날 `moveToNext`를 더한 값. 장소가 하나 이하이거나 계산되지 않은 구간이 있으면 `null`입니다. 2026-12-03(V5) 전에 만든 일정은 그 일차를 한 번 편집하기 전까지 이동 정보가 모두 `null`입니다.

**`TripResponse`** (TR-003): `TripDetailResponse`에서 `dailySchedules`만 뺀 것입니다.

**`ScheduleResponse`** (PLAN-001): `tripId`에 `dailySchedules[]` 한 개와 같은 필드(`scheduleId`, `dayNumber`, `date`, 날씨, `routeDescription`, 이동 합계, `places`)가 같은 단계로 붙습니다.

**`PlaceSummaryResponse`** (MAP-004·005): `placeId`, `name`, `category`, `address`, `latitude`, `longitude`, `isIndoor`, `imageUrl`, `distanceMeters`.

### 3.7 FE에서 붙일 때

- 실제 데이터는 항상 `response.data.data`에 있습니다. `apiClient`에서 `data`만 꺼내 주면 편합니다 ([FRONTEND.md](../TP_FE/FRONTEND.md) API 통신 장).
- 오류일 때는 `error.response.data.message`를 그대로 보여 주면 됩니다.
- 타임아웃은 TR-001만 120초로 길게 잡습니다.

---

## 4. AI 서비스 오케스트레이션 흐름 (Thin Backend)

사용자가 **`POST /api/v1/trips`**로 여행 일정을 요청할 때 백엔드가 수행하는 내부 트랜잭션 흐름입니다.

```mermaid
sequenceDiagram
    autonumber
    actor Client as Frontend (Kakao Map)
    participant Ctrl as TripApiController
    participant Svc as TripService
    participant WRepo as WeatherForecastRepository
    participant AIClient as AIServiceClient (WebClient)
    participant TRepo as TripRepository

    Client->>Ctrl: POST /api/v1/trips (지역: 부산, 일정: 10/25~10/26, 테마: 힐링)
    Ctrl->>Svc: createTripWithAiSchedule(request)
    
    rect rgb(240, 248, 255)
    Note over Svc,WRepo: 1. 기상청 예보 데이터 매핑
    Svc->>WRepo: findForecasts("PUSAN", 10/25, 10/26)
    WRepo-->>Svc: [1일차: RAIN(16℃), 2일차: SUNNY(20℃)]
    end

    rect rgb(245, 245, 255)
    Note over Svc,AIClient: 2. AI 서비스 REST 호출 (Coroutines / WebClient)
    Svc->>AIClient: POST /api/v1/ai/schedule (조건 + 날씨 메타데이터)
    AIClient-->>Svc: 최적 코스 완성형 JSON 응답 수신
    end

    rect rgb(240, 255, 240)
    Note over Svc,TRepo: 3. 엔티티 변환 및 DB 영속화
    Svc->>TRepo: save(Trip 엔티티 + Schedule 엔티티 Cascade)
    TRepo-->>Svc: 저장 완료 (tripId 발급)
    end

    Svc-->>Ctrl: TripDetailResponse 변환
    Ctrl-->>Client: 200 OK (ApiResponse 래퍼 + 카카오맵 마커 데이터)
```

---

## 5. 공통 응답 규격 및 전역 예외 처리

클라이언트와의 일관된 통신 계약을 위해 성공/실패 응답을 단일 규격으로 래핑합니다.

### 5.1 공통 응답 Wrapper (`ApiResponse<T>`)
```kotlin
data class ApiResponse<T>(
    val success: Boolean,
    val code: String,
    val message: String,
    val data: T? = null,
    val timestamp: String = LocalDateTime.now().format(DateTimeFormatter.ISO_DATE_TIME)
) {
    companion object {
        fun <T> success(data: T, message: String = "요청이 성공적으로 처리되었습니다."): ApiResponse<T> =
            ApiResponse(success = true, code = "SUCCESS", message = message, data = data)

        fun error(code: String, message: String): ApiResponse<Unit> =
            ApiResponse(success = false, code = code, message = message, data = null)
    }
}
```

### 5.2 전역 예외 처리기 (`GlobalExceptionHandler`)
`@RestControllerAdvice`를 통해 시스템 예외 및 커스텀 비즈니스 예외를 표준 JSON으로 변환합니다.

```kotlin
@RestControllerAdvice
class GlobalExceptionHandler {
    private val logger = LoggerFactory.getLogger(GlobalExceptionHandler::class.java)

    @ExceptionHandler(BusinessException::class)
    fun handleBusinessException(e: BusinessException): ResponseEntity<ApiResponse<Unit>> {
        logger.warn("비즈니스 예외 발생: code={}, message={}", e.errorCode.name, e.message)
        return ResponseEntity
            .status(e.errorCode.status)
            .body(ApiResponse.error(e.errorCode.name, e.message))
    }

    @ExceptionHandler(Exception::class)
    fun handleInternalError(e: Exception): ResponseEntity<ApiResponse<Unit>> {
        logger.error("처리되지 않은 서버 내부 오류: ", e)
        return ResponseEntity
            .status(HttpStatus.INTERNAL_SERVER_ERROR)
            .body(ApiResponse.error("INTERNAL_SERVER_ERROR", "서버 내부 오류가 발생했습니다."))
    }
}
```

---

## 6. 데이터베이스 스키마 및 JPA 엔티티

### 6.1 테이블과 엔티티

테이블 정의·ERD·권한의 기준은 [DATABASE.md](../TP_DOCS/database/DATABASE.md)입니다 (1장 ERD, 4장 테이블, 6장 권한). 이 문서에는 테이블 정의를 따로 두지 않습니다.

BE가 쓰는 테이블과 JPA 엔티티(`tour-core`)는 아래와 같습니다. 앱은 `tp_backend` 계정으로 접속하므로, 장소·날씨 테이블은 읽기만 할 수 있습니다.

| 테이블 | 엔티티 | BE가 하는 일 |
| :--- | :--- | :--- |
| `region` | `Region` | 읽기 (요청의 지역 코드 확인) |
| `tour_places` | `TourPlace` | 읽기 (지도 마커, 검색, 일정 장소) |
| `weather_forecast` | `WeatherForecast` | 읽기 (일정 생성 때 날씨를 붙임) |
| `trips` | `Trip` | 만들기, 이름·메모 수정, 삭제는 `deleted_at`만 채움 |
| `trip_regions` | `Trip`의 `@ElementCollection` | 여행을 만들 때 같이 넣고 바꾸지 않음 (V2) |
| `schedules` | `Schedule` | 만들기, 일정 편집 때 지우고 다시 씀 |
| `schedule_places` | `SchedulePlace` | 만들기, 일정 편집 때 지우고 다시 씀 |
| `trip_shares` | `TripShare` | 공유 링크 만들기. 지우는 기능은 없음 (여행을 지우면 그 링크는 404) |
| `users` | `User` | 소셜 로그인 가입·조회·탈퇴(`deleted_at` 채움, V8) |

- JPA는 `ddl-auto: validate`라 테이블을 만들거나 바꾸지 않습니다. 엔티티와 테이블이 다르면 BE가 시작하지 않습니다.

### 6.2 마이그레이션 (Flyway)

테이블은 BE가 시작할 때 Flyway가 만듭니다. 결정 배경: [decisions/0009](../TP_DOCS/decisions/0009-마이그레이션-한-곳에서-관리.md)

| 항목 | 내용 |
| :--- | :--- |
| SQL 위치 | 저장소 루트 [`db/migration/`](../db/migration/) 한 곳 (`V1__init_schema.sql`, `V2__trip_regions.sql`, `V3__schedule_place_memo.sql`, `V4__schedule_route_description.sql`, `V5__schedule_place_move.sql`, `V6__schedule_original.sql`, `V7__trip_conditions_update.sql`, `V8__auth_users.sql`, `V9__trip_guest_id.sql`) |
| jar에 넣는 방법 | `tour-api/build.gradle.kts`의 `processResources`가 루트 `db/migration`을 `classpath:db/migration`으로 복사 |
| 실행 계정 | `FLYWAY_USER`(기본 `tp_owner`), `FLYWAY_PASSWORD`. 테이블 소유자 계정이고, 앱 접속(`tp_backend`)과 다름 |
| 켜고 끄기 | `FLYWAY_ENABLED` (기본 `true`). 새 마이그레이션이 없을 때만 `false`로 두고 `tp_owner` 비밀번호 없이 실행해도 됨 |
| 운영 적용 | V1: 2026-11-19, V2: 2026-11-29 (BE 재배포 때 자동 적용). V3~V5(장소 메모, 동선 설명, 구간 이동)는 아직 적용 전 — 배포 때 `FLYWAY_ENABLED=true`와 `tp_owner` 비밀번호 필요 |

규칙:

1. **이미 적용된 파일은 한 글자도 고치지 않습니다.** Flyway가 적용한 파일의 체크섬을 기록해 두기 때문에, 주석만 바꿔도 BE가 `checksum mismatch`로 시작하지 않습니다.
2. 스키마를 바꿀 때는 다음 번호로 새 파일을 만듭니다 (예: `V3__설명.sql`).
3. 새 테이블을 만들면 **같은 파일에 GRANT도** 넣습니다. 기본 권한을 쓰지 않아서, 빠뜨리면 어떤 서비스도 그 테이블을 못 씁니다 ([DATABASE.md 6.4](../TP_DOCS/database/DATABASE.md#64-테이블-권한-부여-마이그레이션에-포함-tp_owner로-실행)).
4. 배치·AI는 테이블을 만들지 않습니다.

테스트:

- 통합 테스트는 Docker로 `pgvector/pgvector:pg16` 컨테이너를 띄우고, 운영과 같이 Flyway는 `tp_owner`, 앱은 `tp_backend`로 접속합니다. 그래서 권한이 모자라면 테스트가 실패합니다.
- `TEST_DB_URL`이 있으면 컨테이너 대신 그 DB를 씁니다 (`db/roles` 스크립트로 계정을 만들어 둔 DB).
- **Docker도 `TEST_DB_URL`도 없으면 통합 테스트는 실패가 아니라 '건너뜀'으로 끝납니다.** 테스트 결과에서 건너뛴 개수를 꼭 확인합니다.
  - 테스트가 끝나면 모듈마다 `테스트 결과 [:tour-api:test]: 전체 N개, 통과 N, 실패 0, 건너뜀 0` 한 줄이 찍힙니다 (이슈 #47).
  - CI(`CI=true`)에서는 건너뛴 테스트가 하나라도 있으면 빌드가 실패합니다. 테스트가 실패하면 CI 실행 화면의 `be-test-reports` artifact로 리포트를 받을 수 있습니다.
- AI 서비스는 가짜 서버(`AiServerStub`)로 대신합니다. 경로마다 응답을 정하고(`respondJson(AiServerStub.REASONS, ...)`), 정하지 않은 경로는 500으로 답합니다. 보낸 요청도 경로별로 꺼냅니다(`takeRequest(경로)`).
- 편집 저장 뒤 AI 문구 갱신처럼 비동기로 도는 결과는 `awaitAsyncTasks()`로 작업이 끝날 때까지 기다린 뒤 확인합니다. `Thread.sleep`으로 시간을 정해 기다리지 않습니다 (이슈 #82).

---

## 7. Kotlin 코드 스타일 가이드

Kotlin의 모던하고 간결한 언어적 특징을 극대화하기 위해 아래 컨벤션을 준수합니다.

### 7.1 코딩 컨벤션 표준
- **포매터 도구**: Kotlin 공식 컨벤션 및 **Ktlint** 사용
- **최대 줄 길이(Line Length)**: `120자`
- **들여쓰기**: 공백 4칸(Soft Tabs)

### 7.2 불변성 및 함수형 프로그래밍 원칙
- 프로퍼티와 변수는 무조건 `val` 선언을 원칙으로 하며, `var`는 상태 축적이 불가피한 경우 외에 금지합니다.
- 복사 및 수정이 필요한 DTO/값 객체는 `data class`의 `.copy()`를 활용합니다.
- `if-else` 또는 `when`을 표현식(Expression)으로 적극 활용하여 반환값을 직접 할당합니다.

```kotlin
// 모범 사례: when 표현식 활용
fun mapWeatherToPrompt(condition: WeatherCondition): String = when (condition) {
    WeatherCondition.RAIN -> "비 오는 날 어울리는 실내 명소 및 오션뷰 카페"
    WeatherCondition.SNOW -> "눈 오는 날 적합한 따뜻한 실내 명소"
    WeatherCondition.SUNNY -> "맑은 날 즐기기 좋은 야외 관광지"
    WeatherCondition.CLOUDY -> "흐린 날 산책하기 좋은 복합 문화공간"
}
```

### 7.3 Null Safety 규칙
- `!!` (단언 연산자) 사용을 엄격히 금지합니다.
- 안전 호출(`?.`), 엘비스 연산자(`?:`), `requireNotNull()`, 또는 스마트 캐스트를 사용합니다.

---

## 8. 표준 로깅(Logging) 가이드

- **로거 라이브러리**: `SLF4J + Logback` (Lombok `@Slf4j` 대신 코틀린 컴패니언 객체 또는 확장 함수 사용)
- **표준 로그 포맷**:
  ```text
  [2026-10-22 14:35:10.123] [INFO ] [req_id=a1b2c3] [TripService:45] - 여행 일정 생성 완료 | tripId=1024, placesCount=6, durationMs=350
  ```
- **MDC(Mapped Diagnostic Context)**: 모든 HTTP 요청에 유니크한 `traceId`를 발급하여 필터(Filter)에서 주입하고, 로그 출력 시 `[traceId]`를 함께 출력하여 분산 환경 추적성을 보장합니다.
- **민감정보 보호**: 사용자 비밀번호, 외부 API 시크릿 키는 로그 출력에서 마스킹 처리합니다.

---

## 9. 프로젝트 관리 및 Git 협업 규약

### 9.1 디렉터리 구조 (`tour-api`)
```text
tour-api/
├── src/main/kotlin/com/trip/api/
│   ├── controller/          # REST API 컨트롤러
│   ├── service/             # 비즈니스 오케스트레이션 로직
│   ├── client/              # AI Service 비동기 WebClient 연동
│   ├── dto/                 # Request/Response 데이터 객체
│   ├── common/              # ApiResponse, GlobalExceptionHandler
│   └── config/              # Security, WebClient, Redis 설정
└── src/test/kotlin/         # MockK, Kotest / JUnit5 테스트
```

### 9.2 Git 브랜치 전략 및 네이밍 규칙
`develop` 브랜치를 기준으로 분기하며 `접두사/티켓번호-작업내용` 규칙을 준수합니다.

| 접두사 (Type) | 사용 목적 | 브랜치 네이밍 예시 |
| :--- | :--- | :--- |
| `feat` | 신규 API 및 비즈니스 서비스 구현 | `feat/TOUR-20-trip-api-service` |
| `fix` | API 에러, DTO 매핑 버그 수정 | `fix/TOUR-24-schedule-null-pointer` |
| `refactor` | Coroutines 비동기 최적화, 쿼리 튜닝 | `refactor/TOUR-28-webclient-coroutine` |
| `docs` | BACKEND.md 및 API 스웨거 갱신 | `docs/TOUR-33-update-backend-spec` |

### 9.3 PR 작성 및 AI 코드 리뷰 집중 포인트
- **PR 작성 템플릿**:
  - `이슈 번호`, `작업 내용`, `AI 리뷰어 집중 확인 요청 (Review Point)`, `체크리스트`
- **AI 리뷰어 체크 포인트 (Review Point)**:
  - [ ] 트랜잭션(`@Transactional`) 범위가 외부 AI REST API 호출까지 불필요하게 물려있지 않은가? (DB 커넥션 고갈 방지)
  - [ ] 연관 엔티티 조회 시 N+1 쿼리 발생 가능성이 없는가?
  - [ ] 여행 조건이나 일정을 쓰는 트랜잭션이 `TripRepository.findActiveByIdForUpdate`로 여행을 먼저 잠그고 일정을 읽는가? (동시에 고친 값을 서로 덮어쓰지 않게. 잠그는 순서를 여행 → 일정으로 맞춰 교착도 막는다, 이슈 #67)

---

## 10. 환경 설정 규격 (application.yml & .env)

접속 정보는 코드에 넣지 않고 환경변수로 받습니다. `TP_BE` 폴더에서 실행하면 `TP_BE/.env`를 읽습니다 (예시: [`TP_BE/.env.example`](./.env.example), `.env`는 커밋하지 않음).
설정 파일 원본은 [`tour-api/src/main/resources/application.yml`](./tour-api/src/main/resources/application.yml)입니다.

| 환경변수 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `DATABASE_URL` | `jdbc:postgresql://localhost:5432/tour_db` | DB 주소 |
| `DB_USER`, `DB_PASSWORD` | `tp_backend`, (없음) | 앱 접속 계정 ([DATABASE.md 6장](../TP_DOCS/database/DATABASE.md#6-db-계정과-권한)) |
| `FLYWAY_ENABLED` | `true` | 시작할 때 마이그레이션 실행 여부 ([6.2](#62-마이그레이션-flyway)) |
| `FLYWAY_USER`, `FLYWAY_PASSWORD` | `tp_owner`, (없음) | 마이그레이션 계정 |
| `CACHE_TYPE` | `redis` | Redis 없이 실행하려면 `none` |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | `localhost`, `6379`, (application.yml 참고) | 지도 마커 캐시 |
| `AI_SERVICE_BASE_URL` | `http://localhost:8000` | AI 서비스 주소 |
| `AI_SERVICE_TIMEOUT_SECONDS` | `100` | AI 응답을 기다리는 시간. FE 타임아웃(120초)보다 짧게 둠 |
| `SHARE_BASE_URL` | `http://localhost:5173/s` | 공유 링크 앞부분 (`{SHARE_BASE_URL}/{token}`). 배포(맥미니)는 `https://tp.ricebug.dev/s` |
| `KAKAO_MOBILITY_REST_API_KEY` | (없음) | 카카오 디벨로퍼스 앱 REST API 키. MAP-003 길찾기와 구간 이동 정보(자동차). 비우면 직선거리로 추정 |
| `KAKAO_MAP_REST_API_KEY` | `KAKAO_MOBILITY_REST_API_KEY`와 같음 | 구간 이동 정보(대중교통·도보, 카카오맵 경로 조회). 앱 설정에서 카카오맵 API를 켜야 함. 무료 각 하루 1,000건, 넘으면 그날은 추정 ([decisions/0018](../TP_DOCS/decisions/0018-구간-이동-정보-계산과-저장.md)). 비즈월렛은 연결하지 않음 |
| `KAKAO_ROUTE_BUDGET_SECONDS` | `10` | 구간 이동 정보를 계산할 때 카카오 호출에 쓰는 시간 상한. 넘으면 남은 구간은 추정 ([decisions/0018](../TP_DOCS/decisions/0018-구간-이동-정보-계산과-저장.md)). AI 타임아웃 + 이 값이 130초보다 작아야 함 |
| `JWT_SECRET` | (없음, **필수**) | JWT HMAC-SHA 서명 키 (32바이트 이상 랜덤 문자열). 미설정 시 서버 기동 실패 |
| `JWT_ACCESS_EXPIRATION_SECONDS`, `JWT_REFRESH_EXPIRATION_SECONDS` | `1800`, `1209600` | Access(30분)·Refresh(14일) JWT 만료 시간(초) |
| `AUTH_COOKIE_SECURE`, `AUTH_COOKIE_SAME_SITE` | `false`, `Lax` | 인증 쿠키 `Secure`·`SameSite` 속성 (운영 HTTPS에서는 `AUTH_COOKIE_SECURE=true`) |
| `AUTH_FRONTEND_CALLBACK_URL` | `http://localhost:5173/auth/callback` | 소셜 로그인 성공/실패 시 리다이렉트할 FE 콜백 URL |
| `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | (application.yml 참고) | 소셜 로그인 OAuth2 클라이언트 ID·Secret |

- 일정 생성 요청은 AI 응답을 기다리므로 `spring.mvc.async.request-timeout`을 130초로 둡니다 (AI 타임아웃보다 길게).
- 맥미니 배포에서 쓰는 값은 [infra/macmini-deploy.md](../TP_DOCS/infra/macmini-deploy.md)를 봅니다.

---

> 💡 **연관 문서**:
> - AI RAG 검색 및 동선 생성 엔진: [AI.md](../TP_AI/AI.md)
> - 데이터 수집 및 기상청 날씨 동기화: [BATCH.md](../TP_BATCH/BATCH.md)
> - 프론트엔드 카카오맵 및 일정 화면: [FRONTEND.md](../TP_FE/FRONTEND.md)
