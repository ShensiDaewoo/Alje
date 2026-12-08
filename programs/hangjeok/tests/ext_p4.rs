//! 7회차 P4(보충 기획 3.4절): 한도·멈춤·수익. 배 기록 나누기(G-045), 쌍별 약정 한도(G-019), 새 매입 멈춤(G-021),
//! 대형 채무자와 상위 5개(G-020). 모든 칸이 0이면 지금 동작이라는 것은 기존 시험이 본다.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_signer::Signer;

const IMO: u32 = 9074729;
const FACE: u64 = 10_000 * USDC;

fn ext(f: impl FnOnce(&mut ConfigExt)) -> ConfigExt {
    let mut x = ConfigExt::default();
    f(&mut x);
    x
}

// ───────────── G-045 배 기록 나누기 ─────────────

#[tokio::test]
async fn g045_the_vessel_keeps_unconfirmed_overdue_apart_and_the_arrival_records_it() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 1: 발주 회사를 적고 서류 대조로 확인한 채권. 2: 발주 회사를 적지 않은 채권(채무자 미확인)
    e.register_debtor(&s, 1, IMO, arrival, FACE, gkey(1)).await.unwrap();
    e.register60(&s, 2, IMO, arrival, FACE).await.unwrap();
    for n in 1..=2u8 {
        e.receipt(&s, n).await.unwrap();
        e.advance(&s, &s_token, n, IMO).await.unwrap();
    }
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    e.mark_overdue(2, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.overdue_open_unconfirmed), (2, 1));
    // G-021 통계: 상태가 연체로 바뀐 칸에 돌아오지 않은 원금이 쌓인다
    let owed = e.note_of(1).await.advance + e.note_of(2).await.advance;
    assert_eq!(e.month_now().await.overdue_principal, owed);

    // 다시 들어온 입항이 확정되는 순간 두 값이 모두 기항 기록에 남는다(공유 화면의 배 경보는 미확인 1건만 쓴다)
    let arrival2 = e.now - 3_600;
    e.port_call(0, IMO, arrival2).await.unwrap();
    e.port_call(1, IMO, arrival2).await.unwrap();
    let pc: PortCall = e.load(call_pda(IMO, arrival2)).await;
    assert_eq!((pc.overdue_at_arrival, pc.overdue_unconfirmed_at_arrival), (2, 1));

    // 미확인 채권이 늦게 갚히면 미확인 칸만 줄고, 확인된 채권의 연체는 배의 전체 칸에 남는다
    let (owner, owner_token) = e.admin_wallet(2 * FACE).await;
    e.repay(&owner, &owner_token, &s_token, 2, IMO, FACE).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.overdue_open_unconfirmed), (1, 0));
    e.repay(&owner, &owner_token, &s_token, 1, IMO, FACE).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.overdue_open_unconfirmed), (0, 0));
}

// ───────────── G-019 쌍별 약정 한도 ─────────────

#[tokio::test]
async fn g019_a_pair_limit_caps_the_open_advances_and_closing_releases_it() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.pair_limit_required = true)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let admin = e.admin.insecure_clone();
    for n in 1..=3u8 {
        e.register60(&s, n, IMO, arrival, FACE).await.unwrap();
        e.receipt(&s, n).await.unwrap();
    }
    let g = e.debtor_group_of(1, IMO).await;
    // 한도 필수 설정: 정하지 않은 쌍에는 선지급하지 않는다. 한도는 관리자만 정한다
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::PairLimitNotSet);
    assert_err(e.set_pair_limit(&s, &s.pubkey(), g, 10_000 * USDC).await, HjError::Unauthorized);
    e.set_pair_limit(&admin, &s.pubkey(), g, 10_000 * USDC).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &g).await.limit, 10_000 * USDC);
    // 7,500 + 7,500 > 10,000
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::PairCapExceeded);
    assert_eq!(e.pair(&s.pubkey(), &g).await.outstanding, 7_500 * USDC);
    // 상환으로 원금이 돌아오면 쌍의 미상환도 준다
    let (owner, owner_token) = e.admin_wallet(2 * FACE).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, FACE).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &g).await.outstanding, 0);
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    // 나가 있는 원금보다 낮게 정해도 된다. 그러면 새 선지급만 막힌다
    e.set_pair_limit(&admin, &s.pubkey(), g, 7_000 * USDC).await.unwrap();
    assert_err(e.advance(&s, &s_token, 3, IMO).await, HjError::PairCapExceeded);
    assert_eq!(e.note_of(2).await.status, ST_ADVANCED);

    // 상각: 한도 필수 설정에서는 쌍 계정을 붙여야 닫힌다. 돌아오지 않은 원금만큼 쌍의 미상환이 준다
    e.advance_days(66).await;
    e.mark_overdue(2, IMO).await.unwrap();
    e.advance_days(90).await;
    assert_err(e.write_off(2, IMO, &s_token).await, HjError::AccountMismatch);
    e.close_with_pair(1, 2, IMO, &s_token).await.unwrap();
    let pr = e.pair(&s.pubkey(), &g).await;
    assert_eq!((pr.limit, pr.outstanding), (7_000 * USDC, 0));
}

#[tokio::test]
async fn g019_off_by_default_the_pair_is_counted_but_never_blocks() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    for n in 1..=2u8 {
        e.register60(&s, n, IMO, arrival, FACE).await.unwrap();
        e.receipt(&s, n).await.unwrap();
        e.advance(&s, &s_token, n, IMO).await.unwrap();
    }
    let g = e.debtor_group_of(1, IMO).await;
    let pr = e.pair(&s.pubkey(), &g).await;
    assert_eq!((pr.limit, pr.outstanding), (0, 15_000 * USDC));
    // 끈 설정에서는 닫는 명령에 쌍 계정이 없어도 된다(옛 클라이언트). 그러면 쌍의 미상환은 그대로 남는다
    let (owner, owner_token) = e.admin_wallet(FACE).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 3_000 * USDC).await.unwrap();
    e.settle_short(1, IMO, &s_token).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &g).await.outstanding, 7_500 * USDC + 4_500 * USDC);
    // 쌍 계정을 붙이면 끈 설정에서도 줄인다. 남는 4,500은 1번을 쌍 계정 없이 닫은 몫이다
    e.repay(&owner, &owner_token, &s_token, 2, IMO, 3_000 * USDC).await.unwrap();
    e.close_with_pair(0, 2, IMO, &s_token).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &g).await.outstanding, 4_500 * USDC);
}

// ───────────── G-021 새 매입 멈춤 ─────────────

/// 두 채권을 선지급하고 1번을 3,000만 받은 채 감액 종결한다(손실 4,500 / 선지급 액면 20,000 = 22.5%)
async fn two_advanced_one_short(e: &mut Env) -> (solana_keypair::Keypair, anchor_lang::prelude::Pubkey, i64) {
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    for n in 1..=2u8 {
        e.register60(&s, n, IMO, arrival, FACE).await.unwrap();
        e.receipt(&s, n).await.unwrap();
        e.advance(&s, &s_token, n, IMO).await.unwrap();
    }
    let (owner, owner_token) = e.admin_wallet(FACE).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 3_000 * USDC).await.unwrap();
    e.settle_short(1, IMO, &s_token).await.unwrap();
    (s, s_token, arrival)
}

#[tokio::test]
async fn g021_off_by_default_the_months_are_counted_but_nothing_stops() {
    let mut e = Env::new().await;
    let (s, _, _) = two_advanced_one_short(&mut e).await;
    let m = e.month_now().await;
    assert_eq!((m.new_notes, m.advanced_face, m.short_loss, m.closed), (2, 2 * FACE, 4_500 * USDC, 1));
    assert_err(e.check_stop(&s).await, HjError::StopNotTriggered);
    assert_eq!(e.config().await.stop_flags, 0);
}

#[tokio::test]
async fn g021_dilution_stops_new_purchases_until_the_window_clears_and_the_admin_lifts_it() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.stop_dilution_bps = 1_000)).await;
    let admin = e.admin.insecure_clone();
    let (s, s_token, arrival) = two_advanced_one_short(&mut e).await;
    // 누구나 검사할 수 있다(여기서는 공급업체)
    e.check_stop(&s).await.unwrap();
    assert_eq!(e.config().await.stop_flags, STOP_DILUTION);
    e.register60(&s, 3, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 3).await.unwrap();
    assert_err(e.advance(&s, &s_token, 3, IMO).await, HjError::PurchasesStopped);
    // 푸는 것은 관리자만, 넘는 값이 남아 있으면 못 푼다
    assert_err(e.clear_stop(&s).await, HjError::Unauthorized);
    assert_err(e.clear_stop(&admin).await, HjError::PurchasesStopped);
    // 상환은 멈춘 동안에도 된다
    let (owner, owner_token) = e.admin_wallet(FACE).await;
    e.repay(&owner, &owner_token, &s_token, 2, IMO, FACE).await.unwrap();
    // 세 칸(90일)이 지나 감액이 창 밖으로 나가면 풀 수 있다
    e.advance_days(95).await;
    assert_err(e.check_stop(&s).await, HjError::StopNotTriggered);
    e.clear_stop(&admin).await.unwrap();
    assert_eq!(e.config().await.stop_flags, 0);
    assert_err(e.clear_stop(&admin).await, HjError::StopNotTriggered);
}

#[tokio::test]
async fn g021_slow_collection_and_a_thin_senior_pool_each_stop() {
    // 회수 일수: 20일 걸려 닫힌 채권 하나, 기준 10일
    let mut e = Env::with_ext(default_params(), ext(|x| x.stop_collect_days = 10)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_err(e.check_stop(&s).await, HjError::StopNotTriggered);
    e.advance_days(20).await;
    let (owner, owner_token) = e.admin_wallet(FACE).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, FACE).await.unwrap();
    e.check_stop(&s).await.unwrap();
    assert_eq!(e.config().await.stop_flags, STOP_COLLECT);

    // 선순위 순자산: 기준이 예치보다 크면 바로 멈춘다
    let mut e = Env::with_ext(default_params(), ext(|x| x.stop_min_nav = 200_000 * USDC)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.check_stop(&s).await.unwrap();
    assert_eq!(e.config().await.stop_flags, STOP_MIN_NAV);
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::PurchasesStopped);
}
