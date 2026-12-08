# 알제 추가 기획 (7회차, 2026-12-07)

기획서 6판(`HANGJEOK_V7.md`)에서 "설계"로 남긴 것을 코드로 옮기기 위한 보충 기획이다. 6판의 규칙을 바꾸지 않고, 6판이 목표만 적은 곳에 계정 칸·명령·서명자·오류 이름·화면 문구를 채운다. 모두 **설계 제안**이고, 구현해 시험이 통과한 항목만 기획서 8절의 "구현"으로 옮긴다. 근거 감사: `검토/7회차_구현_갭.md`(G-001~G-055).

## 0. 이번에 정한 것

- **12/9 제출본은 태그 `submission-candidate-2026-12-07`이다.** 프로그램을 바꾸는 흐름(P1~P5)은 `next` 가지에서만 돌고, 12/9 제출 전에는 master에 넣지 않는다. 체인 밖 흐름(앱 잔여 화면, 체인 밖 묶음과 장부, 공개 원천 대역·경보·모의실험)은 숫자를 바꾸지 않으므로 시험을 통과하면 master에 넣는다.
- **되사기 대금은 준비금 금고로 받는다**(6판 8절 문장 그대로). 손실의 역순으로 돌려주는 안은 쓰지 않는다. 후순위가 먼저 손실을 졌으므로 회수도 후순위 장부로 먼저 돌아간다.
- **공용 등록부는 채권 지문으로 잡는다.** 이중 매입의 단위가 송장 한 줄이기 때문이다. 허가 지문으로 잡으면 같은 허가의 다른 줄을 다른 금융회사가 살 수 없다.
- **확인된 채무자 앞 송장의 수신인 삭감은 지금처럼 둔다**(`no_owner_haircut_if_confirmed`의 기본값 false). 바꾸면 발표 숫자(70%)가 달라진다.
- 프로그램 묶음마다 모의 코드 검토와 공격 시험을 같이 넣는다(6회차 뒤 코드는 재검토를 받지 않았다).

## 1. 추가 기획 필요 (설계 제안)

이 절은 보충 기획서에 그대로 옮기는 것을 전제로 썼다. 모두 **설계 제안**이다. 구현하면 기획서의 "설계" 문장과 `부록_하지않는말.md` 29·72·74·87·98·109·133번을 같은 커밋에서 고친다.

### 3.0 공통 규칙 (설계 제안)

- 새 설정은 `Params`를 늘리지 않는다. `Params`는 `Config` 가운데 있어 늘리면 뒤 칸이 모두 밀리고 `app/lib/src/accounts.ts`, `scripts/flow.mjs`의 해독기가 깨진다. 대신 `Config` 끝에 `ext: ConfigExt`를 붙인다.
- `init_config_ext(ext: ConfigExt)`: 관리자 서명. `init_pool` 전(`config.vault == Pubkey::default()`)에 한 번만. 두 번째는 `ExtAlreadySet`. 부르지 않으면 모든 칸이 0이고 0은 지금 동작이다. 그래서 기존 126개 시험, 흐름, 실행 기록이 그대로 남는다. 바꾸는 길은 G-041뿐이다(10절 "설정값 바꾸기는 관리자도 못 한다"를 지킨다).
- 계정 칸과 이벤트 칸은 끝에 덧붙인다. 기존 명령의 인자와 계정 목록은 바꾸지 않고, 바꿔야 하면 새 명령을 만든다. 켜는 칸이 0인데 새 명령을 부르면 `FeatureOff`.
- 묶음마다: 기존 126개 통과(네이티브와 바이트코드), 새 시험 파일 `programs/hangjeok/tests/ext_<묶음>.rs`, `npm run gen`으로 오류 표 재생성, `app/lib` 해독기·명령 추가, lib 단위 시험의 명령·오류 수 갱신.

```rust
// state.rs 끝, Config 맨 끝 칸 `pub ext: ConfigExt`
pub struct ConfigExt {
    pub set: bool,
    // P1
    pub doc_attestor_mask: u8,              // G-006. 0=아무 자리. 관문 2 권장 0b110
    pub overdue_admin_only: bool,           // G-011
    pub debtor_key_by_financier: bool,      // G-013
    pub require_supplier_consent: bool,     // G-018
    pub deposit_at_exit_nav: bool,          // G-023
    pub no_owner_haircut_if_confirmed: bool,// G-046. false=지금처럼 깎는다
    pub retired_attestors: [Pubkey; 6],     // G-049. 고리 버퍼
    // P2
    pub per_question: bool,                 // G-003
    pub require_q4: bool,                   // G-001. 서식 [미]라 기본 false
    pub require_q7: bool,                   // G-002
    pub require_approval: bool,             // G-004
    pub approval_max_secs: u32,             // G-005. 권장 3일
    pub hold_max_secs: u32,                 // G-007. 0=보류 명령 끔. 권장 30일
    // P3
    pub supplier_hold_cap_bps: u16,         // G-022. 0=상한 없음. 권장 500(열린 액면의 5%)
    pub debt_offset: bool,                  // G-017
    pub fee_recipient: Pubkey,              // G-040. default=인출 끔
    // P4
    pub pair_limit_required: bool,          // G-019
    pub large_cap_bps: u16, pub large_total_bps: u16, pub top5_bps: u16,   // G-020. 1000·5000·3000
    pub stop_overdue_bps: u16, pub stop_dilution_bps: u16,
    pub stop_collect_days: u16, pub stop_new_drop_bps: u16, pub stop_min_nav: u64, // G-021
    pub income_unlock_secs: u32,            // G-024. 0=지금처럼 바로 반영
    // P5
    pub change_delay_secs: u32,             // G-039·041
    pub registry_program: Pubkey,           // G-016. default=끔
    pub currency: [u8; 3],                  // G-048. 0이면 검사 안 함
}
```

새 오류(제안, 52 뒤에 덧붙임): `ExtAlreadySet`, `FeatureOff`, `SeatNotAllowed`, `NotUpgradeAuthority`, `AttestorRetired`, `PaidOnMismatch`, `SupplierConsentMissing`, `DebtorKeyBySupplier`, `QuestionUnconfirmed`, `PurchaseNotApproved`, `ApprovalExpired`, `MarkedNoFinance`, `OnHold`, `NotOnHold`, `BuybackExceedsLoss`, `NothingToRecover`, `PairCapExceeded`, `PairLimitNotSet`, `LargeCapExceeded`, `LargeTotalExceeded`, `Top5Exceeded`, `PurchasesStopped`, `StopNotTriggered`, `FeeRecipientMismatch`, `ChangeNotReady`, `NotEnoughAdminVotes`, `PasskeyMismatch`, `CurrencyMismatch`. 한국어 문장은 `errors.rs` 방식대로 "~하지 않습니다"로 쓴다.

### 3.1 P1 작은 검사 (설계 제안)

**G-006 서류 대조 자리 고정.** `verify_document`, `attest_paid`, G-003의 `attest_question`, G-004의 `approve_purchase`에서 `ext.doc_attestor_mask != 0`이면 `bit & mask != 0`을 요구한다. 아니면 `SeatNotAllowed`("이 자리는 서류 대조·입금 확인에 서명하지 않습니다"). 분쟁 제기(`open_dispute`)는 바꾸지 않는다.

**G-049 물러난 키.** `set_attestor(index, new)`가 옛 키를 `ext.retired_attestors`에 넣는다. 새 키가 그 목록에 있으면 `AttestorRetired`. 옛 자리 비트로 이미 모인 서명은 남는다는 사실은 10절에 그대로 둔다(모든 채권의 비트를 지울 수 없다). 화면 문구: "물러난 검증 키는 다른 자리로 다시 쓰지 못합니다."

**G-008 입금 확인의 은행 입금일.** 새 명령 `attest_paid_on(paid_on: i64, remit_ref: [u8; 32])`. 서명자 검증 키(자리 고정 적용). Note 끝에 `paid_votes_on: i64`. 첫 서명이 값을 정하고 다음 서명의 값이 다르면 `PaidOnMismatch`. `delivery_ts <= paid_on <= now`가 아니면 `BadPaidOn`(기존). 제때 판정은 `settled_ts` 대신 `paid_on`. 옛 `attest_paid`는 그대로 둔다(흐름·시험 보존). 화면: 입금 확인 대화상자에 "은행 입금일(은행 내역의 날짜)" 칸.

**G-011 연체 표시 권한.** `ext.overdue_admin_only`면 `mark_overdue`의 상태·점수 변경은 관리자만. 남이 부르면 입금 반영 기간이 지나도 연체 원금만 넣고 끝낸다(6회차 G1 장치 유지). 두 번째 남의 호출은 `PostingLagNotOver` 대신 `Unauthorized`. 화면: "실데이터 배포 설정: 연체 상태는 매입 금융회사만 바꿉니다. 돌아오지 않은 원금은 누구나 연체 원금에 넣습니다."

**G-013 지문 키를 매입 금융회사만.** 프로그램: `ext.debtor_key_by_financier`면 `register_note`의 `debtor_key`는 0이어야 한다(`DebtorKeyBySupplier`). 새 명령 `set_debtor_key(debtor_key: [u8; 32])`: 자리 1·2 검증 키, 등록 상태이고 `doc_votes == 0`일 때만. 앱 서버: 키 파일 `.data/keys/financier-hmac.key`(0600)를 매입 금융회사 역할 경로만 읽는다. 업체 마법사는 발주 회사 이름·사업자번호를 체인 밖으로 보내고 지문은 받지 않는다. `tools/fingerprint.py`에 `--role financier` 표시. 남는 것: 선박 지문 키는 그대로 회원 공유(10절).

**G-015 초기화 검사.** `Initialize`에 `program: Program<Hangjeok>`과 `program_data: Account<ProgramData>`를 더하고 `program_data.upgrade_authority_address == Some(admin.key())`가 아니면 `NotUpgradeAuthority`. 계정 목록이 바뀌므로 초기화를 부르는 곳(시험 공용, `app/lib`, `flow.mjs`, 서버)을 함께 고친다. 네이티브 시험은 ProgramData 계정을 직접 넣는다. 앱 검증기는 `--upgradeable-program <id> <so> <관리자 키>`로 바꿔야 할 수 있다(확인 필요). 권한 고정은 `scripts/finalize_upgrade.sh`(`solana program set-upgrade-authority --final`)로 두고, 로컬 검증기에서만 시험한다. 화면: 설정 화면에 "업그레이드 권한: 배포 키(시연) / 고정됨".

**G-018 업체 감액 동의.** 새 명령 `consent_settle_short(min_repaid: u64)`: 업체(채권 주인) 서명. Note 끝에 `short_consent: u64`(동의한 최소 회수액, 0=없음). `ext.require_supplier_consent`면 `settle_short`는 `short_consent > 0 && note.repaid >= short_consent`일 때만, 아니면 `SupplierConsentMissing`. 화면: 업체 채권 화면 "감액 종결에 동의(받은 돈이 $x 이상일 때)". 금지어 98번은 그대로(되사기는 여전히 체인 밖).

**G-023 선순위 예치 가격.** `ext.deposit_at_exit_nav`면 `deposit`이 `nav_for_exit`로 지분을 매긴다. 그 값이 0이고 지분이 있으면 `SeniorWipedOut`. 10절 표의 "선순위 예치는 비싸게 산다" 줄을 고친다.

**G-046 수신인 삭감.** `ext.no_owner_haircut_if_confirmed`면 확인된 채무자 송장에 `owner_haircut_bps`를 붙이지 않는다. 값(켤지)은 기획 결정이다. 켜면 첫해 기본이 75%가 되어 7.1절·6.4절 표와 대본 숫자가 바뀐다. 그래서 기본은 끔.

### 3.2 P2 심사 칸 (설계 제안)

Note 끝에 덧붙인다:

```rust
pub q_votes: [u8; 8],        // 질문 ①~⑦(0번은 비움). 비트맵
pub po_hash: [u8; 32],       // ⑤ 발주서
pub loading_hash: [u8; 32],  // ④ 선적완료증명서 또는 허가서 적재완료여부 칸 사본
pub terms_hash: [u8; 32],    // ⑦ 구매 약관·양도 제한 확인 자료
pub notice_hash: [u8; 32],   // 양도 통지서(G-051)
pub approve_votes: u8, pub approve_until: i64,   // G-004·005
pub no_finance: bool,                            // G-009
pub hold: u8, pub hold_since: i64,               // G-007. 0 없음, 1 입금 미배분, 2 보완 대기
```

**G-003 질문별 서명.** `attach_question_doc(q: u8, hash: [u8; 32])`: 업체 서명, 등록 상태, q는 4·5·7(②③은 기존 `attach_receipt`). 해시를 바꾸면 그 질문의 `q_votes`를 0으로(인수증과 같은 규칙). `attest_question(q: u8)`: 검증 키(자리 고정). q ∈ {2,3,4,5,7}. 해당 해시가 0이면 `DocNotAttached`. 정족수 효과: ②와 ③이 모이면 `evidence = DOC`. ⑤가 모이고 `po_hash != 0`이면 `debtor_confirmed = true`. `ext.per_question`이면 `verify_document`는 `FeatureOff`. 화면 문구: "② 허가 사본 대조 · 세관 확인 아님", "④ 적재 완료: 선적완료증명서 사본 대조 · 세관 확인 아님", "⑦ 양도 가능성: 구매 약관 확인 · 외부 양도는 모름". "검증 완료"는 쓰지 않는다.

**G-001 ④, G-002 ⑦.** `require_q4`, `require_q7`이 켜져 있으면 `approve_purchase`와 `advance`가 그 질문의 정족수를 요구한다(`QuestionUnconfirmed`). ④는 서식이 [미]라 기본 끔이고 화면은 해시가 없으면 "④ 칸이 비어 미확인"이다. 앱 서버의 ⑦ 체크(체인 밖)는 `attest_question(7)` 호출로 바꾸고, "매입 보류"는 프로그램 거절 이름을 함께 보인다.

**G-004 매입 승인.** `approve_purchase(valid_secs: u32)`: 검증 키(자리 고정). 등록 상태, `evidence != NONE`, 관문 2면 `debtor_confirmed`, `require_q7`면 ⑦ 정족수. `valid_secs <= ext.approval_max_secs`가 아니면 `BadParams`. 첫 서명이 `approve_until = now + valid_secs`를 정하고 뒤 서명은 더 짧은 쪽으로 줄인다. `ext.require_approval`면 `advance`가 `enough(approve_votes)`와 `now <= approve_until`을 요구한다(`PurchaseNotApproved`, `ApprovalExpired`). 대조 서명을 매입 승인으로 쓰던 운영 규칙(3.5절)이 이 명령으로 바뀐다. 화면: 대조 화면 끝 "매입 승인(유효 n일, 두 사람)". 금융회사 내부 결재는 따로라는 문구는 둔다.

**G-005 승인 거두기.** `revoke_purchase_approval()`: 관리자 또는 자리 고정 검증 키 하나. 등록 상태일 때만. `approve_votes = 0`, `approve_until = 0`. 줄은 그대로 남는다. 이벤트 `ApprovalRevoked`. 화면: "매입 승인 거두기(줄은 남습니다)". 금지어 109번은 이 명령이 들어간 뒤 "대조 서명은 거둘 수 없고, 매입 승인은 거둘 수 있다"로 고친다.

**G-009 금융 미사용 표시.** `mark_no_finance()`: 업체(채권 주인) 또는 관리자. 등록 상태. 되돌리는 명령은 없다(바꾸려면 취소·재등록). `advance`는 `MarkedNoFinance`. 수금 신고·입금 확인은 그대로 된다. 화면: 업체 등록 결과 "이 줄은 금융을 쓰지 않습니다(첫 거래 기록용)".

**G-007 보류 상태.** `set_hold(kind: u8)`, `clear_hold()`: 관리자. `ext.hold_max_secs == 0`이면 `FeatureOff`. kind 1 입금 미배분(은행에 합산 입금이 들어와 나누기 전), 2 보완 대기(송장이 틀린 법인에 갔거나 반려). 효과: (가) 보류 중 `advance`는 `OnHold`. (나) 보류 중 관리자가 아닌 `mark_overdue`는 입금 반영 기간과 같은 길로 연체 원금만 넣고 상태·점수는 두되, `hold_since + hold_max_secs`가 지나면 누구나 상태를 바꾼다. 연체 원금 반영은 미루지 않는다(3.3절 L95). (다) 보완 대기는 지연을 세지 않는다는 기획(L95)을 위해 `clear_hold`에 `new_due_ts: Option<i64>`를 받되 선지급 전 채권만, `max_tenor` 안에서만 바꾼다(`BadTenor`). 선지급한 채권의 만기는 바꾸지 않는다. 이벤트 `NoteHeld`, `NoteHoldCleared`. 화면: "입금 미배분(송금 참조로 나눌 때까지)", "보완 대기(정상 접수일이 없으면 지연을 세지 않습니다)". 금지어 74번은 "보류 상태는 관리자가 두고, 보류 상한(n일)이 지나면 누구나 연체를 표시합니다"로 고친다.

### 3.3 P3 돈의 길 (설계 제안)

**G-043 손실 내역 칸.** Note 끝에 `loss_reserve: u64, loss_junior: u64, loss_senior: u64, recovered: u64`. `close_out`이 손실을 나눌 때 적는다. Group 끝에 `recovered: u32`.

**G-010 되사기 대금.** `receive_buyback(amount: u64, ref_hash: [u8; 32])`: 업체 서명 + 관리자 공동 서명(체인 밖 되사기 계약을 매입 금융회사가 확인했다는 뜻). 대상: 감액 종결, 상각, 분쟁 인정 취소로 손실이 난 채권. 돈은 업체 계좌 → 준비금 금고. 배분: 먼저 `loss_senior - 이미 되돌린 몫`만큼 풀 현금(`pool_cash`, 금고로 옮김)으로, 다음 `loss_junior`만큼 `junior_cash`로. 합이 넘으면 `BuybackExceedsLoss`. 점수·부도·감액 기록은 바꾸지 않는다(채무자 이력은 사실대로, 3.4절 L111). 이벤트 `BuybackReceived`. 화면: "되사기 대금(업체가 낸 돈이라 채무자의 상환이 아닙니다)". 기획서 L111의 "명령은 설계"를 고친다. 기획서는 "준비금 금고로 받는다"고 적었지만 선순위가 손실을 졌다면 선순위 먼저 되돌리는 것이 손실 순서의 역순이다. 이 순서는 기획 결정이 필요하다.

**G-017 업체 부채 계정.** SupplierReserve 끝에 `debt: u64`. `book_supplier_debt()`: 관리자. 감액 종결·분쟁 인정으로 손실이 난 채권에만(상각은 지급 불능이라 넣지 않는다, 5.3절 "진위·분쟁에 한정"). 더하는 값은 그 채권의 `loss_junior + loss_senior - recovered`. `ext.debt_offset`이면 `advance`가 업체에 보낼 금액에서 `min(debt, amount)`를 떼어 G-010과 같은 순서로 되돌리고 `debt`를 줄인다. 선지급 비율·수수료 계산은 원래 금액으로 한다. 이벤트 `DebtOffset`. 화면: 업체 대시보드 "업체 부채 $x(다음 선지급에서 뺍니다. 매입 약정 조건)".

**G-022 유보금 상한.** SupplierReserve 끝에 `open_face: u64`(등록 때 더하고 닫힐 때 뺌). 상환으로 유보를 쌓을 때 `cap = open_face × supplier_hold_cap_bps / 10000`(닫힌 뒤 값). 넘는 몫은 같은 거래에서 업체 계좌로 보낸다(업체 계좌는 이미 닫는 명령 계정에 있다). 7.1절 "약 1%p"는 G-026과 함께 다시 셈한다.

**G-040 수수료 금고 인출.** `withdraw_fees(amount)`: 관리자. 받는 계좌의 주인이 `ext.fee_recipient`가 아니면 `FeeRecipientMismatch`. 받는 곳 바꾸기는 G-041로만. 10절 "수수료 금고 인출은 관리자도 못 한다"를 고친다.

**G-042 상각 뒤 회수.** `recover_written_off(amount, paid_on, remit_ref)`: 관리자. `ST_DEFAULTED`만. 은행 입금 규칙은 `repay_note`와 같다(송금인 대조는 운영 규칙). 배분은 손실의 역순(선순위 → 후순위 → 업체 유보금), 각 칸의 손실까지. 남으면 업체 몫. 넘으면 `NothingToRecover`. 부도 수·점수는 그대로, Group `recovered`만 1 오른다. 화면: "상각 뒤 회수(부도 기록은 남습니다)".

### 3.4 P4 한도·멈춤·수익 (설계 제안)

**G-019 쌍별 약정 한도.** PairRecord 끝에 `limit: u64, outstanding: u64`. `set_pair_limit(limit)`: 관리자(심사 단위는 쌍, 7.5절). `advance`: `limit > 0`이면 `outstanding + amount <= limit`(`PairCapExceeded`). `pair_limit_required`면 `limit == 0`은 `PairLimitNotSet`. 닫는 명령(`repay_note`, `settle_short`, `write_off`, `resolve_dispute`)은 쌍 계정을 `remaining_accounts` 첫 자리에서 받아 `outstanding`을 줄인다. `pair_limit_required`면 없을 때 `AccountMismatch`. 계정 목록을 바꾸지 않으려고 고른 길이다.

**G-020 대형 채무자와 상위 5개.** Group 끝에 `large: bool, rating_hash: [u8; 32]`. `set_group_large(large, rating_hash)`: 관리자, 해시는 신용등급 확인 자료. Config 끝에 `large_outstanding: u64`, `top: [TopEntry; 8]`(그룹 지문, 나가 있는 원금), `evicted_max: u64`. `advance`: 대형이면 그룹 한도 `large_cap_bps`, 대형 합 `large_total_bps`(`LargeCapExceeded`, `LargeTotalExceeded`). 대형 밖이면 그룹 한도 `group_cap_bps` 그대로. 상위 5개: 캐시와 `evicted_max`로 만든 보수적 합(실제 합보다 작지 않음)이 `top5_bps`를 넘으면 `Top5Exceeded`. 캐시는 선지급 때 갱신, 닫힐 때 그 그룹 줄만 줄인다. `recompute_top()`: 누구나, 그룹 계정 묶음을 받아 캐시와 `evicted_max`를 다시 셈(너무 보수적으로 막힐 때). 6.1절 표의 "설계" 칸을 고친다.

**G-021 새 매입 멈춤 세 사유.** Config 끝에 `months: [MonthStat; 4]`(달 번호, 선지급 액면, 연체 표시 원금, 감액 손실, 닫힌 건수, 회수 일수 합, 새 등록 건수), `stop_flags: u8`. 등록·선지급·닫기·연체 표시가 그 달 칸을 늘린다. `check_stop()`: 누구나. 3개월 이동평균 연체율 > `stop_overdue_bps`(비트 1), 감액률 > `stop_dilution_bps`(비트 2), 평균 회수 일수 > `stop_collect_days`(비트 3), 이번 달 새 등록이 3개월 평균의 `stop_new_drop_bps` 아래(비트 4), 선순위 순자산 < `stop_min_nav`(비트 5)면 비트를 켠다. 아무것도 넘지 않으면 `StopNotTriggered`. `advance`는 `stop_flags != 0`이면 `PurchasesStopped`. `clear_stop(evidence_hash)`: 관리자, 넘는 값이 없어진 뒤에만. 기준값은 `sim/stop_triggers.py`(S3)가 `부록_근거.md` 3절과 맞춰 정한다. 관리자 멈춤(`set_paused`)은 따로 남는다.

**G-024 수익 적립.** Config 끝에 `locked_income: u64, unlock_start: i64, unlock_end: i64`. 채권이 닫혀 선순위 몫이 풀 현금이 될 때, `income_unlock_secs > 0`이면 그 몫을 잠긴 수익에 더하고 남은 잠김과 합쳐 `unlock_end = now + income_unlock_secs`로 다시 편다. `nav_full = pool_cash + outstanding − 아직 잠긴 몫`. 예치·인출·한도 모두 이 값을 쓴다. 6회차 G2 재현 시험을 새로 넣어 그날 넣은 투자자의 몫이 기간에 비례하는지 본다. 10절 G2 줄과 금지어 137번을 고친다. 위험: 순자산 식이 모든 곳에 걸리므로 켬·끔 두 벌로 전부 시험한다.

**G-045 배 기록 나누기.** Vessel 끝에 `overdue_open_unconfirmed: u32`(채무자 확인 안 된 연체만). PortCall 끝에 `overdue_unconfirmed_at_arrival: u32`. `ArrivalAlert` 끝에 `overdue_unconfirmed: u32`. 공유 화면의 배 경보는 이 값만 쓰고, 채무자 확인 연체는 채무자 화면에서만 보인다. 매입 금융회사 화면은 둘 다.

### 3.5 P5 권한·외부 연결 (설계 제안, 12/9 뒤)

**G-039·G-041 관리자 여러 서명과 교체 유예.** Config 끝에 `admins: [Pubkey; 3], admin_threshold: u8`. 계정 `Change`(시드 "change" + 번호): 종류(검증 키 교체, 설정 변경, 관리자 교체, 수수료 받는 곳, 멈춤 풀기), 내용, 찬성 비트, `eta`. `propose_change`, `approve_change`(관리자 키 중 하나), `apply_change`(누구나, `enough && now >= eta`, 아니면 `ChangeNotReady`/`NotEnoughAdminVotes`). 켜지면 `set_attestor`, `propose_admin`은 `FeatureOff`. 상환·상각·감액 종결 같은 일상 명령은 관리자 키 하나로 둔다(매입 금융회사의 업무). 멈춤 켜기는 즉시, 풀기는 유예. 설정 변경은 `initialize`와 같은 범위 검사 함수를 쓴다.

**G-016 등록부 연결.** `ext.registry_program`이 있으면 `advance`가 등록부 `claim(fingerprint)`를 CPI로 부른다. 서명은 설정 PDA. 그래서 등록부 `set_financiers`에 설정 PDA가 들어가야 한다. 다른 금융회사가 먼저 잡았으면 CPI가 실패하고 선지급이 되지 않는다. 풀기는 `release_registry_claim()`(관리자, 분쟁 인정 취소일 때만). 등록부 프로그램도 함께 고친다(`programs/registry`, 시험 1개 → 늘림). 지문은 채권 지문이 아니라 허가 지문 기준인지 기획 결정이 필요하다(L214는 "같은 줄"이라 채권 지문으로 제안).

**G-055 지문 키 보관.** 대역: 앱 서버 안 "등록부 운영자" 모듈이 키를 쥐고 `POST /api/registry/fingerprint`(매입 금융회사 역할만)로 원본 허가번호·IMO를 받아 지문만 준다. 요청 기록을 남긴다. OPRF는 조사만. 누가 쥘지는 [미]로 둔다.

**G-033 선장 패스키.** PortCall 끝에 `master_p256: [u8; 33], master_p256_votes: u8`. `enroll_master_passkey(pubkey33)`: 정족수(선장 키 등록과 같은 규칙). `countersign_passkey()`: 같은 거래에 secp256r1 사전 컴파일 명령이 있어야 하고, 그 명령의 공개키가 `master_p256`, 서명한 내용이 `authenticatorData ‖ sha256(clientDataJSON)`이며 clientDataJSON의 challenge가 base64url(채권 지문 ‖ 기항 주소)여야 한다(`PasskeyMismatch`). 정박 중에만(기존 `VesselDeparted`). 관문 2에서는 선지급률을 올리지 않는다. 화면: 선장 화면 "이 휴대전화로 물품 인수 확인(패스키)". 시험: Playwright 가상 인증기. 금지어 29번은 구현 뒤 "패스키 서명은 시연(브라우저 가상 인증기)까지"로.

**G-025 지갑 서명(대역).** 서버: `POST /api/tx/build` → 서명 안 한 거래(base64)와 필요한 서명자 목록. `POST /api/tx/submit` → 받은 서명된 거래를 그대로 보냄. 화면: 역할마다 브라우저가 키를 만들고(IndexedDB, 내보내기 단추) 관리자가 그 키를 회원 등록. 업체·투자자만 먼저. 화면 띠 "지갑: 이 브라우저가 만든 시험 키(합성)". 실제 지갑 연결은 책상 밖.

**G-012·G-014 조사.** 결과물은 문서와 시제품 한 장면이다. Token-2022 기밀 이체 확장으로 금고–업체 이체 금액을 가리는 장면을 로컬 검증기에서 돌릴 수 있는지, 그때 체인에서 할 수 없게 되는 검사(정박 중 납품, 재입항, 만기·연체) 목록. 5.1절 결론("체인에 남길 수 있는 것은 허가 지문과 한도용 합계 정도")을 바꾸지 않는다.

### 3.6 앱·도구 (설계 제안)

**G-030 PORT-MIS 가져오기.** `tools/portmis_import.py --in data/portmis/calls.csv --since YYYY-MM-DD --out <json>`. 칸: vessel(고유번호), callsign, name, flag, arr, dep, berth, agent, `origin`("실제" 또는 "합성"). 서버 `POST /api/public-calls/import`(운영자). 규칙: `origin=실제` 줄의 배에는 합성 채권·연체·경보를 붙이지 않는다(서버가 `RealVesselSynthetic`로 거절). 실제 줄은 화면에 체류 시간만(금지어 84·101).

**G-032 자리 0 대조 스크립트.** `tools/portcall_match.py --chain <api json> --public <가져온 json> --window-hours 6`. 체인 기항마다 후보: 같은 호출부호이고 입항 시각 차가 창 안인 공개 줄. 결과 `match`(1건), `none`, `many`와 이유(선명 불일치, 시각 창 밖, 공개 줄 없음). 서명은 하지 않는다. 운영자 화면 `Vessels.tsx`에 후보와 이유를 보이고 "공개 기록과 맞습니다, 서명" 단추는 사람이 누른다. 문구: "대조 스크립트가 후보를 찾았습니다. 서명은 운영자가 합니다." 금지어 87번은 "스크립트가 후보를 찾고 운영자가 서명한다"로 고친다.

**G-029·G-027·G-028 경보 셋.** (가) `tools/own_alerts.py --ledger <reconcile 결과> --calls <가져온 json>`: 업체 자기 채권 중 만기 지남 + 그 배 입항 → 한 줄. 업체 장부 화면에도. (나) 채무자 단위: 서버가 확인된 채무자 ↔ 배 색인(그 채무자가 발주한 채권의 배)을 두고, 그 채무자에 미결 연체가 있을 때 색인의 다른 배 입항이 확정되면 매입 금융회사 화면에만 경보. 대리점이 같다는 것만으로는 걸지 않는다(금지어 12·13). (다) 선석 배정: `data/portis/berth_schedule_synth.csv`(합성, 입항 예정 시각) → 예정 n일 전 경보, 화면에 "합성 선석 표(포트아이 접근은 확인하지 못했습니다)".

**G-031 AIS 대역.** `data/ais/positions_synth.csv`(합성 MMSI, 시각, 위도, 경도). `tools/ais_check.py`가 부산 정박 구역 다각형 안 체류 창을 만들어 PORT-MIS 입출항과 6시간 넘게 어긋나면 "사람 확인". 실제 AIS는 쓰지 않는다.

**G-034 외상 장부.** 업체 화면 `#/s/receivables`. 한 줄: 납품일, 배(이름표), 허가 신청번호(가림), 줄 번호, 송장번호, 발주 회사, 액면, 만기, ①~⑦ 칩, 입금 상태(전액·부분·없음·만기 지남), 다음 할 일. 원천은 앱 채권 + `reconcile.py` 결과. 문구: "업체 자신의 장부입니다. 점수에 들어가지 않습니다. 줄이는 시간은 재지 않았습니다."

**G-035 입금 미배분.** 은행 CSV 한 줄을 "미배분"으로 묶어 두고, 매입 금융회사가 송장별 금액을 나눠 적어 합이 맞을 때만 송장마다 `repay_note`. 나누는 동안 그 송장들에 G-007 `set_hold(1)`. 같은 `ref`는 한 번만(기존 규칙).

**G-037 연체 등록 묶음.** `tools/overdue_bundle.py`: 만기 뒤 90일 넘은 송장만. 증빙 다섯(허가서, 입항 기록, 인수 확인, 송장, 입금 내역)의 파일 이름·해시, 사전 통지 초안, 이의 기간 날짜, 분쟁·소송 중이면 제외. 문구: "등록 신청은 업체가 조회회사에 직접 합니다. 외국 법인 등록 가능 여부는 확인하지 않았습니다."

**G-038 일곱 질문 묶음.** `GET /api/notes/:fp/bundle?format=md|zip`(업체·매입 금융회사). 질문마다 서류 이름, 해시, 대조자 자리, 시각, 없으면 "미확인". ④는 칸이 없으면 늘 미확인. 맨 위에 "정족수는 매입 금융회사 안의 두 사람 확인 기록이고 독립 확인이 아닙니다."

**G-051 양도 통지서.** `GET /api/notices/:batch?format=md`. 매입 묶음(달 단위) × 공급업체–채무자 쌍마다 1장. 칸: 양도인, 양수인, 송장 목록, 확정일자 칸(빈칸, 공증인이 채움), 둘째 길 문장(5.3절 L244 그대로). 해시는 G-003 `notice_hash`로 체인에 남길 수 있다. 문구: "통지는 양도 뒤에 합니다(대법원 2000다2627)."

**G-044·G-047·A-041.** 체인 밖 sqlite 표 셋: `parties`(채권별 다섯 이름), `kyc`(채무자 고객확인), `master_names`(선장 이름–키, 지우기 `DELETE /api/masters/:key`).

**G-026·G-021 모의실험.** `sim/pilot_v6.py` 4절을 첫해 조건(70%, 모두 B 1.2%, 준비금 0.5%)으로 다시 돌린다. `sim/stop_triggers.py`: 회전별 연체율·감액률·회수 기간의 3개월 이동평균 분포에서 멈춤 기준값 후보와, 그 기준이 6.3절 경로에서 선순위 손실 확률을 얼마나 줄이는지.

## 4. 구현 흐름 나누기

규칙: 프로그램 흐름(S4~S8)은 한 번에 하나만 돈다. 앞 흐름이 병합된 뒤 다음을 시작한다. 각 묶음은 기존 126개를 네이티브와 바이트코드에서 모두 통과하고 새 시험을 더한다. 앱·도구 흐름(S1~S3)은 파일이 겹치지 않아 함께 돈다.

| 흐름 | 순서 | 항목 | 만지는 파일 | 12/9 전 |
|---|---|---|---|---|
| S1 앱 잔여 화면 | 병렬, 바로 | B-014 15번, A-127, A-108(http 합성 자료), B-034, B-051, B-007, A-041, B-088(체인 밖), A-025, A-023, A-202, A-010, A-047, A-059, A-104, B-029, B-037, B-038, G-044, G-047, 측정 세 지표 | `app/server/src/{bootstrap,views,store,ops}.ts`, `app/shared/types.ts`, `app/web/src/pages/{NoteDetail,public/VesselPage,public/DebtorPage,attestor/Review,supplier/PermitWizard,operator/*}.tsx`, `app/web/src/components/{DemoParts,NoteList,ActionBar,Wake}.tsx`, `app/web/src/api/mock/*`, e2e 새 파일 `51-*.test.mjs` | 됨직함. 위험 낮음 |
| S2 체인 밖 묶음과 장부 | 병렬, 바로 | G-034, G-035(체인 밖 부분), G-036, G-037, G-038, G-050, G-051, G-052, B-035 | 새 파일만: `tools/{overdue_bundle,policy_bundle,precheck,export_party}.py`, `tools/test_bundles.py`, `app/server/src/{bundles,notices,unallocated}.ts`, `app/shared/bundles.ts`, `app/web/src/pages/supplier/Receivables.tsx`, `app/web/src/pages/operator/Notices.tsx`. 한 줄씩: `app/server/src/app.ts`(경로 등록), `app/web/src/App.tsx`(화면 경로). `App.tsx`·`app.ts`는 S2가 주인, S1·S3은 S2 병합 뒤 한 줄 추가 | 일부(G-037, G-038, G-051) |
| S3 공개 원천 대역·경보·모의실험 | 병렬, 바로 | G-030, G-032, G-029, G-027, G-028, G-031, G-026(모의), G-021(모의), G-054 | `tools/{portmis_import,portcall_match,own_alerts,berth_alert,ais_check}.py`, `tools/test_sources.py`, `data/portis/berth_schedule_synth.csv`, `data/ais/positions_synth.csv`, `app/server/src/sources.ts`, `app/web/src/pages/attestor/Vessels.tsx`, `sim/{pilot_v6,stop_triggers}.py`, `sim/results/*`, `scripts/ci_local.sh`, `scripts/check_docs.mjs`(모의 숫자 대조) | 일부(G-030, G-032) |
| S4 프로그램 P1 작은 검사 | 프로그램 1번 | ConfigExt 바탕, G-006, G-008, G-011, G-013(프로그램+서버), G-015, G-018, G-023, G-046, G-049 | `programs/hangjeok/src/{lib,state,errors,events}.rs`, `programs/hangjeok/tests/{common/mod.rs, ext_p1.rs}`, `app/lib/src/{accounts,instructions,constants,errors.generated}.ts`, `app/lib/test/*`, `app/server/src/{params,validator,keys}.ts`, `tools/fingerprint.py`, `scripts/finalize_upgrade.sh`. G-015만 `flow.mjs`·시험 공용의 초기화 계정을 바꾼다 | 가지에서만. 병합은 12/9 뒤 권장 |
| S5 프로그램 P2 심사 칸 | 프로그램 2번 | G-003, G-001, G-002, G-004, G-005, G-009, G-007 + 앱 연결(`review.ts`의 ⑦ 체크를 체인 서명으로, 선지급 대기열) | 위 프로그램 파일, `tests/ext_p2.rs`, `app/lib/src/*`, `app/server/src/{review,ops}.ts`, `app/web/src/pages/{attestor/Review,operator/AdvanceQueue}.tsx`(S1 병합 뒤) | 아니오 |
| S6 프로그램 P3 돈의 길 | 프로그램 3번 | G-043, G-010, G-017, G-022, G-040, G-042 + 앱 단추 | 프로그램 파일, `tests/ext_p3.rs`, `app/lib/src/*`, `app/server/src/ops.ts`, `app/web/src/pages/investor/*`, 업체 대시보드 | 아니오 |
| S7 프로그램 P4 한도·멈춤·수익 | 프로그램 4번 | G-019, G-020, G-021, G-024, G-045 | 프로그램 파일, `tests/ext_p4.rs`, `app/lib/src/*`, `app/server/src/views.ts`, 풀·공개 화면 | 아니오 |
| S8 P5 권한·외부 연결 | 프로그램 5번(L) | G-039, G-041, G-016(+등록부), G-055, G-033, G-025(앱 부분은 S5와 함께 돌 수 있음), G-012·G-014 조사, G-053(책상 밖) | 프로그램 두 벌, `programs/registry/*`, `app/server/src/{tx,registry}.ts`, `app/web/src/lib/wallet.ts`, 선장 화면 새 파일 | 아니오 |

묶음마다 함께 할 문서 일(각 흐름 안에서): 기획서 8절 숫자(명령, 오류, 시험, .so 크기, 임대료), 해당 "설계" 문장, `부록_하지않는말.md` 해당 번호, `app/README.md`·`docs/app-design.md`, `scripts/check_docs.mjs`의 숫자. 흐름 실행 기록(`runs/local-2026-12-03T18-21-39-606Z.json`)은 ConfigExt를 부르지 않으면 그대로 맞는다. G-015만 흐름을 다시 돌리게 만든다.

### 12/9 제출과의 관계

- 오늘은 12/7이다. 제출 후보 태그 `submission-candidate-2026-12-07`이 있다. S1~S3은 체인 밖이라 숫자를 바꾸지 않는다. 12/8 저녁까지 통과한 것만 병합하고, 넘으면 태그로 낸다.
- 프로그램 흐름(S4~S8)은 12/9 전에 master에 넣지 않기를 권한다. 넣으면 기획서·대본·금지어 34번의 숫자(35·52·126·143·31·77, 804,344바이트, 약 4.14 SOL)와 바이트코드 실행 기록이 한꺼번에 낡는다.
- S4를 12/9 전에 꼭 넣는다면 G-015(초기화 계정 변경)는 빼고, ConfigExt 0 기본으로 흐름 기록을 그대로 두며, 같은 커밋에서 8절 숫자를 고친다.

## 5. 큰 위험 다섯

1. **숫자 연쇄.** 프로그램 명령 하나가 기획서 8절, 1절, 12절 대본, 금지어 34번, README, `check_docs.mjs`, 바이트코드 기록, 개발망 임대료를 함께 바꾼다. 12/9 전 병합은 제출본을 거짓으로 만들 수 있다. 대응: 프로그램은 가지에서, 제출은 태그로.
2. **계정 배치 깨짐.** `Params`가 `Config` 가운데 있고 앱 lib·흐름 스크립트가 각자 해독기를 쓴다. 칸을 잘못 넣으면 화면·흐름·재생이 조용히 틀린 값을 읽는다. 대응: ConfigExt를 끝에, 0=현행, 해독기 길이 시험.
3. **"설계" 문장과 금지어의 뒤집힘.** 구현하면 29·72·74·87·98·109·133번이 틀린 말이 되고, 문서를 먼저 고치면 코드보다 앞선다. 대응: 코드와 문서를 같은 커밋에서, `check_docs`에 새 옛 주장 추가.
4. **실제 배와 합성 기록의 경계.** PORT-MIS 가져오기·AIS·선석 대역이 실제 배 줄에 합성 채권·연체·경보를 붙일 수 있다(금지어 84·101, 10절 마지막 줄). 대응: 줄마다 `origin`, 서버 거절, 시험.
5. **시험 틀의 한계와 재검토 없음.** 네이티브 시험(builtin 실행)에는 ProgramData, secp256r1 사전 컴파일, 영지식 증명 프로그램이 없을 수 있어 G-015·G-016·G-033·G-012는 검증기 시험으로만 돈다. 새 관리자 권한(수수료 인출, 설정 변경, 부채 상계, 보류)은 공격면을 넓히는데 6회차 뒤 코드는 재검토를 받지 않았다. 대응: 묶음마다 모의 코드 검토(A-195)와 공격 시험을 같이 넣는다.
