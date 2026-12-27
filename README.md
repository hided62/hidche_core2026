# 삼국지 모의전투 HiDCHe core2026

`core2026`은 PHP 기준 구현 `../ref/sam`에서 출발해 0.1.0 이후 독립적으로
발전하는 TypeScript pnpm 모노레포입니다. 계승 영역은 Ref의 동작·상태·권한과
비교하고, 명시적인 신규 기능·밸런스·UX는 Core 계약으로 검증합니다.
작업 규칙과 분야별 지침의 시작점은 [AGENTS.md](AGENTS.md)입니다.

## 독자별 시작점

- 게임이 처음인 플레이어: [삼국지 모의전투 첫 안내](docs/user/index.md)
- 프로그래밍 기초만 아는 독자: [화면·서버·저장부터 배우기](docs/developer/first-steps.md)
- 개발 경험이 있는 독자: [요청·실행·운영의 구조 읽기](docs/developer/system-walkthrough.md)
- 전체 문서 탐색: [핸드북](docs/index.md), [게시판 용어 사전](docs/user/glossary.md)

## 저장소 구성

| 경로                           | 책임                                                           |
| ------------------------------ | -------------------------------------------------------------- |
| `app/gateway-frontend`         | 가입, 로그인, 로비, 계정, 관리자 UI                            |
| `app/gateway-api`              | 계정·세션, profile 정책, operation queue, PM2 orchestration    |
| `app/release-controller`       | Gateway 전체 릴리스와 controller CLI self-upgrade              |
| `app/game-frontend`            | profile별 게임 SPA와 ref 호환 화면                             |
| `app/game-api`                 | tRPC, SSE, 인증, 조회·입력 API, 비동기 worker                  |
| `app/game-engine`              | turn daemon, AI, 월간 lifecycle, in-memory world와 DB flush    |
| `packages/common`              | 공통 타입, 직렬화, 인증 token, 결정적 RNG                      |
| `packages/logic`               | 명령, constraint, 전투, trait·item·병종 action module          |
| `packages/infra`               | gateway/game Prisma schema, migration, PostgreSQL·Redis client |
| `packages/tools-scripts`       | resource schema 생성과 검증                                    |
| `resources`                    | scenario, map, unit set, turn-command profile                  |
| `tools/balance-lab`            | [밸런스 측정과 검증](tools/balance-lab/README.md)              |
| `tools/integration-tests`      | PostgreSQL·Redis 및 ref↔core 차등 검증                         |
| `tools/frontend-legacy-parity` | Chromium 기반 화면·상호작용 비교                               |
| `tools/legacy-db-migration`    | 레거시 장기보존 데이터 이관 CLI                                |
| `tools/docs`                   | 플레이어 커맨드 문서 생성                                      |

구조와 실행 흐름은 [아키텍처 개요](docs/architecture/overview.md), 파일별 변경
위치는 [개발자 핸드북](docs/developer/index.md)에서 확인해 주세요. ref entry
point와 core 구현의 대응 근거는 상위 작업공간의
`../docs/ref-core2026-mapping.md`에 있습니다.
패키지 의존 방향과 파일 배치 규칙은
[패키지와 파일 경계](docs/architecture/package-boundaries.md)에 고정되어 있으며
`pnpm check:architecture`로 검사합니다.

## 런타임 경계

Gateway는 계정과 profile 운영을 소유합니다. `gateway-api`가 gateway
PostgreSQL과 Redis session을 사용하며, game session token을 발급합니다.
관리 operation은 `GatewayProfile`과 `GatewayOperation`에 저장되고
orchestrator가 commit별 worktree와 PM2 process를 조정합니다.
Gateway 자체 릴리스는 Gateway 프로세스 밖의 `release-controller`가 별도
`GatewayReleaseOperation` queue를 처리합니다.

로그인한 일반 사용자는 Gateway 로비의 `오픈 건의 양식 작성`에서 대상 profile의
현재 활성 빌드에 포함된 시나리오와 초기화 옵션의 의미를 조회할 수 있습니다.
이 화면은 `/open-suggestion`에서 복사 가능한 제안 문구만 만들며 RESET, 예약,
오픈 또는 다른 서버 mutation을 호출하지 않습니다. 시나리오 catalog API도
클라이언트 Git ref를 받지 않고 profile에 저장된 `buildCommitSha`만 읽습니다.

Kakao 계정은 OAuth callback과 일반 비밀번호 로그인 모두에서 Kakao 고유 ID와
현재 인증 이메일을 다시 확인합니다. 로컬 고유 ID 연결이 없지만 영구 보존된
이메일 계정이 있으면 자동 로그인하지 않고 그 계정에 연결할지 묻습니다. 기존
계정 연결은 새 “나와의 채팅” 숫자 코드 인증까지 끝난 뒤에만 저장하며, 그 전에는
이전 연결과 비밀번호를 유지합니다. 일반 계정은 카카오가 인증한 동일 이메일로
관리자 승인 없이 복구하고, 기존 서비스 비밀번호로 확인하면 이메일이 달라도
새 카카오에 연결할 수 있습니다. 관리자 계정 교체에는 승인을 유지하며 다른 계정과의
연결·이메일 충돌은 자동 처리하지 않습니다. 새 교체부터 이전 Kakao ID는 원래 계정의
복구 이력으로 보존하여 같은 계정에만 다시 연결할 수 있습니다. 기존에 영구 폐기된
ID는 계속 차단합니다.
Kakao가 `already registered`를 반환했지만 보존 이메일 계정도 없으면 재가입
확인 뒤 신규 가입 form을 엽니다. 이미 로컬에 연결된 stable ID의 변경 이메일이
다른 계정에 있으면 기존처럼 충돌을 거부합니다.

Kakao 인증을 사용할 수 없는 운영·검증·복구 계정은 Gateway의 특수 접근 자격으로
게임 서버에 들어갈 수 있습니다. `superuser`, `admin`, `admin.*` role은 운영자
자격으로 모든 profile과 장수 생성에 자동 허용됩니다. 그 밖의 계정은 관리자
콘솔에서 `TESTER`, `RECOVERY`, `OTHER` grant를 profile 범위, 만료, 장수 생성
허용 여부와 사유를 지정해 부여합니다. `RECOVERY`는 최대 90일의 만료가 필수이며,
부여·해제는 감사 원장과 별도 DB 이력에 모두 남습니다. 계정 제재는 이 자격보다
먼저 검사됩니다. 기존 Kakao 연결 계정이 인증 수단을 잃은 경우에도 비밀번호
인증은 유지하면서 유효한 특수 자격 기간에는 Kakao 공급자 호출 없이 로그인할 수
있습니다.

각 game profile은 별도 PostgreSQL schema를 사용합니다. `game-api`는 인증된
요청을 검증하고 직접 처리할 mutation 또는 daemon 입력을
`InputEvent`에 기록합니다. `game-engine`은 DB lease와 fencing token을 확보한
단일 실행자로서 world를 메모리에 적재하고, 명령·월간 이벤트·로그·예약 턴과
input-event 결과를 transaction으로 반영합니다. Redis pub/sub과 SSE는 알림
경로이며 gameplay commit의 기준 저장소가 아닙니다.

자세한 흐름은 [런타임 아키텍처](docs/architecture/runtime.md)와
[요청·턴·저장 흐름](docs/developer/request-turn-persistence.md)을 확인해
주세요.

## 도구 체인

- Node.js `26.15.1` LTS, pnpm `12.31.0`, Turbo `2.11.17`
- TypeScript `6.0.3` compiler API와 TypeScript `7.1.2` native `tsc`
- Vue CLI 전용 `typescript-native-bridge` (`6.0.3-tsgo.7.1.2.bridge.2`)
- tsdown `0.23.12`, Vite `8.4.6`, 선언 생성과 Oxlint용 tsrs `7.1.0`
- Fastify, tRPC, zod
- Vue 3, Pinia, Vue Router, Vite
- PostgreSQL, Prisma, Redis
- Vitest, Playwright/Chromium
- VitePress

Node.js는 `.nvmrc`에서 26.15.1로 고정합니다. 의존성 설치와 검증에는
`package.json`과 `pnpm-lock.yaml`을 함께 사용해 주세요. 모든 workspace package는
내부 전용(`private`)이므로 manifest의 `0.0.0`은 배포 버전이 아닙니다. 배포 source는
full Git commit으로 고정하고, 실험 릴리스 같은 milestone은 annotated Git tag로
식별합니다. 선언 파일 생성·Vue 검사 범위와 캐시 계약은 [빌드 도구](docs/build-performance.md)를
확인해 주세요. Profile frontend는 같은 commit의 정적 버전 문서를 고정 URL과 ETag로
주기적으로 재검증하고, 현재 열린 bundle과 달라졌을 때만 강제 reload 없이 공용
toast로 한 번 안내합니다.

## 개발 환경

[Node 26](https://nodejs.org/en/blog/release/v26.15.1)은 Corepack을 번들하지 않습니다.
새 환경에서는 `fnm install`과 `fnm use` 후
`npm install --global corepack@0.37.0 && corepack enable pnpm`을 한 번 실행합니다.
첫 설치에는 `pnpm install --frozen-lockfile`로 store를 채워 주세요.

```sh
fnm use
pnpm test:bootstrap
cp .env.example .env
CI=1 pnpm typecheck
```

현재 호스트의 `fnm use`는 `.nvmrc`의 Node 26을 적용합니다. nvm을 사용하는 다른
환경에서는 같은 위치에서 `nvm use`를 사용합니다.

`test:bootstrap`은 새 worktree에서 offline frozen install, game/Gateway Prisma
client 생성과 내부 package build를 순서대로 수행합니다. 이미 install이 끝난
worktree에서 schema 또는 내부 package가 바뀌었으면 `pnpm test:prepare`만 다시
실행합니다. Playwright를 직접 실행하기 전의 표준 절차와 오류별 복구 방법은
[테스트 정책](docs/testing-policy.md#새-worktree-준비)에 있습니다.

`.env`는 Git에서 제외됩니다. 비밀값은 명령행, 로그, screenshot, report,
`VITE_*` 변수에 넣지 말아 주세요. 상위 작업공간에서는
`../docker_compose_files/development/README.md`의 PostgreSQL·Redis stack을
worktree별로 준비할 수 있습니다.

Gateway 사용자 아이콘은 이미지 서비스의 Git checkout이 아니라 별도 bind
저장소로 직접 업로드합니다. `gateway-api`에는 이미지 서비스와 같은
`image_upload_core2026_secret`을 `/run/secrets/image_upload_core2026_secret`로
mount하고 다음 서버 전용 변수를 설정합니다.

```text
GATEWAY_IMAGE_UPLOAD_URL=https://sam-image.hided.net
GATEWAY_IMAGE_UPLOAD_SECRET_FILE=/run/secrets/image_upload_core2026_secret
GATEWAY_SHARED_ICON_PUBLIC_URL=https://sam-image.hided.net/icons
GATEWAY_USER_ICON_PUBLIC_URL=https://sam-image.hided.net/icons
GAME_IMAGE_UPLOAD_URL=https://sam-image.hided.net
GAME_IMAGE_UPLOAD_SECRET_FILE=/run/secrets/image_upload_core2026_secret
GAME_CONTENT_IMAGE_PUBLIC_URL=https://sam-image.hided.net/uploads/core2026
IMAGE_SYNC_URL=https://sam-image.hided.net
IMAGE_SYNC_SECRET_FILE=/run/secrets/image_sync_core2026_secret
VITE_IMAGE_PUBLIC_URL=https://sam-image.hided.net
VITE_GATEWAY_USER_ICON_BASE_URL=https://sam-image.hided.net/icons
```

Gateway가 인증과 50KB·크기·형식을 확인한 뒤 60초짜리 HMAC 요청으로 서버 간
PUT을 수행합니다. game-api의 국방·외교·정찰 편집기 첨부 이미지도 같은 계약을
사용하되 `/uploads/core2026/` bind 경로에 저장합니다. 공유 비밀값은 `VITE_*`,
브라우저 응답 또는 Cloudflare로 전달하지 않습니다.

두 frontend는 별도 설정이 없으면 `https://sam-image.hided.net`을 공개 이미지
origin으로 사용합니다. 게임 자산은 `/game`, 공용 장수 아이콘은 `/icons`,
Core2026 사용자 아이콘은 서버가 발급한 `users/core2026/<파일>`을 `/icons`
base 아래에 붙여 읽습니다. 로컬
이미지 fixture가 필요한 비교 환경만 `VITE_IMAGE_PUBLIC_URL=/image`와 기존
`VITE_GAME_ASSET_URL`을 명시적으로 덮어씁니다. 모든 `VITE_*` 값은 공개값이며,
업로드 HMAC secret은 반드시 위의 server-side secret 파일로만 주입합니다.

Gitea webhook을 놓친 경우에는 별도의 `image_sync_core2026_secret`을 mount한
서버 컨테이너에서 `pnpm sync:image`를 실행합니다. 특정 이미지 저장소 commit을
확인하면서 동기화하려면 `pnpm sync:image -- --commit <full-commit-sha>`를
사용합니다. 이 호출은 현재 활성 branch의 fast-forward만 요청하며 branch를
변경할 권한은 없습니다. 업로드 secret과 sync secret은 서로 바꾸어 쓰지 않습니다.

```sh
cd ../docker_compose_files/development
./scripts/prepare-instance.sh main 15433 16379 ../../core2026
./scripts/compose.sh main up -d --wait
```

통합 테스트는 schema를 truncate하거나 Redis key를 정리할 수 있습니다. 다른
worktree나 개발 데이터와 같은 instance를 공유하지 말아 주세요.

## 검증 명령

```sh
pnpm lint
CI=1 pnpm typecheck
pnpm test
pnpm build
pnpm test:integration
```

`pnpm lint`는 `app`·`packages`·`tools`·`docs`와 root 설정 파일을 검사합니다.
ESLint의 일반 TypeScript/Vue 검사, Oxlint의 type-aware TypeScript Promise 검사,
ESLint의 type-aware Vue Promise 검사를 메모리 경계에 맞게 나누어 실행합니다. cache를 제외한 전체 검증은 `pnpm lint:uncached`, package 하나만
검사할 때는 기존처럼 `pnpm --filter <package-name> lint`를 사용합니다.

루트 `test`와 `build`는 Codex와 일반 개발 검증에서 성공 로그를 줄이는 간단 출력이
기본입니다. 테스트별 진행과 전체 Turbo task 로그가 필요한 실패 진단에는
`pnpm test-verbose`, `pnpm build-verbose`를 사용합니다. Gateway 서버 빌드 워커는
관리자 operation 화면에 진행 상황을 제공하기 위해 별도의 streaming 상세 출력
정책을 계속 사용합니다.

PostgreSQL·Redis 조건부 suite는 [준비 절차](docs/integration-tests.md#준비)를 마친 뒤 실행합니다.

```sh
OPEN_REQUEST_BROWSER=1 pnpm test:integration:conditional
```

ref 명령 계약과 실제 화면은 다음 명령으로 비교합니다.

```sh
pnpm check:legacy:general
pnpm check:legacy:nation
pnpm typecheck:e2e:frontend-legacy
pnpm test:e2e:frontend-legacy
pnpm test:e2e:main-front-status-live
pnpm test:e2e:main-records-live
```

각 명령의 fixture, 서비스, 인증 요구사항은
[테스트 정책](docs/testing-policy.md),
[통합 테스트](docs/integration-tests.md),
[프론트엔드 호환 검증](docs/frontend-legacy-parity.md)에 있습니다. skip된
테스트와 mock 검증은 실제 외부 서비스 검증으로 간주하지 않습니다.

## 문서

```sh
pnpm docs:generate
pnpm docs:test
pnpm docs:typecheck
pnpm docs:dev
pnpm docs:build
pnpm docs:preview
pnpm docs:build:player
```

`docs:build`는 개발·운영 자료까지 포함한 전체판입니다. 공개 `/docs/`에는
`docs:build:player`가 만든 `app/gateway-frontend/.player-docs/dist`만 사용합니다.
[공개 목차](app/gateway-api/src/orchestrator/playerGuidePages.ts)에 등록한
`docs/user/` 문서와 로컬 검색을 함께 빌드합니다. [예턴 연습](docs/user/TurnQueueDemo.vue)처럼
Vue 예시를 추가할 때는 `tools/docs/player-config.mjs`의 alias에도 명시하고
게임 인증이나 실제 API 호출 없이 동작하게 만듭니다. 게시·복구는
[Gateway 릴리스](docs/release-operations.md#플레이어-가이드-게시)에서 합니다.

두 빌드는 `docs:collect`로 [시나리오·도감 생성기](tools/docs/guide/generate.ts)를
먼저 실행합니다. 게임의 시나리오 합성·지도·병종 로더, 특기·성격·장비 등록부와
명령 프로필에서 공개할 필드만 `docs/user/.generated/`에 만듭니다. 이 디렉터리는
커밋하지 않습니다. DB, 게임 서버 또는 사전에 빌드한 서버 패키지가 필요하지 않습니다.

- 기준은 공백지 소형입니다. 새 시나리오에는 [소개](tools/docs/guide/scenario-notes.ts)를,
  새 명령에는 [용도와 주의점](tools/docs/guide/command-notes.ts)을 추가합니다.
  메뉴·입력 여부·소요 턴과 적용 시나리오는 원본에서 읽습니다.
- `pnpm docs:generate`는 편집자용 등록부를 포함한 `docs/user/command-catalog.generated.md`도
  갱신합니다. 이 파일은 직접 고치지 말고 명령 변경과 같이 커밋합니다. 개발 중 원본 게임
  자료가 바뀌면 다시 생성합니다.
- `pnpm docs:test`는 구성 누락, 공개 문구, 명령과 선택지, 모든 지도의 거리 등을 검사합니다.
  `pnpm docs:typecheck`는 생성기와 Vue 연습을 검사합니다.
- 공개 빌드는 도감의 모든 개별 링크가 HTML과 로컬 검색에 있는지 검사합니다. `/docs/`에
  빌드 결과를 제공하는 환경에서 `node tools/docs/verify-player.mjs <origin>`으로 Chromium
  검색·비교·연습·모바일 검증을 실행합니다. 사이트 루트에 전체 핸드북을 제공하는
  `docs:preview`와 경로가 다릅니다.

페이지 집합이 바뀌면 새 목록을 인식하는 release-controller를 먼저 준비합니다.
[게시와 이전 판 복구](docs/release-operations.md#플레이어-가이드-게시) 절차를 따르세요.

문서의 시작점은 다음과 같습니다.

- [core2026 핸드북](docs/index.md)
- [개발자 핸드북](docs/developer/index.md)
- [플레이어 가이드](docs/user/index.md)
- [아키텍처 개요](docs/architecture/overview.md)
- [런타임 아키텍처](docs/architecture/runtime.md)
- [릴리스 운영 매뉴얼](docs/release-operations.md)
- [Gateway와 게임 공통 메뉴 설정](docs/runtime-navigation.md)
- [차등 검증](docs/architecture/turn-state-differential-testing.md)
- [Caddy prefix 계약](docs/e2e-caddy-routing.md)
- [레거시 DB 이관](docs/legacy-db-migration.md)

## DB와 배포

Gateway schema는 `packages/infra/prisma/gateway.prisma`, game schema는
`packages/infra/prisma/game.prisma`가 정의합니다. migration은 각각
`gateway-migrations/`와 `migrations/`에 있습니다.

```sh
pnpm --filter @sammo-ts/infra prisma:migrate:status:game
pnpm --filter @sammo-ts/infra prisma:migrate:deploy:game
pnpm --filter @sammo-ts/infra prisma:migrate:deploy:gateway
pnpm migrate:legacy -- --help
```

Game과 gateway가 같은 database/schema를 쓰므로 deploy 순서는
`game → gateway`입니다. 양쪽 migration directory 이름은 공유
`_prisma_migrations`에서 충돌하지 않도록 전역적으로 고유해야 합니다.

활성 prefix는 배포 환경별로 다릅니다. 로컬 E2E의 `/gateway/`, `/che/`,
`/hwe/`를 운영 전체의 목록으로 해석하지 않습니다. 대상 host·stack은
[환경 라우팅](../docs/docker-environment-routing.md), 앱의 listener·frontend·
tRPC·SSE·direct-navigation 설정은 [Caddy 계약](docs/e2e-caddy-routing.md)을
따릅니다. 이미지 제공은 외부 서비스의 소유 경계입니다.

`build:server`는 profile resource를 `dist/<profile>`에 복사하는 도구입니다.
완전한 API·daemon·frontend 배포 bundle은 gateway orchestrator의
commit-worktree build 경로에서 구성합니다.

Gateway와 game frontend의 production build는 공개 코드의 디버깅과 장애 분석을
위해 source map을 함께 생성합니다. 일반적인 bundle 크기 또는 build 시간 최적화는
source map 제거 사유가 아니며, 별도의 보안 요구와 검토가 있을 때만 이 계약을
변경합니다.

각 서버의 `버전 업데이트`는 profile의 game migration만 적용하고 현재
게임 DB를 seed하지 않습니다. 별도 `시나리오 초기화`는 Git 업데이트 없이
현재 게시 commit을 기본으로 사용하며, 필요할 때만 새 버전 배포와 결합합니다.
상태 설정·버전 업데이트·시나리오 초기화·게임 취소는 서버별 상단 탭으로 이동하며,
버전/초기화 화면은 URL에 고정된 profile을 다시 선택하거나 전체 profile 상태를
기다리지 않습니다.
초기화는 현재 시즌 테이블을 새 시나리오로 교체하지만 `hall`, `ng_games`, 연감, 과거 장수·국가와 상속 자료는
보존합니다. Gateway API·frontend·orchestrator는 외부 release-controller가
함께 전환합니다. 설치와 CLI self-upgrade 절차는
[`app/release-controller/README.md`](app/release-controller/README.md)를 확인해
주세요. 관리자 화면의 메뉴와 책임 분리는
[`docs/admin-console.md`](docs/admin-console.md)에 정리되어 있습니다.
