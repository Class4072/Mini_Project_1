# ⚙️ Trp Batch Service Specification (BATCH.md)
> **Python 기반 공공데이터(TourAPI·기상청) 대용량 수집, 날씨·계절 태그 가공 및 pgvector 사전 임베딩 파이프라인**

```markdown
# 🔗 배치 서비스 Git 저장소 (Repository URL)
GIT_BATCH_REPO="https://github.com/<ORGANIZATION_OR_USER>/trp-batch"
```

---

## 📌 목차
1. [배치 서비스 개요](#1-배치-서비스-개요)
2. [배치 아키텍처 및 데이터 흐름](#2-배치-아키텍처-및-데이터-흐름)
3. [배치 작업(Job) 전체 명세 (BT-001 ~ BT-014)](#3-배치-작업job-전체-명세-bt-001--bt-014)
4. [RAG 벡터 임베딩 생성 파이프라인 (핵심)](#4-rag-벡터-임베딩-생성-파이프라인-핵심)
5. [기상청 날씨 데이터 수집 및 동기화 (BT-010)](#5-기상청-날씨-데이터-수집-및-동기화-bt-010)
6. [대용량 처리 및 장애 격리 전략](#6-대용량-처리-및-장애-격리-전략)
7. [데이터베이스 스키마 (배치 연관)](#7-데이터베이스-스키마-배치-연관)
8. [Python 코드 스타일 가이드](#8-python-코드-스타일-가이드)
9. [프로젝트 관리 및 운영 가이드](#9-프로젝트-관리-및-운영-가이드)
10. [외부 API 연동 상세 스펙 및 보조 도구](#10-외부-api-연동-상세-스펙-및-보조-도구)

---

## 1. 배치 서비스 개요

Trp Batch 모듈은 **Python 비동기 환경**을 기반으로 구축된 데이터 파이프라인으로, **한국관광공사 TourAPI 공공데이터 수집**, **기상청 실시간 예보 동기화(3시간 주기)**, 그리고 **AI RAG 검색을 위한 날씨·계절 궁합 메타데이터 가공 및 벡터 임베딩(`pgvector`) 적재**를 전담합니다.

- **기반 기술**: Python (3.x), `asyncio`, `httpx` (비동기 HTTP), `SQLAlchemy` / `psycopg` (`pgvector` 연동), `APScheduler` / Cron (실제 프로젝트 의존성에 따름)
- **핵심 역할**:
  - 한국관광공사(TourAPI 4.0) 관광지, 문화시설, 행사/축제, 음식점, 숙박 데이터 주기적 동기화
  - 기상청 단기예보 격자 데이터 정기 수집 및 지역별 날씨 테이블 갱신
  - **관광지 상세 텍스트 + 실내외 구분 + 추천 날씨/계절 태그를 조합하여 벡터 임베딩 생성 후 `pgvector` 적재**
  - 조회 성능 최적화를 위한 인기 장소 랭킹 및 Redis 추천 캐시 생성

---

## 2. 배치 아키텍처 및 데이터 흐름

```mermaid
flowchart TD
    subgraph ExternalSources["외부 공공데이터 API"]
        TourAPI["한국관광공사 TourAPI 4.0<br/>(관광지/음식점/축제)"]
        KMA["기상청 날씨 API<br/>(단기예보 격자 데이터)"]
    end

    subgraph PythonBatch["Python Batch Pipeline (Async)"]
        AsyncCollector["1. 비동기 수집 파이프라인<br/>(httpx + asyncio: 페이징 수집)"]
        DataProcessor["2. 가공 & 태깅 파이프라인<br/>(실내/실외 분류, 날씨·계절 태그 결합)"]
        EmbeddingPipeline["3. 임베딩 파이프라인<br/>(Batch Embedding API 호출 - 100건 청크)"]
        BulkWriter["4. 대량 적재 엔진<br/>(SQLAlchemy Bulk Upsert)"]

        AsyncCollector --> DataProcessor --> EmbeddingPipeline --> BulkWriter
    end

    subgraph StorageLayer["데이터 영속화 & 캐싱"]
        PG[("PostgreSQL (RDBMS)<br/>- tour_places (장소 메타)<br/>- weather_forecast (날씨)")]
        PGV[("pgvector (Vector DB)<br/>- tour_embeddings (날씨·장소 벡터)")]
        RedisCache[("Redis Cache<br/>- 인기 장소 랭킹<br/>- 추천 후보 캐시")]
    end

    TourAPI --> AsyncCollector
    KMA --> AsyncCollector

    BulkWriter -->|"메타데이터 저장"| PG
    BulkWriter -->|"1536차원 벡터 저장"| PGV
    BulkWriter -->|"캐시 갱신"| RedisCache
```

---

## 3. 배치 작업(Job) 전체 명세 (BT-001 ~ BT-014)

> **구현 현황 (2026-12-21, develop 기준)**
> - **BT-010 단기·중기예보**: 구현됨. `tour_db.weather_forecast`에 `tp_batch` 계정으로 씁니다. 단기예보는 3시간마다(`source = SHORT`), 그 뒤 4~10일은 중기예보로 하루 두 번(`source = MID`) 받습니다 ([5장](#5-기상청-날씨-데이터-수집-및-동기화-bt-010), [5.6](#56-중기예보-weather-mid)).
> - **BT-001~009 장소 수집**: 구현됨. 아래 표처럼 작업마다 따로 돌지 않고, 매일 04:00 `daily`가 TourAPI에서 `aidb`의 `place`·`place_detail`로 모은 뒤 06:30 `tour-publish`가 `tour_db`에 반영합니다 ([3.1](#31-장소-반영-tour-publish-bt-001009), [decisions/0004](../TP_DOCS/decisions/0004-임베딩-DB-현황.md)). BT-008(이미지)은 아직 없습니다.
> - **BT-011 실내외·날씨·계절 태그**: 구현됨. 06:30 `tour-publish` 바로 뒤에 `tour-tag`가 `tour_places`의 `is_indoor`·`suitable_weathers`·`suitable_seasons`를 채웁니다 ([3.2](#32-실내외날씨계절-태그-tour-tag-bt-011)).
> - **BT-012 임베딩**: 지금은 `sync` 명령이 `aidb`의 `travel_spots`(768차원)에 따로 만듭니다. `tour_embeddings`는 비어 있습니다.
> - **BT-013**: 아직 없습니다.
> - 테이블 이름과 컬럼은 [DATABASE.md](../TP_DOCS/database/DATABASE.md)가 기준입니다.

| Batch ID | 작업(Job) 명칭 | 실행 주기 (Cron) | 작업 설명 | 입력(Source) | 결과(Target) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **BT-001** | 지역 관광지 기본정보 적재 | 매일 02:00 (`0 2 * * *`) | 전국 시/도/구군별 관광지 목록 동기화 | TourAPI (areaBasedList2) | `tour_places` (RDBMS) |
| **BT-002** | 관광지 상세정보 적재 | 매일 02:30 (`30 2 * * *`) | 개요, 운영시간, 휴무일, 주차여부 동기화 | TourAPI (detailIntro2) | `tour_place_details` |
| **BT-003** | 음식점/카페 데이터 적재 | 매일 03:00 (`0 3 * * *`) | 지역별 맛집, 대표메뉴, 영업시간 동기화 | TourAPI (음식점 코드) | `tour_places` (식당/카페) |
| **BT-004** | 숙박 정보 적재 | 매일 03:30 (`30 3 * * *`) | 호텔, 펜션, 게스트하우스 정보 적재 | TourAPI (숙박 코드) | `tour_places` (`ACCOMMODATION`) |
| **BT-005** | 행사 및 축제 적재 | 매일 04:00 (`0 4 * * *`) | 진행 중/예정 축제 일정 및 장소 동기화 | TourAPI (searchFestival2) | `tour_places` (`FESTIVAL`), 기간은 `tour_place_details` |
| **BT-006** | 문화시설 적재 | 매일 04:30 (`30 4 * * *`) | 미술관, 박물관, 전시관 등 실내 시설 적재 | TourAPI (문화시설 코드) | `tour_places` (문화) |
| **BT-007** | 쇼핑/전통시장 적재 | 매일 05:00 (`0 5 * * *`) | 쇼핑몰, 전통시장, 복합문화몰 적재 | TourAPI (쇼핑 코드) | `tour_places` (쇼핑) |
| **BT-008** | 대표 이미지 동기화 | 매일 05:30 (`30 5 * * *`) | 원본/썸네일 이미지 URL 수집 및 유효성 검증 | TourAPI (detailImage2) | `tour_place_images` |
| **BT-009** | 폐업/삭제 데이터 동기화 | 매일 06:00 (`0 6 * * *`) | API에서 삭제된 장소 `is_deleted=true` 처리 | TourAPI 동기화 목록 | `tour_places` (상태값) |
| **BT-010** | **실시간 날씨 예보 갱신** | **매 3시간 주기 (`0 */3 * * *`)** | 시도 16곳 단기예보를 지역·날짜별 하루 한 줄로 합쳐 갱신. 그 뒤 4~10일은 중기예보로 06:30·18:30에 갱신 | 기상청 단기·중기예보 API | `weather_forecast` (`source = SHORT`·`MID`) |
| **BT-011** | 계절/날씨 적합도 태깅 | 매일 06:30 (`30 6 * * *`) | 장소별 실내외 판별 및 어울리는 날씨 태그 생성 | 카테고리/개요 분석 | `tour_places`의 `is_indoor`·`suitable_weathers`·`suitable_seasons` |
| **BT-012** | **RAG 관광지 벡터 임베딩 적재** | **매일 07:00 (`0 7 * * *`)** | **날씨+계절+장소 텍스트 임베딩 생성 후 pgvector 적재** | 신규/수정된 장소 텍스트 | `tour_embeddings` (`pgvector`) |
| **BT-013** | 인기 장소 집계 및 캐시 | 매일 07:30 (`30 7 * * *`) | 일정 생성 빈도 기반 랭킹 계산 및 Redis 적재 | 사용자 일정 로그 | Redis (`RANKING:*`) |
| **BT-014** | 배치 실행 이력 저장 | 매 Job 실행 시 (`Logging`) | 수행 시간, 처리 건수, 실패 원인 로깅 | Execution Metadata | `batch_job_log` |

### 3.1 장소 반영 (`tour-publish`, BT-001~009)

TourAPI 호출과 서비스 DB 반영을 나눴습니다. TourAPI는 하루 호출 수가 정해져 있어서 `daily`만 부르고, `tour-publish`는 `aidb`에 모인 것을 옮기기만 합니다.

| 단계 | 시각 | 하는 일 |
| :--- | :--- | :--- |
| `daily` | 04:00 (`DAILY_CRON`) | TourAPI → `aidb`: refresh(최근 수정분) → hidden(내려간 장소 표시) → gallery → enrich(상세) |
| `tour-publish` | 06:30 (`TOUR_CRON`) | `aidb` → `tour_db`: `tour_places`·`tour_place_details` (TourAPI 호출 없음) |
| `tour-tag` | `tour-publish` 바로 뒤 | `tour_places`의 실내외·날씨·계절 태그 ([3.2](#32-실내외날씨계절-태그-tour-tag-bt-011)) |

- **장소 (BT-001, 003~007)**: `tour_db`에 없거나 TourAPI 수정일시가 더 새로운 장소만 넣고 고칩니다. 실내외·날씨·계절 태그 컬럼(BT-011)은 건드리지 않습니다.
- **분류**: `content_type_id`로 정합니다 (12 `TOUR_SPOT`, 14 `CULTURE`, 15 `FESTIVAL`, 28 `LEISURE`, 32 `ACCOMMODATION`, 38 `SHOPPING`, 39 `RESTAURANT`). 음식점(39) 중 `cat3 = A05020900` 또는 `lcls_systm3 = FD050100`(카페/찻집)이면 `CAFE`입니다. 이름이 관광지 같아도 TourAPI가 카페로 등록한 곳은 실제 카페였습니다 (이슈 #102).
- **지역**: 법정동 코드(`ldong_regn_cd`·`ldong_signgu_cd`)로 `region`을 찾고, 없으면 주소 첫 단어로 찾습니다.
- **건너뜀**: 분류표에 없는 타입, 좌표가 없거나 한국 범위 밖, 이름 없음, 지역을 찾지 못함. `--dry-run`이 이유별 건수를 보여 줍니다.
- **내려간 장소 (BT-009)**: `daily`의 hidden 단계가 `areaBasedSyncList2`(`showflag=0`)를 최신순으로 최대 `DAILY_HIDDEN_MAX_PAGES`(기본 3)페이지 읽어 `aidb.place.hidden_modified_time`에 표시합니다. 목록에 다시 나오면 표시를 풉니다. `tour-publish`는 표시된 장소를 `is_deleted = TRUE`로 바꿉니다 (지우지 않음).
  - 한 번에 `max(100곳, 지금 장소의 5%)`보다 많이 내려가면 잘못된 자료로 보고 내리지 않습니다. `batch_job_log`에 BT-009 `FAILED`로 남습니다.
- **상세 (BT-002)**: `aidb.place_detail`이 `tour_db`보다 새로운 것만 고칩니다. 운영시간·휴무일·주차·대표메뉴·축제 기간이 들어갑니다.
- **실행 기록**: `batch_job_log`에 BT-001(장소)·BT-002(상세)·BT-009(내림)로 남습니다.
- 스케줄러는 `TOUR_DB_PASSWORD`가 있을 때만 `tour` 작업을 등록합니다.

```bash
python -m app.cli tour-publish --dry-run   # DB에 쓰지 않고 바뀔 건수만 보기
python -m app.cli tour-publish             # 지금 한 번 반영
python -m app.cli tour-publish --full      # 분류 규칙을 바꿨을 때: 수정일시와 상관없이 모두 다시 맞춘다
```

### 3.2 실내외·날씨·계절 태그 (`tour-tag`, BT-011)

장소마다 비 오는 날에도 갈 만한지, 어느 계절에 어울리는지를 정해 `tour_places`에 씁니다. AI는 비 오는 날 후보를 고를 때 `is_indoor`로 실내 장소에 점수를 더 주고(`TP_AI/app/services/ai_schedule_service.py`), BE는 일정·지도·PDF·엑셀에 실내/실외로 보여 줍니다.

| 컬럼 | 정하는 방법 |
| :--- | :--- |
| `is_indoor` | `app/indoor.py`가 분류코드(`lcls_systm`·`cat`)와 이름으로 실내·실외·겸용을 판정합니다. 실내만 `TRUE`이고, 겸용(시장·동굴·테마파크 등)은 `MIXED_IS_INDOOR`(기본 `false`)로 정합니다 ([DATABASE.md 팀 합의 7번](../TP_DOCS/database/DATABASE.md#팀-합의가-필요한-것)) |
| `suitable_weathers` | 실내는 모든 날씨(`SUNNY`·`CLOUDY`·`RAIN`·`SNOW`), 실외·겸용은 `SUNNY`·`CLOUDY`. 판단하지 못하면 비웁니다 |
| `suitable_seasons` | 축제(15)는 개최 기간에 걸친 계절. 관광지·축제·레포츠는 이름으로 확실한 것만(벚꽃→봄, 해수욕장→여름, 단풍→가을, 스키장→겨울 등). 비어 있으면 사계절입니다 |

- 분류코드는 `tour_places`에 없어서 `aidb.place`에서 `content_id`로 찾습니다 (`aidb`는 읽기만 함).
- 값이 달라진 장소만 고치므로 여러 번 돌려도 결과가 같습니다. `aidb.place`가 비어 있으면 멀쩡한 태그가 한꺼번에 뒤집히지 않도록 멈춥니다.
- 실행 기록은 `batch_job_log`에 BT-011로 남습니다. 스케줄러에서는 `tour-publish`가 실패해도 이미 있는 장소의 태그는 맞춥니다.

```bash
python -m app.cli tour-tag --dry-run   # 분류별 실내·겸용·실외 집계와 바뀔 곳 수만 보기
python -m app.cli tour-tag
```

---

## 4. RAG 벡터 임베딩 생성 파이프라인 (핵심)

AI 서비스가 **날씨·계절에 최적화된 장소를 유사도 검색**할 수 있도록, 배치 모듈에서 **임베딩용 청크(Chunk) 텍스트를 정밀하게 조립**하여 벡터화합니다.

### 4.1 청크(Chunk) 텍스트 조립 템플릿
```python
# place: tour_places 한 행 + region.name(region_name) + tour_place_details(overview, business_hours, holiday_info)
# 지역 이름은 장소의 region_code가 가리키는 region.name 하나를 씁니다 (시군구면 시군구 이름).
def build_embedding_chunk(place: dict) -> str:
    indoor_text = "실내 공간으로 비, 눈, 무더위 등 궂은 날씨에도 쾌적하게 방문 가능" if place["is_indoor"] else "야외 명소로 맑은 날 야외 활동과 자연 풍경 감상에 적합"
    
    return f"""[장소명] {place['name']}
[지역] {place['region_name']}
[카테고리] {place['category']} ({'실내' if place['is_indoor'] else '야외'})
[추천 날씨] {place.get('suitable_weathers', '사계절 맑음')}
[추천 계절] {place.get('suitable_seasons', '사계절')}
[실내외 특성] {indoor_text}
[장소 설명] {place.get('overview', '')}
[운영 안내] 영업시간: {place.get('business_hours', '정보 없음')}, 휴무일: {place.get('holiday_info', '연중무휴')}
""".strip()
```

### 4.2 배치 임베딩 적재 처리 흐름
```text
1. [DB 조회]: PostgreSQL에서 '임베딩이 없거나', '정보가 수정(updated_at 변경)'된 장소를 100건 단위 페이징 조회
2. [텍스트 조립]: 개요, 카테고리, 휴무일 분석 ➡️ 실내/실외(is_indoor) 판별 후 템플릿 텍스트 생성
3. [Batch Embedding]: 임베딩 모델(OpenAI / bge-m3 / KoSimCSE)에 100개 문장을 한 번에 요청하여 1536차원 벡터 리스트 획득
4. [Bulk Upsert]: psycopg3 / SQLAlchemy를 사용하여 `tour_embeddings` 테이블에 배치 저장 (ON CONFLICT UPDATE)
```

---

## 5. 기상청 날씨 데이터 수집 및 동기화 (BT-010)

여행 기간의 날씨를 일정에 붙이기 위해, 기상청 단기예보를 3시간마다 받아 **지역·날짜별 하루 한 줄**로 `tour_db.weather_forecast`에 저장합니다.
BE는 일정을 만들 때 이 표에서 대표 지역의 날씨를 읽어 AI에 넘깁니다.

- 코드: `app/jobs/weather.py`(흐름), `app/weather.py`(하루로 합치기), `app/kma.py`(기상청 호출). PR #15
- 단기예보가 다루는 며칠 뒤 날짜(약 4~10일 뒤)는 중기예보로 채웁니다 (`source = MID`, [5.6](#56-중기예보-weather-mid)).

### 5.1 수집 대상 정보
- **강수 형태 (PTY)**: 없음(0), 비(1), 비/눈(2), 눈(3), 소나기(4)
- **하늘 상태 (SKY)**: 맑음(1), 구름많음(3), 흐림(4)
- **1시간 기온 (TMP)**: 섭씨 기온 (℃)
- **일 최고기온 (TMX)**: 섭씨 기온 (℃)
- **강수 확률 (POP)**: 강수 확률 (%)

### 5.2 날씨 표준화 코드 매핑
AI 파이프라인에서 직관적으로 사용할 수 있도록 표준 코드로 변환하여 저장합니다.

| 기상청 PTY / SKY | 변환 날씨 코드 | AI 매핑 키워드 |
| :--- | :--- | :--- |
| PTY = 1, 2, 4 | `RAIN` | "비 오는 날", "우천", "실내 추천" |
| PTY = 3 | `SNOW` | "눈 오는 날", "설경", "따뜻한 실내" |
| PTY = 0 & SKY = 1 | `SUNNY` | "맑은 날", "야외 활동", "전망 명소" |
| PTY = 0 & SKY >= 3 | `CLOUDY` | "흐린 날", "선선한 날씨", "산책/카페" |

초단기예보 코드가 섞여 와도 처리합니다: PTY 5(빗방울)·6(빗방울눈날림) → `RAIN`, 7(눈날림) → `SNOW`.

### 5.3 하루 한 줄로 합치는 규칙 ([DATABASE.md 팀 합의 6번](../TP_DOCS/database/DATABASE.md#팀-합의가-필요한-것))

| 컬럼 | 규칙 |
| :--- | :--- |
| `condition_code` | 09~21시 예보 중 가장 나쁜 날씨. `SNOW` > `RAIN` > `CLOUDY` > `SUNNY` |
| `temperature` | 그날 최고기온(TMX). 없으면 09~21시 기온(TMP) 중 최댓값 |
| `precipitation_prob` | 09~21시 강수확률(POP) 중 최댓값 |

- 지난 날짜는 버리고, 오늘은 남은 시각의 예보만으로 합칩니다.
- 내일부터는 12시 이전과 18시 이후 예보가 모두 있어야 저장합니다. 예보 기간 마지막 날처럼 앞뒤가 잘린 날을 하루 날씨로 오해하지 않기 위해서입니다.
- 기상청이 값이 없을 때 주는 +900 이상·-900 이하 값은 버립니다.

### 5.4 실행 흐름

1. `region`에서 격자(`kma_nx`, `kma_ny`)가 있는 지역을 고릅니다. 기본은 시도만(`WEATHER_REGION_LEVEL=SIDO`, 16곳)이고, `ALL`이면 시군구까지 받습니다.
2. 지역마다 가장 최근 발표분을 받습니다. 발표는 02·05·08·11·14·17·20·23시이고 발표 10분 뒤부터 조회합니다. 아직 자료가 없다는 응답(`03`)이 오면 한 번 앞 발표분을 씁니다. 격자가 같은 지역은 한 번만 부릅니다.
3. 하루 한 줄로 합쳐 `(region_code, forecast_date)` 기준으로 덮어씁니다 (`source = SHORT`). 지역마다 커밋해서, 한 곳이 실패해도 나머지는 저장됩니다.
4. `WEATHER_KEEP_DAYS`(기본 7일)보다 오래된 예보를 지웁니다.
5. `batch_job_log`에 `BT-010`으로 결과를 남깁니다. 모두 성공하면 `SUCCESS`, 일부만 실패하면 `PARTIAL`, 모두 실패하면 `FAILED`입니다.

- 같은 작업이 겹쳐 돌지 않게 DB advisory lock(`tp_batch:weather`)을 겁니다.
- 기상청 호출 수는 `api_call_quota`에 세고, 하루 `KMA_DAILY_LIMIT`(기본 1,000회)에 닿으면 남은 지역은 다음 실행으로 넘깁니다. 시도 16곳이면 하루 128회(16곳 × 8번)입니다.
- 오류 메시지와 로그에는 API 키를 가려서 남깁니다.

### 5.5 설정과 실행

| 환경변수 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `TOUR_DB_HOST`, `TOUR_DB_PORT` | `DB_HOST`, `DB_PORT`와 같음 | `tour_db` 주소 |
| `TOUR_DB_NAME`, `TOUR_DB_USER` | `tour_db`, `tp_batch` | |
| `TOUR_DB_PASSWORD` | (없음) | **없으면 스케줄러가 날씨 작업을 등록하지 않습니다** |
| `KMA_API_KEY` | 비우면 `TOUR_API_SERVICE_KEY` | 공공데이터포털 키. '기상청_단기예보 조회서비스' 활용신청이 필요합니다. 인코딩 키를 넣어도 됩니다 |
| `KMA_API_AUTH_KEY` | (없음) | 기상청 API 허브 키. 이 키만 있으면 허브 주소를 씁니다 |
| `KMA_BASE_URL` | 키 종류에 맞춰 고름 | 포털 또는 허브 주소 ([10.2](#102-기상청-단기예보-api-규격-및-격자nx-ny-변환기)) |
| `KMA_DAILY_LIMIT` | `1000` | 하루 호출 상한 |
| `WEATHER_CRON` | `0 */3 * * *` | 한국 시간 crontab |
| `WEATHER_REGION_LEVEL` | `SIDO` | `ALL`이면 시군구까지 |
| `WEATHER_KEEP_DAYS` | `7` | 이보다 오래된 지난 예보는 지웁니다 |
| `WEATHER_MID_CRON` | `30 6,18 * * *` | 중기예보 한국 시간 crontab (발표 06·18시) |
| `KMA_MID_BASE_URL` | 단기예보와 같은 곳(포털/허브) | 중기예보 주소 |

```bash
python -m app.cli weather                            # 지금 한 번 받기
python -m app.cli weather --region PUSAN --dry-run   # DB에 쓰지 않고 합친 결과만 보기 (키 확인용)
python -m app.cli weather-mid --dry-run              # 중기예보 결과만 보기 (활용신청 확인용)
python -m app.cli schedule                           # 상주 스케줄러 (daily + weather + weather-mid + tour)
```

- 스케줄러는 `TOUR_DB_PASSWORD`와 기상청 키가 **둘 다** 있을 때만 날씨 작업을 등록합니다. 하나라도 없으면 로그에 `[schedule] weather 미등록` 경고만 남고, `batch_job_log`에도 기록이 생기지 않습니다.
- 정각 실행이 한 시간 넘게 밀리면 건너뛰고 다음 정각에 받습니다.
- `schedule --run-now`를 주면 시작하자마자 daily·weather·weather-mid·tour를 한 번씩 돌립니다. 맥미니 컨테이너는 이 옵션 없이 실행하므로, 배포 직후 바로 받으려면 `weather`를 따로 실행합니다 ([infra/macmini-deploy.md](../TP_DOCS/infra/macmini-deploy.md)).

### 5.6 중기예보 (`weather-mid`)

단기예보는 3~4일 뒤까지만 주므로, 그 뒤 날짜는 기상청 중기예보로 채웁니다. 일정이 더 먼 날짜라도 날씨가 붙습니다.

- 코드: `app/jobs/weather_mid.py`(흐름), `app/mid_weather.py`(하루로 합치기, 구역 코드), `app/kma.py`(호출)
- 받는 것: 중기육상예보(`getMidLandFcst`, 날씨·강수확률)와 중기기온(`getMidTa`, 최고기온). 발표는 06·18시이고 06:30·18:30에 받습니다. 아직 자료가 없다는 응답(`03`)이면 한 번 앞(12시간 전) 발표분을 씁니다.
- 하루 한 줄: 오전·오후로 나뉜 날은 나쁜 쪽 날씨와 큰 강수확률을 씁니다. 기온은 최고기온입니다. 응답에 값이 있는 날만 저장합니다(며칠 뒤부터 주는지는 발표마다 다름).
- 구역: `region.kma_mid_reg_id`(중기기온 구역)를 씁니다. 비어 있는 시도는 기본값으로 채웁니다(도는 대표 도시, 예: 경기→수원). 시군구는 상위 시도의 구역을 쓰고, 육상예보 구역은 기온 구역 코드 앞자리로 정합니다. 같은 구역은 한 번만 부릅니다.
- 단기예보와 겹치는 날짜: 단기예보(`SHORT`)가 있으면 그대로 둡니다. 날짜가 가까워지면 단기예보가 `MID` 줄을 덮어씁니다.
- 호출 수: 시도만 받으면 한 번에 25회(육상 9구역 + 기온 16구역), 하루 50회입니다. `api_call_quota`에 서비스(`MidFcstInfoService`)별로 따로 셉니다.
- `batch_job_log`에 `BT-010-MID`로 남습니다 (`SUCCESS`·`PARTIAL`·`FAILED`).
- **공공데이터포털에서 '기상청_중기예보 조회서비스'를 따로 활용신청해야 합니다** (키는 단기예보와 같음). 신청 전이면 이 작업만 `FAILED`로 남고 단기예보에는 영향이 없습니다. `weather-mid --dry-run`으로 먼저 확인합니다.
- 스케줄러는 단기예보와 같은 조건(`TOUR_DB_PASSWORD`와 기상청 키)에서 등록합니다.

---

## 6. 대용량 처리 및 장애 격리 전략

TourAPI의 데이터는 수만~수십만 건에 달하므로, Python 비동기 아키텍처를 활용하여 빠르고 안정적으로 완주할 수 있도록 전략을 수립합니다.

### 6.1 비동기 청크(Chunk) 처리 및 속도 제어
- `httpx.AsyncClient`와 `asyncio.Semaphore`를 사용하여 공공데이터 포털의 **초당 요청 제한(Rate Limit)을 준수**하면서도 병렬 수집 속도를 극대화합니다.
- 배치 DB 삽입 시 `session.execute(insert().on_conflict_do_update())`를 사용하여 대량 데이터를 100건씩 Bulk 처리합니다.

### 6.2 Skip & Retry 정책 (오류 격리)
- **Tenacity 기반 자동 재시도**: 외부 API 일시적 타임아웃 발생 시 지수 백오프(Exponential Backoff)를 적용하여 최대 3회 재시도합니다.
- **단건 에러 격리(Skip)**: 특정 데이터의 위경도 누락 또는 JSON 파싱 오류 발생 시, 해당 레코드만 `ERROR` 로깅 후 스킵하고 전체 잡은 계속 진행합니다.

### 6.3 증분 업데이트 (Incremental Sync)
- 매번 전체 수만 건을 다시 임베딩하면 API 비용과 시간이 크게 낭비됩니다.
- TourAPI의 수정일자(`modifiedtime`)와 당사 DB의 `updated_at`을 비교하여, **신규 등록되었거나 수정된 장소만 선별하여 임베딩을 수행**합니다.

---

## 7. 데이터베이스 스키마 (배치 연관)

테이블 정의(DDL)와 권한은 [DATABASE.md](../TP_DOCS/database/DATABASE.md) 4장·6장과 루트 `db/migration`이 기준입니다.
배치는 `tour_db`에 테이블을 만들지 않고, `tp_batch` 계정으로 데이터만 씁니다 ([decisions/0009](../TP_DOCS/decisions/0009-마이그레이션-한-곳에서-관리.md)).

| 테이블 | 배치 작업 | DATABASE.md |
| :--- | :--- | :--- |
| `region` | 초기 적재 (단기예보 격자 `kma_nx`·`kma_ny`, 중기예보 구역 `kma_mid_reg_id` 포함) | 4.1 |
| `tour_places` | BT-001, 003~007, 009, 011 | 4.2 |
| `tour_place_details` | BT-002 (축제 기간·대표메뉴 포함) | 4.3 |
| `tour_place_images` | BT-008 | 4.4 |
| `tour_embeddings` | BT-012 | 4.5 |
| `weather_forecast` | BT-010 | 4.6 |
| `schedule_places` | BT-013 인기 장소 집계 (읽기만) | 4.10 |
| `batch_job_log` | 모든 작업의 실행 기록 (BT-014) | 4.12 |
| `api_call_quota` | 외부 API 하루 호출 수 | 4.13 |

- 장소는 지우지 않고 `is_deleted = TRUE`로만 표시합니다 (BT-009). `tp_batch`에는 `tour_places` DELETE 권한이 없습니다.
- `tour_places`의 `category`는 8개 값입니다: `TOUR_SPOT`, `CULTURE`, `FESTIVAL`, `LEISURE`, `ACCOMMODATION`, `SHOPPING`, `RESTAURANT`, `CAFE` ([10.3](#103-공통-표준-enum-및-env-규격)).

---

## 8. Python 코드 스타일 가이드

배치 모듈은 Python 3.11+ 기반으로 개발되며, 대용량 데이터를 안전하게 처리하기 위해 아래의 코딩 컨벤션을 엄격히 준수합니다.

### 8.1 포매팅 및 린팅 표준
- **표준 도구**: PEP 8 준수, **Ruff** (린터 및 포매터 통합) 또는 **Black + Flake8** 사용
- **최대 줄 길이(Line Length)**: `100자`
- **들여쓰기**: 공백 4칸(Soft Tabs, Spaces)

### 8.2 타입 힌팅 (Type Hinting) 필수화
모든 함수의 인자와 반환값에는 명시적인 Type Hint를 작성합니다.
```python
from typing import List, Dict, Any, Optional

async def fetch_tour_places(
    area_code: str,
    page_no: int = 1,
    num_of_rows: int = 100
) -> List[Dict[str, Any]]:
    """TourAPI로부터 지역별 관광지 목록을 비동기 조회합니다."""
    ...
```

### 8.3 데이터 모델링 (Pydantic / Dataclasses)
- 수집된 원시(Raw) 데이터의 구조를 정의하고 유효성 검증을 수행하기 위해 Pydantic 모델을 사용합니다.
- DB 엔티티 매핑은 SQLAlchemy 2.0 `Mapped` 스타일을 준수합니다.

### 8.4 네이밍 컨벤션
- **모듈/스크립트명**: `snake_case` (예: `sync_tour_places.py`, `sync_weather.py`)
- **클래스명**: `PascalCase` (예: `TourApiClient`, `EmbeddingPipeline`)
- **함수/변수명**: `snake_case` (예: `build_chunk()`, `chunk_size`)
- **상수명**: `UPPER_SNAKE_CASE` (예: `BATCH_SIZE = 100`, `MAX_RETRIES = 3`)

### 8.5 로깅 및 예외 처리 원칙
- `print()` 사용을 엄격히 금지하며, `logging` 또는 `loguru`를 사용하여 시간, 로그 레벨, Job ID가 포함된 구조화된 로그를 남깁니다.
- 재시도 불가능한 에러(DB 연결 불가 등)는 즉시 예외를 발생시키고, 개별 아이템 파싱 오류는 `logger.warning()` 기록 후 스킵합니다.

---

## 9. 프로젝트 관리 및 운영 가이드

### 9.1 패키지 디렉터리 구조

> 아래는 처음 설계한 구조입니다. 지금 코드는 `TP_BATCH/app/` 아래에 있습니다 (명령 `app/cli.py`, 작업 `app/jobs/`, 기상청 `app/kma.py`, `tour_db` 접근 `app/tour_db.py`).

```text
tour-batch/
├── jobs/                    # 배치 실행 단위 스크립트
│   ├── sync_tour.py         # 관광지/음식점/축제 수집 Job
│   ├── sync_weather.py      # 기상청 날씨 동기화 Job
│   └── sync_embeddings.py   # RAG 벡터 임베딩 생성 Job
├── clients/                 # 외부 API 연동 클라이언트 (TourAPI, KMA, LLM Embedding)
├── db/                      # SQLAlchemy 모델, DB 커넥션 풀, 세션 관리
├── pipelines/               # 데이터 정제, 실내외 태깅, 청크 가공 로직
├── utils/                   # 격자 좌표 변환, 날짜 헬퍼
├── scheduler.py             # APScheduler 기반 정기 실행 진입점
├── requirements.txt         # 의존성 패키지 목록
├── Dockerfile               # 도커 배포 파일
└── tests/                   # pytest 단위 테스트
```

### 9.2 의존성 관리 및 가상환경
```bash
# 가상환경 구성
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 로컬 단일 잡 수동 테스트 실행 (명령 목록: python -m app.cli --help)
python -m app.cli weather --region PUSAN --dry-run
```

### 9.3 장애 알림 및 모니터링 (Slack 연동)
- 잡 실행 완료 또는 에러 발생 시 Slack Webhook을 통해 실행 통계(성공 건수, 실패 건수, 소요 시간)를 자동 전송합니다.

### 9.4 Git 브랜치 전략 및 네이밍 규칙

배치 모듈의 기능 개발 및 수정 시 아래의 브랜치 네이밍 컨벤션(`접두사/티켓번호-작업내용`)을 준수합니다:

| 접두사 (Type) | 사용 목적 | 브랜치 네이밍 예시 |
| :--- | :--- | :--- |
| `feat` | 신규 수집 Job, 날씨 동기화 스케줄러 구현 | `feat/TOUR-15-sync-weather-job` |
| `fix` | TourAPI 응답 파싱 에러, DB Upsert 충돌 수정 | `fix/TOUR-19-tourapi-parse-error` |
| `refactor` | 비동기 Chunk 처리 속도 개선, Semaphore 튜닝 | `refactor/TOUR-26-chunk-upsert-opt` |
| `docs` | BATCH.md 명세서 갱신 및 API 규격 업데이트 | `docs/TOUR-32-update-batch-spec` |

---

### 9.5 Git PR(Pull Request) 작성 표준 및 AI 리뷰어 가이드
- **PR 템플릿 Self-Check**:
  - [ ] 외부 API 호출 시 타임아웃 및 Semaphore 제한이 적용되었는가?
  - [ ] 대용량 DB 저장 시 Chunk Upsert 방식을 사용했는가?
  - [ ] 단건 에러 발생 시 전체 배치가 비정상 종료되지 않도록 예외가 격리되었는가?
- **AI 리뷰어 체크 포인트 (Review Point)**: "비동기 HTTP 커넥션 누수 여부", "API Rate Limit 초과 위험성" 중점 확인

---

## 10. 외부 API 연동 상세 스펙 및 보조 도구

AI 또는 개발자가 실제 연동 코드를 구현할 때 혼선 없이 즉시 호출할 수 있도록 공공데이터의 정확한 스펙과 변환 도구를 명시합니다.

### 10.1 한국관광공사 TourAPI 4.0 호출 규격
- **Base URL**: `https://apis.data.go.kr/B551011/KorService1`
- **공통 필수 파라미터**:
  - `serviceKey`: 공공데이터포털 인코딩/디코딩 API Key
  - `MobileOS`: `ETC`
  - `MobileApp`: `Trp`
  - `_type`: `json`
  - `numOfRows`: `100` (최대 100건 페이징)
  - `pageNo`: `1` ~ `N`

#### 콘텐츠 타입 ID (`contentTypeId`) 매핑 기준
| contentTypeId | 분류 명칭 | 대상 Job | 비고 |
| :--- | :--- | :--- | :--- |
| `12` | 관광지 (Tour Spot) | BT-001 | 산, 해변, 공원, 유적지 등 |
| `14` | 문화시설 (Culture) | BT-006 | 박물관, 미술관, 전시관 등 (실내 위주) |
| `15` | 축제/공연/행사 (Festival) | BT-005 | 기간 한정 축제 |
| `28` | 레포츠 (Leisure) | BT-001 | 액티비티, 스키, 해양스포츠 |
| `32` | 숙박 (Accommodation) | BT-004 | 호텔, 펜션, 게스트하우스 |
| `38` | 쇼핑 (Shopping) | BT-007 | 전통시장, 쇼핑몰, 면세점 |
| `39` | 음식점/카페 (Restaurant) | BT-003 | 맛집, 카페, 베이커리 |

#### 응답 JSON 기본 구조 및 좌표 매핑
```json
{
  "response": {
    "header": { "resultCode": "0000", "resultMsg": "OK" },
    "body": {
      "items": {
        "item": [
          {
            "contentid": "126508",
            "title": "해운대해수욕장",
            "contenttypeid": "12",
            "addr1": "부산광역시 해운대구 해운대해변로 264",
            "mapx": "129.158508", // ⭐️ 경도 (longitude)
            "mapy": "35.158698",  // ⭐️ 위도 (latitude)
            "firstimage": "http://tong.visitkorea.or.kr/...",
            "modifiedtime": "20261015143000"
          }
        ]
      },
      "totalCount": 2450
    }
  }
}
```

---

### 10.2 기상청 단기예보 API 규격 및 격자(nx, ny) 변환기

- **Base URL**: `https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst` (공공데이터포털, 키 파라미터 `serviceKey`)
  - 기상청 API 허브를 쓸 때: `https://apihub.kma.go.kr/api/typ02/openApi/VilageFcstInfoService_2.0/getVilageFcst` (키 파라미터 `authKey`). 응답 형식은 같습니다.
- **발표 시각 규칙 (`base_time`)**: `0200`, `0500`, `0800`, `1100`, `1400`, `1700`, `2000`, `2300` (매 3시간 단위 발표, 발표 후 약 10분 뒤 데이터 생성)

#### 위도/경도 ➡️ 기상청 격자(nx, ny) 변환 함수 (Python)
기상청 Lambert Conformal Conic 투영 공식에 맞춘 정확한 변환 스크립트입니다:

```python
import math

def convert_to_grid(lat: float, lon: float) -> tuple[int, int]:
    """위도/경도를 기상청 격자 x, y 좌표로 변환합니다."""
    RE = 6371.00877     # 지구 반경(km)
    GRID = 5.0          # 격자 간격(km)
    SLAT1 = 30.0        # 투영 위도1(degree)
    SLAT2 = 60.0        # 투영 위도2(degree)
    OLON = 126.0        # 기준점 경도(degree)
    OLAT = 38.0         # 기준점 위도(degree)
    XO = 43             # 기준점 X좌표(GRID)
    YO = 136            # 기준점 Y좌표(GRID)

    DEGRAD = math.pi / 180.0
    re = RE / GRID
    slat1 = SLAT1 * DEGRAD
    slat2 = SLAT2 * DEGRAD
    olon = OLON * DEGRAD
    olat = OLAT * DEGRAD

    sn = math.tan(math.pi * 0.25 + slat2 * 0.5) / math.tan(math.pi * 0.25 + slat1 * 0.5)
    sn = math.log(math.cos(slat1) / math.cos(slat2)) / math.log(sn)
    sf = math.tan(math.pi * 0.25 + slat1 * 0.5)
    sf = math.pow(sf, sn) * math.cos(slat1) / sn
    ro = math.tan(math.pi * 0.25 + olat * 0.5)
    ro = re * sf / math.pow(ro, sn)

    ra = math.tan(math.pi * 0.25 + lat * DEGRAD * 0.5)
    ra = re * sf / math.pow(ra, sn)
    theta = lon * DEGRAD - olon
    if theta > math.pi:
        theta -= 2.0 * math.pi
    if theta < -math.pi:
        theta += 2.0 * math.pi
    theta *= sn

    nx = int(math.floor(ra * math.sin(theta) + XO + 0.5))
    ny = int(math.floor(ro - ra * math.cos(theta) + YO + 0.5))
    return nx, ny

# 사용 예시: 부산 해운대 (위도 35.1587, 경도 129.1585) -> (98, 76)
```

---

### 10.3 공통 표준 ENUM 및 `.env` 규격

```python
from enum import Enum

class CategoryType(str, Enum):
    TOUR_SPOT = "TOUR_SPOT"         # 12
    CULTURE = "CULTURE"             # 14
    FESTIVAL = "FESTIVAL"           # 15
    LEISURE = "LEISURE"             # 28
    ACCOMMODATION = "ACCOMMODATION" # 32
    SHOPPING = "SHOPPING"           # 38
    RESTAURANT = "RESTAURANT"       # 39
    CAFE = "CAFE"                   # 39 중 카페 분류 (구분류 A05020900 또는 신분류 FD050100)

class WeatherCondition(str, Enum):
    SUNNY = "SUNNY"     # 맑음
    RAIN = "RAIN"       # 비 (강수)
    CLOUDY = "CLOUDY"   # 흐림 / 구름많음
    SNOW = "SNOW"       # 눈
```

#### `.env.example`

> 아래는 목표 규격입니다. 지금 코드가 읽는 키는 [`TP_BATCH/.env.example`](./.env.example)을 봅니다 (장소 수집은 `DB_*`로 `aidb`, 날씨는 `TOUR_DB_*`·`KMA_*`([5.5](#55-설정과-실행)), 장소 반영은 `TOUR_DB_*`·`TOUR_CRON`([3.1](#31-장소-반영-tour-publish-bt-001009))).

```env
# Database Settings
DATABASE_URL=postgresql+psycopg://tp_batch:<비밀번호>@localhost:5432/tour_db
REDIS_URL=redis://:tour_redis_pass@localhost:6379/0

# Public APIs
TOUR_API_KEY=your_tour_api_service_key_here
KMA_API_KEY=your_kma_weather_api_key_here

# Embedding API
OPENAI_API_KEY=your_openai_api_key_here
EMBEDDING_MODEL=text-embedding-3-small
```

---

> 💡 **연관 문서**:
> - RAG 검색 쿼리 및 동선 빌드 엔진: [AI.md](../TP_AI/AI.md)
> - 백엔드 멀티모듈 및 REST API 명세: [BACKEND.md](../TP_BE/BACKEND.md)
