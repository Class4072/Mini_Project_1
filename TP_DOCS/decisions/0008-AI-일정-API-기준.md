# 0008. AI 일정 생성 API 기준 (PR #2 `/ai/schedule`)

- 날짜: 2026-11-19
- 상태: 적용됨 (2026-11-29 배포 서버 확인)
- 관련: PR #2, PR #8, PR #10, [0003-전남광주-지역통합.md](./0003-전남광주-지역통합.md), [0006-기본-브랜치-develop.md](./0006-기본-브랜치-develop.md)

## 배경

배포 서버(tp.ricebug.dev)를 점검해 보니 일정 생성이 모든 지역에서 실패(502)했다.

- BE는 AI의 `/api/v1/ai/schedule`을 호출한다.
- 이 API는 PR #2에서 만들어졌는데, PR #2가 main으로 머지돼 develop과 배포 서버에는 없었다.
- 이후 develop 기준으로 올라온 PR #8은 PR #2가 develop에 없는 상태에서 작업돼, 기존 `/travel/recommend`를 확장하는 다른 구조였다.

같은 기능에 구조가 다른 구현이 두 개 생긴 상태였다.

| | PR #2 (main에 머지됨) | PR #8 (develop 대상, 열림) |
| :--- | :--- | :--- |
| 방식 | 일정 생성 전용 API 신설 (`/ai/schedule`, `/ai/reschedule`) | 기존 `/travel/recommend` 확장 |
| 주요 기능 | 일정 생성·재생성, API 명세(API_SPEC.md) | 한국어 전용 Ollama Modelfile, LLM·날씨 어드바이저 |
| BE와 연결 | 맞음 | BE가 부르는 API 없음 |

## 결정

- BE가 호출하는 PR #2의 **`/api/v1/ai/schedule`, `/api/v1/ai/reschedule`** 을 기준으로 한다.
- PR #8의 Modelfile과 LLM 어드바이저 기능은 PR #2의 일정 생성 서비스 안으로 합친다. (AI 담당이 새 PR로 develop에 올림)
- 여러 지역: AI는 이미 `regionCodes` 배열(예: `["38", "5"]`)을 받아 연계 일정을 만든다. **BE가 배열을 그대로 넘기도록** 고친다.
- main은 수정하지 않고 develop에만 반영한다.

## 고려한 대안

- BE를 PR #8의 `/travel/recommend`에 맞춤: BE 작업이 늘어나고 이미 맞춰진 계약을 다시 바꿔야 함
- PR #8에 `/ai/schedule`을 추가: PR #2와 같은 기능의 구현이 두 벌 남음

## 결과·남은 일

- [x] AI 새 PR(PR #2 내용 + PR #8 기능) develop 머지 → 재배포 → 일정 생성 성공 확인
  - 별도 PR 대신 PR #8 안에서 PR #2 기준으로 통합했다 (`8bd79de`, 2026-11-20 develop 머지)
  - PR #10에서 BE 일정 생성 연동과 `tour_db` 기반 장소 추천을 붙였다 (`3abed42`, 2026-11-23)
  - 2026-11-29 develop `feb5560` 재배포 후 일정 생성 성공 확인 ([retrospective/2026-11-23-배포-점검.md](../retrospective/2026-11-23-배포-점검.md))
- [x] ~~기존 PR #8 닫기~~ → PR #8이 통합 PR이 되어 닫지 않고 머지함
- [x] BE `regionCodes` 여러 개 허용: PR #16 (이슈 #14, `trip_regions` V2). 전남광주(`["38", "5"]`) 일정 생성 성공 확인
- [ ] 위 확인 후 main을 develop과 갈라지기 전 지점으로 정리(reset). 팀 공지 후 진행하며, 정리 전 main은 백업 태그 `backup/main-pr2`로 보존 (**태그는 지우지 않음**)
