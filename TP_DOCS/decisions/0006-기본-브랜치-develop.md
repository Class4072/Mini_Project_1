# 0006. 저장소 기본 브랜치를 develop으로 변경

- 날짜: 2026-11-19
- 상태: 결정 (적용 완료)
- 관련: [0007-브랜치-보호-ruleset.md](./0007-브랜치-보호-ruleset.md), [0008-AI-일정-API-기준.md](./0008-AI-일정-API-기준.md), [retrospective/2026-11-19-브랜치-계약-점검.md](../retrospective/2026-11-19-브랜치-계약-점검.md)

## 배경

모든 작업은 develop 기준으로 하고 main은 릴리스용으로만 두기로 했지만, GitHub 저장소의 기본 브랜치는 main이었다.
그래서 새 PR을 만들면 대상(base)이 자동으로 main으로 잡혔다.

그 결과 AI 일정 생성 파이프라인(PR #2)이 develop이 아닌 main으로 머지됐다.
develop과 배포 서버에는 이 변경이 들어가지 않아, BE가 호출하는 AI API가 없는 상태가 됐다.

## 결정

- 저장소 기본 브랜치를 **develop**으로 바꾼다.
- main에서는 직접 작업하지 않는다. main은 develop → main 릴리스 때만 바뀐다.

## 고려한 대안

- 기본 브랜치는 main으로 두고 PR을 만들 때마다 base를 확인: 사람이 매번 확인해야 해서 같은 일이 다시 생길 수 있음

## 결과·남은 일

- 새 PR의 대상이 자동으로 develop이 된다.
- 이미 clone한 로컬 저장소는 따로 할 일이 없다. (원하면 `git remote set-head origin -a`로 `origin/HEAD` 갱신)
- main에 먼저 들어간 PR #2 커밋 정리는 [0008](./0008-AI-일정-API-기준.md)에 따라 진행한다.
