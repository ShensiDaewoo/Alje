# 항적 앱 설계 (2026-12-03)

`web/index.html`은 실행 기록을 재생하는 한 장짜리 시연 화면이다. 이 앱은 그 위에 실제로 쓰는 앱을 만든다.
역할마다 화면이 있고, 같은 솔라나 프로그램(`programs/hangjeok`)에 실제 거래를 보낸다. 체인 밖 서류와 은행 내역은 앱 서버의 저장소에 둔다.

## 1. 범위와 원칙

- **1단계(지금): 로컬 검증기 + 시연 키.**
  - 앱 서버가 로컬 검증기를 띄우거나 이미 떠 있는 검증기에 붙는다.
  - 역할마다 시험 키를 만들어 `app/.data/keys/`에 둔다. 이 폴더는 저장소에 넣지 않는다.
  - 화면에서 역할을 고르면 서버가 그 역할의 키로 서명한다. 화면 맨 위에 "시연: 서버가 역할별 시험 키로 서명한다"를 늘 보인다.
- **2단계(설계): 지갑 서명.** 서버는 서명하지 않은 거래를 만들어 주고, 화면이 지갑으로 서명한다. 개발망 배포는 팀 승인 뒤에 한다.
- **원본 파일은 서버 밖으로 나가지 않는다.** 체인에는 해시와 지문만 올라간다.
  - 허가서 사진은 화면에서 주민등록번호·주소 칸을 가린 뒤에만 올린다(기획 3.1).
  - 실제 거래 자료는 넣지 않는다. 시연 자료는 모두 합성이다(합성선 S-xx, 관리회사 M(합성)).
- **시간.** 체인 시각으로 돈다. 시연 배포는 하루를 `secondsPerDay`초(기본 3초)로 줄인 설정으로 초기화한다. 화면은 "60일(시연 3분)"처럼 둘 다 보인다.
- **규칙은 프로그램에 있다.** 서버는 거래를 만들고 결과를 보여 줄 뿐 규칙을 다시 구현하지 않는다.
  - 예외는 하나다. 화면에 "지금 이 행동을 부를 수 있나"(`actions`)를 미리 보이려고 같은 조건을 읽기 전용으로 계산한다.
  - 거절은 프로그램 오류 이름과 한국어 설명으로 보인다.

## 2. 구조

```
app/
  shared/types.ts     서버–화면 계약(이 문서 3절)
  lib/                프로그램 클라이언트: 명령 35개 인코더, PDA, 계정 해독, 오류 52개 표(errors.rs에서 생성), 지문(HMAC) — flow.mjs에서 뽑아 정리
  server/             Node 22 + TypeScript(tsx로 실행). HTTP API, 검증기 관리, 체인 밖 저장소(node:sqlite), 파이썬 도구 호출
  web/                React + Vite + TypeScript. 역할별 화면
  e2e/                Playwright. 로컬 검증기를 띄워 업체 등록 → 심사 → 선지급 → 상환 → 닫힘을 실제로 돈다
  .data/              (git 제외) 키, sqlite, 올린 파일, 검증기 원장
```

실행 방법은 아래와 같다.
- `cd app && npm install && npm run dev`: 검증기, 프로그램 적재, 초기화, 합성 자료 넣기, 서버(포트 8787), 화면(5173)을 한 번에 띄운다.
- `npm run build && npm start`: 서버 하나가 만든 화면까지 낸다.

## 3. API (모두 JSON. 역할은 `X-Role` 머리글로 고른다)

| 방법 | 경로 | 역할 | 프로그램 명령 / 하는 일 |
|---|---|---|---|
| GET | /api/health | 누구나 | 검증기·프로그램·설정 상태, 체인 시각, 시연 배속 |
| GET | /api/roles | 누구나 | 역할 목록과 잔액 |
| GET | /api/pool | 누구나 | 풀 상태(`PoolView`) |
| GET | /api/params | 누구나 | 설정값(사람이 읽는 이름과 단위) |
| GET | /api/notes?supplier=&status=&debtor=&vessel= | 누구나 | 채권 목록(`NoteView[]`, `actions`는 고른 역할 기준) |
| GET | /api/notes/:fp | 누구나 | 채권 하나 + `timeline` |
| POST | /api/permits | 업체 | 허가서 칸 + 가린 사진 → 허가 지문 계산, 체인 밖 저장 |
| POST | /api/notes | 업체 | `register_note`(+ 필요하면 `open_vessel`) |
| POST | /api/notes/:fp/files | 업체 | 발주서·송장·인수증 파일 저장. 인수증이면 `attach_receipt` |
| POST | /api/notes/:fp/countersign | 심사 담당 | `countersign_note` |
| POST | /api/notes/:fp/verify | 심사 담당 | `verify_document`(서류 대조, 채무자 확정) |
| POST | /api/notes/:fp/advance | 운영자 | `advance` |
| POST | /api/notes/:fp/payment | 업체 | `record_payment`(금융 없는 채권의 수금 신고) |
| POST | /api/notes/:fp/attest-paid | 심사 담당 | `attest_paid` |
| POST | /api/notes/:fp/overdue | 누구나(조건) | `mark_overdue` |
| POST | /api/notes/:fp/dispute | 심사 담당 | `open_dispute` |
| POST | /api/notes/:fp/resolve | 운영자 | `resolve_dispute` |
| POST | /api/notes/:fp/cancel · /dismiss | 운영자 | `cancel_unadvanced` · `dismiss_unadvanced_dispute` |
| POST | /api/notes/:fp/settle-short · /write-off | 운영자 | `settle_short` · `write_off` |
| POST | /api/bank/statements | 운영자 | 은행 내역 CSV → `tools/reconcile.py` 규칙으로 대조 → `MatchProposal[]` |
| POST | /api/bank/apply | 운영자 | 고른 대조 결과마다 `repay_note`(paid_on, remit_ref, bank_charge) |
| GET | /api/vessels · /api/vessels/:key | 누구나 | 배 이력(`VesselView`) |
| POST | /api/vessels/:key/screening | 심사 담당 | `attest_screening` |
| POST | /api/vessels/:key/calls | 운영자·심사 담당 | 공개 입항 기록 대조 → `attest_port_call` |
| GET | /api/debtors · /api/debtors/:key | 누구나 | 채무자 그룹 이력(`DebtorView`) |
| POST | /api/pool/deposit · /withdraw | 투자자 | `deposit` · `withdraw` |
| POST | /api/pool/junior-deposit · /junior-withdraw | 후순위 | `junior_deposit` · `junior_withdraw` |
| POST | /api/suppliers/:pubkey/release-reserve | 운영자 | `release_supplier_reserve` |
| POST | /api/members | 운영자 | `register_member` · `set_member_active` · `set_investor_approved` |
| POST | /api/admin/pause | 운영자 | `set_paused` |
| GET | /api/reports/form7.csv?supplier= | 업체 | `tools/form7.py`의 양식 7 실적표 |
| GET | /api/events | 누구나 | 서버 보낸 이벤트(SSE). 거래가 들어가면 채권·풀이 바뀌었다고 알린다 |
| POST | /api/demo/reset · /api/demo/seed | 시연 | 원장 새로 시작, 합성 배·입항·채무자·업체 넣기 |

- **오류.** `{ ok:false, error:{ code:'DebtorNotConfirmed', number, message, hint, logs } }` 모양이다.
  - `message`는 `errors.rs`의 오류마다 한국어 한 문장이다.
  - `hint`는 "먼저 심사 담당 두 사람이 서류를 대조해야 합니다"처럼 다음에 할 일을 적는다.

## 4. 화면

맨 위 띠에는 역할 고르기, 체인 시각(시연 배속), 검증기 상태, 시연 서명 안내가 있다. 왼쪽 메뉴는 역할에 따라 바뀐다.

1. **업체**
   - 대시보드: 받을 돈, 선지급 받은 돈, 유보금, 이번 달 만기.
   - 허가서 올리기: 서식 칸 그대로 입력하고, 사진에서 주민번호·주소 칸을 가리는 도구가 있고, 가린 뒤 저장한다.
   - 송장 줄 추가: 발주 회사, 액면, 만기, 수신인. 미리보기에서 지금 사면 몇 %·수수료 몇 %인지 보인다.
   - 내 채권 목록과 상세(시간선, 다음 할 일).
   - 인수증·발주서 첨부, 수금 신고, 양식 7 실적표 내려받기.
2. **심사 담당(두 사람)**
   - 대기열: 서명이 필요한 것.
   - 대조 화면: 왼쪽에 가린 원본, 오른쪽에 업체가 적은 값. 일곱 질문 점검표가 있다(⑦ 양도 가능성은 체인 밖 확인).
   - 서명: 대조, 첫 거래 입금 확인, 분쟁 제기. 배 심사와 입항 확인(공개 입항 기록과 맞춰 본다).
3. **운영자(매입 금융회사)**
   - 선지급 실행.
   - 은행 내역 올리기 → 송장번호·금액으로 후보 찾기 → 사람이 줄마다 확인 → 상환 반영(은행 수수료 허용폭 표시).
   - 연체 표시, 분쟁 판정, 취소, 감액 종결, 상각, 유보금 돌려주기.
   - 회원·투자자 승인, 일시정지, 설정 보기.
4. **투자자(선순위·후순위)**: 예치·환매, 지분 값, 손실 배분, 풀 상태.
5. **공개 조회**
   - 배·채무자 이력, 점수와 등급, 풀 상태.
   - 실행 기록 재생(`web/index.html`로 연결).

## 5. 완료 기준

- `npm run dev` 하나로 빈 컴퓨터에서 뜬다. 필요한 것은 Node 22, Solana CLI, 구운 `.so`다.
- 업체 화면에서 허가서를 올리는 데서 시작해 상환으로 닫히는 데까지 화면만으로 할 수 있다.
  - 거치는 단계는 심사 두 사람의 대조 서명, 운영자의 선지급, 은행 내역 대조와 상환이다.
  - 점수·등급·풀 값이 그때마다 바뀌어 보인다.
- 거절도 화면에서 보인다. 대조 전 선지급, 한도 초과, 같은 줄 두 번 등록, 반영 기간 전 남의 연체 표시가 이유와 다음 할 일과 함께 나온다.
- e2e 시험이 위 흐름과 거절 네 가지를 실제 검증기로 돈다.
- 휴대폰 폭(390px)에서 업체 화면을 쓸 수 있다.

## API 구현 상태 (2026-12-03, 서버)

3절의 경로는 모두 있다. 실행 방법·설정값·서명 규칙은 `app/README.md` 에 적었다.

| 경로 | 상태 | 메모 |
|---|---|---|
| health · roles · pool · params · notes · notes/:fp | 됨 | `actions` 는 프로그램 검사 순서대로 예측한다. 반영 기간 안 남의 연체 표시는 "연체 원금에만 넣기"로 보인다 |
| permits · notes · notes/:fp/files | 됨 | 파일은 `dataUrl`(base64) + `sha256`. 인수증만 `attach_receipt` |
| notes/:fp/{countersign, verify, advance, payment, attest-paid, overdue, dispute, resolve, cancel, dismiss, settle-short, write-off} | 됨 | 선지급은 업체 키로 서명. 선장 서명은 합성 선장 키. 분쟁을 열면 선지급 원금을 그 자리에서 연체 원금에 넣는다. 연체 뒤 받은 건의 입금 확인은 배 PDA 를 붙여 미결 연체를 푼다 |
| bank/statements · bank/apply | 됨 | `tools/reconcile.py` 를 그대로 부른다. 같은 송금 참조는 두 번 반영하지 않는다(409 대신 줄마다 `AlreadyApplied`) |
| vessels · vessels/:key · screening · calls | 됨 | 운영자의 입항·심사 서명은 검증 자리 0 키 |
| debtors · debtors/:key | 됨 | 별칭 포함 |
| pool/{deposit, withdraw, junior-deposit, junior-withdraw} · suppliers/:pubkey/release-reserve · members · admin/pause | 됨 | |
| reports/form7.csv | 됨 | `tools/form7.py`. 부산항만공사 「선용품 선적 실적 확인서」(양식 7) 초안 표기, 공사 확인·인증 아님·원본 첨부 문구. 적재 허가 일자는 업체가 적은 허가일자(`permitDate`), 없으면 올린 날(시연). 원본 위치에 쪽수 |
| (추가) gate1/ledger · gate1/ledger/form7 · gate1/ledger/sample · gate1/ledger/from-app | 됨 | 업체 자신의 장부 맞춰 보기(`tools/reconcile.py`)와 장부에서 양식 7(`tools/form7.py`, 원화는 장부 krw 칸). 체인 밖, 점수에 안 들어감 |
| (추가) gate1/screen · gate1/screen/list | 됨 | `tools/screen.py` 를 합성 명단에 돌려 명단 해시·결과. 상업 이용 라이선스 [미] |
| (추가) metrics/registration · metrics/output · metrics/supplier · metrics/summary | 됨 | 시연 측정: 브라우저가 잰 등록 시간, 첫 완성 출력, 달별·둘째 달. 체인 밖 |
| events | 됨 | SSE |
| demo/reset · demo/seed | 됨 | reset 은 서버가 띄운 검증기일 때만 |
| (추가) GET·POST demo/scene | 됨 | 시연 장면(합성선 S-08, 허가서 한 장 두 줄, 발주 회사 A·B). 있는 원장에 30초 남짓, `fresh` 면 원장을 새로 시작해 50초 안. 합성 자료 전부 넣기(`HJ_SEED_HISTORY=1`)의 끝에도 세운다 |
| (추가) GET quote · files/:sha · audit, POST notes/:fp/repay | 됨 | quote 는 읽기 전용 근사(체인의 한도·순서 검사와 같은 규칙) |
| (S2) GET review/metrics, POST review/:fp/{permit-check, checks, supplements, supplements/:id/answer} | 됨 | 체인 밖 심사 기록. 대조 서명(verify)은 `review`(원본 허가번호·선박 번호·점검표)를 받아 허가 지문이 다르거나 보완 요청이 열려 있으면 409. ⑦·외부 양도 확인이 두 사람에 못 미치면 화면의 선지급 단추만 막는다(매입 보류, 프로그램 상태 아님). 관리자 키(`admin`)와 운영자 자리 0 키(`att0`)는 다른 키 |
| (추가) vessels/:key/departure · vessels/:key/public-calls · alerts/arrival · pool/extra · pool/write-down · public/real-record · registry · registry/{claim, release} | 됨 | `server/src/s3routes.ts`. 출항 서명(`attest_departure`), 입항 경보(ArrivalAlert 이벤트), 후순위 예치·준비금 적립 나누기(거래 기록에서 셈), 값 0인 지분 정리, 실제 기록 한 줄(체류 시간만), 공용 등록부 설계 시연(`registry.so` 를 검증기에 함께 올림, 선지급과 연결 안 됨). public-calls 는 운영자의 합성 행(시연, 체인 밖) |

- 클라이언트(`app/lib`)는 명령 35개(`write_down_worthless` 포함)와 오류 52개를 덮는다. 오류 표는 `errors.rs` 에서 만든다(`npm run gen`).
- 시험: lib 단위 74개, API 5개(실제 검증기). API 시험은 흐름 하나와 거절 네 가지를 돈다.
- 남은 것: 지갑 서명(지금은 서버의 시연 키). `write_down_worthless` 는 서버 경로(pool/write-down)와 풀 화면 단추가 생겼다.

## 화면·e2e 상태 (2026-12-03)

- 화면(`app/web`)은 서버와 붙여 http 모드로 모든 역할의 화면을 돈다. 계약은 `app/shared/types.ts` 하나다. 모의 모드(`VITE_API=mock`)도 남겨 두었다.
- 붙이며 맞춘 것: 반영 기간 안 남의 연체 표시(첫 호출은 연체 원금에만, 상태는 선지급됨 · 손상 칩), 공개 역할의 행동 단추, 입항·제재 심사의 실제 시간 표시, 가리기 도구의 상자 그리기, 송장번호가 비었을 때의 자동 번호(은행 대조와 같은 규칙), 양식 7 내려받기의 BOM, 승인 전 투자자 안내, 시각으로 열리는 단추의 자동 다시 읽기.
- 시연 장면(`#/demo`, 모든 역할의 메뉴): 발표 대본 3분 판 순서(문제 → 장면 → 다음 송장의 값 → 손실 순서 → 필요한 것 → 없는 것). "장면 준비" 한 번으로 세우고 장면마다 실제 화면으로 가는 단추를 둔다. 실제 기록(V-01)은 체류 21.9시간만 보인다. 선지급 3,360 / 2,240(70%·1.2%), 셋째 줄 `PermitOverAllocated`, A 입금 미확인(연체), 다음 송장 A 앞 65%·1.8% / B 앞 70%·1.2% / 칸 비움은 사지 않음, 시범 풀 손실표(모의). 모의 모드도 같은 숫자다.
- 더한 표시: 채권 목록의 "입금 미확인" 칩과 거르기, 채권 화면의 연결표 한 줄(④는 늘 미확인), 배 화면의 같은 배 다음 송장 값, 풀 화면의 시범 풀 손실표(모의). 합성 자료의 송장 수신인은 대부분 발주 회사다.
- e2e(`npm run e2e`): 새 원장으로 검증기와 서버를 e2e 포트에 띄우고 세 파일을 돈다. 흐름 하나(허가서 → 닫힘), 거절 네 가지(같은 줄 두 번, 대조 전 선지급, 승인 전 예치, 반영 기간 안 남의 연체 표시 두 번), 휴대폰 390px 마법사. 1분 반쯤 걸린다.
- (S2, 2026-12-07) 심사 화면: 허가 지문 다시 맞추기, ②③ "사본 대조 · 세관 확인 아님", ⑦·외부 양도 점검표(체인 밖), 빈 발주 회사 칸은 서명 막음("그래도 보내서" 시연만), 보완 요청 왕복. 매입 금융회사 화면: 매입 보류·보완 대기 표시, 은행 내역은 미리 고르지 않고 줄마다 확인. e2e `21-review` 가 이를 돈다. 모의 모드 같음(smoke).
