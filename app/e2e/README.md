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
| `01-happy.test.mjs` | 업체 A 허가서(합성 견본 사진의 주민번호·주소 칸을 끌어서 가림) → 송장 줄(관리회사 M, 서버 계산 미리보기) → 등록 → 인수증 파일 고르기 → 심사 담당 1·2 대기열 → 대조 화면(가린 사본, 점검표 전에는 서명 단추 꺼짐) → 서명. 업체 화면은 새로 고치지 않고 서명 수를 받는다(SSE) → 운영자 선지급 → 은행 CSV 올리기 → 자동 일치(송장번호) → 반영 → 닫힘 → 업체 유보금 +2% → 양식 7 실적표와 CSV 내려받기(BOM 하나) → 공개 채무자 화면의 제때 횟수 +1, 점수 오름 |
| `02-rejections.test.mjs` | 만기 10일 줄을 등록하고 같은 줄을 다시 보냄(`AlreadyInUse`) → 대조 전 선지급(`NoEvidence`) → 대조·선지급 → 승인 전 투자자 2의 예치(`AccountFrozen`) → 공개 역할이 만기+유예(45초) 뒤 연체 표시: 첫 번째는 연체 원금에만 넣고 상태는 선지급됨·손상, 반영 기간(9초) 안 두 번째는 `PostingLagNotOver` → 운영자 화면의 손상 표시와 풀의 손상 원금 |
| `03-mobile.test.mjs` | 390×844 휴대폰 창에서 업체 B가 마법사를 끝냄(합성 값 → 추천 칸 덮기 → 두 줄 → 등록 → 내 채권). 단계마다 옆으로 넘치지 않는지 본다 |

거절은 모두 화면의 거절 상자에 한국어 문장과 오류 이름이 함께 나오는지 본다. 막힌 단추는 눌러서 「그래도 보내서 거절 보기」로 보낸다.

## 도우미(lib.mjs)

- `open(role, { viewport, mobile })`, `go(page, '#경로')`: 화면이 다 읽힐 때까지(`aria-busy` 없음) 기다린다.
- `timer(이름).step(단계, fn)`: 단계 시간을 모은다(`E2E_TIMINGS` 파일).
- `dragBox`, `fillPermitFields`, `fillLine`, `act`, `forceRejected`, `expectToastOk`, `clearToasts`, `receiptPng`(작은 합성 PNG).
- `shot`(`E2E_SHOTS` 폴더, 전체 쪽), `readmeShot`(`E2E_README_SHOTS` 폴더, 보이는 창만).
