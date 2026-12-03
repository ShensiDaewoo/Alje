# 항적 앱 (로컬 시연)

부산 선용품 업체의 송장을 풀이 사 주고(선지급) 돈 낼 회사가 갚으면 닫는 흐름을, 로컬 Solana 검증기 위의 `hangjeok` 프로그램으로 돌린다.
모든 자료는 **합성**이다. 실제 배·회사·허가번호를 넣지 않는다.

```
app/
  shared/types.ts   서버–화면 계약
  lib/              프로그램 클라이언트: 명령 35개, PDA, 계정 해독, 오류 표(errors.rs 에서 생성), 지문, 거래 보내기
  server/           Node 22 + TypeScript(tsx). HTTP API, 검증기 관리, 체인 밖 저장소(node:sqlite), 파이썬 도구 호출
  web/              화면(React + Vite) — 화면 담당이 따로 만든다
  e2e/              (예정) Playwright
  .data/            (git 제외) 키, sqlite, 올린 파일, 원장, 구운 .so
```

## 필요한 것

- Node 22.5 이상(`node:sqlite`). 실행하면 `ExperimentalWarning: SQLite` 경고가 한 줄 나온다. 무시해도 된다.
- Solana CLI(`solana-test-validator`). `PATH`, `SOLANA_BIN`, `/root/solana-dl/solana-release/bin`, `~/.local/share/solana/install/active_release/bin` 순서로 찾는다.
- `cargo build-sbf`(Solana 플랫폼 도구). 프로그램 소스(`programs/hangjeok/src/*.rs`, `Cargo.toml`)가 `.data/sbf/hangjeok.so` 보다 새로우면 시작할 때 v3로 다시 굽는다(약 30초).
  - 굽기에 실패하면 남아 있는 `.data/sbf/hangjeok.so`, 그다음 `target/deploy/hangjeok.so` 를 쓰고 `/api/health` 의 `programStale` 을 `true` 로 둔다.
  - `HJ_SKIP_BUILD=1` 이면 굽지 않는다.
- python3. 은행 내역 대조(`tools/reconcile.py`)와 양식 7(`tools/form7.py`)을 `python3 -I -B` 로 부른다.

## 실행

```bash
cd app
npm install
npm run dev        # 검증기 + 프로그램 적재 + 초기화 + 합성 자료 + API(8787) + 화면(Vite 5173)
```

| 명령 | 하는 일 |
|---|---|
| `npm run dev` | 위와 같다. 화면 개발 서버 없이 API만 띄우려면 `HJ_NO_WEB=1` |
| `npm run build && npm start` | 화면을 굽고, 서버 하나(8787)가 API와 `web/dist` 를 같이 낸다 |
| `npm run reset` | 원장·sqlite·올린 파일을 지운다(키는 남긴다). 다음 `dev`/`start` 가 새로 시작한다 |
| `npm run seed` | 검증기를 띄워 초기화·합성 자료만 넣고 끈다 |
| `npm run validator` | 검증기만 띄워 둔다(Ctrl-C) |
| `npm test` | 오류 표 생성 → lib 단위 시험 → API 시험(실제 검증기, 시험 포트) |
| `npm run test:lib` · `npm run test:api` | 따로 돌린다 |
| `npm run typecheck` | lib·server 형 검사 |
| `npm run gen` | `programs/hangjeok/src/errors.rs` 에서 `lib/src/errors.generated.ts` 를 다시 만든다(dev·start·test 가 먼저 부른다) |

처음 뜰 때 합성 자료 넣기에 30초~1분 걸린다(지연 상환 한 건을 만들려고 만기+유예를 기다린다). 그동안 GET은 되고 POST는 `503 Seeding` 이다. `/api/health` 의 `seeding` 에 지금 단계가 나온다.

원장의 프로그램이 지금 `.so` 와 다르면(소스가 바뀌어 다시 구웠으면) 원장을 새로 시작하고 체인 밖 기록도 지운다. 그대로 쓰려면 `HJ_KEEP_LEDGER=1`.

### 환경 변수

| 변수 | 기본 | 뜻 |
|---|---|---|
| `HJ_PROFILE` | `dev` | 포트 묶음: `dev` · `test` · `e2e` |
| `HJ_RPC` | (없음) | 이미 떠 있는 검증기에 붙는다. 검증기를 띄우거나 원장을 지우지 않는다. 프로그램은 그 검증기에 같은 ID로 올라가 있어야 한다 |
| `HJ_RPC_PORT` | 묶음 값 | RPC 포트만 바꾼다 |
| `HJ_DATA_DIR` | `app/.data` | 키·sqlite·파일·원장 폴더 |
| `HJ_PORT` | 묶음 값 | HTTP 포트 |
| `HJ_SECONDS_PER_DAY` | `3` | 시연 배속(하루 = 몇 초). 초기화할 때만 쓰인다 |
| `HJ_SEED_HISTORY` | `1` | `0` 이면 과거 거래 없이 첫 거래 한 건만 넣는다(빠르다) |
| `HJ_SKIP_BUILD` · `HJ_KEEP_LEDGER` · `HJ_NO_WEB` | | 위 설명 |

### 포트

| 묶음 | RPC | faucet | gossip | dynamic | HTTP |
|---|---|---|---|---|---|
| dev | 8899 | 8990 | 8001 | 8002–8040 | 8787 |
| test | 18899 | 18990 | 18001 | 18002–18040 | 아무 빈 포트 |
| e2e | 28899 | 28990 | 28001 | 28002–28040 | 28787 |

검증기는 `127.0.0.1` 에만 묶는다. 다른 검증기가 같은 RPC 포트에 떠 있으면 띄우지 않고 멈춘다. 이 앱이 띄운 검증기는 pid 파일(`.data/validator.pid`)로 기억했다가 다음 시작이나 `reset` 때 정리한다.

## 시연 설정값과 이유

하루를 `HJ_SECONDS_PER_DAY` 초로 줄인다(기본 3초). 날짜로 정한 기간만 줄이고, 입항 기록과 맞춰 보는 기간은 실제 시간으로 둔다.

| 값 | 시연 | 이유 |
|---|---|---|
| 최소·최대 만기 | 7일 · 180일(배속) | 기획 값 그대로. 7일 만기가 21초라 연체 흐름을 바로 볼 수 있다 |
| 유예 · 입금 반영 기간 · 상각까지 | 5일 · 3일 · 90일(배속) | 프로그램 조건 `상각 > 유예 + 반영 기간` 을 지킨다 |
| 수수료 기간 | 60일(배속) | 기획 값 |
| 최대 정박 · 등록 가능 기간 | 14일 · 14일(실제 시간) | 입항 기록·납품 시각은 실제 시각이다. 줄이면 합성 입항(몇 시간 전)에 송장을 붙일 수 없다 |
| 제재 심사 유효 · 기항 세는 기간 · 기항 간격 | 30일 · 365일 · 6시간(실제 시간) | 같은 이유. 합성 입항 두 번이 하루 이상 떨어져 있다 |
| 한도: 한 배 · 한 업체 · 한 채무자 그룹 | 2% · 5% · 2% | 기획의 시범 운영 한도. 순자산 300만 달러에서 한 배 6만 달러 |
| 후순위 최소 | 15% | 기획 값. 풀은 선순위 240만 + 후순위 60만(20%) |
| 관문 2(돈 낼 회사 확인 필수) | 켬 | 서류 대조로 채무자가 확정되지 않은 송장은 사지 않는다 |
| 첫 거래 규칙 | 입금으로 닫힌 거래 1건 | 업체–채무자 쌍마다. 합성 자료가 쌍마다 첫 거래를 닫아 둔다 |
| 다시 오는 배 | 확정 기항 2회 | 합성 배 S-01~S-03 은 2회, S-04 는 1회(공개 기록 하나는 대조 대기) |
| 입항 확정 | 3자리 중 2, 자리 0 필수 | 자리 0 = 입항 기록 대조(운영자) |
| 수수료 등급 A·B·C·D | 0.8% · 1.2% · 1.8% · 사지 않음 | 기획 값 |
| 은행 수수료 허용폭 | $30 과 액면 0.5% 중 작은 쪽 | 해외 송금 수수료로 모자란 입금을 업체 몫으로 메운다 |

합성 자료(`HJ_SEED_HISTORY=1`)를 다 넣으면 등급이 갈린다: 관리회사 M 700점 A, 외국 법인 B 500점 B, 용선사 C 440점 C(지연 상환 한 건), 합성선 S-01 700점.

## 역할과 서명

화면은 `X-Role` 머리글로 역할을 고른다. 서버가 역할마다 시연 키(`.data/keys/*.json`, 0600)로 서명한다. 지갑 서명은 아직 없다.

| 역할 id | 이름 |
|---|---|
| `supplierA` · `supplierB` | 영도 선용품 A(합성) · 남항 선박용품 B(합성) |
| `att1` · `att2` | 심사 담당 1·2(매입 금융회사) |
| `admin` | 운영자(매입 금융회사, 합성). 검증 자리 0 |
| `investor` · `investor2` | 투자자(승인됨) · 투자자 2(승인 전) |
| `junior` | 후순위(공동 준비금) |
| `public` | 누구나(이름 없는 키. `pubkey` 는 `null` 로 보인다) |

프로그램 계정 규칙 때문에 몇 군데는 서명 키가 역할과 다르다.
- **선지급**: 프로그램이 송장 주인(업체)의 서명을 요구한다. 운영자가 누르면 서버가 그 업체 키로 서명한다.
- **입항 확인·제재 심사(운영자)**: 검증 자리 0 키(`att0`)로 서명한다.
- **업체 유보금 돌려주기(운영자)**: 업체 키로 서명한다.
- **상환**: 프로그램은 운영자 계좌에서 금고로 넣는다. 서버가 은행 입금을 흉내 내어 같은 거래 안에서 운영자 계좌에 그 금액을 먼저 발행한다.
- **선장 서명**: 합성 선장 키를 자리 0·1이 등록하고 그 키로 서명한다.
- 심사 담당·회원·멈춤 같은 명령은 고른 역할의 키로 서명한다. 그래서 권한이 없으면 프로그램이 거절하고(`NotAttestor`, `Unauthorized`) 그 이유가 그대로 나온다.

## 형식

- **오류**: `{ ok:false, error:{ code, number?, message, hint?, logs? } }`. `message`·`hint` 는 한국어다. 프로그램 오류는 `errors.rs` 의 한국어 문장을 그대로 쓴다. 상태 코드는 400·403·404·409·413·422(프로그램이 거절)·503(검증기 없음, 준비 중)이다.
- **파일 올리기**: JSON 안에 `dataUrl`(base64)과 `sha256`(파일 바이트의 SHA-256 16진수)을 넣는다. 서버가 해시를 다시 계산해 맞는지 본다. 한 파일 15MB, 요청 25MB까지.
  - `POST /api/permits` 의 `maskedImage: { dataUrl, sha256, width, height, bytes }` 는 가린 사진이다. `maskConfirmed: true` 가 없으면 `MaskNotConfirmed`.
  - `POST /api/notes/:fp/files` 의 `{ kind: 'po'|'invoice'|'receipt', name, sha256, dataUrl? }`. 인수증만 체인에 해시를 남긴다(`attach_receipt`).
- **은행 내역 CSV**: 머리글 `paid_on,remitter,amount,memo,ref`(한글 `입금일,송금인,금액,적요,참조` 도 된다). 금액은 달러이고 쉼표가 있어도 된다. 날짜만 있으면 그날 끝(한국 시각)으로 보고, 선지급 전이나 지금보다 뒤면 그 안으로 당기고 `paidOnAdjusted` 를 붙인다. `ref` 가 같은 줄(없으면 날짜·송금인·금액·적요가 같은 줄)은 두 번 반영하지 않는다.
- **양식 7**: `GET /api/reports/form7.csv?supplier=<역할 id 또는 공개 키>`(BOM, CRLF). `&format=json` · `&format=md` 도 된다. 허가번호 전체는 그 업체와 운영자에게만 보인다. 시연 환율 1 USD = 1,400 KRW(합성).
- **이벤트**: `GET /api/events`(SSE). 거래가 들어가면 `data: {"type":"note"|"pool"|"vessel"|"tx","fp":...}` 를 보낸다.

## 시험

`npm test` 는 lib 단위 시험(명령 계정 목록을 `lib.rs` 와, 오류 표를 `errors.rs` 와 맞춰 본다)과 API 시험을 돈다. API 시험은 시험 포트(18899)에 검증기를 띄우고 `.data/test-api` 를 쓰며 끝나면 검증기를 끈다.
- 흐름: 허가서 → 송장 줄 → 인수증 → 심사 담당 두 사람 대조 → 운영자 선지급 → 은행 CSV 대조·반영 → 닫힘(풀 현금 증가, 배·채무자 점수 540).
- 거절: 대조 전 선지급(`NoEvidence`), 같은 줄 두 번(`AlreadyInUse`), 반영 기간 전 남의 연체 표시(첫 호출은 연체 원금에만 넣고 상태는 `advanced`·`impaired`, 다시 부르면 `PostingLagNotOver`), 승인 전 투자자의 예치(`AccountFrozen`).
