//! 세관 적재허가 한 건에 인보이스(채권)가 여럿 붙는 경우.
//! 허가서 한 장에 발주 회사가 다른 품목이 함께 적힐 수 있다. 채권은 (허가 건, 줄 번호)마다 하나이고,
//! 붙은 채권의 액면 합은 허가서 금액합계를 넘지 못한다.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::logic;
use hangjeok::state::*;
use solana_signer::Signer;

const IMO: u32 = 9074729;
const IMO2: u32 = 9321483;

/// 허가 건 0번: 금액합계 8,000. 줄 1은 4,800(채무자 A), 줄 2는 3,200(채무자 B)
const TOTAL: u64 = 8_000 * USDC;
const L1: u8 = 128; // line_no(0, 1)
const L2: u8 = 129; // line_no(0, 2)
const L3: u8 = 130; // line_no(0, 3)

/// 선지급 전의 준비: 배 한 척, 투자자, 공급업체, 그리고 한 허가 건의 두 줄(서로 다른 발주 회사).
/// 줄 2의 만기는 줄 1보다 길게 잡는다(줄 1이 연체된 뒤에도 줄 2를 매입할 수 있게).
async fn two_lines() -> (Env, i64, solana_keypair::Keypair, anchor_lang::prelude::Pubkey) {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    e.register_line(&s, L2, IMO, arrival, 3_200 * USDC, TOTAL, 120, gkey(2)).await.unwrap();
    (e, arrival, s, s_token)
}

#[tokio::test]
async fn two_invoices_on_one_permit_are_priced_separately() {
    assert_eq!((L1, L2, L3), (line_no(0, 1), line_no(0, 2), line_no(0, 3)));
    let (mut e, _arrival, s, s_token) = two_lines().await;
    let (a, b) = (gkey(1), gkey(2));

    // 허가 건 하나에 두 줄이 붙었다. 합이 금액합계를 꼭 채운다
    let pm = e.permit(L1).await;
    assert_eq!((pm.total_face, pm.allocated, pm.lines), (TOTAL, TOTAL, 2));
    assert_eq!((pm.supplier, pm.vessel_key, pm.permit_key), (s.pubkey(), vkey(IMO), permit_of(L1).0));
    let (n1, n2) = (e.note(L1).await, e.note(L2).await);
    assert_eq!((n1.permit_key, n1.line, n2.permit_key, n2.line), (pm.permit_key, 1, pm.permit_key, 2));
    assert_eq!(n1.fingerprint, logic::note_fingerprint(&pm.permit_key, 1));
    assert_eq!(n2.fingerprint, logic::note_fingerprint(&pm.permit_key, 2));
    assert_ne!(n1.fingerprint, n2.fingerprint);
    assert_eq!((n1.face, n1.debtor_key, n2.face, n2.debtor_key), (4_800 * USDC, a, 3_200 * USDC, b));

    // 두 줄 모두 검증자 두 곳이 대조한다. 줄마다 발주 회사가 따로 확인된다
    e.receipt(&s, L1).await.unwrap();
    e.receipt(&s, L2).await.unwrap();
    assert!(e.note(L1).await.debtor_confirmed && e.note(L2).await.debtor_confirmed);

    // 줄 1(A)을 매입한 뒤 A가 연체한다
    e.advance(&s, &s_token, L1, IMO).await.unwrap();
    let n1 = e.note(L1).await;
    assert_eq!((n1.advance, n1.fee_bps, n1.group_key), (3_600 * USDC, 180, a));
    e.advance_days(66).await;
    e.mark_overdue(L1, IMO).await.unwrap();
    assert_eq!((e.group(&a).await.score, e.vessel(IMO).await.score), (350, 350));

    // 줄 2(B)는 같은 허가 건이지만 B의 이력으로 값을 매긴다: 처음 조건 그대로 75%, 1.8%
    e.screen(0, IMO, false).await.unwrap();
    e.screen(1, IMO, false).await.unwrap();
    e.advance(&s, &s_token, L2, IMO).await.unwrap();
    let n2 = e.note(L2).await;
    assert_eq!((n2.advance, n2.fee_bps, n2.group_key), (2_400 * USDC, 180, b));
    let (ga, gb) = (e.group(&a).await, e.group(&b).await);
    assert_eq!((ga.outstanding, ga.overdue_open, gb.outstanding, gb.overdue_open, gb.score), (3_600 * USDC, 1, 2_400 * USDC, 0, 500));
    assert_eq!(e.vessel(IMO).await.overdue_open, 1);

    // B가 갚아 줄 2가 닫혀도 허가 건의 배정액은 그대로다(갚은 채권도 그 허가 건의 채권이었다)
    let (owner, owner_token) = e.admin_wallet(3_200 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, L2, IMO, 3_200 * USDC).await.unwrap();
    assert_eq!(e.note(L2).await.status, ST_REPAID);
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.lines), (TOTAL, 2));
}

#[tokio::test]
async fn a_line_that_would_exceed_the_permit_total_is_rejected() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    // 남은 3,200보다 1이라도 크면 붙일 수 없다
    assert_err(e.register_line(&s, L2, IMO, arrival, 3_200 * USDC + 1, TOTAL, 60, gkey(2)).await, HjError::PermitOverAllocated);
    e.register_line(&s, L2, IMO, arrival, 3_200 * USDC, TOTAL, 60, gkey(2)).await.unwrap();
    // 금액합계를 다 채운 허가 건에는 셋째 줄이 아무리 작아도 붙지 않는다
    assert_err(e.register_line(&s, L3, IMO, arrival, 1, TOTAL, 60, gkey(3)).await, HjError::PermitOverAllocated);
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.lines), (TOTAL, 2));
    assert_eq!(e.config().await.note_count, 2);
    // 첫 줄부터 금액합계를 넘는 허가 건은 열리지도 않는다
    assert_err(e.register_line(&s, line_no(1, 1), IMO, arrival, TOTAL + 1, TOTAL, 60, [0; 32]).await, HjError::PermitOverAllocated);
}

#[tokio::test]
async fn the_same_line_cannot_be_registered_twice() {
    let (mut e, arrival, s, _) = two_lines().await;
    // 같은 허가 건의 같은 줄은 지문이 같아 계정이 이미 있다(금액이나 발주 회사를 바꿔도 마찬가지)
    assert!(e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.is_err());
    assert!(e.register_line(&s, L2, IMO, arrival, 1, TOTAL, 60, gkey(5)).await.is_err());
    // 줄 번호는 1로 적고 지문만 다른 줄의 것(또는 임의 값)을 넣어 같은 줄을 다시 올릴 수도 없다
    let (pk, _) = permit_of(L1);
    let (d, due) = (e.now, e.now + 60 * DAY);
    let forged = logic::note_fingerprint(&pk, 3);
    assert_err(e.register_raw(&s, forged, pk, 1, TOTAL, IMO, arrival, USDC, d, due, true, [0; 32]).await, HjError::BadFingerprint);
    assert_err(e.register_raw(&s, [7; 32], pk, 1, TOTAL, IMO, arrival, USDC, d, due, true, [0; 32]).await, HjError::BadFingerprint);
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.lines), (TOTAL, 2));
    assert_eq!(e.config().await.note_count, 2);
}

#[tokio::test]
async fn a_different_permit_total_is_rejected() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    // 둘째 줄을 올리면서 허가서 금액합계를 키워 적어 낼 수 없다(줄여 적는 것도 마찬가지)
    assert_err(e.register_line(&s, L2, IMO, arrival, 3_200 * USDC, TOTAL + 5_000 * USDC, 60, gkey(2)).await, HjError::PermitMismatch);
    assert_err(e.register_line(&s, L2, IMO, arrival, 3_200 * USDC, TOTAL - 1, 60, gkey(2)).await, HjError::PermitMismatch);
    assert_eq!(e.permit(L1).await.total_face, TOTAL);
}

#[tokio::test]
async fn another_supplier_cannot_attach_to_the_permit() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let (other, _) = e.supplier().await;
    e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    // 허가서의 신청업체가 아닌 회원이 남은 금액에 자기 채권을 끼워 넣을 수 없다
    assert_err(e.register_line(&other, L2, IMO, arrival, 3_200 * USDC, TOTAL, 60, gkey(2)).await, HjError::PermitMismatch);
    let pm = e.permit(L1).await;
    assert_eq!((pm.supplier, pm.allocated, pm.lines), (s.pubkey(), 4_800 * USDC, 1));
}

#[tokio::test]
async fn the_same_permit_cannot_be_used_on_another_vessel() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let arrival2 = e.vessel_in_port(IMO2).await;
    let (s, _) = e.supplier().await;
    e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    // 허가 한 건은 한 배의 것이다. 같은 허가 지문으로 다른 배에 채권을 붙일 수 없다
    assert_err(e.register_line(&s, L2, IMO2, arrival2, 3_200 * USDC, TOTAL, 60, gkey(2)).await, HjError::PermitMismatch);
    assert_eq!((e.vessel(IMO2).await.note_count, e.permit(L1).await.vessel_key), (0, vkey(IMO)));
}

#[tokio::test]
async fn only_a_cancelled_line_frees_its_share_of_the_permit() {
    let (mut e, arrival, s, s_token) = two_lines().await;
    e.junior(10_000 * USDC).await;
    e.receipt(&s, L1).await.unwrap();
    e.advance(&s, &s_token, L1, IMO).await.unwrap();
    // 줄 1에 이의가 걸리고 받아들여진다(물건이 달랐다): 채권은 취소되고 그 액면만 허가 건에서 빠진다
    e.open_dispute(L1, IMO).await.unwrap();
    // 허가 건 계정을 빼고는 취소할 수 없다(배정액을 그대로 둔 채 취소되는 길이 없다)
    assert_err(e.uphold_dispute_without_permit(L1, IMO, &s_token).await, HjError::AccountMismatch);
    e.resolve_dispute(L1, IMO, &s_token, true).await.unwrap();
    assert_eq!(e.note(L1).await.status, ST_CANCELLED);
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.lines), (3_200 * USDC, 2));
    // 고친 인보이스는 새 줄로 올린다. 빈 만큼(4,800)까지만 된다. 취소된 줄 번호는 다시 쓸 수 없다
    assert!(e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.is_err());
    assert_err(e.register_line(&s, L3, IMO, arrival, 4_800 * USDC + 1, TOTAL, 60, gkey(1)).await, HjError::PermitOverAllocated);
    e.register_line(&s, L3, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.lines), (TOTAL, 3));
    // 이의가 기각된 채권은 그대로 남으므로 배정액도 그대로다
    e.receipt(&s, L2).await.unwrap();
    e.advance(&s, &s_token, L2, IMO).await.unwrap();
    e.open_dispute(L2, IMO).await.unwrap();
    e.resolve_dispute(L2, IMO, &s_token, false).await.unwrap();
    assert_eq!(e.permit(L1).await.allocated, TOTAL);
}

#[tokio::test]
async fn a_line_corrected_before_purchase_is_cancelled_and_reregistered() {
    // 관문 2 설정: 발주 회사를 잘못 적은 줄은 사지 않는다. 적어 낸 지문은 바꿀 수 없고, 선지급하지 않은 줄에는
    // 분쟁 판정에 필요한 채무자 그룹 계정이 생기지 않는다. 관리자가 선지급 전 취소로 배정액을 돌려주고, 업체는 고친 줄을 다시 올린다
    let mut p = default_params();
    p.require_confirmed_debtor = true;
    let mut e = Env::with_params(p).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 줄 1은 맞게(A), 줄 2는 발주 회사를 잘못 적었다(B여야 하는데 다른 회사)
    e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    e.register_line(&s, L2, IMO, arrival, 3_200 * USDC, TOTAL, 60, gkey(3)).await.unwrap();
    assert_eq!(e.sres(&s.pubkey()).await.open_notes, 2);
    // 고친 줄을 그냥 더 올리면 금액합계를 넘는다
    assert_err(e.register_line(&s, L3, IMO, arrival, 3_200 * USDC, TOTAL, 60, gkey(2)).await, HjError::PermitOverAllocated);
    // 분쟁 정족수가 모여도 분쟁 판정으로는 취소할 수 없다(선지급하지 않은 줄의 채무자 그룹 계정이 없다)
    e.open_dispute(L2, IMO).await.unwrap();
    assert_eq!((e.note(L2).await.status, e.vessel(IMO).await.disputes_open), (ST_DISPUTED, 1));
    assert!(e.resolve_dispute(L2, IMO, &s_token, true).await.is_err());
    // 선지급 전 취소는 관리자만 한다
    assert_err(e.cancel_unadvanced_by(&s, L2).await, HjError::Unauthorized);
    e.cancel_unadvanced(L2).await.unwrap();
    assert_eq!(e.note(L2).await.status, ST_CANCELLED);
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.lines), (4_800 * USDC, 2));
    assert_eq!(e.sres(&s.pubkey()).await.open_notes, 1);
    let v = e.vessel(IMO).await;
    assert_eq!((v.disputes_open, v.overdue_open, v.score), (0, 0, 500));
    // 취소된 줄은 다시 취소할 수 없다
    assert_err(e.cancel_unadvanced(L2).await, HjError::BadStatus);
    // 고친 줄(줄 3, 발주 회사 B)은 금액합계 안에 들어간다. 열린 채권은 두 건으로 돌아온다
    e.register_line(&s, L3, IMO, arrival, 3_200 * USDC, TOTAL, 60, gkey(2)).await.unwrap();
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.lines), (TOTAL, 3));
    assert_eq!(e.sres(&s.pubkey()).await.open_notes, 2);
    // 고친 줄은 대조를 거쳐 산다. 선지급한 줄은 이 길로 취소하지 못한다
    e.receipt(&s, L3).await.unwrap();
    e.advance(&s, &s_token, L3, IMO).await.unwrap();
    assert_eq!(e.note(L3).await.group_key, gkey(2));
    assert_err(e.cancel_unadvanced(L3).await, HjError::BadStatus);
}

#[tokio::test]
async fn a_dispute_on_an_unadvanced_line_can_be_dismissed() {
    // 선지급하지 않은 줄에는 채무자 그룹 계정이 없어(관문 2에서는 생기지 않는다) 분쟁 판정으로 기각할 수 없었다.
    // 관리자가 기각 명령으로 분쟁 전 상태로 되돌리고, 그 줄은 정상 송장으로 끝난다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.open_dispute(1, IMO).await.unwrap();
    assert_eq!((e.note(1).await.status, e.vessel(IMO).await.disputes_open), (ST_DISPUTED, 1));
    // 분쟁 판정의 기각은 여전히 채무자 그룹 계정([0;32])이 없어 실패한다(Anchor AccountNotInitialized)
    assert_eq!(err_code(&e.resolve_dispute(1, IMO, &s_token, false).await), Some(3012));
    // 기각은 관리자만, 분쟁 중인 선지급 전 줄에만 한다
    assert_err(e.dismiss_unadvanced_dispute_by(&s, 1).await, HjError::Unauthorized);
    e.dismiss_unadvanced_dispute(1).await.unwrap();
    let (n, v) = (e.note(1).await, e.vessel(IMO).await);
    assert_eq!((n.status, n.dispute_votes, v.disputes_open, v.overdue_open, v.score), (ST_REGISTERED, 0, 0, 0, 500));
    assert_err(e.dismiss_unadvanced_dispute(1).await, HjError::BadStatus);
    // 정상 송장으로 돌아왔으니 받았다고 신고하면 닫히고, 열린 채권이 없어 유보금 반환이 막히지 않는다
    e.record_payment(&s, 1, IMO, 10_000 * USDC).await.unwrap();
    assert_eq!(e.sres(&s.pubkey()).await.open_notes, 0);

    // 연체로 표시된 줄의 분쟁을 기각하면 연체로 돌아간다(미결 연체 건수도 되돌린다)
    e.register60(&s, 2, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(2, IMO).await.unwrap();
    e.open_dispute(2, IMO).await.unwrap();
    assert_eq!(e.vessel(IMO).await.overdue_open, 0);
    e.dismiss_unadvanced_dispute(2).await.unwrap();
    let (n, v) = (e.note(2).await, e.vessel(IMO).await);
    assert_eq!((n.status, v.disputes_open, v.overdue_open, v.score), (ST_OVERDUE, 0, 1, 350));
}

#[tokio::test]
async fn an_overdue_unadvanced_line_is_cancelled_only_through_a_dispute() {
    // 연체로 표시된 선지급 전 줄은 관리자 서명 하나로 바로 취소하지 못한다. 검증 키 정족수가 분쟁을 연 뒤에만 취소한다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_err(e.cancel_unadvanced(1).await, HjError::BadStatus);
    assert_eq!(e.vessel(IMO).await.overdue_open, 1);
    // 분쟁 정족수 → 취소(인용). 연체 표시는 분쟁에 들어갈 때 빠졌다
    e.open_dispute(1, IMO).await.unwrap();
    e.cancel_unadvanced(1).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((e.note(1).await.status, v.overdue_open, v.disputes_open, v.score), (ST_CANCELLED, 0, 0, 500));
}

#[tokio::test]
async fn a_fully_cancelled_permit_takes_a_corrected_total() {
    // 금액합계를 잘못 친 허가 건: 붙은 줄이 다 취소되면 금액합계가 비워져 같은 공급업체가 고친 금액합계로 다시 올린다.
    // 공급업체는 남는다. 줄 번호는 그대로 쓰인 것으로 남아 취소된 줄은 다시 쓸 수 없다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _s_token) = e.supplier().await;
    let (s2, _) = e.supplier().await;
    // 금액합계 8,000을 80,000으로 잘못 쳤다
    e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, 80_000 * USDC, 60, gkey(1)).await.unwrap();
    // 한 줄이라도 남아 있으면 다른 금액합계는 받지 않는다
    assert_err(e.register_line(&s, L2, IMO, arrival, 3_200 * USDC, TOTAL, 60, gkey(2)).await, HjError::PermitMismatch);
    e.cancel_unadvanced(L1).await.unwrap();
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.total_face, pm.supplier, pm.lines), (0, 0, s.pubkey(), 1));
    // 다 취소된 허가 건도 다른 배로는 다시 열지 못한다
    let arrival2 = e.vessel_in_port(IMO2).await;
    assert_err(e.register_line(&s, L2, IMO2, arrival2, 3_200 * USDC, TOTAL, 60, gkey(2)).await, HjError::PermitMismatch);
    // 같은 배, 고친 금액합계 8,000으로 줄 2·3을 올린다. 취소된 줄 1은 다시 쓸 수 없다
    assert!(e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.is_err());
    e.register_line(&s, L2, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    e.register_line(&s, L3, IMO, arrival, 3_200 * USDC, TOTAL, 60, gkey(2)).await.unwrap();
    let pm = e.permit(L1).await;
    assert_eq!((pm.allocated, pm.total_face, pm.supplier, pm.lines), (TOTAL, TOTAL, s.pubkey(), 3));
    assert_err(e.register_line(&s2, line_no(0, 4), IMO, arrival, USDC, TOTAL, 60, gkey(2)).await, HjError::PermitMismatch);
}

#[tokio::test]
async fn another_supplier_cannot_take_over_a_cleared_permit() {
    // 6회차 G7: 줄이 다 취소돼 비워진 허가 건은 같은 배이기만 하면 다른 공급업체가 자기 이름·자기 금액합계로 다시 열었고,
    // 원래 업체는 고친 금액합계로 돌아오지 못했다. 이제 비워도 공급업체는 남고, 그 업체만 다시 연다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let (rival, _) = e.supplier().await;
    // 업체 s가 금액합계를 잘못 쳐서 관리자가 줄 1을 취소한다(허가 건이 비워진다)
    e.register_line(&s, L1, IMO, arrival, 4_800 * USDC, 80_000 * USDC, 60, gkey(1)).await.unwrap();
    e.cancel_unadvanced(L1).await.unwrap();
    // 체인에서 허가 지문을 본 다른 업체는 같은 허가 건을 열지 못한다(어떤 금액합계로도)
    assert_err(e.register_line(&rival, L2, IMO, arrival, USDC, 1_000_000 * USDC, 60, gkey(2)).await, HjError::PermitMismatch);
    assert_err(e.register_line(&rival, L2, IMO, arrival, USDC, TOTAL, 60, gkey(2)).await, HjError::PermitMismatch);
    let pm = e.permit(L1).await;
    assert_eq!((pm.supplier, pm.total_face, pm.allocated), (s.pubkey(), 0, 0));
    // 원래 업체는 고친 금액합계로 돌아온다
    e.register_line(&s, L3, IMO, arrival, 4_800 * USDC, TOTAL, 60, gkey(1)).await.unwrap();
    let pm = e.permit(L1).await;
    assert_eq!((pm.supplier, pm.total_face, pm.allocated, pm.lines), (s.pubkey(), TOTAL, 4_800 * USDC, 2));
}
