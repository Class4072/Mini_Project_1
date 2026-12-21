#!/usr/bin/env bash
# 맥미니 개발 서버 배포: 최신 코드 받기 → 이미지 빌드(커밋 SHA 태그) → 컨테이너 교체
# 사용: ./scripts/deploy-macmini.sh [브랜치명, 기본 develop] [SHA, 선택]
#   SHA 없음: origin/<브랜치> 최신으로 (git pull --ff-only)
#   SHA 있음: 그 커밋까지만 (origin/<브랜치> 에 포함된 커밋이어야 함, git merge --ff-only <SHA>)
set -euo pipefail
export DOCKER_CONTEXT=colima   # 이 스크립트의 docker 명령은 항상 Colima로 보냄

BRANCH="${1:-develop}"
SHA="${2:-}"
cd "$(dirname "$0")/.."

# 컨테이너를 올리기 전에 TP_BE/.env 확인 (SHARE_BASE_URL 이 없거나 localhost 면 git·이미지·컨테이너 모두 그대로 두고 중단)
# git fetch·checkout·pull보다 앞에 둬야 함. 뒤로 옮기면 작업 트리만 앞서가는 상태가 생김
# shellcheck source=lib/check-be-env.sh
source scripts/lib/check-be-env.sh
if ! check_share_base_url TP_BE/.env; then
  echo "✖ 배포 중단: $CHECK_BE_ENV_REASON" >&2
  exit 1
fi

git fetch origin "$BRANCH"
git checkout "$BRANCH"
if [[ -z "$SHA" ]]; then
  git pull --ff-only origin "$BRANCH"
else
  if ! git rev-parse --verify -q "$SHA^{commit}" >/dev/null \
    || ! git merge-base --is-ancestor "$SHA" "origin/$BRANCH"; then
    echo "✖ $SHA 는 origin/$BRANCH 에 포함된 커밋이 아님" >&2
    exit 1
  fi
  git merge --ff-only "$SHA"
fi

export TAG="$(git rev-parse --short HEAD)"
echo "▶ 빌드 태그: $TAG ($BRANCH)"

docker compose build
# 같은 이미지를 브랜치 이름 태그(dev)로도 남긴다 (롤백 시 SHA 태그로 되돌리면 됨)
for svc in fe be ai batch; do
  docker tag "tp-$svc:$TAG" "tp-$svc:dev"
done

docker compose up -d
docker compose ps
