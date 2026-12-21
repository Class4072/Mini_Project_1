#!/usr/bin/env bash
# 배포 전 TP_BE/.env 확인 (deploy-macmini.sh, autodeploy-macmini.sh 가 source 해서 씀).
# SHARE_BASE_URL 이 빠지면 BE 가 오류 없이 localhost 공유 링크를 내보내므로, 컨테이너를 올리기 전에 막는다.
# 값은 출력하지 않는다 (키 유무·형식만 본다). macOS 기본 /bin/bash(3.2)에서도 돌아가야 한다.

# check_share_base_url <env 파일> → 0 이면 통과. 실패하면 CHECK_BE_ENV_REASON 에 이유를 남기고 1.
check_share_base_url() {
  local env_file="$1" line="" value host
  CHECK_BE_ENV_REASON=""
  if [[ ! -f "$env_file" ]]; then
    CHECK_BE_ENV_REASON="$env_file 이 없음"
    return 1
  fi
  # 같은 키가 여러 번 있으면 마지막 줄이 쓰인다 (compose env_file 과 같음)
  line="$(grep -E '^[[:space:]]*(export[[:space:]]+)?SHARE_BASE_URL[[:space:]]*=' "$env_file" | tail -n 1 || true)"
  if [[ -z "$line" ]]; then
    CHECK_BE_ENV_REASON="$env_file 에 SHARE_BASE_URL 키가 없음"
    return 1
  fi
  value="${line#*=}"
  value="${value#"${value%%[![:space:]]*}"}"   # 앞 공백 제거
  case "$value" in
    \"*) value="${value#\"}"; value="${value%%\"*}" ;;
    \'*) value="${value#\'}"; value="${value%%\'*}" ;;
    *) value="${value%%[[:space:]]#*}" ;;        # 따옴표 없으면 ' #' 뒤는 주석
  esac
  value="${value%"${value##*[![:space:]]}"}"   # 뒤 공백 제거
  if [[ -z "$value" ]]; then
    CHECK_BE_ENV_REASON="$env_file 의 SHARE_BASE_URL 이 비어 있음"
    return 1
  fi
  if [[ ! "$value" =~ ^https?://[^/?#]+ ]]; then
    CHECK_BE_ENV_REASON="$env_file 의 SHARE_BASE_URL 이 http(s):// 주소 형식이 아님"
    return 1
  fi
  host="${value#*://}"
  host="${host%%[/?#]*}"
  host="${host##*@}"
  case "$host" in
    \[*) host="${host%%]*}]" ;;                  # [::1]:8080 → [::1]
    *) host="${host%%:*}" ;;
  esac
  host="$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]')"
  case "$host" in
    localhost | *.localhost | 127.* | 0.0.0.0 | '[::1]' | '')
      CHECK_BE_ENV_REASON="$env_file 의 SHARE_BASE_URL 이 localhost·127.0.0.1 을 가리킴 (운영 공개 주소여야 함)"
      return 1
      ;;
  esac
  return 0
}
