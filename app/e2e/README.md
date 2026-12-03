# e2e (예정)

Playwright로 화면을 실제 검증기 위에서 돈다. 아직 시험은 없다(`npm run e2e` 는 안내만 찍는다).

- 포트 묶음 `HJ_PROFILE=e2e`: RPC 28899, HTTP 28787. 원장·키는 `HJ_DATA_DIR` 로 따로 둔다.
- 띄우기: `HJ_PROFILE=e2e HJ_DATA_DIR=.data/e2e HJ_SEED_HISTORY=0 npm start`(만든 화면 `web/dist` 를 같은 포트에서 낸다).
- 돌 흐름: 업체 허가서 → 송장 줄 → 인수증 → 심사 담당 두 사람 대조 → 운영자 선지급 → 은행 CSV 대조·반영 → 닫힘.
- 거절 네 가지: 대조 전 선지급(`NoEvidence`), 같은 줄 두 번(`AlreadyInUse`), 반영 기간 전 남의 연체 표시(`PostingLagNotOver`, 첫 호출은 연체 원금에만 넣는다), 승인 전 투자자의 예치(`AccountFrozen`).
- 같은 흐름을 HTTP로 도는 시험이 `server/test/api.test.ts` 에 있다. 화면 시험은 그 순서를 따르면 된다.
