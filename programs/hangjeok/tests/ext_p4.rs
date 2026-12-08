//! 7회차 P4(보충 기획 3.4절): 한도·멈춤·수익. 배 기록 나누기(G-045), 쌍별 약정 한도(G-019), 새 매입 멈춤(G-021),
//! 대형 채무자와 상위 5개(G-020). 모든 칸이 0이면 지금 동작이라는 것은 기존 시험이 본다.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_signer::Signer;
use solana_keypair::Keypair;
use anchor_lang::prelude::Pubkey;

const IMO: u32 = 9074729;
const FACE: u64 = 10_000 * USDC;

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

// ───────────── G-020 대형 채무자와 상위 5개 ─────────────

/// 채무자 그룹 gkey(g)의 채권 n을 하나 올려 받은 증빙까지 붙인다
async fn debtor_note(e: &mut Env, s: &solana_keypair::Keypair, n: u8, g: u8, arrival: i64) {
    e.register_debtor(s, n, IMO, arrival, FACE, gkey(g)).await.unwrap();
    e.receipt(s, n).await.unwrap();
}

#[tokio::test]
async fn g020_a_large_debtor_gets_its_own_cap_and_the_large_total_is_capped() {
    // 순자산 100,000. 보통 그룹 10%(10,000), 대형 한 곳 20%, 대형 합 15%
    let mut e = Env::with_ext(
        params(|p| p.group_cap_bps = 1_000),
        ext(|x| {
            x.large_cap_bps = 2_000;
            x.large_total_bps = 1_500;
        }),
    )
    .await;
    let admin = e.admin.insecure_clone();
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    for (n, g) in [(1u8, 1u8), (2, 1), (3, 2)] {
        debtor_note(&mut e, &s, n, g, arrival).await;
    }
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let a1 = e.note_of(1).await.advance;
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::GroupCapExceeded);
    // 대형 표시는 관리자만, 확인 자료 해시가 있어야 한다
    assert_err(e.set_group_large(&s, gkey(1), true, [7; 32]).await, HjError::Unauthorized);
    assert_err(e.set_group_large(&admin, gkey(1), true, [0; 32]).await, HjError::BadParams);
    e.set_group_large(&admin, gkey(1), true, [7; 32]).await.unwrap();
    let c = e.config().await;
    assert_eq!(c.large_outstanding, a1);
    assert!(c.top.iter().all(|t| t.outstanding == 0), "대형은 상위 캐시에서 빠진다");
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    let a2 = e.note_of(2).await.advance;
    assert_eq!(e.config().await.large_outstanding, a1 + a2);
    // 아직 없는 그룹도 대형으로 표시할 수 있다(계정을 만든다). 대형 합 15,000을 넘는다
    e.set_group_large(&admin, gkey(2), true, [8; 32]).await.unwrap();
    assert!(e.group(&gkey(2)).await.large);
    assert_err(e.advance(&s, &s_token, 3, IMO).await, HjError::LargeTotalExceeded);
    // 상환하면 대형 합도 준다
    let (owner, owner_token) = e.admin_wallet(FACE).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, FACE).await.unwrap();
    assert_eq!(e.config().await.large_outstanding, a2);
    e.advance(&s, &s_token, 3, IMO).await.unwrap();
    // 대형 표시를 끄면 그 그룹 원금이 대형 합에서 빠지고 상위 캐시로 간다
    e.set_group_large(&admin, gkey(1), false, [0; 32]).await.unwrap();
    let c = e.config().await;
    assert_eq!(c.large_outstanding, e.note_of(3).await.advance);
    assert!(c.top.iter().any(|t| t.group_key == gkey(1) && t.outstanding == a2));
}

#[tokio::test]
async fn g020_the_top_five_sum_is_capped_and_the_cache_can_be_recounted() {
    // 상위 5개 합 20%(20,000). 그룹 셋에 한 건씩
    let mut e = Env::with_ext(default_params(), ext(|x| x.top5_bps = 2_000)).await;
    let admin = e.admin.insecure_clone();
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    for g in 1..=3u8 {
        debtor_note(&mut e, &s, g, g, arrival).await;
    }
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    assert_err(e.advance(&s, &s_token, 3, IMO).await, HjError::Top5Exceeded);
    // 대형으로 표시한 그룹은 상위 5개 합에서 빠진다
    e.set_group_large(&admin, gkey(1), true, [7; 32]).await.unwrap();
    e.advance(&s, &s_token, 3, IMO).await.unwrap();

    // 다시 세기: 대형 아닌 그룹이 빠지거나 겹치면 받지 않는다
    assert_err(e.recompute_top(&s, &[gkey(2)]).await, HjError::AccountMismatch);
    assert_err(e.recompute_top(&s, &[gkey(2), gkey(2), gkey(3)]).await, HjError::AccountMismatch);
    e.recompute_top(&s, &[gkey(1), gkey(2), gkey(3)]).await.unwrap();
    let c = e.config().await;
    let mut tracked: Vec<_> = c.top.iter().filter(|t| t.outstanding > 0).map(|t| t.group_key).collect();
    tracked.sort();
    let mut want = vec![gkey(2), gkey(3)];
    want.sort();
    assert_eq!((tracked, c.evicted_max), (want, 0));
}

#[tokio::test]
async fn g020_off_by_default_large_marks_are_kept_but_nothing_blocks() {
    let mut e = Env::new().await;
    let admin = e.admin.insecure_clone();
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    for (n, g) in [(1u8, 1u8), (2, 1), (3, 2)] {
        debtor_note(&mut e, &s, n, g, arrival).await;
        e.advance(&s, &s_token, n, IMO).await.unwrap();
    }
    e.set_group_large(&admin, gkey(1), true, [7; 32]).await.unwrap();
    let g1 = e.group(&gkey(1)).await;
    assert_eq!((g1.large, g1.rating_hash), (true, [7; 32]));
    let c = e.config().await;
    assert_eq!(c.large_outstanding, g1.outstanding);
    let a3 = e.note_of(3).await.advance;
    assert!(c.top.iter().any(|t| t.group_key == gkey(2) && t.outstanding == a3));
}

#[tokio::test]
async fn g020_the_cache_keeps_eight_and_bounds_the_rest_until_recounted() {
    // 그룹 g마다 액면 g×1,000 한 건. 아홉째 그룹이 들어오면 가장 작은 그룹(1)이 밀려나고 그 값이 밀린 값의 최대가 된다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    for g in 1..=9u8 {
        e.register_debtor(&s, g, IMO, arrival, g as u64 * 1_000 * USDC, gkey(g)).await.unwrap();
        e.receipt(&s, g).await.unwrap();
        e.advance(&s, &s_token, g, IMO).await.unwrap();
    }
    let a1 = e.note_of(1).await.advance;
    let c = e.config().await;
    assert!(c.top.iter().all(|t| t.group_key != gkey(1)));
    assert!(c.top.iter().any(|t| t.group_key == gkey(9)));
    assert_eq!(c.evicted_max, a1);
    // 9를 다 받으면 그 줄만 빈다. 밀린 값의 최대는 다시 세기 전까지 그대로다
    let (owner, owner_token) = e.admin_wallet(9_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 9, IMO, 9_000 * USDC).await.unwrap();
    let c = e.config().await;
    assert!(c.top.iter().all(|t| t.group_key != gkey(9) || t.outstanding == 0));
    assert_eq!(c.evicted_max, a1);
    let all: Vec<[u8; 32]> = (1..=9u8).map(gkey).collect();
    e.recompute_top(&s, &all).await.unwrap();
    let c = e.config().await;
    assert_eq!(c.evicted_max, 0);
    assert!(c.top.iter().any(|t| t.group_key == gkey(1) && t.outstanding == a1));
}

// ───────────── G-024 수익 적립 ─────────────

/// 6회차 G2 장면: A가 100,000을 넣고 채권 하나를 선지급한다. 59일 뒤 B가 100,000을 넣고, 상환으로 채권이 닫힌 직후 B가 다 뺀다.
/// (B가 돌려받은 돈, 그 뒤 설정)
async fn g2_scene(e: &mut Env) -> (u64, Config, (Keypair, Pubkey, Pubkey)) {
    let arrival = e.vessel_in_port(IMO).await;
    let a = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance_days(59).await;
    let (b, b_token, b_share) = e.investor(100_000 * USDC).await;
    let (owner, owner_token) = e.admin_wallet(FACE).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, FACE).await.unwrap();
    let b_shares = e.balance(b_share).await;
    e.withdraw(&b, &b_token, &b_share, b_shares).await.unwrap();
    let got = e.balance(b_token).await;
    (got, e.config().await, a)
}

#[tokio::test]
async fn g024_off_by_default_the_day_before_depositor_takes_half_the_income() {
    let mut e = Env::new().await;
    let (got, c, _) = g2_scene(&mut e).await;
    assert!(got > 100_000 * USDC, "끈 설정(지금 동작): 그날 넣은 B가 수익을 나눠 가진다 {got}");
    assert_eq!((c.locked_income, c.unlock_end), (0, 0));
}

#[tokio::test]
async fn g024_with_the_income_lock_the_day_before_depositor_gets_only_its_money_back() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.income_unlock_secs = 60 * 86_400)).await;
    let (got, c, (a, a_token, a_share)) = g2_scene(&mut e).await;
    assert!(got <= 100_000 * USDC && got + 1 >= 100_000 * USDC, "켠 설정: B는 넣은 돈만 돌려받는다 {got}");
    assert!(c.locked_income > 0);
    assert_eq!(c.unlock_end - c.unlock_start, 60 * 86_400);
    // 적립 기간이 지나면 수익은 기다린 A의 몫이다. A는 마지막 지분이라 남은 것을 다 가져간다
    e.advance_days(60).await;
    let a_shares = e.balance(a_share).await;
    e.withdraw(&a, &a_token, &a_share, a_shares).await.unwrap();
    let a_got = e.balance(a_token).await;
    assert!(a_got >= 100_000 * USDC + c.locked_income, "A {a_got}, 잠겼던 수익 {}", c.locked_income);
    let c = e.config().await;
    assert_eq!((c.pool_cash, c.locked_income), (0, 0));
}

#[tokio::test]
async fn g024_the_lock_unlocks_evenly_and_a_last_holder_takes_what_is_still_locked() {
    let mut e = Env::with_ext(default_params(), ext(|x| x.income_unlock_secs = 60 * 86_400)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let (a, a_token, a_share) = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, FACE).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (owner, owner_token) = e.admin_wallet(FACE).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, FACE).await.unwrap();
    let c = e.config().await;
    let y = c.locked_income;
    assert!(y > 0);
    // 30일 뒤 새로 넣는 C는 반쯤 풀린 순자산(현금 − 잠긴 몫의 절반)으로 지분을 받는다
    e.advance_days(30).await;
    let (cv, c_token, c_share) = e.investor(10_000 * USDC).await;
    let a_shares = e.balance(a_share).await;
    let c_shares = e.balance(c_share).await;
    let nav_before = (100_000 * USDC + y - y / 2) as u128;
    let want = (10_000 * USDC) as u128 * a_shares as u128 / nav_before;
    assert!((c_shares as i128 - want as i128).abs() <= 2, "C 지분 {c_shares}, 기대 {want}");
    // A가 먼저 다 빼면(마지막 지분이 아니다) 아직 잠긴 몫은 풀에 남아 C의 몫이 된다
    e.withdraw(&a, &a_token, &a_share, a_shares).await.unwrap();
    let a_got = e.balance(a_token).await;
    assert!(a_got < 100_000 * USDC + y, "A는 잠긴 몫을 다 가져가지 못한다 {a_got}");
    // C는 이제 마지막 지분이다. 아직 잠긴 몫까지 풀 현금을 다 받고 잠김이 비워진다
    let before = e.config().await;
    assert!(before.locked_income > 0 && before.pool_cash > 0);
    e.withdraw(&cv, &c_token, &c_share, c_shares).await.unwrap();
    assert_eq!(e.balance(c_token).await, before.pool_cash);
    let after = e.config().await;
    assert_eq!((after.pool_cash, after.locked_income), (0, 0));
}
