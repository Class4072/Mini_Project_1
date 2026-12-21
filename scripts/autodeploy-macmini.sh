#!/usr/bin/env bash
# 맥미니 개발 서버 자동 배포 (launchd 가 5분마다 실행).
# origin/<BRANCH> 에 새 커밋이 있고, 그 커밋의 CI(push)가 성공했으면 deploy-macmini.sh 로 배포하고,
# 상태 확인에 실패하면 이전 SHA 태그로 되돌린다. 자세한 내용: TP_DOCS/infra/macmini-deploy.md "자동 배포"
#
# macOS 기본 /bin/bash(3.2)에서도 돌아가야 한다 (연관 배열·mapfile 등 쓰지 않음).
set -Eeuo pipefail

# ---- 설정 (환경변수로 덮어쓰기) ----
REPO_DIR="${REPO_DIR:-$HOME/Project/Mini_Project_1}"
BRANCH="${BRANCH:-develop}"
STATE_DIR="${STATE_DIR:-$HOME/.local/state/tp-autodeploy}"
LOG_FILE="${LOG_FILE:-$HOME/Library/Logs/tp-autodeploy.log}"
DRY_RUN="${DRY_RUN:-0}"
KUMA_PUSH_URL="${KUMA_PUSH_URL:-}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
HEALTH_INTERVAL="${HEALTH_INTERVAL:-20}"
KEEP_TAGS="${KEEP_TAGS:-5}"
# 배포 금지 시간 (Asia/Seoul, HHMM, START 이상 END 미만). 배치가 04:00 에 수집하므로 그 앞뒤를 피한다.
BLACKOUT_START="${BLACKOUT_START:-0350}"
BLACKOUT_END="${BLACKOUT_END:-0500}"
LOCK_STALE_SECONDS=3600

export DOCKER_CONTEXT=colima
export PATH="/opt/homebrew/bin:$PATH"

APP_SERVICES="fe be ai batch"   # 우리 이미지(tp-*:<sha>)를 쓰는 서비스
ALL_SERVICES="fe be ai batch redis"

mkdir -p "$STATE_DIR" "$(dirname "$LOG_FILE")"

# ---- 로그·알림 ----
now_iso() {
  local z
  z="$(TZ=Asia/Seoul date +%z)"
  printf '%s%s:%s' "$(TZ=Asia/Seoul date +%Y-%m-%dT%H:%M:%S)" "${z:0:3}" "${z:3:2}"
}

log() { # log LEVEL 메시지
  printf '%s [%s] %s\n' "$(now_iso)" "$1" "$2" >>"$LOG_FILE"
}

# 같은 상황이 5분마다 반복될 때 로그가 쌓이지 않도록, 키별로 직전과 다른 메시지일 때만 남긴다.
log_once() { # log_once 키 LEVEL 메시지
  local f="$STATE_DIR/once_$1"
  if [[ ! -f "$f" ]] || [[ "$(cat "$f")" != "$3" ]]; then
    log "$2" "$3"
    printf '%s' "$3" >"$f"
  fi
}
clear_once() { rm -f "$STATE_DIR/once_$1"; }

urlencode() { # 모든 바이트를 %XX 로 (한글 포함, 외부 도구 불필요)
  printf '%s' "$1" | od -An -v -tx1 | tr -d ' \n' | sed 's/../%&/g'
}

notify() { # notify up|down 메시지. 실패해도 배포 결과에 영향 없음. URL(토큰 포함)은 로그에 남기지 않는다.
  [[ -n "$KUMA_PUSH_URL" ]] || return 0
  if [[ "$DRY_RUN" == 1 ]]; then
    log INFO "(DRY_RUN) 알림 생략: $1 $2"
    return 0
  fi
  if ! curl -fsS -m 10 "${KUMA_PUSH_URL%%\?*}?status=$1&msg=$(urlencode "$2")" >/dev/null 2>&1; then
    log WARN "Uptime Kuma 알림 실패 (배포 결과와 무관)"
  fi
}

trap 'log ERROR "예상치 못한 오류로 중단 (줄 $LINENO)"' ERR

# ---- 1. 자기 자신을 STATE_DIR 로 복사한 뒤 재실행 ----
# deploy-macmini.sh 의 git pull 이 실행 중인 이 파일을 덮어쓰면 bash 가 엉뚱한 위치를 읽는다.
# 새 파일로 바꿔치기(mv)하므로 다른 인스턴스가 읽고 있는 run.sh 도 깨지지 않는다.
if [[ "${TP_AUTODEPLOY_COPIED:-0}" != 1 ]]; then
  tmp="$STATE_DIR/run.sh.$$"
  cp "${BASH_SOURCE[0]}" "$tmp"
  mv -f "$tmp" "$STATE_DIR/run.sh"
  export TP_AUTODEPLOY_COPIED=1
  exec "$BASH" "$STATE_DIR/run.sh" "$@"
fi

# ---- 2. 잠금 ----
LOCK_DIR="$STATE_DIR/lock"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  age=$(($(date +%s) - $(stat -f %m "$LOCK_DIR" 2>/dev/null || date +%s)))
  if ((age > LOCK_STALE_SECONDS)); then
    log WARN "오래된 잠금(${age}초) 제거"
    rm -rf "$LOCK_DIR"
    mkdir "$LOCK_DIR" 2>/dev/null || exit 0
  else
    exit 0 # 다른 실행이 진행 중
  fi
fi
trap 'rm -rf "$LOCK_DIR"' EXIT

# ---- 3. 사전 조건 (어긋나면 아무것도 바꾸지 않고 종료) ----
if ! colima status >/dev/null 2>&1; then
  log_once precond WARN "colima 가 꺼져 있음 → 건너뜀 (자동으로 켜지 않음)"
  exit 0
fi
cd "$REPO_DIR"
cur_branch="$(git symbolic-ref --short -q HEAD || echo '(detached)')"
if [[ "$cur_branch" != "$BRANCH" ]]; then
  log_once precond WARN "$REPO_DIR 가 $BRANCH 가 아님 ($cur_branch) → 건너뜀"
  exit 0
fi
if [[ -n "$(git status --porcelain)" ]]; then
  log_once precond WARN "$REPO_DIR 에 커밋 안 된 변경이 있음 → 건너뜀"
  exit 0
fi
clear_once precond

# ---- 공통 함수 ----
full_sha() { git rev-parse --verify -q "$1^{commit}" || true; }

compose_ps() { docker compose ps -a --format '{{.Service}}|{{.State}}|{{.Health}}|{{.Image}}' 2>/dev/null || true; }

# 같은 서비스 컨테이너가 여러 개일 수 있다 (docker compose run 으로 남은 것 등). running 인 것만 본다.
running_rows() { # running_rows 서비스 [ps출력] → 그 서비스의 running 컨테이너 줄
  printf '%s\n' "${2:-$(compose_ps)}" | awk -F'|' -v s="$1" '$1 == s && $2 == "running"'
}

running_tag() { # running_tag 서비스 → running 컨테이너 이미지의 태그 (여러 개면 첫 번째)
  running_rows "$1" | awk -F'|' 'NR == 1 { n = split($4, a, ":"); print a[n] }'
}

HEALTH_DETAIL=""
check_health_once() { # check_health_once 기대태그 → 0 이면 통과, 아니면 HEALTH_DETAIL 에 이유
  local tag="$1" ps svc code body
  ps="$(compose_ps)"
  # 서비스마다 running 컨테이너가 하나 이상 있으면 통과
  for svc in $ALL_SERVICES; do
    if [[ -z "$(running_rows "$svc" "$ps")" ]]; then
      HEALTH_DETAIL="$svc 가 running 아님"
      return 1
    fi
  done
  if ! running_rows ai "$ps" | awk -F'|' '$3 == "healthy" { ok = 1 } END { exit !ok }'; then
    HEALTH_DETAIL="ai 가 healthy 아님"
    return 1
  fi
  for svc in $APP_SERVICES; do
    if ! running_rows "$svc" "$ps" | awk -F'|' -v want="tp-$svc:$tag" '$4 == want { ok = 1 } END { exit !ok }'; then
      HEALTH_DETAIL="$svc 이미지가 tp-$svc:$tag 아님"
      return 1
    fi
  done
  code="$(curl -s -m 10 -o /dev/null -w '%{http_code}' http://localhost/ || true)"
  [[ "$code" == 200 ]] || { HEALTH_DETAIL="FE / → $code"; return 1; }
  code="$(curl -s -m 15 -o /dev/null -w '%{http_code}' 'http://localhost/api/v1/map/places?regionCode=32' || true)"
  [[ "$code" == 200 ]] || { HEALTH_DETAIL="BE map/places → $code"; return 1; }
  body="$(curl -s -m 10 http://localhost:8000/health || true)"
  [[ "$body" =~ \"status\"[[:space:]]*:[[:space:]]*\"ok\" ]] || { HEALTH_DETAIL="AI /health status 가 ok 아님"; return 1; }
  HEALTH_DETAIL="통과"
  return 0
}

wait_healthy() { # wait_healthy 기대태그
  local start=$SECONDS
  while true; do
    if check_health_once "$1"; then return 0; fi
    if ((SECONDS - start + HEALTH_INTERVAL > HEALTH_TIMEOUT)); then return 1; fi
    sleep "$HEALTH_INTERVAL"
  done
}

record_failed() { printf '%s\n' "$1" >"$STATE_DIR/failed_sha"; }

rollback() { # rollback 새태그 이전태그 → 로그 저장, 이전 태그로 교체, 상태 확인. 0 이면 롤백 성공
  local new="$1" prev="$2" dump svc
  dump="$STATE_DIR/fail-$new-$(TZ=Asia/Seoul date +%Y%m%d-%H%M%S).log"
  for svc in be ai fe; do
    { echo "===== $svc (마지막 200줄)"; docker compose logs --no-color --tail=200 "$svc" 2>&1 || true; } >>"$dump"
  done
  log INFO "실패 로그 저장: $dump"
  log INFO "롤백 시작: TAG=$prev docker compose up -d"
  if ! TAG="$prev" docker compose up -d >>"$LOG_FILE" 2>&1; then
    log ERROR "롤백 compose up 실패"
    return 1
  fi
  if wait_healthy "$prev"; then
    log INFO "롤백 후 상태 확인 통과 ($prev)"
    return 0
  fi
  log ERROR "롤백 후 상태 확인 실패: $HEALTH_DETAIL"
  return 1
}

cleanup_tags() { # cleanup_tags 현재태그 이전태그: 최근 KEEP_TAGS 개 SHA 태그와 현재·이전·dev 는 남김
  local cur="$1" prev="$2" n=0 t svc keep removed=""
  # docker images 는 최근 만든 순으로 나온다. fe 기준으로 태그 순서를 정한다.
  for t in $(docker images tp-fe --format '{{.Tag}}' 2>/dev/null | grep -E '^[0-9a-f]{7,40}$' || true); do
    n=$((n + 1))
    keep=0
    if ((n <= KEEP_TAGS)) || [[ "$t" == "$cur" || "$t" == "$prev" ]]; then keep=1; fi
    ((keep == 1)) && continue
    for svc in $APP_SERVICES; do
      docker rmi "tp-$svc:$t" >/dev/null 2>&1 || true
    done
    removed="$removed $t"
  done
  if [[ -n "$removed" ]]; then log INFO "오래된 이미지 태그 정리:$removed"; fi
}

# ---- 4. 원격 SHA 와 배포된 SHA ----
if ! out="$(git fetch -q origin "$BRANCH" 2>&1)"; then
  log_once fetch ERROR "git fetch 실패: $(printf '%s' "$out" | tail -1)"
  exit 0
fi
clear_once fetch
remote_full="$(git rev-parse "refs/remotes/origin/$BRANCH")"
remote_tag="$(git rev-parse --short "$remote_full")"

if [[ ! -s "$STATE_DIR/deployed_sha" ]]; then
  init_tag="$(running_tag fe)"
  if [[ -z "$init_tag" || "$init_tag" == dev ]]; then
    log_once init ERROR "deployed_sha 가 없고 fe 컨테이너 태그로도 알 수 없음 ($init_tag) → 건너뜀"
    exit 0
  fi
  printf '%s\n' "$init_tag" >"$STATE_DIR/deployed_sha"
  log INFO "deployed_sha 초기화: $init_tag (fe 컨테이너 기준)"
fi
deployed_tag="$(tr -d '[:space:]' <"$STATE_DIR/deployed_sha")"
deployed_full="$(full_sha "$deployed_tag")"

# ---- 5. 이미 배포됨 → 조용히 종료 (하루 한 번 생존 로그) ----
if [[ "$deployed_full" == "$remote_full" ]]; then
  today="$(TZ=Asia/Seoul date +%F)"
  if [[ "$(cat "$STATE_DIR/alive_date" 2>/dev/null || true)" != "$today" ]]; then
    log INFO "살아 있음: 배포된 $deployed_tag = origin/$BRANCH"
    printf '%s\n' "$today" >"$STATE_DIR/alive_date"
  fi
  exit 0
fi

# ---- 6. 이미 실패한 SHA → 다시 시도하지 않음 (새 커밋이 오면 자연히 풀림) ----
if [[ "$(cat "$STATE_DIR/failed_sha" 2>/dev/null || true)" == "$remote_full" ]]; then
  exit 0
fi

# ---- 7. CI 확인 ----
if ! ci="$(gh run list --workflow CI --branch "$BRANCH" --commit "$remote_full" \
  --event push --json status,conclusion --jq '.[0] | "\(.status) \(.conclusion)"' 2>&1)"; then
  log_once ci WARN "CI 조회 실패 ($remote_tag): $(printf '%s' "$ci" | tail -1)"
  exit 0
fi
ci_status="${ci%% *}"
ci_conclusion="${ci#* }"
if [[ -z "$ci" || "$ci" == "null null" || "$ci_status" != completed ]]; then
  log_once ci INFO "CI 대기: $remote_tag (${ci:-실행 없음})"
  exit 0
fi
if [[ "$ci_conclusion" != success ]]; then
  log ERROR "CI 실패로 배포 안 함: $remote_tag (conclusion=$ci_conclusion)"
  record_failed "$remote_full"
  notify down "TP 배포 안 함: $remote_tag CI $ci_conclusion"
  exit 0
fi
clear_once ci

# ---- 8. 배포 금지 시간 ----
hm="$(TZ=Asia/Seoul date +%H%M)"
in_blackout=0
if ((10#$BLACKOUT_START <= 10#$BLACKOUT_END)); then
  ((10#$hm >= 10#$BLACKOUT_START && 10#$hm < 10#$BLACKOUT_END)) && in_blackout=1
else # 자정을 넘는 구간
  ((10#$hm >= 10#$BLACKOUT_START || 10#$hm < 10#$BLACKOUT_END)) && in_blackout=1
fi
if ((in_blackout == 1)); then
  log_once blackout INFO "배포 금지 시간(${BLACKOUT_START}~${BLACKOUT_END} KST) → $remote_tag 배포 미룸"
  exit 0
fi
clear_once blackout

# ---- 8b. TP_BE/.env 확인 (컨테이너를 올리기 전) ----
# .env 문제는 커밋 탓이 아니므로 failed_sha 에 적지 않는다 → .env 를 고치면 다음 실행에서 바로 배포된다.
# 건너뛴 develop 커밋이 바뀔 때마다 한 줄 남기고, 같은 커밋으로 반복될 때는 다시 남기지 않는다. 값은 출력하지 않는다.
# 작업 트리를 바꾸기 전에 확인해야 함 (deploy-macmini.sh의 checkout·pull보다 앞). 뒤로 옮기면 작업 트리만 앞서가는 상태가 생김
# shellcheck source=lib/check-be-env.sh
source "$REPO_DIR/scripts/lib/check-be-env.sh"
if ! check_share_base_url "$REPO_DIR/TP_BE/.env"; then
  log_once beenv ERROR "배포 건너뜀: $remote_tag (${CHECK_BE_ENV_REASON#"$REPO_DIR/"}) → TP_BE/.env 확인 필요"
  exit 0
fi
clear_once beenv

# ---- 9. DRY_RUN ----
if [[ "$DRY_RUN" == 1 ]]; then
  log INFO "(DRY_RUN) 배포할 SHA: $remote_tag, 이전 SHA: $deployed_tag (CI success) → 여기서 종료"
  exit 0
fi

# ---- 10. 배포 ----
prev_tag="$deployed_tag"
log INFO "배포 시작: $prev_tag → $remote_tag"
notify up "TP 배포 시작: $prev_tag → $remote_tag"
deploy_start=$SECONDS
rc=0
# CI 를 확인한 SHA 를 넘겨, 그사이 origin 에 새 커밋이 올라와도 그 커밋까지만 배포한다.
"$REPO_DIR/scripts/deploy-macmini.sh" "$BRANCH" "$remote_full" >>"$LOG_FILE" 2>&1 || rc=$?
new_tag="$remote_tag"
new_full="$remote_full"
head_full="$(git rev-parse HEAD)"
if ((rc == 0)) && [[ "$head_full" != "$remote_full" ]]; then
  log ERROR "배포 후 HEAD($(git rev-parse --short HEAD))가 CI 확인한 $remote_tag 가 아님"
  rc=99
fi

if ((rc != 0)); then
  log ERROR "deploy-macmini.sh 실패 (exit $rc, $((SECONDS - deploy_start))초)"
  record_failed "$new_full"
  changed=0
  for svc in $APP_SERVICES; do
    [[ "$(running_tag "$svc")" == "$prev_tag" ]] || changed=1
  done
  if ((changed == 0)); then
    log INFO "컨테이너는 바뀌지 않음 ($prev_tag 그대로)"
    notify down "TP 배포 실패: $new_tag (빌드 등, 컨테이너는 $prev_tag 그대로)"
    exit 0
  fi
  if rollback "$new_tag" "$prev_tag"; then
    notify down "TP 배포 실패: $new_tag → $prev_tag 롤백 성공"
  else
    notify down "TP 배포 실패: $new_tag, 롤백도 실패 - 확인 필요"
  fi
  exit 0
fi
log INFO "deploy-macmini.sh 완료 ($((SECONDS - deploy_start))초), 상태 확인 시작"

# ---- 11. 상태 확인 ----
if wait_healthy "$new_tag"; then
  printf '%s\n' "$new_tag" >"$STATE_DIR/deployed_sha"
  rm -f "$STATE_DIR/failed_sha"
  log INFO "배포 성공: $new_tag (이전 $prev_tag, $((SECONDS - deploy_start))초)"
  notify up "TP 배포 성공: $new_tag"
  cleanup_tags "$new_tag" "$prev_tag"
  exit 0
fi

log ERROR "상태 확인 실패 (${HEALTH_TIMEOUT}초): $HEALTH_DETAIL"
record_failed "$new_full"
if rollback "$new_tag" "$prev_tag"; then
  notify down "TP 배포 실패: $new_tag 상태 확인 실패 → $prev_tag 롤백 성공"
else
  notify down "TP 배포 실패: $new_tag, 롤백도 실패 - 확인 필요"
fi
exit 0
