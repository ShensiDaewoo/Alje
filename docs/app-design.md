# 알제 앱 설계 (2026-12-03, 상태는 2026-12-07, 화면 구성은 2026-12-09)

`web/index.html`은 실행 기록을 재생하는 한 장짜리 시연 화면이다. 이 앱은 그 위에 실제로 쓰는 앱을 만든다.
역할마다 화면이 있고, 같은 솔라나 프로그램(`programs/hangjeok`)에 실제 거래를 보낸다. 체인 밖 서류와 은행 내역은 앱 서버의 저장소에 둔다.

## 1. 범위와 원칙

- **1단계(지금): 로컬 검증기 + 시연 키.**
  - 앱 서버가 로컬 검증기를 띄우거나 이미 떠 있는 검증기에 붙는다.
  - 역할마다 시험 키를 만들어 `app/.data/keys/`에 둔다. 이 폴더는 저장소에 넣지 않는다.
  - 화면에서 역할을 고르면 서버가 그 역할의 키로 서명한다. 화면 맨 위에 "시연: 서버가 역할별 시험 키로 서명한다"를 늘 보인다.
- **2단계(구현, 모의 지갑·대역 키로만 시험): 지갑 서명 모드.** 서버가 거래를 만들고 서버 수수료 키로 먼저 서명해 돌려주면, 화면이 Wallet Standard 지갑에 서명을 맡기고 서버가 내용이 같은지 본 뒤 보낸다(`app/README.md` 「지갑 서명 모드」). 실제 지갑 앱으로는 시험하지 않았다. 앱은 로컬 검증기에서만 돈다. 개발망에는 7회차 전의 프로그램 빌드만 올렸고(`runs/devnet-deploy-2026-12-08.txt`) 앱을 개발망에 붙이는 것은 팀 승인 뒤에 한다.
- **선장 패스키 물품 인수 확인(구현, 체인 밖 검증).** 서버가 WebAuthn P-256 서명을 검증하고 해시 셋을 남긴다. 브라우저 가상 인증기로만 시험했다. 프로그램이 검증하는 쪽은 설계다(`docs/passkey-onchain-spec.md`).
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
  lib/                프로그램 클라이언트: 명령 55개 인코더, PDA, 계정 해독, 오류 76개 표(errors.rs에서 생성), 지문(HMAC) — flow.mjs에서 뽑아 정리
  server/             Node 22 + TypeScript(tsx로 실행). HTTP API, 검증기 관리, 체인 밖 저장소(node:sqlite), 파이썬 도구 호출
  web/                React + Vite + TypeScript. 역할별 화면
  e2e/                Playwright 라이브러리 + node:test. 로컬 검증기를 띄워 화면 시험 15개 묶음을 실제로 돈다
  .data/              (git 제외) 키, sqlite, 올린 파일, 검증기 원장
```

실행 방법은 아래와 같다.
- `cd app && npm install && npm run dev`: 검증기, 프로그램 적재, 초기화, 합성 자료 넣기, 서버(포트 8787), 화면(5173)을 한 번에 띄운다.
- `npm run build && npm start`: 서버 하나가 만든 화면까지 낸다.

## 3. API (모두 JSON. 역할은 `X-Role` 머리글로 고른다)

역할 이름: 업체(`supplierA`·`supplierB`), 심사 담당(`att1`·`att2`, 검증 자리 1·2), 매입 금융회사(`admin`, 관리자 키. 검증 자리가 아니다), 운영자(`att0`, 검증 자리 0), 투자자·후순위, 누구나(`public`). 경로는 `app/server/src`의 `route(...)`와 같다. 역할 칸은 쓰는 쪽이고, 권한은 서명 키로 프로그램이 거절한다(서버가 먼저 403을 내는 곳도 있다).

| 방법 | 경로 | 역할 | 프로그램 명령 / 하는 일 |
|---|---|---|---|
| GET | /api/health | 누구나 | 검증기·프로그램·설정 상태, 체인 시각, 시연 배속, 합성 자료 넣는 단계 |
| GET | /api/roles | 누구나 | 역할 목록과 잔액 |
| GET | /api/pool | 누구나 | 풀 상태(`PoolView`. 늦게 반영한 상환 건수 포함) |
| GET | /api/pool/extra | 누구나 | 후순위 예치·준비금 적립 나누기(거래 기록에서 셈), 값 0인 지분 정리 가능 여부, 한도 설정값 |
| GET | /api/params | 누구나 | 설정값(사람이 읽는 이름과 단위) |
| GET | /api/quote | 누구나 | 「지금 사면」 읽기 전용 근사(체인의 한도·순서 검사와 같은 규칙) |
| GET | /api/notes?supplier=&status=&debtor=&vessel= | 누구나 | 채권 목록(`NoteView[]`, `actions`는 고른 역할 기준) |
| GET | /api/notes/:fp | 누구나 | 채권 하나 + `timeline`. 공개 화면에서는 업체 이름을 가린다 |
| GET | /api/files/:sha · /api/audit | 누구나 | 저장한 파일(가린 사본 등), 최근 거래 기록 |
| POST | /api/permits | 업체 | 허가서 칸 + 가린 사진 → 허가 지문 계산, 체인 밖 저장 |
| POST | /api/notes | 업체 | `register_note`(+ 필요하면 `open_vessel`) |
| POST | /api/notes/:fp/files | 업체 | 발주서·송장·인수증 파일 저장. 인수증이면 `attach_receipt` |
| POST | /api/notes/:fp/countersign | 심사 담당 | `countersign_note`(합성 선장 키. 관문 2에서는 쓰지 않는 경로) |
| POST | /api/notes/:fp/verify | 심사 담당 | `verify_document`(서류 대조, 채무자 확정). `review`(원본 허가번호·선박 번호·점검표)를 받아 허가 지문이 다르거나 보완 요청이 열려 있으면 409 |
| POST | /api/notes/:fp/advance | 매입 금융회사 | `advance`(프로그램이 요구하는 업체 서명은 서버의 업체 시험 키로) |
| POST | /api/notes/:fp/payment | 업체 | `record_payment`(금융 없는 채권의 수금 신고) |
| POST | /api/notes/:fp/attest-paid | 심사 담당 | `attest_paid`. 본문에 `paidOn`(은행 입금일)이 있으면 `attest_paid_on` |
| POST | /api/notes/:fp/debtor-key | 심사 담당(자리 1·2) | `set_debtor_key`(추가 설정 `debtor_key_by_financier`에서만). 매입 금융회사 키 `.data/keys/financier-hmac.key`(0600)로 발주 회사 지문을 만든다 |
| POST | /api/notes/:fp/consent-short | 업체 | `consent_settle_short`(추가 설정 `require_supplier_consent`에서만) |
| POST | /api/notes/:fp/question-doc · /attest-question · /approve · /revoke-approval · /no-finance · /hold · /clear-hold | 명령의 서명자대로(업체, 서류 대조 자리, 매입 금융회사) | 7회차 P2: `attach_question_doc` · `attest_question` · `approve_purchase` · `revoke_purchase_approval` · `mark_no_finance` · `set_hold` · `clear_hold`(켜지 않은 칸은 `FeatureOff`). 화면은 없다 |
| POST | /api/notes/:fp/buyback · /book-debt · /recover | 매입 금융회사 | 7회차 P3: `receive_buyback`(업체 서명은 서버의 업체 시험 키로) · `book_supplier_debt`(추가 설정 `debt_offset`에서만) · `recover_written_off`(은행 입금은 시험 민트 발행으로 흉내). 화면은 없다 |
| POST | /api/notes/:fp/overdue | 누구나(조건) | `mark_overdue` |
| POST | /api/notes/:fp/dispute | 심사 담당 | `open_dispute` |
| POST | /api/notes/:fp/resolve · /cancel · /dismiss | 매입 금융회사 | `resolve_dispute` · `cancel_unadvanced` · `dismiss_unadvanced_dispute` |
| POST | /api/notes/:fp/settle-short · /write-off · /repay | 매입 금융회사 | `settle_short` · `write_off` · `repay_note` |
| POST | /api/bank/statements | 매입 금융회사 | 은행 내역 CSV → `tools/reconcile.py` 규칙으로 송장번호·금액 후보 찾기 → `MatchProposal[]`(미리 고르지 않는다) |
| POST | /api/bank/apply | 매입 금융회사 | 사람이 줄마다 확인한 것만 `repay_note`(paid_on, remit_ref, bank_charge) |
| GET | /api/vessels · /api/vessels/:key | 누구나 | 배 이력(`VesselView`) |
| POST | /api/vessels/:key/screening | 운영자·심사 담당 | `attest_screening` |
| POST | /api/vessels/:key/calls | 운영자·심사 담당 | 공개 입항 기록과 맞춘 입항 서명 `attest_port_call`(자리 0 필수) |
| POST | /api/vessels/:key/departure | 운영자·심사 담당 | 출항 서명 `attest_departure` |
| POST | /api/vessels/:key/public-calls | 운영자 | 합성 공개 입항 기록 한 줄 넣기 / 출항 시각 넣기(시연, 체인 밖) |
| GET | /api/alerts/arrival[?vessel=] | 누구나 | 입항 경보(체인 이벤트 `ArrivalAlert`) |
| POST | /api/public-calls/import | 운영자 | PORT-MIS 내려받기 가져오기(줄마다 실제·합성. 체인 밖) |
| GET | /api/public-calls/imported | 누구나 | 가져온 줄. 실제 줄은 체류 시간만 |
| GET | /api/public-calls/match[?window=] | 누구나 | 대조 후보와 이유(`tools/portcall_match.py`). 서명은 하지 않는다 |
| GET | /api/public-calls/source | 누구나 | 실제 줄의 출처(실시간·파일 갱신)와 마지막 갱신 시각 |
| POST | /api/public-calls/refresh | 운영자 | 지금 갱신(키가 없거나 실패하면 파일 갱신) |
| POST | /api/sources/own-alerts | 업체 | 자기 장부의 입항 경보(체인 밖) |
| GET | /api/alerts/debtor | 매입 금융회사 | 채무자 단위 경보(체인 밖) |
| GET | /api/alerts/berth[?days=] | 매입 금융회사·운영자 | 선석 배정 단계 경보(합성 선석 표) |
| GET | /api/debtors · /api/debtors/:key | 누구나 | 채무자 그룹 이력(`DebtorView`) |
| POST | /api/pool/deposit · /withdraw | 투자자 | `deposit` · `withdraw` |
| POST | /api/pool/junior-deposit · /junior-withdraw | 후순위 | `junior_deposit` · `junior_withdraw` |
| POST | /api/pool/write-down | 누구나 | 값 0인 지분 정리 `write_down_worthless` |
| POST | /api/suppliers/:pubkey/release-reserve | 매입 금융회사·그 업체 | `release_supplier_reserve` |
| POST | /api/notices/sent | 매입 금융회사 | 양도 통지서 보낸 날 적기(체인 밖, 내용증명은 앱 밖) |
| POST | /api/members | 매입 금융회사 | `register_member` · `set_member_active` · `set_investor_approved` |
| GET · POST | /api/wallet/info · /api/wallet/members | 누구나 · 매입 금융회사 | 지갑 서명 정보와 지갑으로 등록한 회원 목록, 지갑 공개 키 회원 등록(회원 추가, `register_member`) |
| POST | /api/admin/pause | 매입 금융회사 | `set_paused` |
| POST | /api/admin/withdraw-fees | 매입 금융회사 | `withdraw_fees`(추가 설정 `fee_recipient`에서만, 그 수령인의 달러 계좌로) |
| GET | /api/review/metrics | 누구나 | 심사 운영 지표(체인 밖) |
| POST | /api/review/:fp/permit-check · /checks | 심사 담당 | 허가 지문 다시 맞추기, 점검표(②③⑤⑦·외부 양도) 저장(체인 밖) |
| POST | /api/review/:fp/supplements · /supplements/:id/answer | 심사 담당 · 업체 | 보완 요청과 업체 회신(체인 밖) |
| GET | /api/reports/form7.csv?supplier= | 업체 | `tools/form7.py`의 양식 7 초안 |
| GET | /api/gate1/ledger/sample · /api/gate1/ledger/from-app | 업체 | 합성 장부, 앱에 올린 채권으로 만든 장부 |
| POST | /api/gate1/ledger · /api/gate1/ledger/form7 | 업체 | 업체 자신의 장부 맞춰 보기(`tools/reconcile.py`), 장부에서 양식 7 초안(`tools/form7.py`). 체인 밖, 점수에 안 들어감 |
| GET·POST | /api/gate1/screen · GET /api/gate1/screen/list | 누구나 | 배 제재 명단 확인(`tools/screen.py`, 합성 명단, 명단 해시) |
| POST | /api/metrics/registration · /api/metrics/output | 업체 | 시연 측정(등록 시간, 첫 완성 출력). 체인 밖 |
| GET | /api/metrics/supplier · /api/metrics/summary | 업체·심사 담당·매입 금융회사 | 시연 측정 모음(합계에 올린 채권과 거절한 등록 포함) |
| GET | /api/public/real-record | 누구나 | 실제 기록 한 줄(시연선 V-01, 체류 시간만) |
| GET | /api/registry | 누구나 | 공용 등록부(설계 시연) 상태 |
| POST | /api/registry/claim · /release | 누구나(합성 금융회사 키) | 등록부 잡기·놓기. 알제의 선지급과 이어져 있지 않다 |
| GET | /api/records/score-history · /records/vessel/:key | 누구나 | 점수 이력(거래 뒤 바뀐 때만 남긴 체인 밖 기록), 배의 당사자(신고 대리점·선주·계약 채무자)와 기항 줄의 출처·기준 시각·식별자·못 맞춘 까닭 |
| GET·POST | /api/records/kyc · /records/debtor/:key · /records/group-basis/:key | 매입 금융회사 쪽(공개는 날짜만) | 채무자 고객확인(채무자당 한 번)과 그룹 근거. 체인 밖, 막지 않고 표시만 |
| GET·POST | /api/records/consent/:fp · /records/credit/:fp · /records/parties/:fp | 그 채권의 업체·매입 금융회사 쪽 | 감액 종결 업체 동의(없으면 화면이 단추를 막음), 등록 연체정보 기록(만기 뒤 90일), 다섯 이름 |
| GET·POST | /api/records/views/:fp · /records/biz-check/:fp · /records/measures | 매입 금융회사 쪽 | 서류 첫 열람 시각, ⑥ 해시 ↔ 회원 등록 해시, 측정 세 지표 |
| GET·POST | /api/records/debtor-cases · /records/debtor-case/:key | 매입 금융회사 쪽 | 돈을 내는 쪽 여섯 경우(기획 4.3절)와 그 근거. 공개 목록의 경우 칸·거르기는 이 쪽에만 |
| GET·POST | /api/records/account-consent | 그 업체·매입 금융회사 쪽(적기는 업체나 관리자) | 수납 계좌 조회 동의(날짜·범위). 없으면 은행 대조 상환 단추 옆에 경고(막지 않음) |
| GET | /api/records/invoice-versions/:fp | 그 채권의 업체·매입 금융회사 쪽 | 송장 판본: 같은 업체·같은 송장번호의 채권을 등록 순서로, 취소 사유·앞뒤 송장 파일 해시·현재 판본 |
| GET·DELETE | /api/masters/:key | 매입 금융회사 쪽(지우기는 관리자) | 배의 선장 이름 보기·지우기(체인 키는 남음) |
| GET | /api/events | 누구나 | 서버 보낸 이벤트(SSE). 거래가 들어가면 채권·풀이 바뀌었다고 알린다 |
| GET·POST | /api/demo/scene | 시연 | 시연 장면 상태 / 세우기(`{ fresh }`면 원장을 새로 시작) |
| POST | /api/demo/reset · /api/demo/seed | 시연 | 원장 새로 시작, 합성 배·입항·채무자·업체 넣기 |

- **오류.** `{ ok:false, error:{ code:'DebtorNotConfirmed', number, message, hint, logs } }` 모양이다.
  - `message`는 `errors.rs`의 오류마다 한국어 한 문장이다.
  - `hint`는 "먼저 심사 담당 두 사람이 서류를 대조해야 합니다"처럼 다음에 할 일을 적는다.

## 4. 화면

맨 위 띠에는 역할 고르기, 체인 시각(시연 배속), 검증기 상태, 시연 서명 안내가 있다. 왼쪽 메뉴는 역할에 따라 바뀌고, 모든 역할의 메뉴에 「시연 장면」이 있다.

1. **업체(관문 1)**
   - 대시보드: 받을 돈, 선지급 받은 돈, 유보금, 이번 달 만기, 시연 측정 칸.
   - 허가서 올리기: 엑셀·CSV 표 한 줄 붙여넣기나 서식 칸 입력, 사진에서 주민번호·주소 칸 가리기, 송장 줄과 「지금 사면」 미리보기, 등록 뒤 양식 7 한 행 미리보기.
   - 내 채권 목록과 상세(시간선, 다음 할 일), 인수증·발주서 첨부, 수금 신고, 보완 요청 회신.
   - 양식 7 초안: 부산항만공사 「선용품 선적 실적 확인서(양식 7) 초안」. 세관 서식이 아니고 공사의 확인·인증이 아니다.
   - 장부 맞춰 보기: 업체 자신의 장부와 은행 입금 내역 대조, 배 제재 명단 확인. 체인 밖이고 점수에 들어가지 않는다.
2. **심사 담당(두 사람)**
   - 대기열: 서명이 필요한 것.
   - 대조 화면: 왼쪽에 가린 사본, 오른쪽에 업체가 적은 값. 허가 지문 다시 맞추기, 일곱 질문 점검표(②③ 「사본 대조 · 세관 확인 아님」, ⑦ 양도 가능성·외부 양도는 체인 밖 확인), 보완 요청.
   - 서명: 대조, 첫 거래 입금 확인, 분쟁 제기. 발주 회사 칸이 빈 줄은 서명하지 않는다.
3. **매입 금융회사(관리자)**
   - 선지급 실행. 보완 대기·매입 보류인 줄은 화면이 막는다(매입 보류는 화면 상태이고 프로그램 상태가 아니다).
   - 은행 내역 CSV 올리기 → 송장번호·금액으로 후보 찾기 → 사람이 줄마다 확인 → 상환 반영(은행 수수료 허용폭 표시).
   - 연체 표시, 분쟁 판정, 취소, 감액 종결, 상각, 유보금 돌려주기. 「입금 미확인」 거르기.
   - 회원 추가(지갑 공개 키를 업체, 선순위, 후순위 자리로 등록), 회원·투자자 승인, 일시정지, 설정 보기, 시연 측정 모음.
4. **운영자(검증 자리 0)**: 공개 입항 기록과 맞춘 입항·출항 서명, 배 제재 심사, 합성 공개 입항 기록 한 줄 넣기(시연).
5. **투자자(선순위·후순위)**: 예치·환매, 지분 값, 손실 배분, 풀 상태, 후순위 준비금이 예치와 적립에서 얼마씩 왔는지, 값 0인 지분 정리, 시범 풀 모의 손실표.
6. **공개 조회**
   - 배·채무자 이력, 점수와 등급, 풀 상태, 입항 경보, 실제 기록 한 줄(V-01 체류 21.9시간). 업체 이름은 채권 화면까지 가린다.
   - 공용 등록부 설계 시연(`#/p/registry`). 선지급과 연결 안 됨.
   - 실행 기록 재생(`web/index.html`로 연결).
7. **시연 장면(`#/demo`)**: 아래 「화면·e2e 상태」.

## 화면 구성 (2026-12-09)

4절은 화면마다 무엇을 하는지를 적은 것이고 그대로 맞다. 모양은 아래로 바뀌었다. 기준 그림은 아티팩트의 「실제 앱 화면 34」(지금 앱을 찍은 그림)와 「구성 시안 34」(같은 자리의 시안)이다.

휴대폰(너비 860px 이하)
- 규칙 다섯: 화면마다 스크롤 없이 844 안에 끝난다. 설명 문단은 없고 숫자와 상태만 보인다. 주 버튼은 하나이고 항상 아래에 있다. 자세한 값은 줄을 눌러 연다. 금액은 오른쪽에 맞춘다.
- 시작 화면에서 역할을 고르면 그 역할의 첫 화면(홈)으로 간다. 아래 칸은 역할마다 다섯 개 안쪽이다.
- 첫 화면은 큰 숫자 하나와 줄 서너 개, 주 버튼 하나다. 예전의 긴 화면은 「자세히 보기」를 누르면 같은 자리에서 열린다(`components/Brief.tsx`의 `BriefWrap`). 기능은 빼지 않았다.
- 허가서 올리기는 네 단계다: 값 적기, 사진 가리기, 송장 붙이기, 확인하고 보내기. 단계마다 주 버튼 하나로 넘어간다.
- 확인 창은 아래에서 올라오는 판이다(`components/Dialog.tsx`). 값은 오른쪽 맞춤 줄로 보이고, 설명은 「설명 보기」를 눌러야 열리고, 주 버튼은 맨 아래 하나다.
- 은행 내역 대조는 맞은 줄도 미리 고르지 않는다(A-231). 사람이 줄을 눌러 고른 것만 「고른 N건 반영」으로 들어간다.
- 색: 바탕은 물빛(`#E4EEF0`에서 `#D3E4E7`), 주 버튼은 분홍(`#F3A9BB`에서 `#DE7592`, 흰 글자), 고른 칸은 `#C65174`. 그림은 낮의 광안대교 한 장이다.

넓은 화면(웹)
- 웹을 넓은 화면(너비 861px 이상)에서 열면 휴대폰 앱 화면이 그대로(390x844) 가운데에 한 대 뜬다(`web/src/WebFrame.tsx`). 안의 화면은 휴대폰과 같은 화면이라 웹과 앱이 같다. 왼쪽에는 이름, 문구, 역할 고르기가 있다.
- 「표로 넓게 보기」를 누르면 왼쪽 목록과 표를 쓰는 넓은 화면이 열린다. 금융회사가 표로 일할 때 쓴다. 「앱 화면으로 보기」로 돌아온다.
- 자동 시험(e2e, 훑기)은 넓은 화면을 그대로 쓴다. 휴대폰 화면은 390px 시험이 본다.
- 아티팩트의 「실제 웹 화면 9」가 지금 모습이다.

길(29개): `/`, `/s`, `/s/new`, `/s/notes`, `/s/report`, `/s/ledger`, `/s/receivables`, `/notes/:fp`, `/wallet`, `/receipt/:fp`, `/a`, `/a/review/:fp`, `/a/vessels`, `/a/notes`, `/o`, `/o/bank`, `/o/notes`, `/o/unallocated`, `/o/notices`, `/o/alerts`, `/o/members`, `/o/settings`, `/o/measure`, `/i`, `/p`, `/p/vessels/:key`, `/p/debtors/:key`, `/p/registry`, `/demo`.

시안과 다른 곳
- 시안의 「입항 확인」은 따로 없고 「배 심사와 입항」(`/a/vessels`) 한 화면에 들어 있다. 시안에 없는 「한 건 대조」(`/a/review/:fp`)가 실제 앱에 있다.
- 시안의 금액 일부는 만 원으로 적혀 있고 실제 앱은 자료 단위인 USD로 보인다.
- 시안의 「회원 추가」는 회원 화면의 주 버튼이다. 지갑 공개 키를 업체, 선순위, 후순위 자리로 등록한다(`register_member`, 매입 금융회사 서명, `POST /api/wallet/members`).
- 시안의 「선지급 비율」은 설정 첫 줄에 프로그램 상수(A 90%, B 85%, C 80%, D 사지 않음)로 보인다. 실제로 사는 비율은 여기서 서류 대조, 수신인, 선적국 삭감을 뺀 값이다.
- 시안의 통지서 「보냄, 안 보냄」 표시는 보낸 날 기록(체인 밖)으로 넣었다. 내용증명은 매입 금융회사가 앱 밖에서 보내고, 보낸 뒤 「보냄으로 적기」로 그날(시연 날짜)을 적는다(`POST /api/notices/sent`). 앱은 통지서를 보내지 않는다. 시안의 「받음 확인, 답 없음」은 도달 기록이 없어 넣지 않았다.
- 시안의 측정 카드 다섯 줄은 등록 시간(가운데 값), 올린 채권, 거절한 등록, 첫 완성 출력, 둘째 달에 쓴 업체다. 올린 채권과 거절한 등록은 서버의 거래 기록(audit)에서 센다. 시안의 「수수료 한 건」과 「프로그램 시험」 자리에는 기획의 측정(첫 완성 출력은 과금 단위, 둘째 달 사용은 실증 통과 조건, `docs/plan.md` 7.3절)을 두었다.

## 5. 완료 기준

- `npm run dev` 하나로 빈 컴퓨터에서 뜬다. 필요한 것은 Node 22, Solana CLI, 구운 `.so`다.
- 업체 화면에서 허가서를 올리는 데서 시작해 상환으로 닫히는 데까지 화면만으로 할 수 있다.
  - 거치는 단계는 심사 두 사람의 대조 서명, 매입 금융회사의 선지급, 은행 내역 대조와 상환이다.
  - 점수·등급·풀 값이 그때마다 바뀌어 보인다.
- 거절도 화면에서 보인다. 대조 전 선지급, 한도 초과, 같은 줄 두 번 등록, 반영 기간 전 남의 연체 표시가 이유와 다음 할 일과 함께 나온다.
- e2e 시험이 위 흐름과 거절 네 가지를 실제 검증기로 돈다.
- 휴대폰 폭(390px)에서 업체 화면을 쓸 수 있다.

## API 구현 상태 (2026-12-07, 서버)

3절의 경로는 모두 있다(`app/server/src`의 `app.ts`, `review.ts`, `s3routes.ts`, `gate1.ts`, `demoScene.ts`). 실행 방법·설정값·서명 규칙은 `app/README.md` 에 적었다.

- `actions` 는 프로그램 검사 순서대로 예측한다. 반영 기간 안 남의 연체 표시는 "연체 원금에만 넣기"로 보인다.
- 선지급은 업체 키로 서명한다. 분쟁을 열면 선지급 원금을 그 자리에서 연체 원금에 넣는다. 연체 뒤 받은 건의 입금 확인은 배 PDA 를 붙여 미결 연체를 푼다.
- 은행 내역은 `tools/reconcile.py` 를 그대로 부른다. 같은 송금 참조는 두 번 반영하지 않는다(409 대신 줄마다 `AlreadyApplied`).
- 관리자 키(`admin`)와 운영자 자리 0 키(`att0`)는 다른 키다. 입항·출항·제재 심사의 운영자 서명은 자리 0 키로 하고, 관리자 키로는 보내지 않는다(403).
- 심사 기록(점검표, 허가 지문 맞추기, 보완 요청, 매입 보류)은 체인 밖 sqlite 다. ⑦·외부 양도 확인이 두 사람에 못 미치면 화면의 선지급 단추만 막는다(매입 보류, 프로그램 상태 아님).
- 양식 7 은 부산항만공사 「선용품 선적 실적 확인서」(양식 7) 초안 표기, 공사 확인·인증 아님·원본 첨부 문구를 단다. 적재 허가 일자는 업체가 적은 허가일자(`permitDate`), 없으면 올린 날(시연).
- 공용 등록부 시연은 `registry.so` 를 검증기에 함께 올릴 때만 돈다. 선지급과 연결 안 됨.
- 실제 기록 한 줄은 체류 시간만 낸다. 날짜·선석·선명·대리점은 내보내지 않는다.
- demo/reset 과 `demo/scene` 의 `fresh` 는 서버가 띄운 검증기일 때만 된다.
- 클라이언트(`app/lib`)는 명령 55개(`write_down_worthless`와 7회차 추가 설정 명령 열다섯 포함)와 오류 76개, 공용 등록부 명령을 덮는다. 오류 표는 `errors.rs` 에서 만든다(`npm run gen`).
- 체인 밖 기록(`records.ts`): 점수 이력, 고객확인·그룹 근거, 감액 종결 업체 동의, 등록 연체정보, 다섯 이름(은행 대조 줄에 "지급 대리인 확인"), 선장 이름 지우기, 서류 첫 열람, ⑥ 해시 대조, 채무자 여섯 경우, 수납 계좌 조회 동의, 송장 판본(체인 상태와 감사 줄에서 읽어 엮음), 측정 세 지표. 프로그램은 이 칸을 읽지 않는다. 회원 등록 때 합성 업체의 사업자등록번호 해시를 `id_hash` 로 넣는다.
- 합성 자료(`HJ_SEED_HISTORY=1`) 끝에 합성선 S-07 재입항으로 입항 경보 한 건을 만든다(`seedAlert.ts`). 실제 배 V-01 에는 넣지 않는다.
- 시험: lib 단위 115개, API 55개(실제 검증기. `api` 7, `bundles` 7, `gate1` 6, `records` 15, `s3-public` 4, `scene` 1, `signing` 5, `sources` 6, `ext-p1` 4: P1 둘, P2 하나, P3 하나).
- 지갑 서명 모드(`server/src/walletTx.ts`, `walletScope.ts`): 지갑 모드 요청은 AsyncLocalStorage 로 고른 역할의 서명자를 지갑 자리로 바꾸고, `Chain.send` 가 거래를 보내는 대신 수수료 키로 먼저 서명한 거래를 202 로 돌려준다. 기존 명령 코드(`ops.ts`)는 그대로다. `/api/tx/submit` 은 메시지가 같은지 보고(`TxMismatch`) 지갑 서명만 옮겨 붙인다.
- 선장 패스키(`server/src/passkey.ts`): 등록·인수 확인을 `@simplewebauthn/server` 로 검증, 도전값 한 번 쓰기, 같은 확인 응답 거절. 사전 컴파일 명령은 `lib/src/secp256r1.ts`.
- 남은 것: 실제 지갑 앱으로 시험하기, 패스키 서명의 프로그램 검증(설계).

## 화면·e2e 상태 (2026-12-07)

- 화면(`app/web`)은 서버와 붙여 http 모드로 모든 역할의 화면을 돈다. 계약은 `app/shared/types.ts` 하나다. 모의 모드(`VITE_API=mock`)도 남겨 두었다. 모의 모드의 한도(2%·5%)와 풀 크기(선순위 240만 + 후순위 60만)는 서버와 같고, 기간 설정 일부(최대 만기, 입금 반영 기간, 상각)는 다르다.
- 시연 장면(`#/demo`, 모든 역할의 메뉴): 발표 대본 3분 판 순서(문제 → 장면 → 다음 송장의 값 → 손실 순서 → 필요한 것 → 없는 것). 「장면 준비」 한 번으로 합성선 S-08 장면을 세우고 장면마다 실제 화면으로 가는 단추를 둔다. 실제 기록(V-01)은 체류 21.9시간만 보인다. 허가서 한 장 A 4,800 / B 3,200 → 선지급 3,360 / 2,240(70%·1.2%), 셋째 줄 `PermitOverAllocated`, A 입금 미확인(연체), 다음 송장 A 앞 65%·1.8% / B 앞 70%·1.2% / 칸 비움은 사지 않음, 시범 풀 손실표(모의). 「A의 늦은 입금 반영」 뒤 A 440점, 배 480점. 모의 모드도 같은 숫자다. 준비 시간은 시연 배속(하루 3초)에서 A의 만기와 유예를 기다리는 시간이 대부분이다. e2e 는 60초 안인지만 본다.
- 더한 표시: 채권 목록의 "입금 미확인" 칩과 거르기, 채권 화면의 연결표 한 줄(④는 늘 미확인), 배 화면의 같은 배 다음 송장 값과 입항 경보·출항 서명, 풀 화면의 시범 풀 손실표(모의)·후순위 예치와 준비금 적립 나누기·값 0인 지분 정리·늦게 반영한 상환 건수, 공개 화면의 업체 이름 가림. 합성 자료의 송장 수신인은 대부분 발주 회사다.
- 심사 화면: 허가 지문 다시 맞추기, ②③ "사본 대조 · 세관 확인 아님", ⑦·외부 양도 점검표(체인 밖), 빈 발주 회사 칸은 서명 막음("그래도 보내서" 시연만), 보완 요청 왕복. 매입 금융회사 화면: 매입 보류·보완 대기 표시, 은행 내역은 미리 고르지 않고 줄마다 확인.
- 업체 화면: 표 한 줄 붙여넣기(칸 출처 표시), 등록 뒤 양식 7 한 행 미리보기, 장부 맞춰 보기(체인 밖, 점수에 안 들어감), 시연 측정(시연에서 잰 값이고 줄인 시간을 뜻하지 않는다).
- 체인 밖 기록 화면: 채권 화면의 상태 세 가지(입금 미확인은 업체·매입 금융회사 쪽만, 만기 경과, 등록 연체정보), 감액 종결 업체 동의(업체 서명 명령은 설계), 다섯 이름, 송장 판본, 심사 한 장 인쇄. 배 화면의 당사자·기항 줄 대조·점수 이력·선장 이름. 채무자 화면의 고객확인·그룹 근거·계약 채무자인 배("대리점이 같다는 것만으로 채권 열람·경보·한도 변경을 하지 않습니다"). 심사 화면의 ⑪ 등록기호와 공개 기록 호출부호, ⑥ 해시 대조, 서류별 발행·제시·열람. 다음 송장 표의 "규칙상 매입 가능 · C등급 · 미결 연체 n건". 측정 화면의 세 지표. 채무자 화면의 돈을 내는 쪽 분류와 공개 목록의 경우 거르기(매입 금융회사 쪽만). 업체 대시보드의 수납 계좌 조회 동의와 은행 대조 화면의 동의 없음 경고.
- e2e(`npm run e2e`): 새 원장으로 검증기와 서버를 e2e 포트에 띄우고 열다섯 파일을 돈다. `71-records`(감액 종결 동의 → 감액 종결, 세 상태, 다섯 이름, 선장 이름 지우기, 고객확인), `72-wizard-sample`(390px 합성 값 S-08 등록 뒤에도 시연 장면 그대로)을 더했다. `01-happy`(허가서 → 닫힘), `02-rejections`(거절 네 가지), `03-mobile`(390px 마법사), `11-demo-scene`, `21-review`, `3a-public-registry`, `41-supplier-paste`, `42-supplier-ledger`, `51-wallet-sign`(모의 지갑), `52-captain-passkey`(가상 인증기), `81-receivables`(외상 장부·양도 통지서·입금 미배분), `82-bundles-mock`(같은 화면을 모의로), `91-sources`. 모의 모드 점검 스크립트 2개(`smoke`, `smoke:public`)는 서버 없이 같은 화면을 눌러 본다.
