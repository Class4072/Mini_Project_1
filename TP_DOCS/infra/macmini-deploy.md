# 맥미니 개발 서버 배포

TP의 4개 서비스(FE·BE·AI·배치)를 맥미니에서 도커로 실행하는 방법입니다.
공개 주소: https://tp.ricebug.dev (연결 방법은 [cloudflare-tunnel.md](./cloudflare-tunnel.md))

## 구성

```
인터넷 ─ Cloudflare ─ 터널(cloudflared) ─ 127.0.0.1:80  fe (nginx)
                                                         └ /api → be:8080 ─ ai:8000
                                                                    └ redis (compose 내부 전용)
맥미니 호스트: PostgreSQL(pgvector 컨테이너, 5432) · Ollama(11434)
  → 컨테이너에서는 host.docker.internal 로 접근
batch: 상주 스케줄러, 매일 04:00 TourAPI 수집 (aidb), 3시간마다 날씨 예보 (tour_db)
```

| 서비스 | 이미지 | 호스트 포트 | 비고 |
| :--- | :--- | :--- | :--- |
| fe | `tp-fe` | `127.0.0.1:80` | node 빌드 → nginx. `/api` 를 be 로 프록시 |
| be | `tp-be` | `127.0.0.1:8080` | Spring Boot. DB `tour_db`, Flyway(`tp_owner`) |
| ai | `tp-ai` | `127.0.0.1:8000` | FastAPI + CPU torch. DB `tour_db` (2026-11-29 `aidb` 에서 변경, 이슈 #13) |
| batch | `tp-batch` | 없음 | `python -m app.cli schedule`. 장소 수집은 `aidb`, 날씨 예보(BT-010)는 `tour_db` (`tp_batch`) |
| redis | `redis:7-alpine` | 없음 | BE 캐시용, 디스크 저장 안 함 |

포트는 모두 `127.0.0.1` 에만 열려 있어 LAN·외부에서 직접 접속할 수 없습니다. 외부 접속은 터널로만 합니다.

## 사전 준비 (처음 한 번)

1. Docker: 맥미니는 colima 사용. **`brew install docker-buildx` 필요** (없으면 Dockerfile 의 `RUN --mount` 에서 빌드 실패)
2. 저장소: 내장 디스크(APFS)에 clone. 외장 SSD(ExFAT)는 `._*` 파일이 생겨 git·Gradle 이 깨지므로 쓰지 않음
3. `.env` 4개 준비 (값은 저장소에 올리지 않음)

| 파일 | 필요한 키 |
| :--- | :--- |
| 루트 `.env` | `AI_DATABASE_URL`(필수, `tour_db` 접속 URL), `VITE_KAKAO_MAP_API_KEY`, `FE_PORT`·`BE_PORT`·`AI_PORT`, `TAG` |
| `TP_BE/.env` | `DB_USER`·`DB_PASSWORD`(tp_backend), `FLYWAY_USER`·`FLYWAY_PASSWORD`(tp_owner), `FLYWAY_ENABLED`, `CACHE_TYPE`, `AI_SERVICE_TIMEOUT_SECONDS`, `SHARE_BASE_URL`, `KAKAO_MOBILITY_REST_API_KEY`(선택), `JWT_SECRET`(필수, 32바이트 이상 랜덤 값), `AUTH_COOKIE_SECURE`(`true`), `AUTH_FRONTEND_CALLBACK_URL`(`https://tp.ricebug.dev/auth/callback`), OAuth 키(`KAKAO_*`·`NAVER_*`·`GOOGLE_*`, 선택) |
| `TP_AI/.env` | `.env.example` 그대로 (DB 주소는 루트 `AI_DATABASE_URL` 이 덮어씀) |
| `TP_BATCH/.env` | `DB_NAME`·`DB_USER`·`DB_PASSWORD`(aidb), `TOUR_API_SERVICE_KEY`, `TOUR_DB_PASSWORD`(tp_batch, 날씨 예보용), `KMA_API_KEY`(선택, 비우면 `TOUR_API_SERVICE_KEY` 를 씀) |

- 컨테이너 안에서 `localhost` 는 컨테이너 자신입니다. 호스트 DB·Ollama 는 `host.docker.internal` 로 씁니다. compose 가 BE·배치의 DB 호스트와 Ollama 주소를 덮어씁니다.
- AI 는 DB 접속 정보가 URL 하나라 호스트만 바꿀 수 없어서 루트 `AI_DATABASE_URL` 로 따로 지정합니다. 비밀번호에 `@ : / # %` 가 있으면 URL 인코딩이 필요합니다.
- DB 계정 구성은 [DATABASE.md 6장](../database/DATABASE.md) 참고. 현재 AI 는 `tour_db`, 배치는 장소 수집에 `aidb`, 날씨 예보에 `tour_db` 를 씁니다 ([decisions/0004](../decisions/0004-임베딩-DB-현황.md)).
- 배치는 `TOUR_DB_PASSWORD` 와 기상청 키가 둘 다 있어야 날씨 작업을 등록합니다. 하나라도 없으면 로그에 `weather 미등록` 경고만 남기고, 날씨 실행 기록(`batch_job_log`)도 남지 않습니다. 기상청 키는 공공데이터포털에서 '기상청_단기예보 조회서비스' 활용신청이 돼 있어야 합니다.
- 카카오맵: Kakao Developers → 앱 설정 → 플랫폼 → Web 에 `https://tp.ricebug.dev` 가 등록돼 있어야 지도가 뜹니다.

## 배포

```bash
cd ~/Project/Mini_Project_1
./scripts/deploy-macmini.sh develop
```

스크립트가 하는 일: `TP_BE/.env` 확인 → `develop` 최신 받기 → 커밋 SHA 태그(`tp-*:<sha>`)로 이미지 빌드 → 같은 이미지에 `dev` 태그 → `docker compose up -d` 로 교체.
`TP_BE/.env` 확인(`scripts/lib/check-be-env.sh`): `SHARE_BASE_URL` 키가 없거나 비었거나, `http(s)://` 형식이 아니거나, `localhost`·`127.0.0.1` 을 가리키면 git·이미지·컨테이너를 바꾸지 않고 이유만 출력한 뒤 멈춥니다(값은 출력하지 않음). 빠지면 BE 가 오류 없이 localhost 공유 링크를 내보내기 때문입니다. 자동 배포도 같은 함수로 확인하고, 걸리면 `failed_sha` 에 적지 않고 건너뛰므로 `.env` 를 고치면 다음 실행에서 배포됩니다.
브랜치를 원격에 push 하기 전에는 그 브랜치로 실행할 수 없습니다 (`git fetch origin <브랜치>` 단계에서 실패).
특정 커밋까지만 배포하려면 `./scripts/deploy-macmini.sh develop <sha>` (그 커밋이 `origin/develop` 에 포함돼 있어야 하고, `git pull` 대신 `git merge --ff-only <sha>`).

## 상태 확인

```bash
docker compose ps                                   # 5개 Up, ai 는 healthy
docker compose logs --tail=50 be ai batch
curl -s localhost:8000/health                       # AI: ok, DB connected
curl -s -o /dev/null -w '%{http_code}\n' localhost/ # FE: 200
curl -s -o /dev/null -w '%{http_code}\n' "localhost/api/v1/map/places?regionCode=32"  # FE→BE 프록시: 200
docker compose run --rm batch python -m app.cli status
docker compose logs batch 2>&1 | grep '\[schedule\]'   # 배치: daily·weather 등록 여부
docker compose exec batch python -m app.cli weather   # 날씨 예보를 지금 한 번 받기 (안 하면 다음 3시간 정각)
```

## 롤백

이전 커밋 SHA 태그 이미지가 남아 있으면 그 태그로 다시 띄웁니다.

```bash
docker images | grep '^tp-'            # 남아 있는 태그 확인
TAG=<이전 sha> docker compose up -d     # 빌드 없이 해당 태그로 교체
```

## 자동 배포

`scripts/autodeploy-macmini.sh` 를 launchd 가 5분마다 실행합니다. `develop` 에 새 커밋이 올라오고 그 커밋의 CI(push)가 성공하면 위의 `deploy-macmini.sh` 를 그대로 호출해 배포하고, 상태 확인에 실패하면 이전 SHA 태그로 되돌립니다.

### 동작

1. 실행 중인 스크립트를 `$STATE_DIR/run.sh` 로 복사해서 다시 실행합니다 (배포 중 `git pull` 이 실행 중인 파일을 덮어써도 깨지지 않게).
2. `$STATE_DIR/lock` 으로 동시 실행을 막습니다. 60분보다 오래된 잠금은 지우고 로그를 남깁니다.
3. 사전 조건: colima 가 실행 중이고(꺼져 있어도 켜지 않음), 저장소가 `develop` 이고 커밋 안 된 변경이 없을 것. 안 맞으면 **아무것도 바꾸지 않고** 건너뜁니다.
4. `git fetch` 로 `origin/develop` SHA 를 받아 `$STATE_DIR/deployed_sha` 와 비교합니다. 이 파일이 없으면 지금 떠 있는 fe 컨테이너의 이미지 태그로 만듭니다.
5. 같으면 조용히 끝납니다 (하루 한 번 "살아 있음" 로그).
6. `$STATE_DIR/failed_sha` 와 같은 SHA 는 다시 시도하지 않습니다. 새 커밋이 오면 자연히 풀립니다.
7. `gh run list --workflow CI --event push` 로 그 커밋의 CI 를 확인합니다. 실행 전·진행 중이면 기다리고, 성공이 아니면 `failed_sha` 에 적고 알립니다.
8. 배포 금지 시간(03:50~05:00 KST, 04:00 배치 수집)이면 미룹니다.
   이어서 `TP_BE/.env` 확인(위 "배포")에 걸리면 `[ERROR] 배포 건너뜀: <짧은 sha> (<이유>) → TP_BE/.env 확인 필요` 를 남기고 건너뜁니다. 같은 커밋으로 반복될 때는 다시 남기지 않고 건너뛴 커밋이 바뀔 때마다 한 줄씩 남깁니다. `failed_sha` 에는 적지 않으므로 `.env` 를 고치면 다음 실행에서 바로 배포됩니다.
9. `deploy-macmini.sh develop <CI 확인한 sha>` 실행 (배포 후 HEAD 가 그 SHA 가 아니면 실패로 처리) → 상태 확인(아래) → 통과하면 `deployed_sha` 갱신, 알림, 오래된 `tp-*` SHA 태그 정리.
10. 실패하면 be·ai·fe 로그 마지막 200줄을 `$STATE_DIR/fail-<sha>-<시각>.log` 로 저장하고 `TAG=<이전 sha> docker compose up -d` 로 되돌린 뒤 다시 상태 확인, `failed_sha` 기록, 알림(롤백 성공 여부 포함). 빌드 단계에서 실패해 컨테이너가 바뀌지 않았으면 되돌리지 않습니다.

상태 확인(`HEALTH_TIMEOUT` 동안 `HEALTH_INTERVAL` 간격으로 재시도): compose 서비스 5개 running, ai healthy, fe·be·ai·batch 이미지 태그가 새 SHA, `curl localhost/` 200, `localhost/api/v1/map/places?regionCode=32` 200, `localhost:8000/health` 의 `status` 가 ok.

### 설정값

모두 환경변수로 바꿀 수 있습니다 (launchd 는 plist 의 `EnvironmentVariables`).

| 변수 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `REPO_DIR` | `~/Project/Mini_Project_1` | 배포용 저장소 (사람이 작업하지 않는 clone) |
| `BRANCH` | `develop` | 배포할 브랜치 |
| `STATE_DIR` | `~/.local/state/tp-autodeploy` | `deployed_sha`, `failed_sha`, 잠금, 실패 로그 |
| `LOG_FILE` | `~/Library/Logs/tp-autodeploy.log` | 실행 로그 (`2026-12-06T15:30:00+09:00 [INFO] …`) |
| `DRY_RUN` | `0` | `1` 이면 CI·금지 시간까지 확인하고 "배포할 SHA" 만 로그에 남김 |
| `KUMA_PUSH_URL` | (없음) | Uptime Kuma Push 주소. 비우면 알림 안 함. 토큰이 들어 있으므로 저장소에 올리지 않음. 지금은 배포 시작·성공·실패 때만 보냄 (아래 "남은 일") |
| `HEALTH_TIMEOUT` / `HEALTH_INTERVAL` | `180` / `20` | 상태 확인 시간·간격(초) |
| `KEEP_TAGS` | `5` | 남길 최근 SHA 태그 수 (현재·이전·`dev` 는 항상 남김) |
| `BLACKOUT_START` / `BLACKOUT_END` | `0350` / `0500` | 배포 금지 시간 (KST, HHMM) |

### 설치·해제

```bash
cd ~/Project/Mini_Project_1
sed -e "s#__HOME__#$HOME#g" -e "s#__REPO_DIR__#$HOME/Project/Mini_Project_1#g" \
  scripts/launchd/dev.ricebug.tp-autodeploy.plist > ~/Library/LaunchAgents/dev.ricebug.tp-autodeploy.plist
# 알림을 쓰려면 위 파일의 EnvironmentVariables 에 KUMA_PUSH_URL 추가
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.ricebug.tp-autodeploy.plist   # 등록 (바로 한 번 실행)
launchctl print gui/$(id -u)/dev.ricebug.tp-autodeploy | grep -E 'state|last exit'      # 상태
launchctl kickstart gui/$(id -u)/dev.ricebug.tp-autodeploy                              # 지금 한 번 더 실행

launchctl bootout gui/$(id -u)/dev.ricebug.tp-autodeploy                                # 해제
rm ~/Library/LaunchAgents/dev.ricebug.tp-autodeploy.plist
```

템플릿은 `DRY_RUN=1` 입니다. 로그에서 "(DRY_RUN) 배포할 SHA" 가 기대대로 나오는 걸 본 뒤 `0` 으로 바꾸고 bootout → bootstrap 으로 다시 등록합니다.

### 로그 위치

- 실행 로그: `~/Library/Logs/tp-autodeploy.log` (`deploy-macmini.sh` 빌드 출력도 여기에 이어서 남음) → `tail -f ~/Library/Logs/tp-autodeploy.log`
- 실패 시 컨테이너 로그: `~/.local/state/tp-autodeploy/fail-<sha>-<시각>.log`
- 같은 상황(CI 대기, 금지 시간, 사전 조건 불일치)은 내용이 바뀔 때 한 번만 남습니다.

### 수동 개입

- **잠시 멈추기:** `launchctl bootout …` 로 해제하거나, 배포용 저장소에서 브랜치를 바꾸거나 파일을 고치면 그동안은 건너뜁니다 (사전 조건).
- **수동 배포 후:** `deploy-macmini.sh` 로 직접 배포했다면 `echo <배포한 sha> > ~/.local/state/tp-autodeploy/deployed_sha` 로 맞춥니다 (안 맞추면 다음 실행에서 같은 커밋을 다시 배포할 수 있음).
- **실패한 커밋 다시 시도:** 원인을 고친 새 커밋을 올리면 자동으로 다시 시도합니다. 같은 커밋을 다시 시도하려면 `rm ~/.local/state/tp-autodeploy/failed_sha`.
- **잠금이 남아 있을 때:** 60분 지나면 자동으로 지워집니다. 바로 풀려면 실행 중이 아닌 걸 확인하고 `rmdir ~/.local/state/tp-autodeploy/lock`.

### 주의 (자동 배포)

- **롤백해도 DB 마이그레이션은 되돌아가지 않습니다.** 새 커밋의 Flyway 마이그레이션은 BE 가 뜰 때 이미 적용되므로, 이전 이미지가 바뀐 스키마에서 동작하는지는 보장되지 않습니다. 마이그레이션이 들어간 PR 은 이전 코드와 호환되게(컬럼 추가 위주) 만들고, 머지 후 로그를 확인합니다.
- 롤백은 **현재 checkout 된(새 커밋의) `docker-compose.yml`** 로 이전 이미지를 띄웁니다. compose 파일 자체가 크게 바뀐 커밋이면 수동으로 확인합니다.
- **CI 확인한 SHA 로만 배포합니다.** CI 를 확인한 SHA 를 `deploy-macmini.sh` 에 넘기므로, 그사이 `origin/develop` 에 새 커밋이 올라와도 그 커밋은 다음 실행에서 CI 를 확인한 뒤 배포됩니다.

### 남은 일

- **Uptime Kuma 알림:** Push 모니터는 주기 신호를 기대하므로, 켤 때는 매 실행 정상 시 `up`·배포 실패 시 `down` 을 보내도록 바꾸고 Kuma 간격을 10분 이상으로 잡습니다. 지금 구현은 배포 이벤트 때만 보내서 그대로 켜면 배포가 없는 동안 down 으로 보입니다.
- **로그 파일 정리:** `~/Library/Logs/tp-autodeploy.log` 에 배포마다 `deploy-macmini.sh` 의 build 출력이 쌓이므로, newsyslog 등으로 크기·보관 기간을 정해 정리합니다.

## 주의

- **재부팅:** colima 와 터널 모두 macOS 로그인 후에 뜹니다. 재부팅되면 로그인 전까지 사이트가 내려가 있습니다 (자동 로그인 여부는 미정).
- **배치 수집:** 매일 04:00 에 `aidb` 로 수집합니다. 다른 곳에서도 같은 키·DB 로 배치를 돌리면 호출 한도(개발계정 1,000건/일)와 데이터가 겹칩니다.
- **이미지 크기:** ai·batch 는 약 2GB (CPU 전용 torch 포함). 오래된 SHA 태그 이미지는 가끔 `docker image prune` 으로 정리합니다.
