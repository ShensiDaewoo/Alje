# e2e

Playwright로 화면을 실제 검증기 위에서 돈다. `@playwright/test` 없이 `playwright` 라이브러리와 `node:test` 를 쓴다.

```bash
cd app
npm run e2e                  # = node e2e/run.mjs
node e2e/run.mjs 01          # 이름에 01 이 든 파일만
node e2e/run.mjs --no-build  # web/dist 를 다시 굽지 않는다
node e2e/run.mjs --keep      # 시험 뒤에도 서버를 띄워 둔다(Ctrl-C 로 끈다)
node e2e/run.mjs --reuse     # 이미 떠 있는 e2e 서버(28787)에 붙는다. 띄우거나 끄지 않는다
E2E_README_SHOTS=web/screens npm run e2e   # README 화면 사진(http-*.png)도 찍는다
```

## run.mjs 가 하는 일

1. `npm run gen`, `npm run build`(web/dist).
2. 지난번 검증기가 남아 있으면 끄고 `.data/e2e` 를 지운다(새 원장).
3. `HJ_PROFILE=e2e HJ_DATA_DIR=.data/e2e HJ_SEED_HISTORY=0 HJ_SECONDS_PER_DAY=3` 로 `tsx server/src/run.ts start` 를 띄운다. 포트는 RPC 28899, HTTP 28787 이다.
4. `/api/health` 가 `seeded: true` 가 될 때까지 기다린다(보통 25초, 길게는 300초).
5. `node --test --test-concurrency=1 e2e/tests/*.test.mjs` 를 머리 없는 브라우저로 돈다.
6. 단계별 시간 요약을 찍고 `.data/e2e-out/summary.txt` 에 남긴다.
7. 서버 프로세스 묶음에 SIGTERM(20초 뒤 SIGKILL), 검증기 pid 파일의 프로세스도 끈다. 시험 결과 코드로 끝난다.

실패하면 화면 사진이 `.data/e2e-out/fail/`, 서버 기록이 `.data/e2e-out/server.log` 에 남는다.

## 시험

시험은 화면만 쓴다. 서버 API 는 준비를 기다릴 때만 부른다. 창마다 역할을 `localStorage` 의 `hj-role` 로 고르고, 시간대는 한국으로 둔다. 화면 오류(콘솔 오류, 잡히지 않은 예외)가 있으면 실패다.

| 파일 | 흐름 |
|---|---|
| `01-happy.test.mjs` | 업체 A 허가서(합성 견본 사진의 주민번호·주소 칸을 끌어서 가림) → 송장 줄(관리회사 M, 서버 계산 미리보기) → 등록 → 인수증 파일 고르기 → 심사 담당 1·2 대기열 → 대조 화면(가린 사본, 점검표 전에는 서명 단추 꺼짐) → 서명. 업체 화면은 새로 고치지 않고 서명 수를 받는다(SSE) → 매입 금융회사 선지급 → 은행 CSV 올리기 → 송장번호로 찾은 후보(확인 필요)를 사람이 확인 → 반영 → 닫힘 → 업체 유보금 +2% → 양식 7 실적표와 CSV 내려받기(BOM 하나) → 공개 채무자 화면의 제때 횟수 +1, 점수 오름 |
| `02-rejections.test.mjs` | 만기 10일 줄을 등록하고 같은 줄을 다시 보냄(`AlreadyInUse`) → 대조 전 선지급(`NoEvidence`) → 대조·선지급 → 승인 전 투자자 2의 예치(`AccountFrozen`) → 공개 역할이 만기+유예(45초) 뒤 연체 표시: 첫 번째는 연체 원금에만 넣고 상태는 선지급됨·손상, 반영 기간(9초) 안 두 번째는 `PostingLagNotOver` → 운영자 화면의 손상 표시와 풀의 손상 원금 |
| `03-mobile.test.mjs` | 390×844 휴대폰 창에서 업체 B가 마법사를 끝냄(합성 값 → 추천 칸 덮기 → 두 줄 → 등록 → 내 채권). 단계마다 옆으로 넘치지 않는지 본다 |
| `11-demo-scene.test.mjs` | 시연 장면(`#/demo`)에서 「장면 준비」(60초 안) → 실제 기록 한 줄은 체류 21.9시간만 → 선지급 3,360 / 2,240(70%·1.2%), A 입금 미확인 → 셋째 줄 `PermitOverAllocated` → 연결표의 ④ 미확인 → 다음 송장 A 앞 65%·1.8%, B 앞 70%·1.2%, 칸 비움은 사지 않음 → 시범 풀 손실표(모의) → 운영자 채권 관리의 「입금 미확인」 거르기 → A의 늦은 입금 반영 뒤 A 440점, 배 480점 |
| `21-review.test.mjs` | 심사(체인 밖): 원본 허가번호가 다르면 다시 만든 허가 지문이 달라 서명 단추가 꺼짐 → 보완 요청 → 업체 회신 → 서명 → 한 사람이 ⑦을 거두면 매입 금융회사 화면에 「매입 보류」(화면 상태, 프로그램 상태 아님) → 다시 확인하면 풀림 → 발주 회사 칸이 빈 줄은 서명하지 않음 |
| `3a-public-registry.test.mjs` | 공개 화면의 단서와 실제 기록 한 줄(체류 시간만), 업체 이름 가림 → 공용 등록부(설계 시연)의 둘째 잡기 `AlreadyClaimed`, 목록 밖 키 `NotFinancier` → 값 0인 지분 정리의 막힘(`BadStatus`) → 연체가 남은 합성선 S-03의 재입항 확정과 입항 경보(ArrivalAlert) → 출항 서명 |
| `41-supplier-paste.test.mjs` | 업체 A가 엑셀에서 복사한 한 줄을 붙여 넣어 허가서 칸을 채움 → 칸 출처와 걸린 시간(시연 측정) → 등록 결과 아래 양식 7 한 행 미리보기 → 대시보드 측정 칸, 양식 7 초안 화면의 표기 |
| `42-supplier-ledger.test.mjs` | 390px에서 업체 장부 대조(`tools/reconcile.py`, 체인 밖, 점수에 안 들어감) → 장부에서 양식 7 초안 내려받기 → 앱에 올린 채권으로 채우기 → 배 제재 명단 확인(명단 해시) |
| `51-wallet-sign.test.mjs` | 모의 지갑(시험이 `addInitScript` 로 넣은 Wallet Standard 지갑. 서명은 Node 의 web3.js 가 시험이 만든 Ed25519 키로 한다): 기본 시연 키 표시 → 관리자가 `#/wallet` 에서 모의 지갑을 업체 A 자리로 회원 등록 → 업체 A 가 「지갑으로 서명」, 위 띠에 모의 지갑과 주소 → 허가서 마법사로 한 줄 등록(서버 수수료 키가 먼저 서명, 모의 지갑이 서명) → 채권 화면의 업체 이름표 「모의 지갑」 → 대역 키를 이으면 「대역 키」 표시. 실제 지갑 앱은 쓰지 않는다 |
| `52-captain-passkey.test.mjs` | Chromium 가상 인증기(CDP `WebAuthn.addVirtualAuthenticator`, ctap2·internal·UV): 업체 A 한 줄 등록 → 채권 화면에서 인수 확인 화면 → IP 주소에서는 안내만 → `localhost` 에서 선장 패스키 등록 → 물품 인수 확인 → 「체인 밖 검증(서버)」와 해시 → 채권 항적에 기록. 실제 선장·휴대전화는 쓰지 않는다 |
| `71-records.test.mjs` | 체인 밖 기록: 업체 허가서(⑪ 등록기호) → 심사 두 사람(호출부호·⑥ 해시 대조) → 선지급 → 은행 내역으로 일부만 입금 → 감액 종결 단추는 업체 동의가 없어 막힘 → 업체 동의 → 감액 종결. 채권 화면의 세 상태, 배 화면의 당사자·기항 줄 까닭·점수 이력, 채무자 고객확인, 다섯 이름과 지급 대리인 확인, 선장 이름 지우기, 그룹 근거 |
| `72-wizard-sample.test.mjs` | 390px 마법사의 합성 값 채우기(S-08 · 8,000 · A 4,800 / B 3,200)로 등록해도 시연 장면은 그대로 |
| `81-receivables.test.mjs` | 업체 A 허가서 한 건 두 줄(같은 채무자) → 인수증 → 심사 담당 1·2 대조 → 둘 다 선지급 → 390px 외상 장부(문구, ④ 미확인, 입금 없음, 다음 할 일) → 영세율 목록·묶음, 연체 묶음, 당사자 기록(해시 다시 셈), 일곱 질문 묶음 내려받기 → 양도 통지서(같은 쌍 두 송장이 한 장, 확정일자 빈칸) → 입금 미배분: 4,000 + 5,000 으로 나누면 업체 화면에 보류가 보이고 반영은 거절, 4,000 + 6,000 이면 두 채권 닫힘 → 같은 송금 참조는 다시 못 묶음 |
| `82-bundles-mock.test.mjs` | 같은 화면을 모의(`?mock=1`)로: 외상 장부(390px, ④ 미확인), 목록 CSV·일곱 질문 묶음·당사자 기록 → 양도 통지서 → 입금 $100 을 두 송장에 나눔(합이 다르면 거절, 같으면 반영) → 같은 송금 참조 거절 |
| `91-sources.test.mjs` | 운영자가 PORT-MIS 내려받기를 가져옴(합성 예시) → 대조 스크립트(`tools/portcall_match.py`)의 후보와 이유, 서명 단추는 그대로 → 실제 V-01 줄은 체류 21.9시간만 보임 → 합성선과 같은 실제 줄은 `RealVesselSynthetic` 로 거절 → 매입 금융회사 경보 화면(채무자 단위, 합성 선석 표) → 390px 업체 장부의 자기 채권 입항 경보 |

거절은 모두 화면의 거절 상자에 한국어 문장과 오류 이름이 함께 나오는지 본다. 막힌 단추는 눌러서 「그래도 보내서 거절 보기」로 보낸다.

## 도우미(lib.mjs)

- `open(role, { viewport, mobile })`, `go(page, '#경로')`: 화면이 다 읽힐 때까지(`aria-busy` 없음) 기다린다.
- `openFull(page)`: 휴대폰 너비(860px 이하)에서는 요약 화면이 먼저 나온다. 「자세히 보기」(또는 「모두 보기 N건」)를 눌러 전체 화면을 연다. 허가서 마법사는 휴대폰에서 4단계 간단 화면(`wz-next1`, `wz-sample`, `wz-cover`, `wz-next2`, `wz-next3`, `submit`)이다.
- `timer(이름).step(단계, fn)`: 단계 시간을 모은다(`E2E_TIMINGS` 파일).
- `dragBox`, `fillPermitFields`, `fillLine`, `act`, `forceRejected`, `expectToastOk`, `clearToasts`, `receiptPng`(작은 합성 PNG).
- `shot`(`E2E_SHOTS` 폴더, 전체 쪽), `readmeShot`(`E2E_README_SHOTS` 폴더, 보이는 창만).
