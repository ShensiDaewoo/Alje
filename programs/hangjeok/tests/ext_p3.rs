//! 7회차 추가 설정 P3(보충 기획 3.3절): 돈의 길. 손실 내역 칸(G-043), 되사기 대금(G-010), 업체 부채와 상계(G-017),
//! 유보금 상한(G-022), 수수료 금고 인출(G-040), 상각 뒤 회수(G-042). 모든 칸이 0이면 지금 동작이라는 것은 기존 시험이 본다.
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

fn params(f: impl FnOnce(&mut Params)) -> Params {
    let mut p = default_params();
    f(&mut p);
    p
}

/// 줄 `n`을 올리고 인수증을 붙여 선지급한다(7,500).
async fn advanced(e: &mut Env, s: &Keypair, s_token: &anchor_lang::prelude::Pubkey, n: u8, arrival: i64) {
    e.register60(s, n, IMO, arrival, FACE).await.unwrap();
    e.receipt(s, n).await.unwrap();
    e.advance(s, s_token, n, IMO).await.unwrap();
}

#[tokio::test]
async fn p3_settings_are_checked_and_new_commands_are_off_or_closed_by_default() {
    let mut e = Env::bare().await;
    e.initialize(default_params()).await.unwrap();
    assert_err(e.init_config_ext(ext(|x| x.supplier_hold_cap_bps = 10_001)).await, HjError::BadParams);

    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, s_token) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    let (_, admin_token) = e.admin_wallet(1_000 * USDC).await;
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    // 수령인이 없으면 수수료 금고에서 나가지 않는다. 업체 부채는 켜야 쓴다
    assert_err(e.withdraw_fees(&admin, &admin_token, 1).await, HjError::FeatureOff);
    assert_err(e.book_supplier_debt(&admin, 1).await, HjError::FeatureOff);
    // 열린 채권에는 되사기 대금·상각 뒤 회수가 없다
    assert_err(e.receive_buyback(&s, &s_token, &admin, 1, USDC).await, HjError::BadStatus);
    // 열린 액면은 늘 센다(상한을 켜지 않아도)
    assert_eq!(e.sres(&s.pubkey()).await.open_face, FACE);
    e.cancel_unadvanced(1).await.unwrap();
    assert_eq!(e.sres(&s.pubkey()).await.open_face, 0);
}

// ───────────── G-043 손실 내역, G-010 되사기 대금 ─────────────

#[tokio::test]
async fn g043_g010_a_buyback_refills_junior_then_senior_up_to_the_recorded_loss() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    let (_, admin_token) = e.admin_wallet(20_000 * USDC).await;
    advanced(&mut e, &s, &s_token, 1, arrival).await;
    assert_err(e.receive_buyback(&s, &s_token, &admin, 1, USDC).await, HjError::BadStatus);
    // 3,000만 들어오고 감액 종결: 손실 4,500 = 후순위 1,000 + 선순위 3,500
    e.repay(&admin, &admin_token, &s_token, 1, IMO, 3_000 * USDC).await.unwrap();
    e.settle_short(1, IMO, &s_token).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.loss_reserve, n.loss_junior, n.loss_senior, n.recovered), (0, 1_000 * USDC, 3_500 * USDC, 0));
    let c0 = e.config().await;
    assert_eq!((c0.senior_loss_total, c0.junior_cash), (3_500 * USDC, 0));
    let v0 = e.vessel(IMO).await;

    // 관리자가 함께 서명해야 한다. 손실보다 많이는 받지 않는다
    let (stranger, _) = e.wallet(0).await;
    assert_err(e.receive_buyback(&s, &s_token, &stranger, 1, USDC).await, HjError::Unauthorized);
    assert_err(e.receive_buyback(&s, &s_token, &admin, 1, 4_501 * USDC).await, HjError::BuybackExceedsLoss);
    assert_err(e.receive_buyback(&s, &s_token, &admin, 1, 0).await, HjError::ZeroAmount);
    let (vault0, res0) = (e.balance(vault_pda()).await, e.balance(reserve_pda()).await);
    // 후순위 먼저(기획 추가 0절: 되사기 대금은 준비금 금고로 받는다)
    e.receive_buyback(&s, &s_token, &admin, 1, 600 * USDC).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.pool_cash - c0.pool_cash, c.junior_cash), (0, 600 * USDC));
    assert_eq!((e.balance(vault_pda()).await - vault0, e.balance(reserve_pda()).await - res0), (0, 600 * USDC));
    // 후순위 남은 400, 선순위 3,000
    e.receive_buyback(&s, &s_token, &admin, 1, 3_400 * USDC).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.pool_cash - c0.pool_cash, c.junior_cash), (3_000 * USDC, 1_000 * USDC));
    assert_eq!((e.balance(vault_pda()).await - vault0, e.balance(reserve_pda()).await - res0), (3_000 * USDC, 1_000 * USDC));
    assert_err(e.receive_buyback(&s, &s_token, &admin, 1, 501 * USDC).await, HjError::BuybackExceedsLoss);
    e.receive_buyback(&s, &s_token, &admin, 1, 500 * USDC).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.recovered, n.rec_junior, n.rec_senior), (4_500 * USDC, 1_000 * USDC, 3_500 * USDC));
    assert_eq!(e.config().await.pool_cash - c0.pool_cash, 3_500 * USDC);
    // 업체 돈이라 채무자의 상환이 아니다: 감액 기록·점수는 그대로
    let v = e.vessel(IMO).await;
    assert_eq!((v.short_paid, v.score), (v0.short_paid, v0.score));
    assert_eq!(e.balance(s_token).await, 7_500 * USDC - 4_500 * USDC);
    // 손실이 없는 채권(전액 상환)에는 받을 몫이 없다
    advanced(&mut e, &s, &s_token, 2, arrival).await;
    e.repay(&admin, &admin_token, &s_token, 2, IMO, FACE).await.unwrap();
    assert_err(e.receive_buyback(&s, &s_token, &admin, 2, USDC).await, HjError::BuybackExceedsLoss);
}

// ───────────── G-017 업체 부채 ─────────────

#[tokio::test]
async fn g017_a_booked_debt_comes_off_the_next_advance() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.debt_offset = true)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    let (_, admin_token) = e.admin_wallet(10_000 * USDC).await;
    advanced(&mut e, &s, &s_token, 1, arrival).await;
    advanced(&mut e, &s, &s_token, 3, arrival).await;
    e.register60(&s, 2, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    // 열린 채권은 옮기지 않는다
    assert_err(e.book_supplier_debt(&admin, 1).await, HjError::BadStatus);
    e.repay(&admin, &admin_token, &s_token, 1, IMO, 3_000 * USDC).await.unwrap();
    e.settle_short(1, IMO, &s_token).await.unwrap();
    assert_err(e.book_supplier_debt(&s, 1).await, HjError::Unauthorized);
    e.book_supplier_debt(&admin, 1).await.unwrap();
    let sr = e.sres(&s.pubkey()).await;
    assert_eq!((sr.debt, sr.debt_senior), (4_500 * USDC, 3_500 * USDC));
    assert!(e.note(1).await.debt_booked);
    // 한 번만, 옮긴 뒤에는 되사기 대금도 받지 않는다(두 번 받지 않게)
    assert_err(e.book_supplier_debt(&admin, 1).await, HjError::BadStatus);
    assert_err(e.receive_buyback(&s, &s_token, &admin, 1, USDC).await, HjError::BadStatus);

    // 다음 선지급 7,500에서 4,500을 뗀다: 선순위 3,500은 풀 금고에 남고 후순위 1,000은 준비금 금고로 간다.
    // 후순위 몫을 옮기므로 준비금 금고를 쓰기 가능으로 넘겨야 한다
    assert!(e.advance(&s, &s_token, 2, IMO).await.is_err());
    let (c0, bal0) = (e.config().await, e.balance(s_token).await);
    e.advance_rw(&s, &s_token, 2, IMO).await.unwrap();
    let c = e.config().await;
    assert_eq!(e.balance(s_token).await - bal0, 3_000 * USDC);
    assert_eq!(c0.pool_cash - c.pool_cash, 7_500 * USDC - 3_500 * USDC);
    assert_eq!(c.junior_cash - c0.junior_cash, 1_000 * USDC);
    assert_eq!(c.outstanding_principal - c0.outstanding_principal, 7_500 * USDC);
    assert_eq!(e.note(2).await.advance, 7_500 * USDC);
    let sr = e.sres(&s.pubkey()).await;
    assert_eq!((sr.debt, sr.debt_senior), (0, 0));

    // 상각은 지급 불능이라 업체 부채로 옮기지 않는다
    e.advance_days(66).await;
    e.mark_overdue(3, IMO).await.unwrap();
    e.advance_days(90).await;
    e.write_off(3, IMO, &s_token).await.unwrap();
    assert_err(e.book_supplier_debt(&admin, 3).await, HjError::BadStatus);
}

// ───────────── G-022 유보금 상한 ─────────────

#[tokio::test]
async fn g022_the_supplier_hold_stops_at_the_cap_and_the_rest_goes_to_the_supplier() {
    let p = params(|p| p.supplier_hold_bps = 500);
    let mut e = Env::with_ext(p, ext(|x| x.supplier_hold_cap_bps = 100)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (admin, admin_token) = e.admin_wallet(20_000 * USDC).await;
    advanced(&mut e, &s, &s_token, 1, arrival).await;
    advanced(&mut e, &s, &s_token, 2, arrival).await;
    assert_eq!(e.sres(&s.pubkey()).await.open_face, 2 * FACE);
    let (bal0, fee0, vault0) = (e.balance(s_token).await, e.balance(fee_pda()).await, e.balance(vault_pda()).await);
    // 첫 줄이 닫히면 유보 500 중 열린 액면 10,000의 1% = 100만 쌓고 400은 업체에 간다
    e.repay(&admin, &admin_token, &s_token, 1, IMO, FACE).await.unwrap();
    let sr = e.sres(&s.pubkey()).await;
    assert_eq!((sr.balance, sr.open_face), (100 * USDC, FACE));
    assert_eq!(e.balance(reserve_pda()).await, 100 * USDC);
    let to_supplier = e.balance(s_token).await - bal0;
    let fees = e.balance(fee_pda()).await - fee0;
    let senior_yield = e.balance(vault_pda()).await - vault0 - 7_500 * USDC;
    assert_eq!(to_supplier + fees + senior_yield + 100 * USDC, FACE - 7_500 * USDC);
    // 마지막 줄이 닫히면 열린 액면이 0이라 더 쌓지 않는다
    e.repay(&admin, &admin_token, &s_token, 2, IMO, FACE).await.unwrap();
    let sr = e.sres(&s.pubkey()).await;
    assert_eq!((sr.balance, sr.open_face, sr.open_notes), (100 * USDC, 0, 0));
}

// ───────────── G-040 수수료 금고 인출 ─────────────

#[tokio::test]
async fn g040_fees_go_only_to_the_set_recipient() {
    let r = Keypair::new();
    let mut e = Env::with_ext(default_params(), ext(|x| x.fee_recipient = r.pubkey())).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (admin, admin_token) = e.admin_wallet(10_000 * USDC).await;
    advanced(&mut e, &s, &s_token, 1, arrival).await;
    e.repay(&admin, &admin_token, &s_token, 1, IMO, FACE).await.unwrap();
    let fees = e.balance(fee_pda()).await;
    assert!(fees > 0);
    let mint = e.mint.pubkey();
    let r_token = e.token_account(&r.pubkey(), &mint).await;
    // 관리자만, 받는 계좌의 주인은 설정의 수령인이어야 한다
    assert_err(e.withdraw_fees(&s, &r_token, fees).await, HjError::Unauthorized);
    assert_err(e.withdraw_fees(&admin, &admin_token, fees).await, HjError::FeeRecipientMismatch);
    assert_err(e.withdraw_fees(&admin, &r_token, 0).await, HjError::ZeroAmount);
    assert!(e.withdraw_fees(&admin, &r_token, fees + 1).await.is_err());
    e.withdraw_fees(&admin, &r_token, fees).await.unwrap();
    assert_eq!((e.balance(r_token).await, e.balance(fee_pda()).await), (fees, 0));
}

// ───────────── G-042 상각 뒤 회수 ─────────────

#[tokio::test]
async fn g042_a_recovery_after_write_off_refills_the_layers_in_reverse_and_keeps_the_default() {
    let mut e = Env::with_params(params(|p| p.supplier_hold_bps = 500)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let _ = e.investor(100_000 * USDC).await;
    e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (admin, admin_token) = e.admin_wallet(30_000 * USDC).await;
    advanced(&mut e, &s, &s_token, 1, arrival).await;
    advanced(&mut e, &s, &s_token, 2, arrival).await;
    // 첫 줄이 제때 닫혀 업체 유보 500이 쌓인다
    e.repay(&admin, &admin_token, &s_token, 1, IMO, FACE).await.unwrap();
    assert_eq!(e.sres(&s.pubkey()).await.balance, 500 * USDC);
    let junior0 = e.config().await.junior_cash;
    let senior0 = e.config().await.senior_loss_total;
    e.advance_days(66).await;
    e.mark_overdue(2, IMO).await.unwrap();
    e.advance_days(90).await;
    e.write_off(2, IMO, &s_token).await.unwrap();
    // G-043: 손실 7,500 = 유보금 500 → 후순위(공동 준비금 전부) → 선순위
    let n = e.note(2).await;
    let senior = 7_500 * USDC - 500 * USDC - junior0;
    assert_eq!((n.loss_reserve, n.loss_junior, n.loss_senior), (500 * USDC, junior0, senior));
    assert_eq!(e.config().await.senior_loss_total - senior0, senior);
    let g = e.group(&n.group_key).await;
    let v0 = e.vessel(IMO).await;

    // 관리자만, 상각한 채권만. 선순위 먼저 2,000
    let (other, other_token) = e.wallet(USDC).await;
    assert_err(e.recover_written_off(&other, &other_token, &s_token, 2, USDC).await, HjError::Unauthorized);
    assert_err(e.recover_written_off(&admin, &admin_token, &s_token, 1, USDC).await, HjError::BadStatus);
    let (c0, bal0) = (e.config().await, e.balance(s_token).await);
    // 업체가 먼저 300을 되사면 후순위 칸에 들어간다(되사기는 후순위부터). 회수는 칸별로 남은 몫만 채운다
    e.receive_buyback(&s, &s_token, &admin, 2, 300 * USDC).await.unwrap();
    assert_eq!(e.config().await.junior_cash - c0.junior_cash, 300 * USDC);
    e.recover_written_off(&admin, &admin_token, &s_token, 2, 2_000 * USDC).await.unwrap();
    assert_eq!(e.config().await.pool_cash - c0.pool_cash, 2_000 * USDC);
    // 많이 넣어도 액면까지만 받는다: 남은 8,000 = 선순위 나머지 → 후순위 나머지 → 유보금 500 → 업체 2,800
    e.recover_written_off(&admin, &admin_token, &s_token, 2, 30_000 * USDC).await.unwrap();
    let c = e.config().await;
    assert_eq!(c.pool_cash - c0.pool_cash, senior);
    assert_eq!(c.junior_cash - c0.junior_cash, junior0);
    let sr = e.sres(&s.pubkey()).await;
    assert_eq!(sr.balance, 500 * USDC);
    assert_eq!(e.balance(s_token).await - bal0, FACE - 7_500 * USDC);
    assert_eq!(e.balance(admin_token).await, 30_000 * USDC - FACE - FACE);
    let n = e.note(2).await;
    assert_eq!((n.status, n.recovered, n.debtor_recovered), (ST_DEFAULTED, 7_500 * USDC, FACE));
    assert_eq!((n.rec_senior, n.rec_junior), (senior, junior0));
    assert_err(e.recover_written_off(&admin, &admin_token, &s_token, 2, USDC).await, HjError::NothingToRecover);
    // 부도 기록과 점수는 그대로, 채무자 그룹의 회수 건수만 한 번 오른다
    let (g2, v) = (e.group(&n.group_key).await, e.vessel(IMO).await);
    assert_eq!((g2.defaults, g2.score, g2.recovered), (g.defaults, g.score, 1));
    assert_eq!((v.defaults, v.score), (v0.defaults, v0.score));
}
