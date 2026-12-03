//! 채무자별 심사: 같은 배라도 돈 낼 회사가 다르면 다르게 값을 매긴다.
//! 채무자를 알면 채무자 그룹의 이력으로, 모르면 배의 이력으로 정한다. 배의 기록은 그대로 남는다.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::logic::{self, EVIDENCE_DOC, EVIDENCE_MASTER};
use hangjeok::state::*;
use solana_signer::Signer;

const IMO: u32 = 9074729;
const IMO2: u32 = 9321483;

/// Anchor의 시드 불일치 오류(ConstraintSeeds)
const SEEDS_MISMATCH: u32 = 2006;

fn params(f: impl FnOnce(&mut Params)) -> Params {
    let mut p = default_params();
    f(&mut p);
    p
}

/// 선박을 열고 검증자 두 곳이 같은 그룹 지문으로 심사·입항을 증명한다.
async fn vessel_in_group(e: &mut Env, imo: u32, g: [u8; 32]) -> i64 {
    let arrival = e.now - DAY;
    e.open_vessel(imo).await.unwrap();
    screen_in_group(e, imo, g).await;
    e.port_call(0, imo, arrival).await.unwrap();
    e.port_call(1, imo, arrival).await.unwrap();
    arrival
}

async fn screen_in_group(e: &mut Env, imo: u32, g: [u8; 32]) {
    let now = e.now;
    for who in 0..2 {
        let a = e.att[who].insecure_clone();
        e.screen_group(&a, imo, false, now, FLAG_FAVORED, g).await.unwrap();
    }
}

/// 심사 유효 기간이 지난 뒤 같은 조건(그룹 미확인)으로 다시 심사한다.
async fn rescreen(e: &mut Env, imo: u32) {
    e.screen(0, imo, false).await.unwrap();
    e.screen(1, imo, false).await.unwrap();
}

/// 이력이 없는 채무자가 인수증 증빙으로 받는 조건: (선지급 비율 bps, 수수료 bps)
fn fresh_terms() -> (u16, u16) {
    let t = logic::tier(logic::score(&logic::History::default()));
    (logic::advance_bps(t, EVIDENCE_DOC, default_params().doc_only_haircut_bps, 0).unwrap(), logic::fee_bps(t, &default_params().fee_tier_bps))
}

#[tokio::test]
async fn same_vessel_same_call_two_debtors_are_priced_separately() {
    // 그룹 한도 10%(=10,000): 두 채무자를 합쳐 세면 두 번째 선지급이 막히는 크기로 잡는다
    let mut e = Env::with_params(params(|p| p.group_cap_bps = 1_000)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (a, b) = (gkey(1), gkey(2));
    let (now, far) = (e.now, e.now + 120 * DAY);

    // 한 배의 한 기항에 발주 회사가 다른 채권 둘(B는 한 건 더). 모두 검증자 두 곳이 서류를 대조했다
    e.register_debtor(&s, 1, IMO, arrival, 8_000 * USDC, a).await.unwrap();
    e.register_full(&s, 2, IMO, arrival, 8_000 * USDC, now, far, true, b).await.unwrap();
    e.register_full(&s, 3, IMO, arrival, 8_000 * USDC, now, far, true, b).await.unwrap();
    for n in 1..=3u8 {
        e.receipt(&s, n).await.unwrap();
    }
    let (n1, n2) = (e.note(1).await, e.note(2).await);
    assert_eq!(n1.port_call, n2.port_call, "같은 기항");
    assert_eq!(n1.vessel_key, n2.vessel_key, "같은 배");
    assert!(n1.debtor_confirmed && n2.debtor_confirmed);
    assert_eq!((n1.debtor_key, n2.debtor_key), (a, b));

    // A의 채권을 매입하고, A가 갚지 않아 연체가 된다
    let (fresh_bps, fresh_fee) = fresh_terms();
    assert_eq!((fresh_bps, fresh_fee), (7_500, 180));
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let n1 = e.note(1).await;
    assert_eq!((n1.advance, n1.fee_bps, n1.group_key), (6_000 * USDC, fresh_fee, a));
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    let ga = e.group(&a).await;
    assert_eq!((ga.overdue_open, ga.score, ga.outstanding), (1, 350, 6_000 * USDC));
    // 배의 기록에도 연체 1건이 남는다. 배 점수로 값을 매겼다면 C등급(70%, 2.5%)이었을 것이다
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.score), (1, 350));
    assert_eq!(logic::tier(v.score), logic::Tier::C);

    // B의 채권: 같은 배, 같은 기항이지만 돈 낼 회사가 다르다. 처음 거래하는 채무자의 조건 그대로 매입된다
    rescreen(&mut e, IMO).await;
    // B의 채권을 A의 그룹 계정으로(또는 미확인 그룹으로) 돌려서 매입할 수는 없다
    assert_eq!(err_code(&e.advance_in_group(&s, &s_token, 2, IMO, &a).await), Some(SEEDS_MISMATCH));
    assert_eq!(err_code(&e.advance_in_group(&s, &s_token, 2, IMO, &[0; 32]).await), Some(SEEDS_MISMATCH));
    let before = e.balance(s_token).await;
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    let n2 = e.note(2).await;
    assert_eq!(n2.status, ST_ADVANCED);
    assert_eq!(e.balance(s_token).await - before, 8_000 * USDC / 10_000 * fresh_bps as u64);
    assert_eq!((n2.advance, n2.fee_bps), (n1.advance, n1.fee_bps), "A가 처음 받은 조건과 같다(깎이지 않았다)");
    assert_eq!((n2.fee_bps, n2.group_key), (fresh_fee, b));

    // 미상환과 한도는 채무자별로 따로 센다. 합쳐 세었다면 12,000으로 한도 10,000을 넘어 위 선지급이 막혔다
    let (ga, gb) = (e.group(&a).await, e.group(&b).await);
    assert_eq!((ga.outstanding, gb.outstanding), (6_000 * USDC, 6_000 * USDC));
    assert_eq!((gb.overdue_open, gb.score), (0, 500));
    // B 자신의 한도는 B의 미상환만으로 찬다
    assert_err(e.advance(&s, &s_token, 3, IMO).await, HjError::GroupCapExceeded);

    // 배의 기록은 그대로다: 연체 1건, 두 채권의 미상환 합계
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.score, v.outstanding), (1, 350, 12_000 * USDC));
}

#[tokio::test]
async fn overdue_debtor_gets_worse_terms_on_another_vessel() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    e.junior(10_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);

    // 1번 배에서 채무자 A의 채권이 연체된다
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_eq!((e.note(1).await.advance, e.note(1).await.fee_bps), (7_500 * USDC, 180));
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();

    // 2번 배는 기록이 깨끗하다. 그래도 같은 회사 A가 낼 돈이면 A의 이력(C등급)으로 값을 매긴다
    let arrival2 = e.vessel_in_port(IMO2).await;
    e.register_debtor(&s, 2, IMO2, arrival2, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance(&s, &s_token, 2, IMO2).await.unwrap();
    let n2 = e.note(2).await;
    assert_eq!((n2.advance, n2.fee_bps, n2.group_key), (7_000 * USDC, 250, a), "70%, 수수료 2.5%");
    let v2 = e.vessel(IMO2).await;
    assert_eq!((v2.overdue_open, v2.score), (0, 500), "2번 배의 기록에는 흠이 없다");
    assert_eq!(e.group(&a).await.outstanding, 14_500 * USDC);

    // 1번 배의 채권이 상각되면 A는 D등급이 되어, 깨끗한 2번 배에서도 더는 매입하지 않는다
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    let ga = e.group(&a).await;
    assert_eq!((ga.defaults, ga.overdue_open, ga.score), (1, 0, 200));
    rescreen(&mut e, IMO2).await;
    let arrival3 = e.now - 3_600;
    e.port_call(0, IMO2, arrival3).await.unwrap();
    e.port_call(1, IMO2, arrival3).await.unwrap();
    e.register_debtor(&s, 3, IMO2, arrival3, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 3).await.unwrap();
    assert_eq!(e.vessel(IMO2).await.score, 500);
    assert_err(e.advance(&s, &s_token, 3, IMO2).await, HjError::DebtorNotEligible);
}

#[tokio::test]
async fn unknown_debtor_falls_back_to_vessel_history() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (owner, owner_token) = e.admin_wallet(100_000 * USDC).await;
    let b = gkey(2);
    // 채무자 B가 이 배에서 다섯 번 제때 갚았다: 배도 B도 A등급(700점)이 된다
    for n in 1..=5u8 {
        e.register_debtor(&s, n, IMO, arrival, 1_000 * USDC, b).await.unwrap();
        e.receipt(&s, n).await.unwrap();
        e.advance(&s, &s_token, n, IMO).await.unwrap();
        e.repay(&owner, &owner_token, &s_token, n, IMO, 1_000 * USDC).await.unwrap();
    }
    assert_eq!((e.vessel(IMO).await.score, e.group(&b).await.score), (700, 700));

    // 발주 회사를 적지 않은 채권(지문 0): 서류 대조가 끝나도 채무자는 '모름'이다
    let before = e.balance(s_token).await;
    e.register60(&s, 6, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 6).await.unwrap();
    let n = e.note(6).await;
    assert_eq!((n.debtor_key, n.debtor_confirmed), ([0; 32], true));
    e.advance(&s, &s_token, 6, IMO).await.unwrap();
    // 배의 이력(A등급)으로 값을 매긴다: 80%, 수수료 1.2%. 이력이 없는 '미확인' 그룹의 500점(75%, 1.8%)이 아니다
    let n = e.note(6).await;
    assert_eq!(e.balance(s_token).await - before, 8_000 * USDC);
    assert_eq!((n.fee_bps, n.group_key), (120, [0; 32]));
    // 한도는 지금처럼 '미확인' 그룹 하나로 센다
    let g0 = e.group(&[0; 32]).await;
    assert_eq!((g0.outstanding, g0.score), (8_000 * USDC, 500));

    // 그 채권이 연체되면 배의 점수가 내려가고(550점, B등급), 다음 '모르는 채무자' 채권은 그 점수를 따른다
    let (now, far) = (e.now, e.now + 120 * DAY);
    e.register_full(&s, 7, IMO, arrival, 10_000 * USDC, now, far, true, [0; 32]).await.unwrap();
    e.receipt(&s, 7).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(6, IMO).await.unwrap();
    assert_eq!(e.vessel(IMO).await.score, 550);
    rescreen(&mut e, IMO).await;
    e.advance(&s, &s_token, 7, IMO).await.unwrap();
    let n = e.note(7).await;
    assert_eq!((n.advance, n.fee_bps, n.group_key), (7_500 * USDC, 180, [0; 32]));
}

#[tokio::test]
async fn unverified_debtor_claim_is_not_used() {
    let mut e = Env::new().await;
    // 이 배의 확정 그룹(관리회사)은 M이다
    let (m, claimed) = (gkey(1), gkey(9));
    let arrival = vessel_in_group(&mut e, IMO, m).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (master, _) = e.wallet(0).await;
    e.enroll_master(IMO, arrival, &master.pubkey()).await.unwrap();
    let (now, far) = (e.now, e.now + 120 * DAY);

    // 첫 채권(발주 회사를 적지 않음)은 M의 것으로 세고, 연체된다
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.countersign(&master, 1, IMO, arrival).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_eq!((e.note(1).await.advance, e.note(1).await.group_key), (8_500 * USDC, m));

    // 둘째 채권: 공급업체가 이력 없는 다른 회사를 발주 회사로 적었지만 서류 대조 정족수가 없다.
    // 증빙은 선장 서명뿐이고, 검증자는 한 곳만 서류를 대조했다
    e.register_full(&s, 2, IMO, arrival, 10_000 * USDC, now, far, true, claimed).await.unwrap();
    e.countersign(&master, 2, IMO, arrival).await.unwrap();
    e.attach_receipt(&s, 2, [5; 32]).await.unwrap();
    e.verify_doc(0, 2).await.unwrap();
    let n2 = e.note(2).await;
    assert_eq!((n2.debtor_key, n2.debtor_confirmed), (claimed, false));

    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_eq!(e.group(&m).await.score, 350);
    screen_in_group(&mut e, IMO, m).await;

    // 적어 낸 회사의 그룹 계정으로는 선지급받을 수 없다
    assert_eq!(err_code(&e.advance_in_group(&s, &s_token, 2, IMO, &claimed).await), Some(SEEDS_MISMATCH));
    // 배의 확정 그룹 M으로 세고, M의 이력(연체 1건, C등급)으로 값을 매긴다: 선장 서명 80%, 수수료 2.5%
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    let n2 = e.note(2).await;
    assert_eq!((n2.advance, n2.fee_bps, n2.group_key), (8_000 * USDC, 250, m));
    assert_eq!(e.group(&m).await.outstanding, 16_500 * USDC);
    // 확인되지 않은 회사 이름으로는 그룹 계정조차 생기지 않는다
    assert!(e.ctx.banks_client.get_account(group_pda(&claimed)).await.unwrap().is_none());
}

#[tokio::test]
async fn changing_the_receipt_voids_the_debtor_confirmation() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, gkey(1)).await.unwrap();
    // 검증자 한 곳의 대조만으로는 채무자가 확인되지 않는다
    e.attach_receipt(&s, 1, [5; 32]).await.unwrap();
    e.verify_doc(0, 1).await.unwrap();
    assert!(!e.note(1).await.debtor_confirmed);
    e.verify_doc(1, 1).await.unwrap();
    assert!(e.note(1).await.debtor_confirmed);
    // 서류를 바꾸면 앞서 모인 대조 서명과 함께 채무자 확인도 무효가 된다
    e.attach_receipt(&s, 1, [6; 32]).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.debtor_confirmed, n.doc_votes, n.evidence), (false, 0, logic::EVIDENCE_NONE));
}

#[tokio::test]
async fn debtor_history_follows_overdue_dispute_and_late_payment() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_eq!(e.group(&a).await.score, 500, "새 채무자 그룹은 배와 같은 시작 점수");

    e.advance_days(66).await;
    // 선지급한 채권의 연체는 채무자 그룹 계정 없이 표시할 수 없다(그룹 이력을 빼먹지 못한다)
    assert_err(e.mark_overdue_with(1, IMO, None).await, HjError::AccountMismatch);
    e.mark_overdue(1, IMO).await.unwrap();
    let (g, v) = (e.group(&a).await, e.vessel(IMO).await);
    assert_eq!((g.overdue_open, g.score, v.overdue_open, v.score), (1, 350, 1, 350));

    // 분쟁 중에는 채무자의 연체도 세지 않고, 기각되면 되돌아온다
    e.open_dispute(1, IMO).await.unwrap();
    let (g, v) = (e.group(&a).await, e.vessel(IMO).await);
    assert_eq!((g.overdue_open, g.score, v.overdue_open, v.score), (0, 500, 0, 500));
    e.resolve_dispute(1, IMO, &s_token, false).await.unwrap();
    let (g, v) = (e.group(&a).await, e.vessel(IMO).await);
    assert_eq!((g.overdue_open, g.score, v.overdue_open, v.score), (1, 350, 1, 350));

    // 늦게 갚으면 배와 채무자 양쪽에 '지연'이 남는다
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    let (g, v) = (e.group(&a).await, e.vessel(IMO).await);
    assert_eq!((g.overdue_open, g.late, g.on_time, g.score, g.outstanding), (0, 1, 0, 440, 0));
    assert_eq!((v.overdue_open, v.late, v.on_time, v.score), (0, 1, 0, 440));
}

#[tokio::test]
async fn an_unconfirmed_debtor_costs_the_supplier_a_haircut() {
    // 운영 권장값 5%p. 채무자를 숨기거나 확인받지 못한 건은 같은 증빙에서도 덜 받는다
    let mut e = Env::with_params(params(|p| p.unknown_debtor_haircut_bps = 500)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (master, _) = e.wallet(0).await;
    e.enroll_master(IMO, arrival, &master.pubkey()).await.unwrap();
    let (d, due) = (e.now, e.now + 60 * DAY);
    let advance_of = |n: Note| (n.advance / USDC, n.fee_bps, n.group_key);

    // 1) 발주 회사를 적고 검증자 대조를 받은 건: 인수증 증빙 75% 그대로
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, gkey(1)).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    assert_eq!(advance_of(e.note(1).await), (7_500, 180, gkey(1)));

    // 2) 발주 회사를 적지 않은 건(배의 그룹도 모른다): 같은 증빙인데 5%p 덜 받는다. 수수료 등급은 배 점수 그대로다
    e.register60(&s, 2, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    assert_eq!(advance_of(e.note(2).await), (7_000, 180, [0; 32]));

    // 3) 수신인이 선주가 아닌 것과 채무자 미확인은 따로 깎인다: 75% − 5%p − 5%p
    e.register_full(&s, 3, IMO, arrival, 10_000 * USDC, d, due, false, [0; 32]).await.unwrap();
    e.receipt(&s, 3).await.unwrap();
    e.advance(&s, &s_token, 3, IMO).await.unwrap();
    assert_eq!(advance_of(e.note(3).await), (6_500, 180, [0; 32]));

    // 4) 발주 회사를 적었지만 선장 서명만 있고 서류 대조가 없는 건: 85%에서 5%p 깎인다
    e.register_debtor(&s, 4, IMO, arrival, 10_000 * USDC, gkey(2)).await.unwrap();
    e.countersign(&master, 4, IMO, arrival).await.unwrap();
    e.advance(&s, &s_token, 4, IMO).await.unwrap();
    assert_eq!(advance_of(e.note(4).await), (8_000, 180, [0; 32]));

    // 배의 확정 그룹(관리회사 M)을 아는 배에서도, 적어 낸 발주 회사가 대조되지 않았으면 깎인다.
    // 아무 회사도 적지 않은 건도 깎인다(값은 M의 이력으로 매기지만, 비워 두는 쪽이 이득을 보지 않게)
    let m = gkey(3);
    let arrival2 = vessel_in_group(&mut e, IMO2, m).await;
    e.enroll_master(IMO2, arrival2, &master.pubkey()).await.unwrap();
    e.register_debtor(&s, 5, IMO2, arrival2, 10_000 * USDC, gkey(4)).await.unwrap();
    e.countersign(&master, 5, IMO2, arrival2).await.unwrap();
    e.advance(&s, &s_token, 5, IMO2).await.unwrap();
    assert_eq!(advance_of(e.note(5).await), (8_000, 180, m));
    e.register60(&s, 6, IMO2, arrival2, 10_000 * USDC).await.unwrap();
    e.countersign(&master, 6, IMO2, arrival2).await.unwrap();
    e.advance(&s, &s_token, 6, IMO2).await.unwrap();
    assert_eq!(advance_of(e.note(6).await), (8_000, 180, m));
}

#[tokio::test]
async fn an_empty_debtor_field_is_haircut_even_when_the_manager_is_known() {
    // 채무자 칸을 비워 두는 쪽이 이득을 보지 않는다. 값은 지금처럼 배의 확정 그룹(관리회사 M)의 이력으로 매기되,
    // 채권 자체의 발주 회사가 확인되지 않았으면 깎는다
    let mut e = Env::with_params(params(|p| p.unknown_debtor_haircut_bps = 500)).await;
    let m = gkey(3);
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;

    // M이 다른 배(IMO2)에서 연체해 M의 점수는 350점(C등급)이다
    let arrival2 = vessel_in_group(&mut e, IMO2, m).await;
    e.register_debtor(&s, 1, IMO2, arrival2, 10_000 * USDC, m).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO2).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO2).await.unwrap();
    assert_eq!(e.group(&m).await.score, 350);

    // M이 관리하는 이 배(IMO)는 기록이 깨끗하다(500점, B등급)
    let arrival = vessel_in_group(&mut e, IMO, m).await;
    assert_eq!(e.vessel(IMO).await.score, 500);
    // 발주 회사 칸을 비운 채권과, 같은 서류에 M을 적고 대조받은 채권
    e.register60(&s, 2, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.register_debtor(&s, 3, IMO, arrival, 10_000 * USDC, m).await.unwrap();
    e.receipt(&s, 3).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    e.advance(&s, &s_token, 3, IMO).await.unwrap();
    let advance_of = |n: Note| (n.advance / USDC, n.fee_bps, n.group_key);
    // 둘 다 M의 이력(C등급: 인수증 70%, 수수료 2.5%)으로 값을 매긴다. 배 점수(B등급)가 아니다
    assert_eq!(advance_of(e.note(3).await), (7_000, 250, m));
    // 빈 칸은 그 위에서 5%p 더 깎인다
    assert_eq!(advance_of(e.note(2).await), (6_500, 250, m));
}

#[tokio::test]
async fn first_deal_between_a_supplier_and_a_debtor_is_recorded_only() {
    // 공급업체–채무자 쌍의 첫 거래는 기록만 하고, 입금으로 닫힌 뒤부터 매입 후보로 본다
    let mut e = Env::with_params(params(|p| p.min_paid_deals_before_advance = 1)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (s2, s2_token) = e.supplier().await;
    let (owner, owner_token) = e.admin_wallet(100_000 * USDC).await;
    let a = gkey(1);

    // 1) 처음 거래하는 쌍(s, A): 증빙과 채무자 확인이 다 있어도 선지급하지 않는다
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::FirstDealNotClosed);
    // 그 첫 거래는 금융 없이 기록만 한다. 업체가 제때 받았다고 신고해도 그것만으로는 세지 않는다
    e.record_payment(&s, 1, IMO, 10_000 * USDC).await.unwrap();
    let pr = e.pair(&s.pubkey(), &a).await;
    assert_eq!((pr.supplier, pr.group_key, pr.closed_paid), (s.pubkey(), a, 0));
    e.register_debtor(&s, 2, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::FirstDealNotClosed);
    // 검증 키 한 곳의 입금 확인으로는 모자라고(같은 키가 두 번 서명해도 같다), 두 곳이 확인해야 닫힌 거래가 된다
    e.attest_paid(1, 1).await.unwrap();
    e.attest_paid(1, 1).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &a).await.closed_paid, 0);
    e.attest_paid(2, 1).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &a).await.closed_paid, 1);
    // 정족수가 찬 뒤 서명이 더 들어와도 다시 세지 않는다
    e.attest_paid(0, 1).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &a).await.closed_paid, 1);

    // 2) 같은 쌍의 다음 채권은 매입 후보다
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    assert_eq!(e.note(2).await.advance, 7_500 * USDC);
    // 입금 확인 서명은 업체가 신고한 금융 미사용 채권에만 한다(선지급한 채권은 금고 상환으로 센다)
    assert_err(e.attest_paid(1, 2).await, HjError::BadStatus);

    // 3) 같은 채무자라도 다른 공급업체는 자기 쌍의 닫힌 거래가 따로 있어야 한다
    e.register_debtor(&s2, 3, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s2, 3).await.unwrap();
    assert_err(e.advance(&s2, &s2_token, 3, IMO).await, HjError::FirstDealNotClosed);

    // 4) 금고로 전액 상환되어 닫힌 선지급 채권도 그 쌍의 닫힌 거래로 센다
    e.repay(&owner, &owner_token, &s_token, 2, IMO, 10_000 * USDC).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &a).await.closed_paid, 2);

    // 5) 채무자를 모르는 건(그룹 지문 0)은 이 조건을 보지 않는다(대신 채무자 미확인 삭감이 붙는다)
    e.register60(&s2, 4, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s2, 4).await.unwrap();
    e.advance(&s2, &s2_token, 4, IMO).await.unwrap();
    assert_eq!(e.note(4).await.group_key, [0; 32]);

    // 6) 늦게 받았다는 신고는 입금 확인 서명도 받지 않고, 닫힌 거래로 세지 않는다
    e.advance_days(66).await;
    e.record_payment(&s2, 3, IMO, 10_000 * USDC).await.unwrap();
    assert_err(e.attest_paid(1, 3).await, HjError::BadStatus);
    assert_eq!(e.pair(&s2.pubkey(), &a).await.closed_paid, 0);
}

#[tokio::test]
async fn a_report_of_less_than_the_face_does_not_open_the_first_deal_rule() {
    // 1단위만 받았다는 신고에 입금 확인 서명이 모여도 첫 거래로 세지 않는다(액면 전액을 받았다는 신고만 센다)
    let mut e = Env::with_params(params(|p| p.min_paid_deals_before_advance = 1)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.record_payment(&s, 1, IMO, 1).await.unwrap();
    assert_err(e.attest_paid(1, 1).await, HjError::BadStatus);
    assert_err(e.attest_paid(2, 1).await, HjError::BadStatus);
    assert_eq!(e.pair(&s.pubkey(), &a).await.closed_paid, 0);
    e.register_debtor(&s, 2, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::FirstDealNotClosed);
}

#[tokio::test]
async fn stage_two_setting_buys_only_invoices_with_a_confirmed_debtor() {
    // 관문 2 설정: 돈 낼 회사를 서류 대조로 확인하지 못한 송장은 사지 않는다.
    // 끈 설정(기본값)에서는 지금처럼 배·관리회사 기록으로 값을 매기고 깎아 산다(위의 두 시험)
    let mut e = Env::with_params(params(|p| p.require_confirmed_debtor = true)).await;
    // 이 배의 관리회사 M은 알고 있다
    let (m, d) = (gkey(1), gkey(2));
    let arrival = vessel_in_group(&mut e, IMO, m).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (master, _) = e.wallet(0).await;
    e.enroll_master(IMO, arrival, &master.pubkey()).await.unwrap();
    let (now, far) = (e.now, e.now + 60 * DAY);

    // 1) 발주 회사 칸을 비운 송장: 서류 대조가 끝나도 관리회사 기록으로 사지 않는다
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::DebtorNotConfirmed);
    // 2) 발주 회사를 적었지만 대조 정족수가 없는 송장: 선장 서명이 있어도 사지 않는다
    e.register_full(&s, 2, IMO, arrival, 10_000 * USDC, now, far, true, d).await.unwrap();
    e.countersign(&master, 2, IMO, arrival).await.unwrap();
    e.attach_receipt(&s, 2, [5; 32]).await.unwrap();
    e.verify_doc(1, 2).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::DebtorNotConfirmed);
    // 정족수가 대조하면 산다(관문 2에서는 선장 서명이 있어도 서류 대조 비율 75%, 삭감 없음)
    e.verify_doc(2, 2).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    assert_eq!((e.note(2).await.advance, e.note(2).await.group_key), (7_500 * USDC, d));
}

#[tokio::test]
async fn a_master_signature_does_not_raise_the_rate_in_gate_2() {
    // 관문 2 설정에서는 선장 서명이 대조된 줄의 선지급률을 올리지 않는다(5회차 F10).
    // 끈 설정에서는 같은 줄이 선장 서명 비율(85%)로 나간다
    for (gate2, expect) in [(true, 7_500 * USDC), (false, 8_500 * USDC)] {
        let mut e = Env::with_params(params(|p| p.require_confirmed_debtor = gate2)).await;
        let (m, d) = (gkey(1), gkey(2));
        let arrival = vessel_in_group(&mut e, IMO, m).await;
        e.investor(100_000 * USDC).await;
        let (s, s_token) = e.supplier().await;
        let (master, _) = e.wallet(0).await;
        e.enroll_master(IMO, arrival, &master.pubkey()).await.unwrap();
        let (now, far) = (e.now, e.now + 60 * DAY);
        // 줄 1: 선장 서명 + 서류 대조. 줄 2: 서류 대조만
        for n in [1u8, 2] {
            e.register_full(&s, n, IMO, arrival, 10_000 * USDC, now, far, true, d).await.unwrap();
        }
        e.countersign(&master, 1, IMO, arrival).await.unwrap();
        for n in [1u8, 2] {
            e.attach_receipt(&s, n, [5; 32]).await.unwrap();
            e.verify_doc(1, n).await.unwrap();
            e.verify_doc(2, n).await.unwrap();
            e.advance(&s, &s_token, n, IMO).await.unwrap();
        }
        let (n1, n2) = (e.note(1).await, e.note(2).await);
        // 증빙 기록은 선장 서명으로 남는다. 비율만 서류 대조와 같다
        assert_eq!((n1.evidence, n1.advance, n2.advance), (EVIDENCE_MASTER, expect, 7_500 * USDC), "관문 2 = {gate2}");
    }
}

#[tokio::test]
async fn a_first_deal_needs_a_confirmed_debtor_in_gate_2() {
    // 관문 2 설정: 첫 거래도 돈 낼 회사를 서류 대조로 확인한 송장만 센다.
    // 대조하지 않은 송장은 수금 신고를 받지 않는다(신고한 송장은 더는 대조할 수 없다). 입금 확인 서명도 받지 않는다
    let mut e = Env::with_params(params(|p| {
        p.require_confirmed_debtor = true;
        p.min_paid_deals_before_advance = 1;
    }))
    .await;
    // 배의 관리회사 M은 확정돼 있다. 발주 회사 칸을 비운 송장이 M과의 첫 거래를 열지 못해야 한다
    let (m, d) = (gkey(7), gkey(2));
    let arrival = vessel_in_group(&mut e, IMO, m).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;

    // 1) 발주 회사 칸을 비운 송장: 대조 없이 신고하면 거절된다
    e.register_debtor(&s, 1, IMO, arrival, 1_000 * USDC, [0; 32]).await.unwrap();
    assert_err(e.record_payment(&s, 1, IMO, 1_000 * USDC).await, HjError::DebtorNotConfirmed);
    // 칸이 빈 송장은 대조해도 돈 낼 회사가 확인되지 않는다
    e.receipt(&s, 1).await.unwrap();
    assert_err(e.record_payment(&s, 1, IMO, 1_000 * USDC).await, HjError::DebtorNotConfirmed);

    // 2) 발주 회사 D를 적은 송장: 대조 전 신고는 거절, 입금이 들어온 날 대조한 뒤 같은 날 신고하고 입금 확인 서명
    e.register_debtor(&s, 2, IMO, arrival, 1_000 * USDC, d).await.unwrap();
    assert_err(e.record_payment(&s, 2, IMO, 1_000 * USDC).await, HjError::DebtorNotConfirmed);
    e.receipt(&s, 2).await.unwrap();
    e.record_payment(&s, 2, IMO, 1_000 * USDC).await.unwrap();
    assert_eq!(e.note(2).await.group_key, d);

    // 3) 규칙이 생기기 전에 기록된 신고(채무자 확인 없이 닫힌 송장)를 흉내 낸다: 입금 확인 서명을 받지 않는다
    let mut legacy = e.note(2).await;
    legacy.debtor_confirmed = false;
    e.overwrite(note_pda(&fp(2)), &legacy).await;
    assert_err(e.attest_paid(1, 2).await, HjError::DebtorNotConfirmed);
    assert_err(e.attest_paid(2, 2).await, HjError::DebtorNotConfirmed);
    legacy.debtor_confirmed = true;
    e.overwrite(note_pda(&fp(2)), &legacy).await;

    // 확인된 송장은 두 사람이 입금을 확인하면 D와의 쌍이 열린다. 관리회사 M과의 쌍은 열리지 않는다
    e.attest_paid(1, 2).await.unwrap();
    e.attest_paid(2, 2).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &d).await.closed_paid, 1);
    assert!(e.ctx.banks_client.get_account(pair_pda(&s.pubkey(), &m)).await.unwrap().is_none());
    // 그래서 M 앞 송장은 여전히 첫 거래다
    e.register_debtor(&s, 3, IMO, arrival, 10_000 * USDC, m).await.unwrap();
    e.receipt(&s, 3).await.unwrap();
    assert_err(e.advance(&s, &s_token, 3, IMO).await, HjError::FirstDealNotClosed);
}
