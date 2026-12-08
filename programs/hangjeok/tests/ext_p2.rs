//! 7회차 추가 설정 P2(보충 기획 3.2절): 심사 칸. 질문별 서명(G-003), ④ 적재 완료(G-001), ⑦ 양도 가능성(G-002),
//! 매입 승인과 거두기(G-004·005), 금융 미사용 표시(G-009), 보류(G-007). 모든 칸이 0이면 지금 동작이라는 것은 기존 시험이 본다.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

const IMO: u32 = 9074729;
const FACE: u64 = 10_000 * USDC;

fn ext(f: impl FnOnce(&mut ConfigExt)) -> ConfigExt {
    let mut x = ConfigExt::default();
    f(&mut x);
    x
}

/// 질문별 서명을 켠 설정에서 ②③을 자리 1·2가 대조한다(서류 증빙).
async fn q23(e: &mut Env, s: &Keypair, n: u8) {
    e.attach_receipt(s, n, [5; 32]).await.unwrap();
    for q in [2, 3] {
        e.attest_question(1, n, q).await.unwrap();
        e.attest_question(2, n, q).await.unwrap();
    }
}

async fn q_doc(e: &mut Env, s: &Keypair, n: u8, q: u8) {
    e.attach_question_doc(s, n, q, [40 + q; 32]).await.unwrap();
    e.attest_question(1, n, q).await.unwrap();
    e.attest_question(2, n, q).await.unwrap();
}

#[tokio::test]
async fn p2_settings_are_checked_and_new_commands_are_off_by_default() {
    let mut e = Env::bare().await;
    e.initialize(default_params()).await.unwrap();
    // ④·⑦ 정족수 요구는 질문별 서명 없이는 채울 수 없다. 매입 승인을 요구하면 유효 기간 상한이 있어야 한다
    assert_err(e.init_config_ext(ext(|x| x.require_q7 = true)).await, HjError::BadParams);
    assert_err(e.init_config_ext(ext(|x| x.require_q4 = true)).await, HjError::BadParams);
    assert_err(e.init_config_ext(ext(|x| x.require_approval = true)).await, HjError::BadParams);

    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    e.attach_receipt(&s, 1, [5; 32]).await.unwrap();
    assert_err(e.attach_question_doc(&s, 1, 5, [9; 32]).await, HjError::FeatureOff);
    assert_err(e.attest_question(1, 1, 2).await, HjError::FeatureOff);
    assert_err(e.approve_purchase(1, 1, 86_400).await, HjError::FeatureOff);
    assert_err(e.revoke_approval(&admin, 1).await, HjError::FeatureOff);
    assert_err(e.set_hold(&admin, 1, 1).await, HjError::FeatureOff);
    assert_err(e.clear_hold(&admin, 1, None).await, HjError::FeatureOff);
    // 옛 대조 명령은 그대로 된다
    e.verify_doc(0, 1).await.unwrap();
    e.verify_doc(1, 1).await.unwrap();
    assert_eq!(e.note(1).await.evidence, 1);
}

// ───────────── G-003 질문별 서명 ─────────────

#[tokio::test]
async fn g003_each_question_is_signed_on_its_own_document() {
    let mut e = Env::with_ext(default_params(), ext(|x| {
        x.per_question = true;
        x.doc_attestor_mask = 0b110;
    }))
    .await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register_debtor(&s, 1, IMO, arrival, FACE, gkey(1)).await.unwrap();
    e.attach_receipt(&s, 1, [5; 32]).await.unwrap();
    // 공격: 서명 한 번이 ②③⑤를 한꺼번에 확정하던 옛 길
    assert_err(e.verify_doc(1, 1).await, HjError::FeatureOff);
    // 서류가 없는 질문, 없는 질문 번호, 자리 고정
    assert_err(e.attest_question(1, 1, 5).await, HjError::DocNotAttached);
    assert_err(e.attest_question(1, 1, 6).await, HjError::BadParams);
    assert_err(e.attest_question(0, 1, 2).await, HjError::SeatNotAllowed);
    // 남이 업체 칸에 해시를 붙이지 못한다
    let (other, _) = e.supplier().await;
    assert_err(e.attach_question_doc(&other, 1, 5, [9; 32]).await, HjError::Unauthorized);
    assert_err(e.attach_question_doc(&s, 1, 3, [9; 32]).await, HjError::BadParams);
    // ②만 모여서는 증빙이 아니다. ③까지 모여야 서류 증빙
    e.attest_question(1, 1, 2).await.unwrap();
    e.attest_question(2, 1, 2).await.unwrap();
    assert_eq!(e.note(1).await.evidence, 0);
    e.attest_question(1, 1, 3).await.unwrap();
    e.attest_question(2, 1, 3).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.evidence, n.debtor_confirmed, n.doc_votes), (1, false, 0));
    assert_eq!((n.q_votes[2], n.q_votes[3]), (0b110, 0b110));
    // ⑤ 발주서를 대조해야 채무자가 확인된다
    e.attach_question_doc(&s, 1, 5, [9; 32]).await.unwrap();
    e.attest_question(1, 1, 5).await.unwrap();
    assert!(!e.note(1).await.debtor_confirmed);
    e.attest_question(2, 1, 5).await.unwrap();
    assert!(e.note(1).await.debtor_confirmed);
    // 발주서를 바꾸면 ⑤ 서명과 채무자 확인이 지워진다
    e.attach_question_doc(&s, 1, 5, [10; 32]).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.q_votes[5], n.debtor_confirmed, n.po_hash), (0, false, [10; 32]));
    // 같은 해시를 다시 붙이면 서명은 그대로
    q_doc(&mut e, &s, 1, 5).await;
    e.attach_question_doc(&s, 1, 5, [45; 32]).await.unwrap();
    assert!(e.note(1).await.debtor_confirmed);
    // 양도 통지서(0)는 해시만 남고 서명은 받지 않는다
    e.attach_question_doc(&s, 1, 0, [77; 32]).await.unwrap();
    assert_eq!(e.note(1).await.notice_hash, [77; 32]);
    assert_err(e.attest_question(1, 1, 0).await, HjError::BadParams);
    // 인수증을 바꾸면 ②③과 증빙이 지워진다(⑤ 발주서 대조와 채무자 확인은 남는다)
    e.attach_receipt(&s, 1, [6; 32]).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.evidence, n.q_votes[2], n.q_votes[3], n.q_votes[5], n.debtor_confirmed), (0, 0, 0, 0b110, true));
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::NoEvidence);
    q23(&mut e, &s, 1).await;
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 선지급 뒤에는 붙이지도 서명하지도 못한다
    assert_err(e.attach_question_doc(&s, 1, 7, [1; 32]).await, HjError::BadStatus);
    assert_err(e.attest_question(1, 1, 3).await, HjError::BadStatus);
}

// ───────────── G-001 ④, G-002 ⑦ ─────────────

#[tokio::test]
async fn g001_g002_loading_and_transferability_quorums_gate_the_advance() {
    let mut e = Env::with_ext(default_params(), ext(|x| {
        x.per_question = true;
        x.require_q4 = true;
        x.require_q7 = true;
    }))
    .await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    q23(&mut e, &s, 1).await;
    // ④·⑦ 정족수 없이 선지급하지 않는다
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::QuestionUnconfirmed);
    q_doc(&mut e, &s, 1, 7).await;
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::QuestionUnconfirmed);
    // 한 사람 서명은 정족수가 아니다
    e.attach_question_doc(&s, 1, 4, [44; 32]).await.unwrap();
    e.attest_question(0, 1, 4).await.unwrap();
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::QuestionUnconfirmed);
    e.attest_question(1, 1, 4).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_eq!(e.note(1).await.status, ST_ADVANCED);
}

// ───────────── G-004 매입 승인, G-005 거두기 ─────────────

#[tokio::test]
async fn g004_g005_purchase_approval_expires_and_can_be_revoked() {
    let three_days = 3 * 86_400;
    let mut e = Env::with_ext(default_params(), ext(|x| {
        x.require_approval = true;
        x.approval_max_secs = three_days;
    }))
    .await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    // 증빙 전에는 승인하지 않는다
    assert_err(e.approve_purchase(1, 1, 86_400).await, HjError::NoEvidence);
    e.receipt(&s, 1).await.unwrap();
    // 대조 정족수만으로는 사지 않는다(대조 서명을 매입 승인으로 쓰던 운영 규칙이 명령이 됐다)
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::PurchaseNotApproved);
    // 유효 기간은 0보다 크고 상한 이하
    assert_err(e.approve_purchase(1, 1, three_days + 1).await, HjError::BadParams);
    assert_err(e.approve_purchase(1, 1, 0).await, HjError::BadParams);
    // 공격: 업체·외부인은 승인하지 못한다
    let i = ix(
        hangjeok::accounts::VerifyDocument { attestor: s.pubkey(), config: config_pda(), note: note_pda(&fp(1)) },
        hangjeok::instruction::ApprovePurchase { valid_secs: 86_400 },
    );
    assert_err(e.send(&[i], &[&s]).await, HjError::NotAttestor);
    // 첫 서명이 기한을 정하고(2일) 뒤 서명은 짧은 쪽(1일)으로 줄인다
    e.approve_purchase(1, 1, 2 * 86_400).await.unwrap();
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::PurchaseNotApproved);
    e.approve_purchase(2, 1, 86_400).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.approve_votes, n.approve_until), (0b110, e.now + 86_400));
    // 기한이 지나면 사지 않는다
    e.advance_days(2).await;
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::ApprovalExpired);
    // 기한 뒤의 서명은 처음부터 다시 모은다
    e.approve_purchase(0, 1, three_days).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.approve_votes, n.approve_until), (0b001, e.now + three_days as i64));
    e.approve_purchase(1, 1, three_days).await.unwrap();
    // 거두기: 업체는 못 하고, 검증 키 하나나 관리자가 한다. 줄은 그대로 남는다
    assert_err(e.revoke_approval(&s, 1).await, HjError::NotAttestor);
    let a2 = e.att[2].insecure_clone();
    e.revoke_approval(&a2, 1).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.approve_votes, n.approve_until, n.status, n.evidence), (0, 0, ST_REGISTERED, 1));
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::PurchaseNotApproved);
    // 다시 승인받으면 산다
    e.approve_purchase(1, 1, 86_400).await.unwrap();
    e.approve_purchase(2, 1, 86_400).await.unwrap();
    e.revoke_approval(&admin, 1).await.unwrap();
    e.approve_purchase(1, 1, 86_400).await.unwrap();
    e.approve_purchase(2, 1, 86_400).await.unwrap();
    // 인수증을 바꾸면 승인도 지워진다
    e.attach_receipt(&s, 1, [7; 32]).await.unwrap();
    assert_eq!(e.note(1).await.approve_votes, 0);
    e.verify_doc(0, 1).await.unwrap();
    e.verify_doc(1, 1).await.unwrap();
    e.approve_purchase(1, 1, 86_400).await.unwrap();
    e.approve_purchase(2, 1, 86_400).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 선지급 뒤에는 거두지 못한다
    assert_err(e.revoke_approval(&admin, 1).await, HjError::BadStatus);
}

#[tokio::test]
async fn g004_approval_follows_the_gate2_and_question_rules() {
    let mut p = default_params();
    p.require_confirmed_debtor = true;
    let mut e = Env::with_ext(p, ext(|x| {
        x.per_question = true;
        x.require_q7 = true;
        x.require_approval = true;
        x.approval_max_secs = 86_400;
    }))
    .await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register_debtor(&s, 1, IMO, arrival, FACE, gkey(1)).await.unwrap();
    q23(&mut e, &s, 1).await;
    // 관문 2: 채무자 확인 전에는 승인하지 않는다
    assert_err(e.approve_purchase(1, 1, 3_600).await, HjError::DebtorNotConfirmed);
    q_doc(&mut e, &s, 1, 5).await;
    // ⑦ 정족수 전에는 승인하지 않는다
    assert_err(e.approve_purchase(1, 1, 3_600).await, HjError::QuestionUnconfirmed);
    q_doc(&mut e, &s, 1, 7).await;
    e.approve_purchase(1, 1, 3_600).await.unwrap();
    // ⑦ 자료를 바꾸면 ⑦ 서명과 승인이 지워진다
    e.attach_question_doc(&s, 1, 7, [1; 32]).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.q_votes[7], n.approve_votes), (0, 0));
}

// ───────────── G-009 금융 미사용 표시 ─────────────

#[tokio::test]
async fn g009_a_no_finance_line_is_never_advanced_but_still_counts_as_a_deal() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    e.register60(&s, 2, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    // 남(다른 업체)은 표시하지 못한다
    let (other, _) = e.supplier().await;
    assert_err(e.mark_no_finance(&other, 1).await, HjError::Unauthorized);
    e.mark_no_finance(&s, 1).await.unwrap();
    e.mark_no_finance(&admin, 2).await.unwrap();
    assert!(e.note(1).await.no_finance);
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::MarkedNoFinance);
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::MarkedNoFinance);
    // 수금 신고와 입금 확인은 그대로 된다(첫 거래 기록)
    e.record_payment(&s, 1, IMO, FACE).await.unwrap();
    e.attest_paid(0, 1).await.unwrap();
    e.attest_paid(1, 1).await.unwrap();
    assert_eq!(e.note(1).await.paid_votes, 0b011);
    // 등록 상태가 아니면 표시하지 않는다
    assert_err(e.mark_no_finance(&s, 1).await, HjError::BadStatus);
}

// ───────────── G-007 보류 ─────────────

#[tokio::test]
async fn g007_hold_blocks_the_advance_and_delays_status_but_not_impairment() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.hold_max_secs = 90 * 86_400)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    e.register60(&s, 2, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    // 관리자만, 종류는 1·2
    assert_err(e.set_hold(&s, 1, HOLD_SUPPLEMENT).await, HjError::Unauthorized);
    assert_err(e.set_hold(&admin, 1, 3).await, HjError::BadParams);
    assert_err(e.clear_hold(&admin, 1, None).await, HjError::NotOnHold);
    // 보완 대기 중에는 사지 않는다. 풀 때 새 만기(납품에서 최소·최대 기간 안)를 받는다
    e.set_hold(&admin, 1, HOLD_SUPPLEMENT).await.unwrap();
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::OnHold);
    let d = e.note(1).await.delivery_ts;
    assert_err(e.clear_hold(&admin, 1, Some(d + 181 * 86_400)).await, HjError::BadTenor);
    e.clear_hold(&admin, 1, Some(d + 90 * 86_400)).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.hold, n.hold_since, n.due_ts), (0, 0, d + 90 * 86_400));
    e.advance(&s, &s_token, 1, IMO).await.unwrap();

    // 선지급한 줄의 입금 미배분 보류
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    e.set_hold(&admin, 2, HOLD_UNALLOCATED).await.unwrap();
    let since = e.note(2).await.hold_since;
    // 선지급한 채권의 만기는 바꾸지 않는다. 새 만기는 보완 대기에만
    assert_err(e.clear_hold(&admin, 2, Some(d + 90 * 86_400)).await, HjError::BadParams);
    e.set_hold(&admin, 2, HOLD_SUPPLEMENT).await.unwrap();
    assert_eq!(e.note(2).await.hold_since, since);
    assert_err(e.clear_hold(&admin, 2, Some(d + 90 * 86_400)).await, HjError::BadStatus);
    // 만기와 유예가 지나도 보류 상한 전에는 남의 표시가 연체 원금만 넣는다(미루지 않는다). 상태·점수는 그대로
    e.advance_days(66).await;
    e.mark_overdue(2, IMO).await.unwrap();
    let (n, v) = (e.note(2).await, e.vessel(IMO).await);
    assert_eq!((n.status, n.impaired, v.overdue_open), (ST_ADVANCED, true, 0));
    assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
    assert_err(e.mark_overdue(2, IMO).await, HjError::OnHold);
    // 보류 상한(보류 뒤 90일)이 지나면 누구나 상태를 바꾼다
    e.set_time(since + 90 * 86_400 + 1).await;
    e.mark_overdue(2, IMO).await.unwrap();
    let (n, v) = (e.note(2).await, e.vessel(IMO).await);
    assert_eq!((n.status, v.overdue_open), (ST_OVERDUE, 1));
    assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
    // 닫힌 줄(연체)에는 새 보류를 두지 않는다
    assert_err(e.set_hold(&admin, 2, HOLD_UNALLOCATED).await, HjError::BadStatus);
    e.clear_hold(&admin, 2, None).await.unwrap();
}

#[tokio::test]
async fn g007_the_financier_still_marks_a_held_line_overdue() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.hold_max_secs = 90 * 86_400)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    e.register60(&s, 2, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.set_hold(&admin, 1, HOLD_UNALLOCATED).await.unwrap();
    e.set_hold(&admin, 2, HOLD_SUPPLEMENT).await.unwrap();
    e.advance_days(66).await;
    // 선지급하지 않은 보류 줄은 남이 건드릴 것이 없다(상한 전)
    assert_err(e.mark_overdue(2, IMO).await, HjError::OnHold);
    // 매입 금융회사는 보류 중에도 연체로 바꾼다
    e.mark_overdue_by(&admin, 1, IMO).await.unwrap();
    e.mark_overdue_by(&admin, 2, IMO).await.unwrap();
    assert_eq!((e.note(1).await.status, e.note(2).await.status), (ST_OVERDUE, ST_OVERDUE));
}
