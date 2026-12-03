//! V6 구조 보강: 후순위 장부, 채무자 그룹 한도, 분쟁 정족수, 지분 계좌 소유자 고정.
mod common;
use anchor_spl::token_2022::spl_token_2022;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_signer::Signer;

const IMO: u32 = 9074729;
const IMO2: u32 = 9321483;
const IMO3: u32 = 9000015;

fn params(f: impl FnOnce(&mut Params)) -> Params {
    let mut p = default_params();
    f(&mut p);
    p
}

/// 선박을 열고 검증자 두 곳이 같은 그룹 지문으로 심사·입항을 증명한다.
async fn vessel_in_group(e: &mut Env, imo: u32, g: [u8; 32]) -> i64 {
    let arrival = e.now - DAY;
    let now = e.now;
    e.open_vessel(imo).await.unwrap();
    for who in 0..2 {
        let a = e.att[who].insecure_clone();
        e.screen_group(&a, imo, false, now, FLAG_FAVORED, g).await.unwrap();
    }
    e.port_call(0, imo, arrival).await.unwrap();
    e.port_call(1, imo, arrival).await.unwrap();
    arrival
}

#[tokio::test]
async fn one_owner_cannot_be_split_across_vessels() {
    let mut e = Env::with_params(params(|p| p.group_cap_bps = 1_000)).await;
    let a1 = vessel_in_group(&mut e, IMO, gkey(1)).await;
    let a2 = vessel_in_group(&mut e, IMO2, gkey(1)).await;
    let a3 = vessel_in_group(&mut e, IMO3, gkey(2)).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 그룹 한도 10,000. 같은 관리회사의 두 배에 각 8,000 × 75% = 6,000
    e.register60(&s, 1, IMO, a1, 8_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.register60(&s, 2, IMO2, a2, 8_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    // 배는 다르지만 같은 그룹이라 합쳐 12,000이 되어 막힌다
    assert_err(e.advance(&s, &s_token, 2, IMO2).await, HjError::GroupCapExceeded);
    // 다른 그룹의 배는 통과한다
    e.register60(&s, 3, IMO3, a3, 8_000 * USDC).await.unwrap();
    e.receipt(&s, 3).await.unwrap();
    e.advance(&s, &s_token, 3, IMO3).await.unwrap();
    let g1: Group = e.load(group_pda(&gkey(1))).await;
    assert_eq!(g1.outstanding, 6_000 * USDC);
    // 갚으면 그룹 한도가 다시 열린다
    let (owner, owner_token) = e.admin_wallet(8_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 8_000 * USDC).await.unwrap();
    let g1: Group = e.load(group_pda(&gkey(1))).await;
    assert_eq!(g1.outstanding, 0);
    e.advance(&s, &s_token, 2, IMO2).await.unwrap();
}

#[tokio::test]
async fn vessels_with_unknown_owners_share_one_bucket() {
    let mut e = Env::with_params(params(|p| p.group_cap_bps = 1_000)).await;
    // 그룹 지문 없이 심사된 배 두 척은 '미확인' 한 그룹으로 묶인다
    let a1 = e.vessel_in_port(IMO).await;
    let a2 = e.vessel_in_port(IMO2).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, a1, 8_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.register60(&s, 2, IMO2, a2, 8_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO2).await, HjError::GroupCapExceeded);
}

#[tokio::test]
async fn a_change_of_manager_is_dated_and_needs_a_quorum() {
    let mut e = Env::new().await;
    vessel_in_group(&mut e, IMO, gkey(1)).await;
    let v = e.vessel(IMO).await;
    assert_eq!((v.confirmed_group, v.group_since), (gkey(1), e.now));
    // 열흘 뒤 배가 팔렸다. 검증자 한 곳만 새 그룹을 올리면 확정되지 않는다
    e.advance_days(10).await;
    let now = e.now;
    let a2 = e.att[2].insecure_clone();
    e.screen_group(&a2, IMO, false, now, FLAG_FAVORED, gkey(5)).await.unwrap();
    assert_eq!(e.vessel(IMO).await.confirmed_group, gkey(1));
    let a0 = e.att[0].insecure_clone();
    e.screen_group(&a0, IMO, false, now, FLAG_FAVORED, gkey(5)).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.confirmed_group, v.group_since), (gkey(5), now), "바뀐 시각이 남아 이력을 나눠 볼 수 있다");
}

#[tokio::test]
async fn junior_takes_losses_before_senior_and_cannot_run_first() {
    let mut e = Env::with_params(params(|p| p.junior_min_bps = 1_500)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let (inv, inv_token, inv_share) = e.investor(100_000 * USDC).await;
    let (j, j_token) = e.junior(3_000 * USDC).await;
    let pos: JuniorPosition = e.load(junior_pda(&j.pubkey())).await;
    assert_eq!((pos.shares, e.config().await.junior_shares_total), (3_000 * USDC, 3_000 * USDC));
    // 투자자 역할로는 후순위를 댈 수 없다
    assert_err(e.junior_move(&inv, &inv_token, USDC, true).await, HjError::WrongRole);

    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 7,500
    // 미상환 7,500의 15% = 1,125는 남아야 한다: 3,000 중 1,875까지만 빠질 수 있다
    assert_err(e.junior_move(&j, &j_token, 2_000 * USDC, false).await, HjError::JuniorLocked);
    // 연체가 나면 연체 원금만큼 값이 빠진다. 연체 7,500 ≥ 공동 준비금 3,000이라 지분 값은 0이고, 태우면 0원이다
    // (돌려줄 돈이 없으니 바닥 검사 없이 된다). 마지막 지분을 다 태워 공동 준비금을 주인 없이 남기지는 못한다
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_err(e.junior_move(&j, &j_token, 3_000 * USDC, false).await, HjError::LastSharesHoldRecovery);
    e.junior_move(&j, &j_token, USDC, false).await.unwrap();
    assert_eq!(e.balance(j_token).await, 0);
    // 상각: 손실 7,500 = 후순위 3,000 → 선순위 4,500
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    assert_eq!(e.config().await.senior_loss_total, 4_500 * USDC);
    assert_eq!(e.balance(reserve_pda()).await, 0);
    // 후순위 지분은 남아 있지만 가치는 0이다
    e.junior_move(&j, &j_token, 2_999 * USDC, false).await.unwrap();
    assert_eq!(e.balance(j_token).await, 0);
    // 선순위는 손실 4,500만 진다
    e.withdraw(&inv, &inv_token, &inv_share, 100_000 * USDC).await.unwrap();
    assert_eq!(e.balance(inv_token).await, 95_500 * USDC);
}

#[tokio::test]
async fn new_junior_money_is_not_shared_with_wiped_out_shares() {
    // 손실로 공동 준비금이 0이 된 뒤 새 예치를 1:1로 받으면 가치 0인 옛 지분이 새 돈을 나눠 갖는다
    let mut e = Env::with_params(params(|p| p.junior_min_bps = 1_500)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (old, old_token) = e.junior(3_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 두 채권을 선지급하고(각 7,500), 첫째가 상각되어 후순위 3,000이 모두 손실로 나간다. 둘째는 만기 전이다
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let now = e.now;
    e.register(&s, 2, IMO, arrival, 10_000 * USDC, now, now + 170 * DAY).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    assert_eq!(e.balance(reserve_pda()).await, 0);
    let c = e.config().await;
    assert_eq!((c.junior_shares_total, c.outstanding_principal), (3_000 * USDC, 7_500 * USDC));

    // 옛 지분이 남아 있는 동안에는 새 예치를 받지 않는다
    let (new, new_token) = e.junior(0).await;
    e.mint_to(&new_token, 2_000 * USDC).await;
    assert_err(e.junior_move(&new, &new_token, 2_000 * USDC, true).await, HjError::JuniorWipedOut);
    // 옛 지분은 미상환 원금이 남아 있어도 0원에 소각할 수 있다
    e.junior_move(&old, &old_token, 3_000 * USDC, false).await.unwrap();
    assert_eq!((e.balance(old_token).await, e.config().await.junior_shares_total), (0, 0));
    // 그 뒤 새로 넣은 돈은 온전히 새 예치자의 몫이다. 2,000을 넣고 최소 비율(7,500 × 15% = 1,125) 위의 875를 빼면 875가 나온다
    e.junior_move(&new, &new_token, 2_000 * USDC, true).await.unwrap();
    e.junior_move(&new, &new_token, 875 * USDC, false).await.unwrap();
    assert_eq!(e.balance(new_token).await, 875 * USDC);
    // 남은 채권이 만기 전에 갚아지면 나머지 1,125와 그 상환의 준비금 적립 100을 돌려받는다(넣은 2,000 + 100)
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 2, IMO, 10_000 * USDC).await.unwrap();
    e.junior_move(&new, &new_token, 1_125 * USDC, false).await.unwrap();
    assert_eq!(e.balance(new_token).await, 2_100 * USDC);
}

#[tokio::test]
async fn worthless_junior_shares_burn_at_zero_but_the_last_one_keeps_the_recovery() {
    // 6회차 G4 장면 1: 연체 원금이 공동 준비금 이상이면 지분 값은 0인데, 0원 소각도 바닥 검사에 걸려 막혔다.
    // 이제 돌려줄 돈이 0인 소각은 바닥 검사 없이 된다. 다만 마지막 지분을 다 태우면 공동 준비금이 지분 없이 남아
    // 회수될 때 다음 예치자가 가져가므로(알려진 경계였다) 마지막 한 단위는 남겨야 한다
    let mut e = Env::with_params(params(|p| p.junior_min_bps = 1_500)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (j1, j1_token) = e.junior(2_000 * USDC).await;
    let (j2, j2_token) = e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 7,500
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap(); // 연체 7,500 > 공동 준비금 3,000
    // 새 후순위 돈은 받지 않는다(옛 지분이 있고 값이 0이다. 받으면 옛 손실을 메운다)
    let (new, new_token) = e.junior(0).await;
    e.mint_to(&new_token, 5_000 * USDC).await;
    assert_err(e.junior_move(&new, &new_token, 5_000 * USDC, true).await, HjError::JuniorWipedOut);
    // 값 0인 지분은 0원에 소각된다(예전에는 JuniorLocked)
    e.junior_move(&j1, &j1_token, 2_000 * USDC, false).await.unwrap();
    assert_eq!((e.balance(j1_token).await, e.config().await.junior_shares_total), (0, 1_000 * USDC));
    // 마지막 지분을 다 태우면 공동 준비금 3,000이 주인 없이 남는다
    assert_err(e.junior_move(&j2, &j2_token, 1_000 * USDC, false).await, HjError::LastSharesHoldRecovery);
    e.junior_move(&j2, &j2_token, 1_000 * USDC - 1, false).await.unwrap();
    assert_eq!(e.config().await.junior_shares_total, 1);
    // 연체가 늦게라도 다 갚아지면 공동 준비금(3,000 + 이 상환의 준비금 적립)은 남은 한 단위의 몫이다
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    let pooled = e.config().await.junior_cash;
    assert!(pooled > 3_000 * USDC);
    e.junior_move(&j2, &j2_token, 1, false).await.unwrap();
    assert_eq!(e.balance(j2_token).await, pooled);
    let c = e.config().await;
    assert_eq!((c.junior_cash, c.junior_shares_total), (0, 0));
    // 이제 새 후순위가 1:1로 들어온다
    e.junior_move(&new, &new_token, 5_000 * USDC, true).await.unwrap();
    assert_eq!(e.config().await.junior_shares_total, 5_000 * USDC);
}

#[tokio::test]
async fn a_junior_holder_who_does_not_burn_cannot_block_the_pool() {
    // 6회차 G4 장면 2: 상각으로 공동 준비금이 0이 된 뒤 옛 후순위 한 곳이 지분을 태우지 않으면 새 예치가 영영 막혔고,
    // 최소 비율 때문에 선지급도 막혔다. 이제 공동 준비금이 0이면 누구나 그 지분을 0으로 정리한다(`write_down_worthless`)
    let mut e = Env::with_params(params(|p| p.junior_min_bps = 1_500)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (j1, j1_token) = e.junior(2_000 * USDC).await;
    let (j2, j2_token) = e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 공동 준비금이 남아 있는 동안에는 남의 지분을 정리하지 못한다
    assert_err(e.write_down(Some(j2.pubkey()), None).await, HjError::BadStatus);
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_err(e.write_down(Some(j2.pubkey()), None).await, HjError::BadStatus);
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    assert_eq!(e.config().await.junior_cash, 0);
    // j1은 0원에 태우고 j2는 태우지 않는다(키 분실, 해산, 버티기)
    e.junior_move(&j1, &j1_token, 2_000 * USDC, false).await.unwrap();
    let (new, new_token) = e.junior(0).await;
    e.mint_to(&new_token, 5_000 * USDC).await;
    assert_err(e.junior_move(&new, &new_token, 5_000 * USDC, true).await, HjError::JuniorWipedOut);
    // 아무나 j2의 값 0인 지분을 정리한다. 돈은 움직이지 않는다
    assert_err(e.write_down(None, None).await, HjError::AccountMismatch);
    e.write_down(Some(j2.pubkey()), None).await.unwrap();
    let pos: JuniorPosition = e.load(junior_pda(&j2.pubkey())).await;
    let c = e.config().await;
    assert_eq!((pos.shares, c.junior_shares_total, c.junior_cash), (0, 0, 0));
    assert_err(e.write_down(Some(j2.pubkey()), None).await, HjError::ZeroAmount);
    assert_err(e.junior_move(&j2, &j2_token, 1, false).await, HjError::ZeroAmount);
    // 새 후순위가 1:1로 들어오고, 새 배의 깨끗한 채권이 다시 선지급된다
    e.junior_move(&new, &new_token, 5_000 * USDC, true).await.unwrap();
    let arrival2 = e.vessel_in_port(IMO2).await;
    e.register60(&s, 3, IMO2, arrival2, 1_000 * USDC).await.unwrap();
    e.receipt(&s, 3).await.unwrap();
    e.advance(&s, &s_token, 3, IMO2).await.unwrap();
    // 값이 있는 지분은 정리하지 못한다
    assert_err(e.write_down(Some(new.pubkey()), None).await, HjError::BadStatus);
    let _ = arrival;
}

#[tokio::test]
async fn new_junior_money_does_not_fill_an_old_deficit() {
    // 후순위 지분이 하나도 없는데 연체 원금이 공동 준비금보다 많으면, 1:1로 받은 새 돈이 곧바로 이미 난 손실을
    // 메운다(값 = 넣은 돈 − 모자란 만큼). 연체가 정리된 뒤 받는다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    let (j, j_token) = e.junior(0).await;
    e.mint_to(&j_token, 5_000 * USDC).await;
    assert_err(e.junior_move(&j, &j_token, 5_000 * USDC, true).await, HjError::JuniorDeficit);
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    e.junior_move(&j, &j_token, 5_000 * USDC, true).await.unwrap();
    assert_eq!(e.config().await.junior_cash, 5_000 * USDC);
}

#[tokio::test]
async fn money_thrown_into_the_reserve_vault_does_not_move_junior_shares() {
    // 공동 준비금은 장부(junior_cash)로 센다. 준비금 금고에 돈을 그냥 보내도 후순위 지분 값과
    // "바닥난 옛 지분을 먼저 소각" 규칙이 바뀌지 않는다
    let mut e = Env::with_params(params(|p| p.junior_min_bps = 1_500)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (old, old_token) = e.junior(3_000 * USDC).await;
    // 금고에 500을 던져 넣어도 다음 예치자는 넣은 만큼(1:1) 지분을 받는다
    e.mint_to(&reserve_pda(), 500 * USDC).await;
    let (j2, j2_token) = e.junior(1_000 * USDC).await;
    let pos: JuniorPosition = e.load(junior_pda(&j2.pubkey())).await;
    let c = e.config().await;
    assert_eq!((pos.shares, c.junior_cash, c.junior_shares_total), (1_000 * USDC, 4_000 * USDC, 4_000 * USDC));
    // 두 채권을 선지급하고(각 7,500) 첫째가 상각된다: 손실 7,500 = 후순위 장부 4,000 → 선순위 3,500. 던져 넣은 500은 쓰지 않는다
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let now = e.now;
    e.register(&s, 2, IMO, arrival, 10_000 * USDC, now, now + 170 * DAY).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.junior_cash, c.senior_loss_total), (0, 3_500 * USDC));
    assert_eq!(e.balance(reserve_pda()).await, 500 * USDC);
    // 금고에 돈이 남아 있어도 후순위는 바닥났다: 옛 지분이 남은 동안 새 예치를 받지 않고, 옛 지분은 0원에 소각된다
    let (new, new_token) = e.junior(0).await;
    e.mint_to(&new_token, 2_000 * USDC).await;
    assert_err(e.junior_move(&new, &new_token, 2_000 * USDC, true).await, HjError::JuniorWipedOut);
    e.junior_move(&old, &old_token, 3_000 * USDC, false).await.unwrap();
    e.junior_move(&j2, &j2_token, 1_000 * USDC, false).await.unwrap();
    assert_eq!((e.balance(old_token).await, e.balance(j2_token).await), (0, 0));
    // 새 예치는 1:1이고 온전히 새 예치자의 몫이다
    e.junior_move(&new, &new_token, 2_000 * USDC, true).await.unwrap();
    let pos: JuniorPosition = e.load(junior_pda(&new.pubkey())).await;
    let c = e.config().await;
    assert_eq!((pos.shares, c.junior_cash, c.junior_shares_total), (2_000 * USDC, 2_000 * USDC, 2_000 * USDC));
}

#[tokio::test]
async fn junior_earns_the_reserve_accruals() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (j, j_token) = e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    // 상환 때 떼는 준비금 적립 1%(100)는 후순위 몫이다
    e.junior_move(&j, &j_token, 1_000 * USDC, false).await.unwrap();
    assert_eq!(e.balance(j_token).await, 1_100 * USDC);
}

#[tokio::test]
async fn one_attestor_cannot_freeze_a_note_with_a_dispute() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 한 곳의 제기는 기록만 되고 상태는 그대로다
    e.open_dispute_by(2, 1, IMO).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.status, n.dispute_votes.count_ones()), (ST_ADVANCED, 1));
    // 그래서 선주의 상환도 그대로 받는다
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    assert_eq!(e.note(1).await.status, ST_REPAID);
}

#[tokio::test]
async fn share_accounts_must_have_a_fixed_owner() {
    let mut e = Env::new().await;
    let (inv, _) = e.wallet(0).await;
    e.member(&inv.pubkey(), ROLE_INVESTOR).await.unwrap();
    // 소유자를 바꿀 수 있는 계좌는 승인하지 않는다
    let plain = e.plain_share_account(&inv.pubkey()).await;
    assert_err(e.approve_investor(&plain, &inv.pubkey(), true).await, HjError::OwnerNotImmutable);
    // 소유자 고정 계좌는 승인되고, 승인된 뒤 소유자를 남에게 넘기려 해도 막힌다
    let share = e.share_account(&inv.pubkey()).await;
    e.approve_investor(&share, &inv.pubkey(), true).await.unwrap();
    let (stranger, _) = e.wallet(0).await;
    let ix = spl_token_2022::instruction::set_authority(
        &spl_token_2022::ID, &share, Some(&stranger.pubkey()),
        spl_token_2022::instruction::AuthorityType::AccountOwner, &inv.pubkey(), &[],
    ).unwrap();
    assert!(e.send(&[ix], &[&inv]).await.is_err());
}

#[tokio::test]
async fn an_advance_needs_the_junior_minimum_behind_it() {
    // 선지급 뒤의 미상환 원금 × 15%만큼 공동 준비금(후순위)이 있어야 새 선지급을 한다
    let mut e = Env::with_params(params(|p| p.junior_min_bps = 1_500)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    // 후순위가 없으면 선지급 7,500의 15%(1,125)를 받칠 돈이 없다
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::JuniorBelowMinimum);
    let (j, j_token) = e.junior(1_124 * USDC).await;
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::JuniorBelowMinimum);
    e.mint_to(&j_token, 2_000 * USDC).await;
    e.junior_move(&j, &j_token, USDC, true).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();

    // 둘째 채권: 미상환 합계 15,000의 15% = 2,250이 있어야 한다
    e.register60(&s, 2, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::JuniorBelowMinimum);
    e.junior_move(&j, &j_token, 1_125 * USDC, true).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    assert_eq!(e.config().await.outstanding_principal, 15_000 * USDC);
}

#[tokio::test]
async fn an_advance_counts_the_junior_after_impaired_principal() {
    // 6회차 G6: 선지급의 후순위 비율은 인출 바닥과 같은 값(공동 준비금 − 연체 원금)으로 센다. 연체가 공동 준비금을
    // 넘어 후순위가 사실상 없는 풀에서는 새 선지급이 나가지 않는다(예전에는 공동 준비금 3,000만 보고 통과했다)
    for (junior, top_up) in [(3_000u64, 0u64), (9_000, 750)] {
        let mut e = Env::with_params(params(|p| p.junior_min_bps = 1_500)).await;
        let arrival = e.vessel_in_port(IMO).await;
        e.investor(100_000 * USDC).await;
        let (j, j_token) = e.junior(junior * USDC).await;
        let (s, s_token) = e.supplier().await;
        e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
        e.receipt(&s, 1).await.unwrap();
        e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 7,500
        e.advance_days(66).await;
        e.mark_overdue(1, IMO).await.unwrap();
        let arrival2 = e.vessel_in_port(IMO2).await;
        e.register60(&s, 2, IMO2, arrival2, 10_000 * USDC).await.unwrap();
        e.receipt(&s, 2).await.unwrap();
        // 연체 7,500 ≥ 공동 준비금 3,000이면 후순위 값은 0이다. 공동 준비금 9,000이어도 값 1,500 < (7,500 + 7,500) × 15%
        assert_err(e.advance(&s, &s_token, 2, IMO2).await, HjError::JuniorBelowMinimum);
        if top_up == 0 {
            // 후순위는 한 푼도 받아 갈 수 없다(인출 바닥과 같은 값). 태우면 0원이다
            e.junior_move(&j, &j_token, USDC, false).await.unwrap();
            assert_eq!(e.balance(j_token).await, 0);
            continue;
        }
        // 값 9,750 − 7,500 = 2,250이면 딱 된다
        e.mint_to(&j_token, top_up * USDC).await;
        e.junior_move(&j, &j_token, top_up * USDC, true).await.unwrap();
        e.advance(&s, &s_token, 2, IMO2).await.unwrap();
        let c = e.config().await;
        assert_eq!((c.junior_cash, c.impaired_principal, c.outstanding_principal), (9_750 * USDC, 7_500 * USDC, 15_000 * USDC));
        // 첫 채권을 상각해도 새 선지급 뒤에는 최소 비율만큼 후순위가 남는다(예전에는 0이 될 수 있었다)
        e.advance_days(90).await;
        e.write_off(1, IMO, &s_token).await.unwrap();
        let c = e.config().await;
        assert_eq!((c.junior_cash, c.outstanding_principal, c.senior_loss_total), (2_250 * USDC, 7_500 * USDC, 0));
    }
}

#[tokio::test]
async fn new_senior_money_is_not_shared_with_wiped_out_shares() {
    // 손실로 선순위 순자산이 0이 된 뒤 새 예치를 1:1로 받으면 가치 0인 옛 지분이 새 돈을 나눠 갖는다(5회차 F3)
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (old, old_token, old_share) = e.investor(7_500 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 예치 7,500이 모두 선지급되고, 후순위 없이 상각되어 선순위가 7,500을 모두 잃는다
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.pool_cash, c.outstanding_principal, c.senior_loss_total), (0, 0, 7_500 * USDC));
    // 옛 지분이 남아 있는 동안에는 새 예치를 받지 않는다
    let (new, new_token) = e.wallet(10_000 * USDC).await;
    e.member(&new.pubkey(), ROLE_INVESTOR).await.unwrap();
    let new_share = e.share_account(&new.pubkey()).await;
    e.approve_investor(&new_share, &new.pubkey(), true).await.unwrap();
    assert_err(e.deposit(&new, &new_token, &new_share, 10_000 * USDC).await, HjError::SeniorWipedOut);
    // 옛 지분은 0원에 소각된다
    e.withdraw(&old, &old_token, &old_share, 7_500 * USDC).await.unwrap();
    assert_eq!((e.balance(old_token).await, e.supply(share_pda()).await), (0, 0));
    // 그 뒤 새 예치는 1:1이고 온전히 새 예치자의 몫이다
    e.deposit(&new, &new_token, &new_share, 10_000 * USDC).await.unwrap();
    e.withdraw(&new, &new_token, &new_share, 10_000 * USDC).await.unwrap();
    assert_eq!(e.balance(new_token).await, 10_000 * USDC);
}

#[tokio::test]
async fn a_senior_holder_who_does_not_burn_cannot_block_new_money() {
    // 6회차 G4(선순위): 순자산이 0이 된 뒤 옛 지분 하나가 남으면 새 예치가 영영 막혔다(선순위 지분은 토큰이라 프로그램이
    // 태울 수 없었다). 이제 지분 민트의 영구 위임(설정 PDA)으로 누구나 그 지분을 0원에 정리한다. 동결된 계좌도 된다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (old1, old1_token, old1_share) = e.investor(5_000 * USDC).await;
    let (old2, _old2_token, old2_share) = e.investor(2_500 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 순자산이 남아 있는 동안에는 정리하지 못한다
    assert_err(e.write_down(None, Some(old2_share)).await, HjError::BadStatus);
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.pool_cash, c.outstanding_principal), (0, 0));
    // old1은 0원에 태우고, old2는 태우지 않은 채 승인이 거둬져 계좌가 동결돼 있다
    e.withdraw(&old1, &old1_token, &old1_share, 5_000 * USDC).await.unwrap();
    e.approve_investor(&old2_share, &old2.pubkey(), false).await.unwrap();
    let (new, new_token) = e.wallet(10_000 * USDC).await;
    e.member(&new.pubkey(), ROLE_INVESTOR).await.unwrap();
    let new_share = e.share_account(&new.pubkey()).await;
    e.approve_investor(&new_share, &new.pubkey(), true).await.unwrap();
    assert_err(e.deposit(&new, &new_token, &new_share, 10_000 * USDC).await, HjError::SeniorWipedOut);
    // 남의 달러 계좌는 지분 계좌가 아니다
    assert_err(e.write_down(None, Some(new_token)).await, HjError::AccountMismatch);
    e.write_down(None, Some(old2_share)).await.unwrap();
    assert_eq!((e.balance(old2_share).await, e.supply(share_pda()).await), (0, 0));
    // 정리한 계좌는 다시 동결돼 있다
    let acc = e.data(old2_share).await;
    let st = spl_token_2022::extension::StateWithExtensions::<spl_token_2022::state::Account>::unpack(&acc).unwrap();
    assert!(st.base.is_frozen());
    assert_err(e.write_down(None, Some(old2_share)).await, HjError::ZeroAmount);
    // 새 예치는 1:1이고 온전히 새 예치자의 몫이다. 값이 생긴 지분은 정리하지 못한다
    e.deposit(&new, &new_token, &new_share, 10_000 * USDC).await.unwrap();
    assert_err(e.write_down(None, Some(new_share)).await, HjError::BadStatus);
    e.withdraw(&new, &new_token, &new_share, 10_000 * USDC).await.unwrap();
    assert_eq!(e.balance(new_token).await, 10_000 * USDC);
}

#[tokio::test]
async fn a_senior_recovery_stays_with_the_last_shares() {
    // 6회차 G3: 미상환 원금 전부가 연체면 인출용 순자산은 풀 현금뿐이다. 마지막 투자자가 지분을 모두 태우고 나가면
    // 나중에 회수된 원금과 수익이 지분 없이 남아 다음 예치자가 1단위로 다 가져갔다. 이제 순자산이 남는 동안에는
    // 마지막 지분을 다 태우지 못한다. 한 단위를 남기면 회수된 돈은 그 지분의 몫이다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (a, a_token, a_share) = e.investor(10_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 7,500
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_err(e.withdraw(&a, &a_token, &a_share, 10_000 * USDC).await, HjError::LastSharesHoldRecovery);
    // 한 단위만 남기고 뺀다(인출용 순자산 2,500에서 거의 다)
    e.withdraw(&a, &a_token, &a_share, 10_000 * USDC - 1).await.unwrap();
    assert_eq!(e.supply(share_pda()).await, 1);
    // 채무자가 늦게 전액을 낸다: 원금 7,500과 선순위 수익 252가 풀 현금이 된다
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    // 다음 예치자가 1을 넣어도 그 돈은 남은 한 단위 지분의 값에 맞춰 매겨진다(지분 0이라 받지 않는다)
    let (c, c_token) = e.wallet(USDC).await;
    e.member(&c.pubkey(), ROLE_INVESTOR).await.unwrap();
    let c_share = e.share_account(&c.pubkey()).await;
    e.approve_investor(&c_share, &c.pubkey(), true).await.unwrap();
    assert_err(e.deposit(&c, &c_token, &c_share, USDC).await, HjError::ZeroAmount);
    // 회수된 돈은 끝까지 남은 A의 몫이다(넣은 10,000 + 수익 252)
    e.withdraw(&a, &a_token, &a_share, 1).await.unwrap();
    assert_eq!(e.balance(a_token).await, 10_252 * USDC);
    let c = e.config().await;
    assert_eq!((c.pool_cash, c.outstanding_principal, c.impaired_principal), (0, 0, 0));
    assert_eq!(e.supply(share_pda()).await, 0);
}

#[tokio::test]
async fn a_reserve_accrual_with_no_junior_goes_to_the_fee_vault() {
    // 후순위 지분이 하나도 없을 때 쌓인 준비금 적립을 다음 후순위가 1단위 예치로 다 가져가지 못한다(5회차 F4).
    // 지분이 없으면 적립은 공동 준비금이 아니라 수수료 금고로 간다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (fin, fin_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&fin, &fin_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    // 수수료 180 중 운영 54 + 준비금 적립 100
    let c = e.config().await;
    assert_eq!((c.junior_cash, c.junior_shares_total), (0, 0));
    assert_eq!((e.balance(fee_pda()).await, e.balance(reserve_pda()).await), (154 * USDC, 0));
    // 1단위를 넣고 빼면 1단위만 돌아온다
    let (j, j_token) = e.junior(1).await;
    e.junior_move(&j, &j_token, 1, false).await.unwrap();
    assert_eq!(e.balance(j_token).await, 1);
}

#[tokio::test]
async fn a_junior_deposit_is_priced_like_a_withdrawal() {
    // 후순위 예치도 인출과 같은 값(공동 준비금 − 연체 원금)으로 매긴다(5회차 F11).
    // 연체 원금을 빼지 않고 받으면 옛 후순위가 그 차이만큼 새 예치를 가져가고, 상각 뒤 새 후순위가 손실을 나눠 진다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (old, old_token) = e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 1_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 750
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.junior_cash, c.impaired_principal), (1_000 * USDC, 750 * USDC));
    // 지분 값 250/1,000 = 0.25. 새 후순위 1,000은 지분 4,000이다(예전 값이면 1,000)
    let (new, new_token) = e.junior(1_000 * USDC).await;
    let pos: JuniorPosition = e.load(junior_pda(&new.pubkey())).await;
    assert_eq!(pos.shares, 4_000 * USDC);
    // 옛 후순위는 자기 몫 250만 빼 간다(예전 값이면 625)
    e.junior_move(&old, &old_token, 1_000 * USDC, false).await.unwrap();
    assert_eq!(e.balance(old_token).await, 250 * USDC);
    // 상각: 손실 750은 공동 준비금 1,750에서 나간다. 새 후순위는 넣은 1,000을 그대로 돌려받는다(예전 값이면 625)
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    assert_eq!(e.config().await.junior_cash, 1_000 * USDC);
    e.junior_move(&new, &new_token, 4_000 * USDC, false).await.unwrap();
    assert_eq!(e.balance(new_token).await, 1_000 * USDC);
}
