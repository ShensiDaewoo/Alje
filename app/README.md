# 항적 앱 (로컬 시연)

부산 선용품 업체의 송장을 풀이 사 주고(선지급) 돈 낼 회사가 갚으면 닫는 흐름을, 로컬 Solana 검증기 위의 `hangjeok` 프로그램으로 돌린다.
모든 자료는 **합성**이다. 실제 배·회사·허가번호를 넣지 않는다.

```
app/
  shared/types.ts   서버–화면 계약
  lib/              프로그램 클라이언트: 명령 35개, PDA, 계정 해독, 오류 표(errors.rs 에서 생성), 지문, 거래 보내기
  server/           Node 22 + TypeScript(tsx). HTTP API, 검증기 관리, 체인 밖 저장소(node:sqlite), 파이썬 도구 호출
  web/              화면(React + Vite). VITE_API=http(서버) · mock(브라우저 안 모의)
  e2e/              화면 시험(Playwright 라이브러리 + node:test). `npm run e2e`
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
| `npm run dev` | 위와 같다. 화면은 http://localhost:5173 (Vite 가 `/api` 를 8787 로 넘긴다). 화면 개발 서버 없이 API만 띄우려면 `HJ_NO_WEB=1` |
| `npm run build && npm start` | 화면을 굽고, 서버 하나(8787)가 API와 `web/dist` 를 같이 낸다. http://localhost:8787 |
| `npm run e2e` | 새 원장으로 e2e 포트(RPC 28899, HTTP 28787)에 검증기와 서버를 띄우고 화면 시험을 돌린 뒤 모두 끈다. 아래 「e2e」 |
| `npm -w web run dev:mock` | 서버 없이 브라우저 안 모의로 화면만 띄운다(체인에 아무것도 보내지 않는다) |
| `npm -w web run build:mock && npm -w web run smoke` | 모의 빌드(`web/dist-mock`)를 Playwright 로 끝까지 눌러 본다 |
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
| `admin` | 매입 금융회사(관리자 키, 합성). 검증 자리가 아니다 |
| `att0` | 운영자(검증 자리 0, 입항 기록 대조, 합성). 관리자 키와 다른 키 |
| `investor` · `investor2` | 투자자(승인됨) · 투자자 2(승인 전) |
| `junior` | 후순위(공동 준비금) |
| `public` | 누구나(이름 없는 키. `pubkey` 는 `null` 로 보인다) |

프로그램 계정 규칙 때문에 몇 군데는 서명 키가 역할과 다르다.
- **선지급**: 프로그램이 송장 주인(업체)의 서명을 요구한다. 매입 금융회사(관리자)가 누르면 서버가 그 업체 키로 서명한다.
- **입항 확인·제재 심사(운영자)**: 검증 자리 0 키(`att0`)로 서명한다. 관리자 키(`admin`)로는 보내지 않는다(403).
- **업체 유보금 돌려주기(매입 금융회사)**: 업체 키로 서명한다.
- **상환**: 프로그램은 관리자 계좌에서 금고로 넣는다. 서버가 은행 입금을 흉내 내어 같은 거래 안에서 관리자 계좌에 그 금액을 먼저 발행한다.
- **선장 서명**: 합성 선장 키를 자리 0·1이 등록하고 그 키로 서명한다.
- 심사 담당·회원·멈춤 같은 명령은 고른 역할의 키로 서명한다. 그래서 권한이 없으면 프로그램이 거절하고(`NotAttestor`, `Unauthorized`) 그 이유가 그대로 나온다.

## 화면

위 띠의 「역할」 상자로 역할을 바꾼다(브라우저 `localStorage` 의 `hj-role`). 화면은 서버가 준 `actions` 로 단추를 그리고, 막힌 단추에는 까닭을 적는다. 막힌 단추를 눌러 「그래도 보내서 거절 보기」를 고르면 실제로 거래를 보내 프로그램의 거절(한국어 문장과 오류 이름)을 보여 준다.

| 역할 | 첫 화면 | 하는 일 |
|---|---|---|
| 업체 A·B | `#/s` 대시보드 | 허가서 올리기(표 한 줄 붙여넣기 또는 서식 칸 → 사진 가리기 → 송장 줄과 「지금 사면」 미리보기 → 등록 → 양식 7 한 행 미리보기), 인수증 붙이기, 수금 신고, 보완 요청 회신, 양식 7 초안(`#/s/report`), 내 장부 맞춰 보기·배 제재 명단 확인(`#/s/ledger`), 시연 측정 칸 |
| 심사 담당 1·2 | `#/a` 서명 대기열 | 대조 화면(가린 사본 ↔ 적은 값, 허가 지문 다시 맞추기, 일곱 질문과 ⑦·외부 양도 점검표, 보완 요청), 대조·입금 확인·분쟁 서명 |
| 운영자(`att0`) | `#/a/vessels` 입항 확인 | 공개 입항 기록과 맞춘 입항 서명(검증 자리 0), 배 심사 |
| 매입 금융회사(`admin`) | `#/o` 선지급 | 선지급(매입 보류·보완 대기인 줄은 화면이 막는다), 은행 내역 CSV 후보 찾기 → 줄마다 확인해 반영, 채권 관리, 회원·투자자 승인, 설정·멈춤, 시연 측정 모음(`#/o/measure`) |
| 투자자 · 투자자 2 · 후순위 | `#/i` 풀 | 풀 현황, 손실이 메워지는 순서, 예치·환매(투자자 2는 승인 전이라 예치가 거절된다) |
| 공개 | `#/p` 개요 | 배·채무자 이력과 등급, 채권 항적. 만기와 유예가 지난 선지급 채권의 연체 표시 |

- 화면은 거래가 들어가면 서버 알림(SSE `/api/events`)을 받아 다시 읽는다. 다른 창의 서명이 새로 고치지 않아도 보인다.
- 채권 화면은 시각으로 열리는 단추(만기·유예·입금 반영 기간)가 있으면 시연 반나절(1.5초)마다 다시 읽는다.
- 체인 시각은 브라우저 시간대로 보인다(한국 시각에서 보면 한국 시각). 시연 기간(만기 등)은 「60일(시연 3분)」처럼 함께 적고, 입항·제재 심사처럼 실제 시간으로 재는 값은 「(실제 시간)」을 붙인다.
- 표시: 합성 = 합성 자료, 시연 = 시연용 장치, 설계 = 아직 만들지 않은 칸, 체인 = 체인 위 값, 체인 밖 = 앱 서버 저장소.

### 진짜인 것과 시연인 것

| 진짜(로컬 검증기의 `hangjeok` 프로그램) | 시연 |
|---|---|
| 등록·대조 서명·선지급·상환·연체·분쟁·예치·환매가 모두 거래로 들어가고, 거절도 프로그램이 한다 | 서명: 서버가 역할마다 시험 키로 대신 서명한다. 지갑 서명은 없다. `X-Role` 은 인증이 아니다 |
| 점수·등급·선지급 비율·한도·풀 값은 체인 계정에서 읽는다 | 돈: 시험용 달러 토큰. 은행 입금은 관리자 계좌에 같은 금액을 발행해 흉내 낸다 |
| 오류 문장은 `errors.rs` 의 한국어 그대로다 | 허가 지문: 매입 금융회사의 등록부 비밀키 대신 서버가 만든다 |
| 가린 사진의 sha256 을 서버가 다시 계산한다. 인수증 해시는 체인에 남는다 | 자료: 배·회사·허가번호·사진 모두 합성. 환율 1 USD = 1,400 KRW(합성) |

### 화면 사진(http 모드)

`npm run e2e` 가 찍는다(`E2E_README_SHOTS=web/screens npm run e2e`, 배율 1, 1280×900 · 390×844).

| 파일 | 내용 |
|---|---|
| `web/screens/http-1-supplier-mask.png` | 업체: 허가서 사진의 주민번호·주소 칸을 끌어서 가림 |
| `web/screens/http-2-attestor-review.png` | 심사 담당 1: 가린 사본과 적은 값 대조 |
| `web/screens/http-3-operator-bank.png` | 매입 금융회사: 은행 내역 CSV 금액·참조 일치(확인 필요)와 못 찾은 줄 |
| `web/screens/http-4-note-wake.png` | 닫힌 채권의 항적(등록 → 인수증 → 대조 두 번 → 선지급 → 상환) |
| `web/screens/http-5-public-posting-lag.png` | 공개: 반영 기간 안 두 번째 연체 표시가 `PostingLagNotOver` 로 거절됨(상태는 선지급됨 · 손상) |
| `web/screens/http-6-mobile-quote.png` | 휴대폰 390px: 송장 줄의 「지금 사면」 서버 계산 |

`web/screens/1-…png` ~ `6-…png` 는 모의 모드에서 찍은 것이다.

## e2e

```bash
cd app
npm run e2e                 # 화면 굽기 → 새 원장(.data/e2e)으로 검증기+서버 → 합성 자료 기다림 → 시험 → 끄기
node e2e/run.mjs 02         # 이름에 02 가 든 시험만
node e2e/run.mjs --keep     # 시험 뒤에도 서버를 띄워 둔다(Ctrl-C 로 끈다)
```

- `@playwright/test` 없이 `playwright` 라이브러리와 `node:test` 로 돈다. 라이브러리는 `NODE_PATH` 나 `/opt/node-tools/node_modules` 에서 찾는다. 브라우저는 머리 없이 띄운다.
- 시험은 화면만 쓴다. 서버 API 는 준비를 기다릴 때(`/api/health`)만 부른다. 합성 자료는 `HJ_SEED_HISTORY=0`(첫 거래 하나만)이다.
- 결과: 단계별 시간 요약을 찍고 `.data/e2e-out/summary.txt` 에도 남긴다. 실패하면 화면 사진이 `.data/e2e-out/fail/`, 서버 기록이 `.data/e2e-out/server.log` 에 있다. 하나라도 실패하면 0이 아닌 값으로 끝난다.
- 세 파일: `01-happy`(허가서 → 닫힘, 양식 7 내려받기, 점수·유보금 변화), `02-rejections`(같은 줄 두 번, 대조 전 선지급, 승인 전 예치, 반영 기간 안 남의 연체 표시 두 번), `03-mobile`(390px 업체 마법사). 자세한 것은 `e2e/README.md`.
- 전체 1분 반쯤 걸린다. 그중 40초는 만기 10일(30초)과 유예 5일(15초)이 지나기를 기다리는 시간이다.

## 알려진 빈 곳

- 지갑 서명이 없다. 모든 거래는 서버의 역할별 시험 키로 서명한다.
- 공용 등록부(`programs/registry`)는 설계 시연이다. 검증기에 함께 올리지만(`app/.data/sbf/registry.so` 가 있을 때) 항적의 선지급과 이어져 있지 않다.
- 선장 서명 경로(`countersign`)는 관문 2에서 쓰지 않는다. 단추는 까닭과 함께 막혀 있다.
- 업체도 자기 채권의 「선지급 실행」 단추를 본다. 프로그램이 송장 주인의 서명으로 선지급을 받기 때문이다. 운영 규칙으로는 운영자가 누른다.
- 대시보드·목록은 거래 알림으로만 다시 읽는다. 시각이 지나 바뀌는 값(남은 날, 연체 가능)은 채권 화면만 저절로 다시 읽는다.
- 모의 모드(`VITE_API=mock`)는 서버와 설정값 일부가 다르다(입금 반영 기간 20일, 상각 30일 등). 규칙과 오류 이름은 프로그램을 따른다.
- 은행 내역은 CSV 만 받는다. 은행 API 연결은 없다.

## 형식

- **오류**: `{ ok:false, error:{ code, number?, message, hint?, logs? } }`. `message`·`hint` 는 한국어다. 프로그램 오류는 `errors.rs` 의 한국어 문장을 그대로 쓴다. 상태 코드는 400·403·404·409·413·422(프로그램이 거절)·503(검증기 없음, 준비 중)이다.
- **파일 올리기**: JSON 안에 `dataUrl`(base64)과 `sha256`(파일 바이트의 SHA-256 16진수)을 넣는다. 서버가 해시를 다시 계산해 맞는지 본다. 한 파일 15MB, 요청 25MB까지.
  - `POST /api/permits` 의 `maskedImage: { dataUrl, sha256, width, height, bytes }` 는 가린 사진이다. `maskConfirmed: true` 가 없으면 `MaskNotConfirmed`.
  - `POST /api/notes/:fp/files` 의 `{ kind: 'po'|'invoice'|'receipt', name, sha256, dataUrl? }`. 인수증만 체인에 해시를 남긴다(`attach_receipt`).
- **은행 내역 CSV**: 머리글 `paid_on,remitter,amount,memo,ref`(한글 `입금일,송금인,금액,적요,참조` 도 된다). 금액은 달러이고 쉼표가 있어도 된다. 날짜만 있으면 그날 끝(한국 시각)으로 보고, 선지급 전이나 지금보다 뒤면 그 안으로 당기고 `paidOnAdjusted` 를 붙인다. `ref` 가 같은 줄(없으면 날짜·송금인·금액·적요가 같은 줄)은 두 번 반영하지 않는다.
- **양식 7**: `GET /api/reports/form7.csv?supplier=<역할 id 또는 공개 키>`(BOM, CRLF). `&format=json` · `&format=md` 도 된다. 허가번호 전체는 그 업체와 운영자에게만 보인다. 시연 환율 1 USD = 1,400 KRW(합성).
- **양식 7 표기**: 부산항만공사 「선용품 선적 실적 확인서」(양식 7, 공고 제2026-142호) 초안이다. 세관 서식이 아니다. 업체가 만든 정리본이고 공사의 확인·인증이 아니며 원본 적재허가서를 붙인다. `POST /api/permits` 의 `permitDate`(YYYY-MM-DD, 선택)가 있으면 적재 허가 일자로 쓴다(없으면 올린 날). `loadingDone`(`yes`|`no`, 선택)은 업체가 옮겨 적은 적재완료여부이고 체인에 보내지 않는다.
- **관문 1 업체 도구**(체인 밖, `server/src/gate1.ts`, 형은 `shared/gate1.ts`). 업체 자신의 기록이며 점수에 들어가지 않는다.
  - `GET /api/gate1/ledger/sample` 합성 장부(허가 줄·송장·입금·별칭), `GET /api/gate1/ledger/from-app` 이 업체가 앱에 올린 채권으로 만든 장부.
  - `POST /api/gate1/ledger` `{ permits, invoices, bank, aliases?, asof?, bankCharge? }`(CSV 글) → `tools/reconcile.py` 결과(`rows[].state`: `paid`·`paidLate`·`partial`·`unpaid`·`overdue`, `counts`, `unmatched`, `bundle`, `hold`, `markdown`, `csv`). 업체 역할만.
  - `POST /api/gate1/ledger/form7` 같은 입력 → `tools/form7.py` 의 양식 7 초안 CSV(BOM). 원화는 장부 `krw` 칸, 없으면 시연 환율(`krwFrom`).
- **배 제재 명단 확인**(A-171, 심사 담당이 배 심사 서명에 쓸 값): `GET /api/gate1/screen?vessel=<선명·라벨>` 또는 `?imo=<7자리>`(`POST` 도 같은 몸). `tools/screen.py` 를 합성 명단(`tools/sample/maritime_sample.csv` + 제재 표시가 있는 합성선, 합성 IMO)에 돌려 `{ listHash(sha256), listRows, asOf, screenedAt, query, result: { imo, listed, detained, shadow_fleet, risks, sources } | null }` 를 준다. `GET /api/gate1/screen/list` 는 명단 해시·줄 수. 실제 명단의 상업 이용 라이선스는 [미].
- **시연 측정**(체인 밖, 같은 sqlite): `POST /api/metrics/registration` `{ ms, permitKey?, lines, fps, pastedFields, typedFields, synthetic }`(업체, 브라우저가 잰 첫 입력~등록 성공 시간. 이 업체의 채권 지문만 첫 완성 출력으로 센다), `POST /api/metrics/output` `{ kind: 'form7'|'ledger-csv'|'ledger-md'|'ledger-form7' }`, `GET /api/metrics/supplier?supplier=`(그 업체, 운영자·심사 담당), `GET /api/metrics/summary`(운영자·심사 담당). 줄인 시간을 뜻하지 않는다.
- **이벤트**: `GET /api/events`(SSE). 거래가 들어가면 `data: {"type":"note"|"pool"|"vessel"|"tx","fp":...}` 를 보낸다.

## 시험

`npm test` 는 lib 단위 시험(명령 계정 목록을 `lib.rs` 와, 오류 표를 `errors.rs` 와 맞춰 본다)과 API 시험을 돈다. API 시험은 시험 포트(18899)에 검증기를 띄우고 `.data/test-api` 를 쓰며 끝나면 검증기를 끈다.
- 흐름: 허가서 → 송장 줄 → 인수증 → 심사 담당 두 사람 대조 → 운영자 선지급 → 은행 CSV 대조·반영 → 닫힘(풀 현금 증가, 배·채무자 점수 540).
- 거절: 대조 전 선지급(`NoEvidence`), 같은 줄 두 번(`AlreadyInUse`), 반영 기간 전 남의 연체 표시(첫 호출은 연체 원금에만 넣고 상태는 `advanced`·`impaired`, 다시 부르면 `PostingLagNotOver`), 승인 전 투자자의 예치(`AccountFrozen`).
