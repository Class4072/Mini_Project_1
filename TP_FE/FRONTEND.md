# TP Frontend (FRONTEND.md)

> AI 기반 국내 여행 일정 추천 서비스 **TP**의 프론트엔드 명세이자 작업 규칙.
> 팀원과 AI 코딩 도구(Claude Code 등)가 모두 이 문서를 기준으로 작업한다. `TP_FE/CLAUDE.md`는 이 문서를 불러오기만 한다.

- 위치: 모노레포 `Mini_Project_1/` 의 `TP_FE/`
- 담당: 전인찬 (지도·동선, 일정 화면, 공유)
- 전체 구조·협업 규칙은 [ROOT.md](../ROOT.md), 백엔드 API는 [BACKEND.md](../TP_BE/BACKEND.md)

---

## 1. 서비스 범위

- 국내 여행 전용, 지도는 카카오맵
- 웹 우선, 데스크톱 기준(최소 너비 1280px, 일정 화면 `/itinerary/:id` 는 1024px). 모바일 대응은 이후 작업
- 라이트 모드만 지원 (카카오맵이 다크모드를 지원하지 않아 제외)
- 로그인 없이 모든 기능 사용 가능. 로그인(A-01~03)은 FE 뼈대만 있고 `VITE_AUTH_ENABLED` 로 켠다 (8.1, BE #70)
- 사용자 입력은 자연어 대신 선택형으로 구성

## 2. 기술 스택

| 항목 | 사용 | 비고 |
| :--- | :--- | :--- |
| 빌드·언어 | Vite + React, **JavaScript** | TypeScript 아님 |
| 런타임 | Node 24, npm | `.node-version` 참고 |
| 라우팅·HTTP | react-router-dom, axios | |
| 스타일 | CSS Modules(`*.module.css`) + 디자인 토큰(CSS 변수) | UI 라이브러리·CSS 프레임워크 사용 안 함 |
| 린트·포맷 | ESLint + Prettier | |
| 테스트 | Jest + babel-jest + Testing Library (jsdom) | **Vitest 사용 금지** (팀 결정) |
| 지도 | Kakao Maps JavaScript SDK | |

**보류:** TypeScript, Zustand, TanStack Query는 도입하지 않는다. 일정 편집 화면(E-21~22) 착수 시 지도↔타임라인 상태 공유가 필요해지면 다시 판단한다.

**전역 상태:** 상태는 기능별 훅·reducer 에 두고 전역 저장소를 만들지 않는다. **예외는 로그인 상태 하나**로, `features/auth/AuthProvider`(React Context)가 앱 전체에 둔다 (결정 0029).

## 3. 명령어

```bash
cd TP_FE
npm install
npm run dev           # http://localhost:5173, /api → http://localhost:8080 proxy
npm run build
npm run lint
npm run format        # prettier --write
npm run format:check
npm test
```

커밋 전 `npm run lint`, `npm test`, `npm run build` 모두 통과해야 한다.

### 맥북에서 맥미니 dev 서버 보기

맥미니에서 띄운 dev 서버를 맥북 브라우저로 볼 때는 SSH 터널을 쓴다. 5173 포트를 바깥에 열지 않는다.

```bash
# 1. 맥미니: 작업 worktree 의 TP_FE 에서
npm run dev

# 2. 맥북: 터널 (켜 둔 채로 둔다)
ssh -N -L 5173:localhost:5173 <맥미니 호스트>

# 3. 맥북 브라우저
open http://localhost:5173
```

- 새 worktree 에는 `TP_FE/.env.local` 이 없다. 지도 키(`VITE_KAKAO_MAP_API_KEY`)는 각자 직접 넣는다 (배포본은 저장소 루트 `.env` 의 값을 빌드 때 사용).
- BE 없이 mock 응답으로 볼 때는 1단계를 `VITE_USE_MOCK=true npm run dev` 로 띄운다.
  - mock 일정 생성은 3초 걸린다. 생성 중 화면을 오래 보려면 브라우저 콘솔에서 `localStorage.setItem("tp.mock.generateDelayMs", "40000")` (되돌리기: `removeItem`).
- `/api` 는 맥미니의 Vite proxy 를 거쳐 맥미니에 배포된 BE(`localhost:8080`)로 간다. 로컬 코드가 아니라 배포된 develop 기준 BE 다.
- 카카오맵 JavaScript 키의 사이트 도메인에 `http://localhost:5173` 이 등록돼 있어야 지도가 뜬다.
- 작업이 끝나면 맥미니의 dev 서버(`Ctrl+C`)와 맥북의 터널을 모두 종료한다.

## 4. 폴더 구조

```text
TP_FE/
├─ src/
│  ├─ pages/          # 라우트 단위 페이지. 페이지 전용 컴포넌트는 pages/{page}/components/
│  │  ├─ main/        # 메인페이지 (일정 생성 질문 흐름)
│  │  ├─ itinerary/   # 일정 화면
│  │  ├─ my-trips/    # 내 일정 목록
│  │  ├─ my-withdraw/ # 회원 탈퇴
│  │  └─ auth/        # 로그인 콜백 화면
│  ├─ components/     # 도메인 무관 재사용 UI만 (Button, Chip, Notice, layout/, icons/ …)
│  ├─ features/       # 도메인별 상태·규칙·API 호출
│  │  ├─ auth/        # 로그인 상태(AuthProvider·useAuth), 인증 API, 가정 경로 상수(authPaths.js), 헤더 인증 메뉴(AuthMenu·LoginButton), 로그인 화면 관문(AuthGate), 구현 선택(authBackend)·개발용 mock
│  │  ├─ itinerary/   # 일정 조회·편집·저장, 내 일정 목록(tripListApi·useMyTrips)
│  │  ├─ map/         # 지도. SDK 직접 호출은 map/mapProvider/ 안에서만
│  │  └─ trip-request/# 일정 생성 요청 (질문 상태, 요청 변환, API, mock)
│  ├─ api/client.js   # axios 클라이언트 (apiClient)
│  ├─ hooks/          # 도메인 무관 공통 훅
│  ├─ utils/          # 도메인 무관 순수 함수 (logger 등)
│  ├─ config/env.js   # 환경변수 접근 단일 지점
│  └─ styles/global.css
├─ test/              # Jest용 mock (styleMock.js, fileMock.js)
├─ jest.config.js, jest.setup.js, babel.config.cjs
├─ eslint.config.js, .prettierrc.json
└─ vite.config.js
```

- 새 도메인은 `features/{도메인}/` 에 만든다. 기능명세서 도메인 기준: `map`, `itinerary`, `sharing`, `auth`
- 파일명: 컴포넌트는 `PascalCase.jsx`, 훅은 `useXxx.js`, 그 외 `camelCase.js`. 테스트는 대상 파일 옆에 `*.test.js(x)`

## 5. 화면 구성

| 화면 | 경로 | 기능 ID | 상태 |
| :--- | :--- | :--- | :--- |
| 메인 (지도 탐색 + 질문 흐름) | `/` | — | 구현됨 (mock 응답) |
| 일정 결과·편집 (지도 전체 + 플로팅 패널, B안) | `/itinerary/:id` | D-16~20, E-21~22 | 조회 + 편집(순서 변경·삭제·저장·미리보기·동선 최적화) 구현됨. 미리보기는 BE PR #51·FE PR #60 머지로 실제 API 연결. 추가·대체는 다음 단계. AppLayout 밖 |
| 로그인 콜백 | `/auth/callback` | A-01 | 구현됨 (가정 API, 8.1). AppLayout 안 |
| 내 일정 목록 | `/my/trips` | E-24 (#38) | 구현됨 (가정 API, 8.2). 플래그 false 면 준비 중 안내, 비회원은 로그인 안내 (결정 0031). 하단 [회원 탈퇴] 링크. AppLayout 안 |
| 회원 탈퇴 | `/my/withdraw` | A-03 | 구현됨 (가정 API, 8.1). `/my/trips` 와 같은 AuthGate. AppLayout 안 |
| 한눈에 보기 (읽기 전용, C안) | 미정 | — | 예정 |
| 공유 (링크·이미지) | 미정 | F-26 | 예정 |

### 5.1 메인페이지 질문 흐름
1. 지역 선택 → 지도가 해당 지역으로 확대
2. 필수 질문: 날짜 → 동행 → 인원(혼자면 건너뜀) → 이동수단
3. 선택 질문(기본값 선택 상태): 취향 · 하루 방문 수 · 시작 시간
4. 일정 만들기 → 생성 중 화면 → `/itinerary/:id`

답한 내용은 칩으로 쌓이고 칩을 누르면 해당 질문으로 돌아간다. 생성 중에는 답을 바꿀 수 없다.

생성 중 화면(F-25, 결정 0034): 공용 `components/GeneratingOverlay` 가 질문 패널과 지도를 함께 덮고(헤더 제외) 덮인 영역은 `inert`. 지난 시간에 따라 단계 문구(0·15·30·75초, 마지막에서 멈춤)와 "N초"/"N분 N초"를 보이고 진행률은 보이지 않는다. [취소]는 요청만 끊고(`AbortController`, 서버 생성은 계속됨) 답을 그대로 둔 채 [일정 만들기]로 포커스를 돌린다. Esc 로는 취소하지 않는다. 생성 중에만 `beforeunload` 경고, 화면을 떠나면 요청을 끊고 늦게 온 응답은 무시한다.

### 5.2 일정 편집 (순서 변경·삭제·저장·동선 최적화)

- 장소마다 `uid`(`scheduleId-placeId`, 같은 일차에 같은 장소가 또 나오면 등장 순서대로 `-2`·`-3`)를 `toTripView` 에서 붙인다. 저장해도 같은 장소는 같은 uid 라 선택이 그대로 유지된다. 선택·지도 마커 콜백·드래그 항목은 모두 uid 기준이고, 화면 번호(`step`)는 지금 순서로 다시 매긴다. mapProvider 는 그대로 step 으로 마커를 다루고 `ItineraryMap` 이 uid ↔ step 을 바꾼다.
- 상태: `features/itinerary/itineraryDraft.js`(순수 함수·reducer) + `useItineraryDraft.js`. `{ initialDays, baseDays, draft, preview }` 로 처음 받은 일정, 마지막으로 받은 일정(조회·저장 응답), 일차별 순서(`{ [일차 index]: uid[] }`), 일차별 미리보기 결과(`{ [일차 index]: { order, day } }`)를 따로 둔다. 순서 변경(`movePlace`)·삭제(`removePlace`)는 draft 만 바꾸고, 원래와 같아지면 그 일차 키를 지워 `dirty` 가 풀린다. 다른 일차로 가도 draft 는 남는다. 되돌리기는 baseDays(마지막 저장 상태)로 돌아간다.
- 미리보기(#41, 결정 0024, `useSchedulePreview`): 바뀐 일차의 순서가 바뀌면 400ms 뒤 `POST /api/v1/schedules/preview`(본문은 저장과 같음)를 부르고, 같은 일차의 이전 요청은 취소한다. 처음 일정 그대로면 부르지 않는다.
  - 지금 순서와 같은 순서의 결과만 반영한다(`previewed`). 반영되면 아래 숨김·"시간 미정" 대신 미리보기의 방문 시각·이동 정보·일자 합계·지도 구간 칩을 보이고, 되돌아가는 구간(`moveToNext.backtrack`, PR #51)은 타임라인 "되돌아감"·경고색 칩으로 표시한다. AI 동선 설명은 계속 숨긴다.
  - 비교 패널: 계산 중 / 저장된 값 대비 이동·거리 차이(두 줄)와 되돌아가는 구간 수 / 실패 시 [다시 계산]. 계산 중·실패여도 [이대로 적용]은 된다.
- 동선 최적화(#42, 결정 0030, `useScheduleOptimize`·`scheduleApi.optimizeSchedule`, `POST /api/v1/schedules/{scheduleId}/optimize`, 저장 안 함):
  - 동선 카드 [처음 일정으로 되돌리기] 옆 [동선 최적화 다시 하기]. 장소 2곳 이하(`canOptimize`)·저장 중·최적화 중이면 비활성, 최적화 중에는 "최적화 중…"
  - 누르면 카드 아래 `OptimizePanel`: 그날 장소 체크 목록(체크 = 지금 자리에 고정, 첫 장소 기본 체크) + [최적화]·[닫기]. 요청은 `pinFirst: false` + 장소별 `fixed`(`toScheduleOptimizeRequest`)
  - 결과 순서는 바로 그 일차 draft 에 적용(`applyOrder`, reducer `reorder`)하고 패널을 닫는다 → 미리보기·비교 패널·저장은 위 흐름 그대로. 응답 placeId → uid 는 `orderFromOptimized`(같은 장소 반복은 나온 차례대로)
  - AI 이동 합계(`before*`·`after*`)는 보이지 않는다. 비교는 미리보기 수치로만
  - 비교 패널 맨 위에 `suggestion` 한 줄 + "직선거리 기준 추정"(AI 직선거리 기준이라 미리보기와 다를 수 있음), 그리고 [최적화 전으로](최적화 직전 순서로). 둘 다 지금 순서가 결과 순서일 때만 보인다. 같은 일차에 같은 장소가 두 번 이상이면 `suggestion` 은 숨긴다
  - 이미 최적(순서 그대로): draft 를 바꾸지 않고 패널에 "이미 이동이 가장 짧은 순서예요"
  - 실패: draft 그대로, 패널에 BE `message`(없으면 기본 문구)와 [다시 시도](같은 체크로)
  - 최적화 중에는 드래그·삭제를 막는다. 패널 [닫기]·일차 변경·화면 이탈 때 요청을 취소하고, 응답 때 순서가 요청 때와 다르면 버린다
  - mock(`scheduleApi.mock.js`)은 TP_AI `route_planner.optimize_day_route` 를 옮긴 것이다 (같은 입력으로 실제 AI 와 결과 비교함). BE 처럼 2곳 이하면 합계 0
  - 카드·최적화 패널·비교 패널이 함께 열려 높이가 넘치면 왼쪽 열(`routeColumn`)만 세로 스크롤 (타임라인 위까지, 1024×720 확인)
  - 알려진 제한(BE·AI 후속): AI 이동 합계·`suggestion` 수치가 미리보기와 기준이 다름 → [#74](https://github.com/Class4072/Mini_Project_1/issues/74). 요청 검증(일정 소속·중복 placeId)·2곳 이하 합계 0·문서 보완 → [#75](https://github.com/Class4072/Mini_Project_1/issues/75)
- 바뀐 일차(`dirty`: 순서 변경 또는 삭제)에 미리보기 결과가 없을 때(계산 중·실패) 표시 규칙:
  - 카드 사이 이동 정보, 일자 이동 시간·거리, 지도 구간 칩 → 숨김
  - 방문 시각 → "시간 미정"
  - AI 동선 설명 → 숨기고 "순서가 바뀌어 저장 후 다시 계산돼요"
- 바뀐 일차 공통 표시(미리보기와 무관): 타임라인 제목 옆 "순서 변경됨 · 저장 전", 앞뒤 순서가 바뀐 카드 "순서 변경 · 기존 N번째"(삭제로 번호만 당겨진 카드는 아님), 일차 탭 점(+ `변경됨`), 동선 카드 아래 "동선이 바뀌었어요" 패널
- **처음 일정으로 되돌리기**: 동선 카드 아래 텍스트 버튼. 그 일차 화면 일정(저장분 + draft)이 처음 일정과 장소 구성·순서가 다를 때만 보이고, 저장 중에는 비활성
  - "처음" = 이 화면에서 일정을 처음 받은 시점 (`initialDays`, 저장해도 바뀌지 않음). **새로고침하거나 다른 일정으로 갔다 오면 그 시점이 새 "처음"**이다 (서버에 처음 일정을 따로 두지 않음)
  - 누르면 처음 일정 순서의 draft 가 된다 (저장 안 함 → dirty, 비교 패널 표시). 지웠던 장소도 돌아온다
  - draft 가 처음 일정과 장소·순서가 완전히 같으면(`restoresInitial`) 순서가 같으니 처음 값이 정확하다 → 처음 일정의 방문 시각·체류 시간·카드 사이 이동 정보·일자 합계·지도 구간 칩·AI 동선 설명을 그대로 보이고, 저장 때 `startTime`·`endTime` 도 그 값으로 보낸다. 비교 패널 문구는 "처음 일정으로 돌아왔어요. 저장하면 확정돼요". 거기서 다시 바꾸면 기존 dirty 규칙(숨김·"시간 미정"·시각 안 보냄)
  - 카드 배지 "기존 N번째" 는 계속 마지막 저장 순서 기준 (처음 일정에서 되살린 장소에는 배지 없음)
- 삭제: 장소 팝업 [일정에서 삭제] (확인 창 없음, 저장 전까지 되돌리기로 복구). 선택돼 있던 장소를 지우면 다음 장소(없으면 이전 장소)를 고른다. [다른 장소로 바꾸기]는 자리만 (#39).
- 저장(PLAN-001 `POST /api/v1/schedules`, `scheduleApi.saveSchedule`, mock 은 `scheduleApi.mock.js`):
  - 헤더 [저장]: 바뀐 일차를 하나씩 순서대로 저장. 비교 패널 [이대로 적용]: 지금 일차만 저장
  - 요청 본문(`toScheduleSaveRequest`): PLAN-001 은 통째로 바꾸므로 `placeId`·`memo` 를 원래 응답 값 그대로 보낸다 (memo 를 빼면 지워짐). `reason` 은 서버가 관리해 보내지 않는다 (#68, PR #115). **바뀐 일차는 미리보기 결과가 있으면 그 `startTime`·`endTime` 을, 없으면 시각 없이 보낸다** (예전 순서 기준 시각이라 비워서 저장, 결정 0024). 처음 일정 그대로 되돌린 일차는 처음 시각을 보낸다
  - 성공: 응답을 `toDayView`(toTripView 와 같은 규칙)로 바꿔 그 일차를 교체하고 그 일차 draft 를 비운다. 이동 정보·AI 동선 설명은 응답에 있으면 보이고 없으면 숨김 (결정 0015). "저장했어요" 를 몇 초 보인다 (aria-live)
  - mock 응답은 BE 규칙을 흉내 낸다 (근거: BACKEND.md PLAN-001, PR #37): 시각이 있으면 `stayTimeMinutes` 계산, `moveToNext` 는 자동차 추정식(결정 0018, 직선거리 × 1.3, 30km/h, 분 올림, `ESTIMATE`)·마지막 장소 null, 일자 합계는 모든 구간이 있을 때만, `routeDescription` 은 장소·순서가 저장 전과 같으면 유지·다르면 null(원본 순서로 되돌리면 원본 설명·이유), `reason` 은 같은 장소의 지금 이유를 옮기고 새 장소는 null. 저장된 일차는 mock 일정 조회에도 반영된다
  - 저장 뒤 재조회 (결정 0035, `useDescriptionRefresh`): 응답 `routeDescription` 이 null 인 일차는 AI 가 비동기로 다시 쓰는 중이라 3·6·10·15·25·40·60·90·120초에 일정을 다시 조회한다(`REFRESH_POLL_DELAYS_MS`). 그 일차 설명이 값으로 바뀌면 `reason`·`routeDescription` 만 합친다(reducer `refreshed`, draft·initialDays 그대로). 다시 저장함·저장 중·placeId 순서가 다름이면 결과를 버리고, 403·404·화면 이탈이면 멈추고, 탭이 숨겨지면 쉰다
    - 표시: 기다리는 동안 동선 카드 "AI가 바뀐 순서에 맞춰 … 쓰고 있어요", 장소 팝업 "업데이트 중"(빈 이유는 "추천 이유를 쓰는 중이에요"). 끝내 못 받으면 "AI 설명을 아직 받지 못했어요. 일정은 저장됐어요."·"추천 이유 없음"
    - mock: 저장 8초 뒤 "(mock AI)" 문구를 채운다. 콘솔 `localStorage.setItem("tp.mock.aiRefreshDelayMs", "never")` 면 채우지 않아 시간 초과를 볼 수 있다 (숫자면 지연 ms, 되돌리기: `removeItem`)
  - 알려진 제한: 미리보기 결과 없이(계산 중·실패) 저장하면 시각이 없어 체류 시간도 사라진다
  - 저장 중: 버튼 "저장 중…" 비활성, 드래그·삭제·패널 버튼 막음
  - 실패: 그 일차 draft 를 남기고 문구를 보인다 (BE `ApiResponse.message` 가 있으면 그 문구). 여러 일차 중 일부만 실패하면 성공한 일차는 반영
- 나갈 때 경고: 저장 안 한 변경이 있으면 `beforeunload`(새로고침·탭 닫기). 앱 안 이동 확인 창(`useBlocker`)은 data router(`createBrowserRouter`)에서만 쓸 수 있어 지금 구조(`BrowserRouter`)에서는 하지 않는다.
  - 대신 헤더 로고(메인 `/` 링크)만 클릭 때 확인한다: 저장 중 → 최적화 중 → 저장 안 한 변경 순으로 맞는 `window.confirm` 하나를 띄우고, 취소하면 머문다. 수정키·가운데 클릭(새 탭)은 확인 없음 (결정 0034). 헤더 "내 일정"(AuthMenu)은 아직 확인 없이 이동한다.
- 타임라인 드래그: `@dnd-kit/core`·`sortable`·`utilities`. 같은 일차 안에서만, 손잡이에서만 시작(포인터 6px 이상), 키보드(스페이스·엔터, 화살표, Esc 취소), 안내문 한국어. 드래그 중에는 이동 정보를 모두 숨긴다. 장소 1곳 이하면 손잡이 없음. 손잡이도 마우스로 누를 때는 포커스를 옮기지 않는다 (`preventMouseFocus`, 키보드 포커스만 테두리).
- 순서를 바꿔도 지도 범위 맞춤·이동은 하지 않고 마커 번호·선만 다시 그린다 (결정 0017).

### 5.3 일차 날씨 표시 (결정 0033)

- 판별(`features/itinerary/dayWeather.js`): BE에 예보 여부 필드가 없어 값으로 판별한다. 일차의 `temperature` 또는 `precipitationProbability`가 있으면 **예보**(기상청 단기예보가 붙은 날), 둘 다 없으면 **예보 전**이다. AI가 넣은 `weatherCondition`만 있는 일차도 예보 전이다.
- 일차 칩(`DayWeather`, 타임라인 일차 제목 옆):
  - 예보: 아이콘 + 상태 + "최고 N°"(`temperature` = 그날 최고기온, 반올림, -0 → 0). 강수확률 30% 이상이면 "강수 N%", 비·눈이면 "비 예보"·"눈 예보" 배지
  - 예보 전: 흐린 글씨 "예보 전"(안내는 title·aria-label). 이미 지난 날짜(KST 오늘 이전)면 그리지 않는다
  - 상태가 없거나 SUNNY·CLOUDY·RAIN·SNOW 밖이면 그리지 않는다
- 여행 날씨 요약(`weatherSummary`, 타임라인 제목 줄 오른쪽 한 줄 말줄임): 예보가 붙은 일차가 하나도 없으면 `toTripView`가 null로 비워 숨긴다. AI가 예보 없이도 "예보를 반영…" 문구를 쓰기 때문이다.
- 동선 설명 카드(`RouteSummaryCard`, 펼침·접힘 모두): 예보 일차만 칩과 같은 정보를 "N일차 · 흐림 최고 19° · 강수 40%"처럼 보인다(`toRouteCardWeatherLabel`, 강수는 30% 이상만). 예보 전·날씨 없음이면 "예보 전" 문구 없이 "N일차"만 보인다. 옛 `day.weatherLabel`("맑음 21°")은 없앴다.
- 2026-12 배포에는 날씨 batch가 등록되지 않아 `weather_forecast`가 비어 있다. 그래서 배포 화면의 모든 일차는 예보 전이고, 요약·카드 날씨는 보이지 않는다.

## 6. 디자인 토큰

`src/styles/global.css` 의 `:root` 변수만 사용한다. 색·모서리·그림자를 컴포넌트에 직접 쓰지 않는다.

- 주요 색: `--color-primary`(앰버 #F2B01E), `--color-secondary`(인디고 #3949AB), `--color-secondary-soft`(인디고 옅은 배경)
- 강조 옅은 배경·글자: `--color-primary-soft`, `--color-primary-ink` (편집 배지) / 경고: `--color-warning` (동선 변경 패널·탭 점)
- 글자·면: `--color-ink`, `--color-ink-soft`, `--color-surface`, `--color-bg`, `--color-line`
- 모서리: `--radius-sm` ~ `--radius-2xl` / 그림자: `--shadow-sm`, `--shadow-md`
- 폰트: Pretendard (`--font-sans`)

새 토큰이 필요하면 global.css 에 추가하고 이 목록을 갱신한다. 카카오맵 객체처럼 CSS 변수를 쓸 수 없는 곳은 같은 값을 `features/map` 안의 상수로 둔다.

## 7. 카카오맵 연동

- SDK(`window.kakao` 등) 직접 호출은 **`src/features/map/mapProvider/` 안에서만** 한다. 다른 곳은 mapProvider 가 노출하는 함수만 쓴다.
- SDK 로드는 `mapProvider/loadMapSdk.js` 에서 한다.
  - 주소는 `https://dapi.kakao.com/v2/maps/sdk.js?appkey=…&autoload=false`
  - 로드 Promise 를 캐싱해 여러 번 호출해도 스크립트를 한 번만 넣는다
  - 실패 시 오류를 던지고, 화면은 오류 상태를 보여준다
- 지도를 쓰는 컴포넌트는 언마운트 시 마커·오버레이·이벤트를 정리한다
- 동선 표시: 순서 번호 마커는 `CustomOverlay`, 경로는 `Polyline`(응답 좌표를 순서대로 잇는 직선, MAP-002 미사용), 일자별 장소가 모두 보이도록 `LatLngBounds` 로 범위 조정 (`createMap().setRoute / fitRoute`)

## 8. API 통신

> 백엔드 구현 확정 후 적용한다. 현재 코드는 임시 방식(응답 포장 언래핑 없음, 일정 생성 주소 `/itinerary/itineraries/generate`, 기본 주소 처리 포함)이며, 확정 전에는 API 관련 코드를 이 장에 맞춰 고치지 않는다.

- 모든 요청은 `src/api/client.js` 의 `apiClient` 를 사용한다
- 백엔드는 `ApiResponse<T>`(`success`, `code`, `message`, `data`, `timestamp`)로 감싸서 응답한다. `apiClient` 가 `data` 만 꺼내 반환하고, `success: false` 나 통신 오류는 `message` 를 담은 Error 로 바꾼다
- 응답 필드는 **camelCase 그대로** 쓴다. 이름 변환 레이어를 만들지 않는다
- 엔드포인트는 [BACKEND.md](../TP_BE/BACKEND.md) 를 따른다. 일정 생성은 `POST /api/v1/trips`
- `VITE_USE_MOCK=true` 이면 `features/*/…Api.mock.js` 의 mock 응답을 쓴다
- 일정 조회(`GET /api/v1/trips/{id}`) 오류는 화면을 나눈다: 404·`TRIP_NOT_FOUND` → "일정을 찾을 수 없어요"([처음으로]), 403·`FORBIDDEN`(남의 일정, 다른 브라우저·기기의 비회원 일정, PR #87) → "이 일정을 볼 권한이 없어요"([TP에서 나도 일정 만들기], 다시 시도 없음), 그 밖 → "일정을 불러오지 못했어요"([다시 시도]). 분류는 `features/itinerary/tripApi.js` 에서 `tripErrors.js` 의 오류로 바꿔 한다
- 저장·미리보기·최적화의 403 등 오류는 따로 나누지 않고 BE `message` 를 그대로 보여 준다
- 일정 생성 요청 형태는 AI 담당과 협의 중인 초안이다. 확정 전에는 `features/trip-request/toTripRequest.js` 에서만 변환한다

### 8.1 인증 (가정 API, 결정 0028·0029)

BE 인증(#70, 담당 조재오)이 나오기 전이라 **가정한 API 로 먼저 만들었다** (결정 0015 방식). 경로는 `features/auth/authPaths.js` 한 곳에만 둔다.

| 동작 | 가정 API |
| :--- | :--- |
| 로그인 시작 | 브라우저 이동 `GET /api/v1/auth/oauth2/{provider}` (`kakao`·`naver`·`google`) |
| 로그인 완료 | BE 가 FE `/auth/callback` 으로 redirect, 실패 시 `/auth/callback?error=<코드>` |
| 로그인 사용자 | `GET /api/v1/auth/me` → 200 `{ userId, nickname, provider }` (ApiResponse 로 감싸도, 안 감싸도 받음) / 비로그인 401 |
| 토큰 갱신·로그아웃·탈퇴 | `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `DELETE /api/v1/users/me` |

- 토큰은 BE 가 HttpOnly 쿠키로 다룬다고 가정한다. FE 는 토큰을 저장하거나 읽지 않는다. FE 와 `/api` 가 같은 origin(nginx proxy)이라 `withCredentials` 는 쓰지 않는다.
- 구조
  - `authApi.js`: `fetchMe`·`refreshSession`·`logout`·`withdraw`·`startLogin`. 인증 요청에는 `skipAuthRefresh: true` 를 붙인다
  - `authBackend.js`: **인증 API 구현을 고르는 유일한 곳** (`loadAuthApi()`, `isAuthMock()`). AuthProvider 는 여기서 받은 구현만 쓴다. 실제는 `authApi.js`, 개발용 mock 은 `authApi.mock.js` (아래)
  - `AuthProvider.jsx` + `useAuth.js`: `{ enabled, status: 'loading'|'authenticated'|'anonymous', user, login(provider), logout(), withdraw(), reload() }`. `withdraw()` 는 실패하면 오류를 던지고 성공하면 anonymous. 앱 시작 시 me 를 부르고 **401·404·네트워크 오류는 모두 anonymous** (BE 가 없는 지금도 화면이 깨지지 않음). Provider 밖에서는 인증 꺼짐 + anonymous
  - `login(provider)`: 지금 경로를 sessionStorage `tp.auth.returnTo` 에 두고 로그인 시작 주소로 이동. 콜백은 `reload()` 뒤 returnTo(없으면 `/`)로 이동하고 지운다. 앱 안 경로(`/…`, `//` 아님)만 받는다
  - `LoginProviderPopup.jsx`: 헤더 [로그인] 아래 제공자 선택 창 (RegionPopup 과 같은 Esc·바깥 클릭·포커스 규칙). 버튼은 텍스트만, 공식 로고는 TODO
  - `LoginButton.jsx`: [로그인] 버튼 + 제공자 선택 팝업. 헤더 메뉴와 내 일정 화면 로그인 안내가 함께 쓴다 (`align`: 헤더 `end`, 본문 `center`)
  - **헤더 인증 메뉴 `AuthMenu.jsx`**: [내 일정](`/my/trips`) + 비로그인 [로그인] / 로그인 "닉네임님" + [로그아웃] / 확인 중에는 [내 일정]만. `AppHeader` 와 `ItineraryHeader`(저장 버튼 뒤, `compact` 면 닉네임 숨김)가 함께 쓴다. 플래그가 꺼져 있으면 아무것도 그리지 않는다 (결정 0031)
  - `AuthGate.jsx`: 로그인한 사용자만 보는 화면(`/my/*`)의 공통 관문. 플래그 false → "준비 중인 기능" / 확인 중 → 로딩 / 비회원 → 로그인 안내 + `LoginButton` / 로그인 → children (그 안의 API 호출도 로그인일 때만)
  - 회원 탈퇴(`pages/my-withdraw/WithdrawPage.jsx`, `/my/withdraw`): 안내 + "안내를 확인했습니다" 체크(체크 전 [탈퇴하기] 비활성) + [취소](이전 화면, 바로 들어왔으면 `/my/trips`). 탈퇴 중에는 버튼을 막아 한 번만 요청. 실패하면 오류 문구 + [다시 시도]. 성공하면 anonymous 로 바뀌고 `/` 로 이동해 `FlashMessage`(`components/layout`, 이동 state `{ flash }` 를 한 번 보이고 history state 를 비움)로 "탈퇴가 완료되었습니다" 를 보인다. **저장한 일정 처리 안내 문구는 BE 정책이 없어 단정하지 않는다 (`TODO(#70)`)**
- `api/client.js` interceptor: 401 이면 refresh 를 **한 번** 부르고 원래 요청을 재시도한다. 동시에 여러 401 이 오면 진행 중인 refresh promise 를 함께 기다린다. `skipAuthRefresh` 요청(me·refresh·logout)과 이미 재시도한 요청은 제외. refresh 실패 시 AuthProvider 를 anonymous 로 바꾸고 원래 오류를 그대로 던진다. **AuthProvider 가 인증을 켤 때만 등록**되므로 플래그가 꺼져 있으면 기존 동작과 같다.
- 플래그 `VITE_AUTH_ENABLED`(기본 false): false 면 헤더 로그인 UI 를 숨기고 me 도 부르지 않는다. `/auth/callback` 라우트는 항상 있다.
- **개발용 인증 mock** (`VITE_AUTH_MOCK`, 기본 false): BE 없이 로그인·콜백·내 일정·탈퇴 흐름을 볼 때 쓴다.
  - **dev 서버 + `VITE_AUTH_ENABLED=true` + `VITE_AUTH_MOCK=true` 세 가지가 모두 참일 때만** 동작한다 (`authBackend.isAuthMock`). 배포 빌드(`npm run build`)에서는 mock 로더가 `config/env.js` 에서 `import.meta.env.DEV` 로 막혀 null 이고, mock 코드는 dist 에 들어가지 않는다
  - 실행: `VITE_AUTH_ENABLED=true VITE_AUTH_MOCK=true npm run dev` (일정·지도 화면도 BE 없이 보려면 `VITE_USE_MOCK=true` 를 같이)
  - 동작: [로그인] → 제공자 선택 → 외부로 가지 않고 sessionStorage `tp.auth.mockSession` 에 세션을 만든 뒤 `/auth/callback` 으로 이동 (콜백 → returnTo 흐름 그대로). me 는 세션이 있으면 `{ userId: 1, nickname: "테스트 사용자", provider }`, 없으면 401. 로그아웃·탈퇴는 세션 삭제. 내 일정 목록은 `tripListApi.mock.js` 데이터
  - 세션은 탭을 닫으면 사라진다. 다시 비로그인으로 보려면 로그아웃하거나 sessionStorage 를 지운다
- **BE 확정 시 바꿀 곳**
  1. 경로: `features/auth/authPaths.js`
  2. 응답 형태(me 필드, ApiResponse 여부): `authApi.js` 의 `fetchMe`·`unwrap`
  3. 401 판단 기준(ErrorCode 등)과 refresh 방식: `api/client.js` interceptor
  4. 콜백 query(`error` 이름·코드 문구): `pages/auth/AuthCallbackPage.jsx`
  5. 배포에서 켜기: `VITE_AUTH_ENABLED=true` 로 빌드 (루트 `.env`·`docker-compose.yml` build args·`TP_FE/Dockerfile` 에 키 전달 추가 필요)

### 8.2 내 일정 목록 (가정 API, #38, 결정 0015·0031)

- 가정 API: `GET /api/v1/trips` (로그인 사용자의 여행 목록, 쿠키 인증). 가정 필드(#38 제안): `tripId`, `title`, `regionNames`(string[], `regionName`·`regions[].regionName` 도 받음), `startDate`, `endDate`, `dayCount`(없으면 기간으로 셈), `createdAt`, `updatedAt`
- **정규화는 `features/itinerary/tripListApi.js` 의 `normalizeTripList` 한 곳.** 배열·`ApiResponse` 로 감싼 응답·페이지 객체(`content`·`items`·`trips`)를 모두 같은 내부 형태 `{ tripId, title, regionNames, startDate, endDate, dayCount, createdAt, updatedAt }[]` 로 바꾼다. tripId 없는 항목은 뺀다
- 정렬은 BE 가 정한다. FE 는 받은 순서 그대로 보인다. 페이지네이션은 정의가 없어 전체를 받는다고 가정 (`TODO(#38)`)
- 화면(`pages/my-trips/MyTripsPage.jsx`, `useMyTrips`): 플래그 false → "준비 중인 기능" (API 호출 안 함) / 인증 확인 중 → 로딩 / 비회원 → 로그인 안내 + `LoginButton` / 로그인 → 카드 목록·빈 목록([새 일정 만들기])·오류([다시 시도])
- 카드(`components/TripCard.jsx`, 값은 `tripCardFormat.js`): 제목(없으면 "지역 N박 M일"), 지역명, 기간 "2026.10.11 – 10.13 · 3일", 수정일(KST 날짜, 없으면 생성일). 카드 전체가 `/itinerary/:tripId` 링크
- mock: `tripListApi.mock.js` (`VITE_USE_MOCK=true` 또는 개발용 인증 mock 일 때). 로그인 상태 목록 화면은 개발용 인증 mock(8.1)으로 볼 수 있다
- **BE 확정 시 바꿀 곳**
  1. 경로·응답 형태·필드 이름: `tripListApi.js` (`TRIP_LIST_PATH`, `normalizeTripList`)
  2. 페이지네이션: `tripListApi.js` 의 `getMyTrips` 파라미터 + `MyTripsPage` 의 "더 보기"
  3. mock 모양: `tripListApi.mock.js`

## 9. 환경변수

`import.meta.env` 는 **`src/config/env.js` 에서만** 읽는다. (Jest 에서 `import.meta` 가 동작하지 않아 테스트는 `src/config/__mocks__/env.js` 로 대체되며 `jest.setup.js` 에서 전역 적용된다)

| 키 | 용도 | 로컬 값 |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | API 기본 주소 | 비워두면 `/api/v1` (Vite proxy 사용). 운영에서만 전체 주소 |
| `VITE_KAKAO_MAP_API_KEY` | 카카오맵 JavaScript 키 | 각자 발급 키 |
| `VITE_USE_MOCK` | mock 응답 사용 | `true` / `false` |
| `VITE_AUTH_ENABLED` | 로그인 UI·인증 호출 켜기 (결정 0029, 이름은 가정) | 기본 `false`. BE #70 머지 후 `true` |
| `VITE_AUTH_MOCK` | 개발용 인증 mock (8.1). dev 서버 + `VITE_AUTH_ENABLED=true` 일 때만 동작, 배포 빌드에는 포함 안 됨 | 기본 `false` |

로컬에서 `VITE_API_BASE_URL` 에 `http://localhost:8080` 을 직접 넣으면 proxy 를 거치지 않아 CORS 오류가 난다.

## 10. 코드 스타일

- Prettier: 큰따옴표, 세미콜론, printWidth 100 (`.prettierrc.json`)
- 컴포넌트는 함수 선언, props 이벤트는 `onXxx`, 내부 핸들러는 `handleXxx`
- 지도 마커·목록 아이템처럼 자주 다시 그려지는 컴포넌트는 `React.memo`, 무거운 계산은 `useMemo`
- 로그: `console.log` 대신 `src/utils/logger.js` 를 쓴다
- 페이지와 지도 영역에는 Error Boundary 를 두어 오류 시 화면 전체가 비지 않게 한다

## 11. 테스트

- 위치: `src/**/*.test.{js,jsx}`
- 필수 대상: `features/` 의 상태·규칙·변환 함수, `api` 호출 훅, 공통 컴포넌트의 주요 동작
- 지도는 `features/map/mapProvider/__mocks__` 로 대체해 SDK 없이 테스트한다

## 12. Git

- 브랜치·PR 규칙은 [ROOT.md](../ROOT.md) 를 따른다
- 커밋은 Conventional Commits: `feat:`, `fix:`, `refactor:`, `docs:`, `chore:`

### PR 확인 항목
- [ ] 지도 컴포넌트 언마운트 시 정리가 되는가
- [ ] API 오류·로딩 상태 처리가 빠지지 않았는가
- [ ] 디자인 토큰 대신 색·크기를 직접 쓴 곳이 없는가
- [ ] lint, test, build 통과

---

## 13. AI 코딩 도구 작업 규칙

다음은 반드시 지킨다.

- 위 폴더 구조와 이름 규칙을 따른다. 맞지 않는 구조가 필요하면 먼저 사용자에게 묻는다
- 카카오맵 SDK 직접 호출은 `features/map/mapProvider/` 밖에서 하지 않는다
- `import.meta.env` 는 `config/env.js` 밖에서 쓰지 않는다
- `.env`, `.env.local` 등 `.env*` 파일을 만들거나 고치지 않는다. 새 키가 필요하면 `.env.example` 에 이름만 추가하고 사용자에게 알린다
- 시크릿·API 키를 코드에 쓰지 않는다
- 패키지(dependencies/devDependencies)를 추가하기 전에 사용자에게 묻는다
- 다크모드(`prefers-color-scheme: dark`) 코드를 쓰지 않는다
- 사용자가 요청하기 전에는 커밋하지 않는다
- `TP_FE/` 밖(백엔드, AI, 배치, 루트 문서)은 사용자가 요청할 때만 수정한다
- 작업이 끝나면 lint, test, build 결과를 알린다
