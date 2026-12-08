//! 7회차 추가 설정 P1(보충 기획 3.0·3.1절): 설정 확장(`ConfigExt`)과 작은 검사들. 항목마다 켰을 때 되는 것과 막히는 공격을 본다.
//! 모든 칸이 0(부르지 않음)이면 지금 동작이라는 것은 기존 시험 전부가 그대로 통과하는 것으로 본다.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_keypair::Keypair;
use anchor_lang::prelude::Pubkey;
use solana_signer::Signer;

const IMO: u32 = 9074729;

fn params(f: impl FnOnce(&mut Params)) -> Params {
    let mut p = default_params();
    f(&mut p);
    p
}

fn ext(f: impl FnOnce(&mut ConfigExt)) -> ConfigExt {
    let mut x = ConfigExt::default();
    f(&mut x);
    x
}

/// 서류를 붙이고 자리 1·2가 대조한다(자리 고정 0b110에서도 되는 길).
async fn receipt12(e: &mut Env, s: &Keypair, n: u8) {
    e.attach_receipt(s, n, [5; 32]).await.unwrap();
    e.verify_doc(1, n).await.unwrap();
    e.verify_doc(2, n).await.unwrap();
}

// ───────────── 설정 확장 ─────────────

#[tokio::test]
async fn ext_is_zero_unless_set_and_is_set_once_before_the_pool() {
    // 부르지 않으면 모든 칸이 0이다(기존 흐름·시험이 그대로 도는 이유)
    let mut e = Env::new().await;
    assert_eq!(e.config().await.ext, ConfigExt::default());
    // 풀을 만든 뒤에는 정하지 못한다
    assert_err(e.init_config_ext(ext(|x| x.overdue_admin_only = true)).await, HjError::ExtAlreadySet);

    let mut e = Env::bare().await;
    e.initialize(default_params()).await.unwrap();
    // 관리자만 정한다
    let stranger = Keypair::new();
    let payer = e.ctx.payer.pubkey();
    e.send(&[transfer_sol(&payer, &stranger.pubkey(), 1_000_000_000)], &[]).await.unwrap();
    assert_err(e.init_config_ext_by(&stranger, ext(|x| x.overdue_admin_only = true)).await, HjError::Unauthorized);
    // 자리 고정은 정족수(2)를 채울 수 있는 자리 수 이상이어야 하고, 자리는 셋뿐이다
    assert_err(e.init_config_ext(ext(|x| x.doc_attestor_mask = 0b100)).await, HjError::BadParams);
    assert_err(e.init_config_ext(ext(|x| x.doc_attestor_mask = 0b1110)).await, HjError::BadParams);
    // 물러난 키 목록은 프로그램이 적는 칸이다
    assert_err(e.init_config_ext(ext(|x| x.retired_attestors[0] = Keypair::new().pubkey())).await, HjError::BadParams);
    // 받은 `set` 값은 쓰지 않는다
    e.init_config_ext(ext(|x| {
        x.set = false;
        x.doc_attestor_mask = 0b110;
        x.require_supplier_consent = true;
    }))
    .await
    .unwrap();
    let c = e.config().await;
    assert!(c.ext.set && c.ext.require_supplier_consent && !c.ext.overdue_admin_only);
    assert_eq!(c.ext.doc_attestor_mask, 0b110);
    // 두 번째는 거절(값을 바꾸는 길은 없다)
    assert_err(e.init_config_ext(ConfigExt::default()).await, HjError::ExtAlreadySet);
    e.init_pool().await.unwrap();
}

#[tokio::test]
async fn new_commands_are_off_unless_their_switch_is_on() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    let a1 = e.att[1].insecure_clone();
    assert_err(e.set_debtor_key(&a1, 1, gkey(1)).await, HjError::FeatureOff);
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_err(e.consent_settle_short(&s, 1, 1).await, HjError::FeatureOff);
}

// ───────────── G-006 서류 대조 자리 고정 ─────────────

#[tokio::test]
async fn g006_only_the_review_seats_sign_document_and_payment_checks() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.doc_attestor_mask = 0b110)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.attach_receipt(&s, 1, [5; 32]).await.unwrap();
    // 공격: 자리 0(운영자의 입항 대조 키)이 서류 대조 정족수에 들어가 한 사람 확인을 두 사람 확인으로 만든다
    assert_err(e.verify_doc(0, 1).await, HjError::SeatNotAllowed);
    e.verify_doc(1, 1).await.unwrap();
    assert_eq!(e.note(1).await.evidence, 0);
    e.verify_doc(2, 1).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.evidence, n.doc_votes), (1, 0b110));
    // 입금 확인도 같은 자리만
    e.register60(&s, 2, IMO, arrival, 10_000 * USDC).await.unwrap();
    receipt12(&mut e, &s, 2).await;
    e.record_payment(&s, 2, IMO, 10_000 * USDC).await.unwrap();
    assert_err(e.attest_paid(0, 2).await, HjError::SeatNotAllowed);
    let now = e.now;
    assert_err(e.attest_paid_on(0, 2, now, [8; 32], None).await, HjError::SeatNotAllowed);
    e.attest_paid(1, 2).await.unwrap();
    e.attest_paid(2, 2).await.unwrap();
    assert_eq!(e.note(2).await.paid_votes, 0b110);
    // 분쟁 제기는 바꾸지 않는다(자리 0도 서명한다)
    e.open_dispute(1, IMO).await.unwrap();
    assert_eq!(e.note(1).await.status, ST_DISPUTED);
}

// ───────────── G-049 물러난 키 ─────────────

#[tokio::test]
async fn g049_a_retired_key_cannot_come_back_in_another_seat() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.attach_receipt(&s, 1, [5; 32]).await.unwrap();
    // 자리 1의 키가 대조 서명을 하나 넣는다
    e.verify_doc(1, 1).await.unwrap();
    let old = e.att[1].pubkey();
    // 공격: 관리자가 자리 1을 새 키로 바꾸고 옛 키를 자리 2에 올려 같은 사람이 둘째 표를 넣는다
    let fresh = Keypair::new();
    e.admin_ix(&admin, hangjeok::instruction::SetAttestor { index: 1, attestor: fresh.pubkey() }).await.unwrap();
    assert_eq!(e.config().await.ext.retired_attestors[5], old);
    assert_err(e.admin_ix(&admin, hangjeok::instruction::SetAttestor { index: 2, attestor: old }).await, HjError::AttestorRetired);
    // 옛 자리로 되돌리는 것도 막힌다(키를 잃었다며 바꾼 뒤 되살리지 못한다)
    assert_err(e.admin_ix(&admin, hangjeok::instruction::SetAttestor { index: 1, attestor: old }).await, HjError::AttestorRetired);
    let n = e.note(1).await;
    assert_eq!((n.doc_votes, n.evidence), (0b010, 0));
    // 빈 자리(기본 키)는 목록에 막히지 않는다
    e.admin_ix(&admin, hangjeok::instruction::SetAttestor { index: 0, attestor: Pubkey::default() }).await.unwrap();
    // 한계: 목록은 최근 6개만 둔다. 자리 0을 여섯 번 더 바꾸면 처음 물러난 키가 목록에서 빠진다
    for _ in 0..6 {
        let k = Keypair::new().pubkey();
        e.admin_ix(&admin, hangjeok::instruction::SetAttestor { index: 0, attestor: k }).await.unwrap();
    }
    assert!(!e.config().await.ext.retired_attestors.contains(&old));
    e.admin_ix(&admin, hangjeok::instruction::SetAttestor { index: 2, attestor: old }).await.unwrap();
}

// ───────────── G-008 입금 확인의 은행 입금일 ─────────────

#[tokio::test]
async fn g008_payment_checks_count_on_time_by_the_bank_date() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let delivery = e.now;
    for n in 1..=3 {
        e.register60(&s, n, IMO, arrival, 10_000 * USDC).await.unwrap();
        e.receipt(&s, n).await.unwrap();
    }
    // 줄 2: 제때 신고하고 옛 경로(신고 시각)로 한 표. 입금일을 적는 표와 섞지 않는다
    e.advance_days(30).await;
    e.record_payment(&s, 2, IMO, 10_000 * USDC).await.unwrap();
    e.attest_paid(1, 2).await.unwrap();
    let now = e.now;
    assert_err(e.attest_paid_on(2, 2, now, [8; 32], None).await, HjError::PaidOnMismatch);

    // 줄 1: 업체가 만기+유예 뒤(70일째)에 신고했다. 신고 시각으로 세는 옛 경로는 늦은 건이라 서명하지 않는다
    e.advance_days(40).await;
    e.record_payment(&s, 1, IMO, 10_000 * USDC).await.unwrap();
    assert_err(e.attest_paid(1, 1).await, HjError::BadStatus);
    // 은행 내역의 입금일은 납품 50일 뒤(만기 안)였다. 첫 서명이 입금일과 송금 참조를 정한다
    let paid_on = delivery + 50 * DAY;
    e.attest_paid_on(1, 1, paid_on, [8; 32], None).await.unwrap();
    // 입금일 없는 옛 서명을 섞지 못한다
    assert_err(e.attest_paid(2, 1).await, HjError::PaidOnMismatch);
    // 공격(모의 검토 H-1): 한 자리가 다른 입금일로 서명한다. 다른 값의 표는 서로 더해지지 않는다. 정족수 전이면 앞선 표를
    // 지우고 새 값으로 다시 모으므로, 틀린 날짜로 먼저 서명한 한 자리가 채권을 영영 닫지 못하게 만들지는 못한다
    e.attest_paid_on(2, 1, paid_on + DAY, [8; 32], None).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.paid_votes, n.paid_votes_on), (0b100, paid_on + DAY));
    e.attest_paid_on(1, 1, paid_on, [8; 32], None).await.unwrap();
    assert_eq!(e.note(1).await.paid_votes, 0b010);
    e.attest_paid_on(0, 1, paid_on, [8; 32], None).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.paid_votes, n.paid_votes_on, n.remit_ref), (0b011, paid_on, [8; 32]));
    // 정족수가 모인 뒤에는 다른 입금일·송금 참조로 바꾸지 못한다
    assert_err(e.attest_paid_on(2, 1, paid_on + DAY, [8; 32], None).await, HjError::PaidOnMismatch);
    assert_err(e.attest_paid_on(2, 1, paid_on, [9; 32], None).await, HjError::PaidOnMismatch);
    // 제때 받은 건이라 쌍의 '입금으로 닫힌 거래'가 하나 는다(셋째 표가 와도 다시 세지 않는다)
    e.attest_paid_on(2, 1, paid_on, [8; 32], None).await.unwrap();
    assert_eq!(e.note(1).await.paid_votes, 0b111);
    assert_eq!(e.pair(&s.pubkey(), &n.group_key).await.closed_paid, 1);

    // 줄 3: 입금일은 납품 뒤이고 지금보다 앞이어야 한다. 만기+유예 뒤 입금일이면 늦은 건이라 서명하지 않는다
    e.record_payment(&s, 3, IMO, 10_000 * USDC).await.unwrap();
    let now = e.now;
    assert_err(e.attest_paid_on(1, 3, now + 1, [8; 32], None).await, HjError::BadPaidOn);
    assert_err(e.attest_paid_on(1, 3, delivery - 1, [8; 32], None).await, HjError::BadPaidOn);
    assert_err(e.attest_paid_on(1, 3, delivery + 66 * DAY, [8; 32], None).await, HjError::BadStatus);
    assert_eq!(e.pair(&s.pubkey(), &n.group_key).await.closed_paid, 1);
}

#[tokio::test]
async fn g008_a_dated_check_also_clears_an_overdue_line() {
    // 연체로 표시된 뒤 받은 줄: 입금일 서명이 정족수가 되고 배 계정을 붙이면 미결 연체가 풀린다(첫 거래로는 세지 않는다)
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let delivery = e.now;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_eq!(e.vessel(IMO).await.overdue_open, 1);
    e.advance_days(4).await;
    e.record_payment(&s, 1, IMO, 10_000 * USDC).await.unwrap();
    let paid_on = delivery + 68 * DAY;
    e.attest_paid_on(1, 1, paid_on, [8; 32], None).await.unwrap();
    e.attest_paid_on(2, 1, paid_on, [8; 32], Some(IMO)).await.unwrap();
    let (n, v) = (e.note(1).await, e.vessel(IMO).await);
    assert_eq!((v.overdue_open, n.prev_status), (0, ST_REPAID));
    assert_eq!(e.pair(&s.pubkey(), &n.group_key).await.closed_paid, 0);
}

// ───────────── G-011 연체 표시 권한 ─────────────

#[tokio::test]
async fn g011_only_the_financier_changes_overdue_status_but_anyone_impairs() {
    let mut e = Env::with_ext(params(|p| p.posting_lag_secs = 10 * 86_400), ext(|x| x.overdue_admin_only = true)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.register60(&s, 2, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    // 입금 반영 기간 안: 지금과 같다(연체 원금만, 다시 부르면 PostingLagNotOver)
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
    assert_err(e.mark_overdue(1, IMO).await, HjError::PostingLagNotOver);
    // 반영 기간 뒤: 남은 상태·점수를 바꾸지 못한다(꺼져 있으면 누구나 바꾼다)
    e.advance_days(11).await;
    assert_err(e.mark_overdue(1, IMO).await, HjError::Unauthorized);
    let (n, v) = (e.note(1).await, e.vessel(IMO).await);
    assert_eq!((n.status, n.impaired, v.overdue_open, v.score), (ST_ADVANCED, true, 0, 500));
    // 선지급하지 않은 줄도 남은 표시하지 못한다
    assert_err(e.mark_overdue(2, IMO).await, HjError::Unauthorized);
    // 매입 금융회사(관리자)는 바꾼다. 연체 원금은 두 번 들어가지 않는다
    let admin = e.admin.insecure_clone();
    e.mark_overdue_by(&admin, 1, IMO).await.unwrap();
    e.mark_overdue_by(&admin, 2, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((e.note(1).await.status, e.note(2).await.status, v.overdue_open), (ST_OVERDUE, ST_OVERDUE, 2));
    assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
}

#[tokio::test]
async fn g011_anyone_still_impairs_a_lapsed_advance_so_nobody_leaves_first() {
    // 켜도 6회차 G1 장치는 그대로다: 반영 기간이 지난 뒤 처음 부르는 남의 호출도 연체 원금을 넣는다
    let mut e = Env::with_ext(params(|p| p.posting_lag_secs = 10 * 86_400), ext(|x| x.overdue_admin_only = true)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance_days(80).await;
    e.mark_overdue(1, IMO).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.status, n.impaired), (ST_ADVANCED, true));
    assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
}

// ───────────── G-013 발주 회사 지문은 매입 금융회사가 ─────────────

#[tokio::test]
async fn g013_the_supplier_does_not_write_the_debtor_fingerprint() {
    let gate2 = params(|p| p.require_confirmed_debtor = true);
    let mut e = Env::with_ext(gate2, ext(|x| x.debtor_key_by_financier = true)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 공격: 업체가 지문 키로 발주 회사 지문을 만들어 적는다(키를 업체가 쥐어야 한다는 뜻)
    assert_err(e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, gkey(1)).await, HjError::DebtorKeyBySupplier);
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, [0; 32]).await.unwrap();
    // 업체도, 입항 대조 자리(0)도 넣지 못한다
    let a0 = e.att[0].insecure_clone();
    let a1 = e.att[1].insecure_clone();
    let a2 = e.att[2].insecure_clone();
    assert_err(e.set_debtor_key(&s, 1, gkey(1)).await, HjError::NotAttestor);
    assert_err(e.set_debtor_key(&a0, 1, gkey(1)).await, HjError::SeatNotAllowed);
    // 심사 담당이 넣고, 대조 전이면 고친다
    e.set_debtor_key(&a1, 1, gkey(1)).await.unwrap();
    e.set_debtor_key(&a2, 1, gkey(2)).await.unwrap();
    e.attach_receipt(&s, 1, [5; 32]).await.unwrap();
    e.verify_doc(1, 1).await.unwrap();
    // 대조 서명이 하나라도 있으면 바꾸지 못한다(대조한 뒤 지문을 바꿔 다른 회사로 사지 못한다)
    assert_err(e.set_debtor_key(&a2, 1, gkey(3)).await, HjError::BadStatus);
    e.verify_doc(2, 1).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.debtor_key, n.debtor_confirmed), (gkey(2), true));
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_eq!(e.note(1).await.group_key, gkey(2));
    // 서류를 바꿔 대조가 지워지면 다시 넣을 수 있다(그 뒤 다시 대조해야 한다)
    e.register_debtor(&s, 2, IMO, arrival, 10_000 * USDC, [0; 32]).await.unwrap();
    e.set_debtor_key(&a1, 2, gkey(1)).await.unwrap();
    e.attach_receipt(&s, 2, [5; 32]).await.unwrap();
    e.verify_doc(1, 2).await.unwrap();
    e.attach_receipt(&s, 2, [6; 32]).await.unwrap();
    e.set_debtor_key(&a1, 2, gkey(3)).await.unwrap();
    assert_eq!(e.note(2).await.debtor_key, gkey(3));
}

// ───────────── G-018 업체 감액 동의 ─────────────

#[tokio::test]
async fn g018_settle_short_needs_the_suppliers_consent() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.require_supplier_consent = true)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (other, _) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    // 선지급 전에는 동의할 것이 없다
    assert_err(e.consent_settle_short(&s, 1, 1_000 * USDC).await, HjError::BadStatus);
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance_days(30).await;
    let (fin, fin_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&fin, &fin_token, &s_token, 1, IMO, 4_000 * USDC).await.unwrap();
    // 공격: 관리자가 업체 동의 없이 감액으로 닫아 업체 몫을 줄인다
    assert_err(e.settle_short(1, IMO, &s_token).await, HjError::SupplierConsentMissing);
    // 다른 업체는 동의하지 못하고, 액면 이상은 동의가 아니다
    assert_err(e.consent_settle_short(&other, 1, 1_000 * USDC).await, HjError::Unauthorized);
    assert_err(e.consent_settle_short(&s, 1, 10_000 * USDC).await, HjError::BadParams);
    assert_err(e.consent_settle_short(&s, 1, 0).await, HjError::ZeroAmount);
    // 동의한 최소 회수액보다 적게 들어왔으면 닫지 못한다
    e.consent_settle_short(&s, 1, 5_000 * USDC).await.unwrap();
    assert_err(e.settle_short(1, IMO, &s_token).await, HjError::SupplierConsentMissing);
    // 업체가 값을 고치면(닫히기 전) 닫는다
    e.consent_settle_short(&s, 1, 4_000 * USDC).await.unwrap();
    e.settle_short(1, IMO, &s_token).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.status, n.short_consent, n.repaid), (ST_REPAID, 4_000 * USDC, 4_000 * USDC));
    assert_err(e.consent_settle_short(&s, 1, 1_000 * USDC).await, HjError::BadStatus);
}

// ───────────── G-023 선순위 예치 가격 ─────────────

#[tokio::test]
async fn g023_a_deposit_during_an_overdue_buys_at_the_exit_price() {
    // 연체 원금 7,500이 있는 풀(풀 현금 2,500 + 미상환 7,500)에 1,000을 넣는다
    for on in [false, true] {
        let mut e = Env::with_ext(default_params(), ext(|x| x.deposit_at_exit_nav = on)).await;
        let arrival = e.vessel_in_port(IMO).await;
        let _ = e.investor(10_000 * USDC).await;
        let (s, s_token) = e.supplier().await;
        e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
        e.receipt(&s, 1).await.unwrap();
        e.advance(&s, &s_token, 1, IMO).await.unwrap();
        e.advance_days(66).await;
        e.mark_overdue(1, IMO).await.unwrap();
        assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
        let (_, _, b_share) = e.investor(1_000 * USDC).await;
        // 끄면 순자산 10,000으로 1,000 지분(비싸게 산다), 켜면 인출과 같은 2,500으로 4,000 지분
        let want = if on { 4_000 * USDC } else { 1_000 * USDC };
        assert_eq!(e.balance(b_share).await, want);
    }
}

#[tokio::test]
async fn g023_no_deposit_when_the_exit_value_is_zero() {
    // 풀 현금을 모두 선지급했고 그 원금이 전부 연체 원금이면 인출 값은 0이다. 켜면 옛 지분이 있는 동안 새 예치를 받지 않는다
    for on in [false, true] {
        let mut e = Env::with_ext(default_params(), ext(|x| x.deposit_at_exit_nav = on)).await;
        let arrival = e.vessel_in_port(IMO).await;
        let _ = e.investor(7_500 * USDC).await;
        let (s, s_token) = e.supplier().await;
        e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
        e.receipt(&s, 1).await.unwrap();
        e.advance(&s, &s_token, 1, IMO).await.unwrap();
        assert_eq!(e.config().await.pool_cash, 0);
        e.advance_days(66).await;
        e.mark_overdue(1, IMO).await.unwrap();
        let (b, b_token) = e.wallet(1_000 * USDC).await;
        e.member(&b.pubkey(), ROLE_INVESTOR).await.unwrap();
        let b_share = e.share_account(&b.pubkey()).await;
        e.approve_investor(&b_share, &b.pubkey(), true).await.unwrap();
        let r = e.deposit(&b, &b_token, &b_share, 1_000 * USDC).await;
        if on {
            assert_err(r, HjError::SeniorWipedOut);
        } else {
            r.unwrap();
        }
    }
}

// ───────────── G-046 수신인 삭감 ─────────────

#[tokio::test]
async fn g046_a_confirmed_debtor_line_can_skip_the_addressee_haircut() {
    // 수신인이 "선장 및 선주"가 아닌 송장 두 줄: 줄 1은 발주 회사를 대조로 확인했고 줄 2는 모른다
    for on in [false, true] {
        let mut e = Env::with_ext(default_params(), ext(|x| x.no_owner_haircut_if_confirmed = on)).await;
        let arrival = e.vessel_in_port(IMO).await;
        let _ = e.investor(100_000 * USDC).await;
        let (s, s_token) = e.supplier().await;
        let (d, due) = (e.now, e.now + 60 * DAY);
        e.register_full(&s, 1, IMO, arrival, 10_000 * USDC, d, due, false, gkey(1)).await.unwrap();
        e.register_full(&s, 2, IMO, arrival, 10_000 * USDC, d, due, false, [0; 32]).await.unwrap();
        for n in [1, 2] {
            e.receipt(&s, n).await.unwrap();
            e.advance(&s, &s_token, n, IMO).await.unwrap();
        }
        // 서류 대조 75%에서 수신인 삭감 5%p. 켜면 확인된 줄만 빼지 않는다(기본은 끔: 발표 숫자 70%)
        let want1 = if on { 7_500 * USDC } else { 7_000 * USDC };
        assert_eq!((e.note(1).await.advance, e.note(2).await.advance), (want1, 7_000 * USDC));
    }
}

// ───────────── G-015 초기화는 업그레이드 권한자만 ─────────────

#[tokio::test]
async fn g015_only_the_upgrade_authority_initializes() {
    let loader = anchor_lang::solana_program::bpf_loader_upgradeable::ID;
    let mut e = Env::bare().await;
    let admin = e.admin.insecure_clone();
    let mint = e.mint.pubkey();
    let attestors = [e.att[0].pubkey(), e.att[1].pubkey(), e.att[2].pubkey()];
    let init = |who: Pubkey, program_data: Pubkey| {
        ix(
            hangjeok::accounts::Initialize {
                admin: who,
                config: config_pda(),
                mint,
                system_program: anchor_lang::system_program::ID,
                program_data,
            },
            hangjeok::instruction::Initialize { attestors, threshold: 2, port_code: *b"KRPUS", params: default_params() },
        )
    };
    // 공격: 배포를 보고 남이 먼저 초기화해 관리자 자리를 차지한다(설정 계정 선점)
    let squatter = Keypair::new();
    let payer = e.ctx.payer.pubkey();
    e.send(&[transfer_sol(&payer, &squatter.pubkey(), 1_000_000_000)], &[]).await.unwrap();
    assert_err(e.send(&[init(squatter.pubkey(), program_data_pda())], &[&squatter]).await, HjError::NotUpgradeAuthority);
    // 공격: 자기가 배포한 다른 프로그램의 프로그램 데이터 계정(권한 = 자기)을 넘긴다 → 주소가 이 프로그램의 것이 아니다
    let fake = Keypair::new().pubkey();
    e.put_account(fake, program_data_bytes(Some(squatter.pubkey())), loader);
    assert_eq!(err_code(&e.send(&[init(squatter.pubkey(), fake)], &[&squatter]).await), Some(2006), "ConstraintSeeds");
    // 공격: 업그레이드 로더가 주인이 아닌 계정이 그 주소에 있다(로더 밖에서 배포한 판) → 주인 검사
    e.put_account(program_data_pda(), program_data_bytes(Some(squatter.pubkey())), anchor_lang::system_program::ID);
    assert_eq!(err_code(&e.send(&[init(squatter.pubkey(), program_data_pda())], &[&squatter]).await), Some(2004), "ConstraintOwner");
    // 프로그램 데이터가 아닌 머리(상태 태그 2)는 권한이 없는 것으로 본다
    let mut bad = program_data_bytes(Some(squatter.pubkey()));
    bad[0] = 2;
    e.put_account(program_data_pda(), bad, loader);
    assert_err(e.send(&[init(squatter.pubkey(), program_data_pda())], &[&squatter]).await, HjError::NotUpgradeAuthority);
    // 권한을 이미 고정했으면(없음) 아무도 초기화하지 못한다
    e.put_account(program_data_pda(), program_data_bytes(None), loader);
    assert_err(e.send(&[init(admin.pubkey(), program_data_pda())], &[&admin]).await, HjError::NotUpgradeAuthority);
    // 권한을 다른 키로 넘긴 뒤에는 옛 배포 키도 못 한다
    e.put_account(program_data_pda(), program_data_bytes(Some(squatter.pubkey())), loader);
    assert_err(e.send(&[init(admin.pubkey(), program_data_pda())], &[&admin]).await, HjError::NotUpgradeAuthority);
    // 업그레이드 권한자 = 관리자면 된다. 설정 계정은 하나라 두 번째는 실패한다
    e.put_account(program_data_pda(), program_data_bytes(Some(admin.pubkey())), loader);
    e.send(&[init(admin.pubkey(), program_data_pda())], &[&admin]).await.unwrap();
    assert_eq!(e.config().await.admin, admin.pubkey());
    assert!(e.send(&[init(admin.pubkey(), program_data_pda())], &[&admin]).await.is_err());
    // 초기화 뒤 권한을 고정해도(finalize_upgrade.sh) 풀은 그대로 만든다
    e.put_account(program_data_pda(), program_data_bytes(None), loader);
    e.init_pool().await.unwrap();
}
