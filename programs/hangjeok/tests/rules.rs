//! 회수 수단이 약한 것을 덮는 심사 규칙: 다시 오는 배만, 소유자 명의, 선적국 등급, 공급업체별 유보금.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_signer::Signer;

const IMO: u32 = 9074729;
const IMO2: u32 = 9321483;

fn params(f: impl FnOnce(&mut Params)) -> Params {
    let mut p = default_params();
    f(&mut p);
    p
}

#[tokio::test]
async fn only_vessels_that_come_back_get_an_advance() {
    let mut e = Env::with_params(params(|p| p.min_calls_for_advance = 2)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    // 한 번만 들어온 배: 선지급하지 않는다
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 1);
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::VesselNotRecurring);
    // 한 곳만 서명한 두 번째 입항은 아직 세지 않는다
    let again = e.now - 3_600;
    e.port_call(0, IMO, again).await.unwrap();
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 1);
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::VesselNotRecurring);
    // 두 번째 입항이 확정되면 선지급된다
    e.port_call(1, IMO, again).await.unwrap();
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 2);
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 같은 입항을 다시 증명해도 횟수가 늘지 않는다
    e.port_call(2, IMO, again).await.unwrap();
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 2);
}

#[tokio::test]
async fn flag_state_and_owner_ordering_change_the_advance_rate() {
    let mut e = Env::new().await;
    e.investor(300_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let master = solana_keypair::Keypair::new();

    // 우선특권 인정 선적국 + 소유자 명의 + 선장 서명 → 85%
    let arr_a = e.vessel_in_port_flag(IMO, FLAG_FAVORED).await;
    e.enroll_master(IMO, arr_a, &master.pubkey()).await.unwrap();
    e.register60(&s, 1, IMO, arr_a, 10_000 * USDC).await.unwrap();
    e.countersign(&master, 1, IMO, arr_a).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_eq!(e.note(1).await.advance, 8_500 * USDC);

    // 그 밖의 선적국 → 같은 증빙에서 5%p 덜 준다
    let arr_b = e.vessel_in_port_flag(IMO2, FLAG_UNFAVORED).await;
    e.enroll_master(IMO2, arr_b, &master.pubkey()).await.unwrap();
    e.register60(&s, 2, IMO2, arr_b, 10_000 * USDC).await.unwrap();
    e.countersign(&master, 2, IMO2, arr_b).await.unwrap();
    e.advance(&s, &s_token, 2, IMO2).await.unwrap();
    assert_eq!(e.note(2).await.advance, 8_000 * USDC);

    // 같은 배인데 수신인이 소유자가 아니면(용선자 명의 발주) 또 5%p
    let (d, due) = (e.now, e.now + 60 * DAY);
    e.register_with(&s, 3, IMO2, arr_b, 10_000 * USDC, d, due, false).await.unwrap();
    e.countersign(&master, 3, IMO2, arr_b).await.unwrap();
    e.advance(&s, &s_token, 3, IMO2).await.unwrap();
    let n = e.note(3).await;
    assert!(!n.owner_ordered);
    assert_eq!(n.advance, 7_500 * USDC);

    // 선적국이 확인되지 않은 배도 그 밖의 선적국처럼 깎인다
    let imo3 = 9000015;
    let arr_c = e.vessel_in_port_flag(imo3, FLAG_UNKNOWN).await;
    e.register60(&s, 4, imo3, arr_c, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 4).await.unwrap();
    e.advance(&s, &s_token, 4, imo3).await.unwrap();
    // 인수증만(75%) − 선적국 5%p
    assert_eq!(e.note(4).await.advance, 7_000 * USDC);
}

#[tokio::test]
async fn attestors_must_agree_on_the_flag_state_too() {
    let mut e = Env::new().await;
    let arrival = e.now - DAY;
    let (s, _) = e.supplier().await;
    e.open_vessel(IMO).await.unwrap();
    e.screen_flag(0, IMO, false, FLAG_FAVORED).await.unwrap();
    e.screen_flag(1, IMO, false, FLAG_UNFAVORED).await.unwrap();
    e.port_call(0, IMO, arrival).await.unwrap();
    e.port_call(1, IMO, arrival).await.unwrap();
    // 선적국 등급이 엇갈리면 표가 합쳐지지 않아 심사가 성립하지 않는다
    assert_err(e.register60(&s, 1, IMO, arrival, USDC).await, HjError::ScreeningStale);
    e.screen_flag(2, IMO, false, FLAG_UNFAVORED).await.unwrap();
    e.register60(&s, 1, IMO, arrival, USDC).await.unwrap();
    // 범위를 벗어난 등급 값
    assert_err(e.screen_flag(0, IMO, false, 7).await, HjError::BadFlagTier);
}

#[tokio::test]
async fn supplier_hold_is_kept_then_returned_when_no_note_is_open() {
    let mut e = Env::with_params(params(|p| p.supplier_hold_bps = 200)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 인수증만 → 75%
    assert_eq!(e.sres(&s.pubkey()).await.open_notes, 1);
    // 열린 채권이 있는 동안에는 돌려받을 수 없다
    assert_err(e.release_hold(&s, &s_token).await, HjError::ReserveLocked);

    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    // 원금 7,500 → 수수료 180(운영 54) → 준비금 100 → 공급업체 몫 2,220 중 200은 유보.
    // 후순위 지분이 없어 준비금 적립 100은 수수료 금고로 가고, 준비금 금고에는 유보 200만 들어간다
    assert_eq!(e.balance(s_token).await, (7_500 + 2_020) * USDC);
    assert_eq!(e.balance(reserve_pda()).await, 200 * USDC);
    assert_eq!(e.balance(fee_pda()).await, 154 * USDC);
    let sr = e.sres(&s.pubkey()).await;
    assert_eq!((sr.balance, sr.open_notes), (200 * USDC, 0));
    assert_eq!(e.config().await.supplier_reserve_total, 200 * USDC);

    // 새 채권이 열려 있으면 유보금을 돌려받을 수 없다
    e.register60(&s, 2, IMO, arrival, 1_000 * USDC).await.unwrap();
    assert_err(e.release_hold(&s, &s_token).await, HjError::ReserveLocked);
    e.record_payment(&s, 2, IMO, 1_000 * USDC).await.unwrap();

    // 남의 이름으로는 받을 수 없다
    let (other, other_token) = e.supplier().await;
    assert!(e.release_hold(&other, &other_token).await.is_err());
    e.release_hold(&s, &s_token).await.unwrap();
    assert_eq!(e.balance(s_token).await, (7_500 + 2_020 + 200) * USDC);
    assert_eq!(e.balance(reserve_pda()).await, 0);
    assert_eq!(e.config().await.supplier_reserve_total, 0);
    assert_eq!(e.sres(&s.pubkey()).await.balance, 0);
    assert_err(e.release_hold(&s, &s_token).await, HjError::NothingToRelease);
}

#[tokio::test]
async fn a_default_uses_the_suppliers_own_hold_before_the_shared_reserve() {
    let mut e = Env::with_params(params(|p| p.supplier_hold_bps = 200)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let arrival2 = e.vessel_in_port(IMO2).await;
    e.investor(100_000 * USDC).await;
    e.junior(5_000 * USDC).await; // 공동 준비금(선납 후순위)
    let (a, a_token) = e.supplier().await;
    let (b, b_token) = e.supplier().await;

    // 공급업체 A: 제때 갚은 건으로 유보금 200이 쌓인다
    e.register60(&a, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&a, 1).await.unwrap();
    e.advance(&a, &a_token, 1, IMO).await.unwrap();
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &a_token, 1, IMO, 10_000 * USDC).await.unwrap();
    // 공급업체 B: 다른 배의 채권이 부도난다
    e.register60(&b, 2, IMO2, arrival2, 20_000 * USDC).await.unwrap();
    e.receipt(&b, 2).await.unwrap();
    e.advance(&b, &b_token, 2, IMO2).await.unwrap(); // 인수증만 → 75% = 15,000
    let before = e.config().await;
    assert_eq!(before.supplier_reserve_total, 200 * USDC);
    assert_eq!(e.balance(reserve_pda()).await, 5_300 * USDC); // 5,000 + 적립 100 + A의 유보 200

    e.advance_days(66).await;
    e.mark_overdue(2, IMO2).await.unwrap();
    e.advance_days(90).await;
    e.write_off(2, IMO2, &b_token).await.unwrap();

    // 손실 15,000: B는 쌓아 둔 유보금이 없다 → 공동 준비금 5,100(A의 유보 200은 돌려줄 돈이라 건드리지 않는다) → 선순위 9,900
    let after = e.config().await;
    assert_eq!(after.senior_loss_total, 9_900 * USDC);
    assert_eq!(after.supplier_reserve_total, 200 * USDC);
    assert_eq!(e.balance(reserve_pda()).await, 200 * USDC);
    assert_eq!(e.sres(&a.pubkey()).await.balance, 200 * USDC);
    // A는 자기 유보금을 그대로 돌려받는다
    e.release_hold(&a, &a_token).await.unwrap();
    assert_eq!(e.balance(reserve_pda()).await, 0);
}

#[tokio::test]
async fn the_suppliers_own_hold_absorbs_its_own_default_first() {
    let mut e = Env::with_params(params(|p| p.supplier_hold_bps = 200)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let arrival2 = e.vessel_in_port(IMO2).await;
    e.investor(100_000 * USDC).await;
    e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 제때 갚은 건으로 유보금 200
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    assert_eq!(e.sres(&s.pubkey()).await.balance, 200 * USDC);
    // 같은 공급업체의 다른 배 채권이 부도: 손실 7,500
    e.register60(&s, 2, IMO2, arrival2, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance(&s, &s_token, 2, IMO2).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(2, IMO2).await.unwrap();
    e.advance_days(90).await;
    e.write_off(2, IMO2, &s_token).await.unwrap();
    // 공급업체 유보금 200 → 공동 준비금 1,100(선납 1,000 + 적립 100) → 선순위 6,200
    let c = e.config().await;
    assert_eq!((c.supplier_reserve_total, c.senior_loss_total), (0, 6_200 * USDC));
    assert_eq!(e.sres(&s.pubkey()).await.balance, 0);
    assert_eq!(e.balance(reserve_pda()).await, 0);
}

#[tokio::test]
async fn tier_fees_and_the_reserve_rate_come_from_the_settings() {
    // 수수료 표가 설정에 있어 시연을 낮춘 조건(A 0.8%, B 1.2%, C 1.8%, 준비금 0.5%)으로 돌릴 수 있다
    let mut e = Env::with_params(params(|p| {
        p.fee_tier_bps = [80, 120, 180, 0];
        p.reserve_bps = 50;
    }))
    .await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 이력 없는 배(B등급), 인수증만 → 75%
    assert_eq!(e.note(1).await.fee_bps, 120);
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    // 원금 7,500 → 수수료 120(운영 36, 선순위 84) → 준비금 50 → 공급업체 2,330.
    // 후순위 지분이 없어 준비금 적립 50은 수수료 금고로 간다(36 + 50)
    assert_eq!(e.balance(s_token).await, (7_500 + 2_330) * USDC);
    assert_eq!(e.balance(fee_pda()).await, 86 * USDC);
    assert_eq!(e.balance(reserve_pda()).await, 0);
    assert_eq!(e.config().await.pool_cash, 100_084 * USDC);

    // 설정 검사: 등급 수수료는 20%를 넘을 수 없고, 입항 확정 자리는 하나 이상 있어야 한다
    let mut e = Env::bare().await;
    let admin = e.admin.insecure_clone();
    let attestors = [e.att[0].pubkey(), e.att[1].pubkey(), e.att[2].pubkey()];
    let init = |p: Params| {
        ix(
            hangjeok::accounts::Initialize {
                admin: admin.pubkey(),
                config: config_pda(),
                mint: e.mint.pubkey(),
                system_program: anchor_lang::system_program::ID,
                program_data: program_data_pda(),
            },
            hangjeok::instruction::Initialize { attestors, threshold: 2, port_code: *b"KRPUS", params: p },
        )
    };
    let (too_dear, no_port_slot) = (params(|p| p.fee_tier_bps = [80, 120, 2_001, 0]), params(|p| p.port_attestor_mask = 0));
    let (i1, i2) = (init(too_dear), init(no_port_slot));
    assert_err(e.send(&[i1], &[&admin]).await, HjError::BadParams);
    assert_err(e.send(&[i2], &[&admin]).await, HjError::BadParams);
}
