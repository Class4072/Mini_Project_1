# 0014. CI에 AI 컨테이너 기동 헬스체크 및 Ruff 린트 도입

- 날짜: 2026-11-25
- 상태: 결정
- 관련: PR #12, PR #18, PR #19, `.github/workflows/ci.yml`, `.github/pull_request_template.md`, [0002-CI-이미지빌드-조건과-캐시.md](./0002-CI-이미지빌드-조건과-캐시.md)

## 배경

PR #10을 맥미니에 배포하는 과정에서 AI 컨테이너가 시작 직후 비정상 종료되는 장애가 발생했다. 원인은 두 가지였다.
1. `logger.py`가 시작 시 `/app/logs`를 생성하려 했으나 컨테이너가 비루트(`app`) 사용자로 실행되어 권한 오류가 발생함
2. `json_parser.py`에서 `Optional` 타입을 사용했으나 import가 누락되어 런타임 `NameError`가 발생함

기존 CI는 `python -m compileall -q TP_AI/app`만 실행해 미정의 심볼(`Optional`)을 잡지 못했고, `ai_image` 필터에 `TP_AI/app/**`가 빠져 있어 코드 수정 PR에서는 Docker 이미지 빌드·기동 검증이 아예 돌지 않았다.

## 결정

1. **Ruff 정적 린트 검사 추가**:
   - CI `ai` job에서 `ruff check --select E9,F821 TP_AI/app`을 실행해 구문 오류(`E9`)와 누락된 import·미정의 이름(`F821`)을 빌드 전에 즉시 차단한다.
   - 코드베이스 내 기존 미사용 import 41건(`F401`)도 PR #18에서 일괄 정리했다.
2. **AI Docker 이미지 빌드 트리거 확대 및 컨테이너 기동 `/health` 검증**:
   - `ai_image` 경로 필터를 `TP_AI/**`로 넓혀 AI 코드가 바뀔 때마다 Docker 이미지를 빌드(`load: true`)한다.
   - 빌드된 이미지(`tp-ai:ci`)를 `LLM_PROVIDER=mock`으로 실제 `docker run`해 최대 30초간 `http://localhost:8000/health` 응답(200 OK)을 확인하고, 비정상 종료 시 `docker logs`를 출력한 뒤 CI를 실패 처리한다.
   - `cache-to`의 `scope=be` 오타를 `scope=ai`로 수정했다.
3. **PR 템플릿 도입 (`.github/pull_request_template.md`)**:
   - 최소 1인 리뷰 승인 및 CI 통과 체크리스트를 PR 기본 양식으로 제공한다.

## 고려한 대안

- **`compileall` + 로컬 수동 테스트만 유지**: PR #10 사례처럼 비루트 컨테이너 권한 오류나 import 누락이 머지 후 배포 단계까지 넘어가는 문제를 막을 수 없음.
- **`ruff` 전체 규칙(스타일 포함) 강제**: 기존 코드에 스타일/포맷 경고가 다수 존재해 당장 모든 규칙을 강제하면 기능 PR이 막히므로, 런타임 장애를 유발하는 치명적 오류(`E9`, `F821`)부터 우선 CI에 적용하고 점진적으로 확대하기로 함.

## 결과·남은 일

- PR #19 머지 이후 AI 코드 변경 PR마다 자동으로 Docker 컨테이너 기동 및 `/health` 200 확인이 수행된다.
- 추후 `TP_BATCH` 등 다른 Python 서비스에도 동일한 `ruff` 및 컨테이너 기동 검증 확대 적용을 검토한다.
