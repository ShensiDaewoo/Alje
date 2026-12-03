//! 결제 이력이 선박에 쌓이고, 그 이력이 다음 거래 조건과 손실 배분을 바꾸는지.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;

const IMO: u32 = 9074729;

#[tokio::test]
async fn receipt_only_evidence_gets_a_lower_advance() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 선장 서명이 없으면 85%가 아니라 75%
    assert_eq!(e.balance(s_token).await, 7_500 * USDC);
}

#[tokio::test]
async fn short_payment_hits_the_supplier_not_the_pool() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (owner, owner_token) = e.admin_wallet(9_500 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 9_500 * USDC).await.unwrap();
    // 액면을 다 채우지 않은 돈은 채권을 닫지 못한다. 원금 7,500만 풀로 돌아가고 나머지는 금고에서 기다린다
    let n = e.note(1).await;
    assert_eq!((n.status, n.repaid), (ST_ADVANCED, 9_500 * USDC));
    assert_eq!(e.balance(s_token).await, 7_500 * USDC);
    assert_eq!(e.config().await.outstanding_principal, 0);
    // 선주와 공급업체가 깎인 금액으로 끝내기로 하면 관리자가 감액 합의로 닫는다
    e.settle_short(1, IMO, &s_token).await.unwrap();
    // 풀은 원금과 수수료를 다 받고, 공급자 잔액만 500 줄어든다
    assert_eq!(e.balance(vault_pda()).await, (100_000 + 126) * USDC);
    assert_eq!(e.balance(s_token).await, (7_500 + 9_500 - 7_500 - 180 - 100) * USDC);
    let v = e.vessel(IMO).await;
    assert_eq!((v.on_time, v.short_paid, v.score), (1, 1, 500));
}

#[tokio::test]
async fn overdue_vessel_raises_an_alert_when_it_comes_back() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();

    // 만기 60일 + 유예 5일이 지나면 누구나 연체로 표시할 수 있다
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.score), (1, 350));

    // 그 배가 다시 부산에 들어온다. 두 번째 검증자의 서명으로 입항이 확정되는 순간 기항 기록에 경보가 남는다
    let arrival2 = e.now - 3_600;
    e.port_call(0, IMO, arrival2).await.unwrap();
    let pc: PortCall = e.load(call_pda(IMO, arrival2)).await;
    assert_eq!(pc.overdue_at_arrival, 0, "한 곳만 서명한 입항은 아직 확정이 아니다");
    e.port_call(1, IMO, arrival2).await.unwrap();
    let pc: PortCall = e.load(call_pda(IMO, arrival2)).await;
    assert_eq!((pc.overdue_at_arrival, pc.outstanding_at_arrival), (1, 7_500 * USDC));

    // 늦게라도 갚으면 연체는 풀리고 '지연' 이력이 남는다
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.late, v.on_time, v.total_days_late, v.score), (0, 1, 0, 6, 440));
}

#[tokio::test]
async fn write_off_takes_reserve_first_then_senior() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (inv, inv_token, inv_share) = e.investor(100_000 * USDC).await;
    // 후순위: 준비금 금고에 미리 넣어 둔 1,000
    e.mint_to(&reserve_pda(), 1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();

    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    // 상각 기한(만기 후 90일) 전에는 상각할 수 없다
    assert_err(e.write_off(1, IMO, &s_token).await, HjError::NotYetDue);
    e.advance_days(90).await;
    // 기한이 지나도 상각은 관리자(매입 금융회사)만 한다. 공급업체나 외부인은 손실을 확정하지 못한다
    let (stranger, _) = e.wallet(0).await;
    assert_err(e.write_off_by(&stranger, 1, IMO, &s_token).await, HjError::Unauthorized);
    assert_err(e.write_off_by(&s, 1, IMO, &s_token).await, HjError::Unauthorized);
    e.write_off(1, IMO, &s_token).await.unwrap();

    // 손실 7,500: 준비금 1,000이 먼저, 나머지 6,500이 선순위
    assert_eq!(e.balance(reserve_pda()).await, 0);
    assert_eq!(e.balance(vault_pda()).await, (100_000 - 7_500 + 1_000) * USDC);
    let c = e.config().await;
    assert_eq!((c.outstanding_principal, c.senior_loss_total), (0, 6_500 * USDC));
    let v = e.vessel(IMO).await;
    assert_eq!((v.defaults, v.overdue_open, v.outstanding, v.score), (1, 0, 0, 200));
    assert_eq!(e.note(1).await.status, ST_DEFAULTED);

    // 부도 이력이 있는 배는 새로 심사를 받아도 선지급 대상이 아니다
    e.screen(0, IMO, false).await.unwrap();
    e.screen(1, IMO, false).await.unwrap();
    let arrival2 = e.now - 3_600;
    e.port_call(0, IMO, arrival2).await.unwrap();
    e.port_call(1, IMO, arrival2).await.unwrap();
    e.register60(&s, 2, IMO, arrival2, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::VesselNotEligible);

    // 투자자는 줄어든 순자산만큼만 돌려받는다
    let shares = e.balance(inv_share).await;
    e.withdraw(&inv, &inv_token, &inv_share, shares).await.unwrap();
    assert_eq!(e.balance(inv_token).await, 93_500 * USDC);
}

#[tokio::test]
async fn disputed_note_is_not_counted_as_overdue() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    e.mint_to(&reserve_pda(), 10_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_eq!(e.vessel(IMO).await.score, 350);

    // 선주 측이 "물건이 다르다"고 이의를 건다: 판정 전까지 선박 점수는 원래대로
    e.open_dispute(1, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.disputes_open, v.score), (0, 1, 500));
    assert_eq!(e.note(1).await.status, ST_DISPUTED);
    // 분쟁 중에는 상각할 수 없다
    e.advance_days(90).await;
    assert_err(e.write_off(1, IMO, &s_token).await, HjError::BadStatus);

    // 이의가 기각되면 연체로 되돌아간다
    e.resolve_dispute(1, IMO, &s_token, false).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.disputes_open, v.score), (1, 0, 350));

    // 다시 이의, 이번에는 받아들여진다: 채권은 취소되고 배의 이력에는 흠이 남지 않는다
    e.open_dispute(1, IMO).await.unwrap();
    e.resolve_dispute(1, IMO, &s_token, true).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.defaults, v.outstanding, v.score), (0, 0, 0, 500));
    assert_eq!(e.note(1).await.status, ST_CANCELLED);
    // 이미 나간 선지급 7,500은 준비금이 메운다
    assert_eq!(e.balance(reserve_pda()).await, 2_500 * USDC);
    assert_eq!(e.balance(vault_pda()).await, 100_000 * USDC);
    assert_eq!(e.config().await.senior_loss_total, 0);
}

#[tokio::test]
async fn self_reported_payments_are_shown_but_do_not_move_the_score() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 금융을 쓰지 않고 "받았다"고 다섯 번 신고한다. 공급업체 혼자 한 말이라 점수에는 들어가지 않는다
    for n in 1..=5u8 {
        e.register60(&s, n, IMO, arrival, 1_000 * USDC).await.unwrap();
        e.record_payment(&s, n, IMO, 1_000 * USDC).await.unwrap();
    }
    let v = e.vessel(IMO).await;
    assert_eq!((v.reported_paid, v.on_time, v.score, v.note_count), (5, 0, 500, 5));
    // 그래서 선지급 조건도 그대로다: 인수증만 있는 B등급 75%, 수수료 1.8%
    e.register60(&s, 6, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 6).await.unwrap();
    e.advance(&s, &s_token, 6, IMO).await.unwrap();
    assert_eq!(e.balance(s_token).await, 7_500 * USDC);
    assert_eq!(e.note(6).await.fee_bps, 180);
    // 선지급을 받은 채권은 공급자가 임의로 "받았다"고 기록할 수 없다(상환은 금고를 거쳐야 한다)
    assert_err(e.record_payment(&s, 6, IMO, 10_000 * USDC).await, HjError::BadStatus);
}

#[tokio::test]
async fn payments_through_the_vault_earn_a_better_rate() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (owner, owner_token) = e.admin_wallet(100_000 * USDC).await;
    // 금고를 거쳐 제때 갚은 건이 다섯 번 쌓이면 A등급이 된다
    for n in 1..=5u8 {
        e.register60(&s, n, IMO, arrival, 1_000 * USDC).await.unwrap();
        e.receipt(&s, n).await.unwrap();
        e.advance(&s, &s_token, n, IMO).await.unwrap();
        e.repay(&owner, &owner_token, &s_token, n, IMO, 1_000 * USDC).await.unwrap();
    }
    let v = e.vessel(IMO).await;
    assert_eq!((v.on_time, v.score), (5, 700));
    let before = e.balance(s_token).await;
    e.register60(&s, 6, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 6).await.unwrap();
    e.advance(&s, &s_token, 6, IMO).await.unwrap();
    // 같은 증빙으로 75%가 아니라 80%(=90%-10%), 수수료는 1.2%
    assert_eq!(e.balance(s_token).await - before, 8_000 * USDC);
    assert_eq!(e.note(6).await.fee_bps, 120);
}

#[tokio::test]
async fn later_investor_pays_for_accrued_yield() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (_a, _a_token, a_share) = e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 100_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (owner, owner_token) = e.admin_wallet(100_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 100_000 * USDC).await.unwrap();
    // 순자산 101,260 / 지분 100,000 → 같은 돈으로 받는 지분이 줄어든다
    let (_b, _b_token, b_share) = e.investor(101_260 * USDC).await;
    assert_eq!(e.balance(a_share).await, 100_000 * USDC);
    assert_eq!(e.balance(b_share).await, 100_000 * USDC);
}

#[tokio::test]
async fn lateness_is_counted_from_the_bank_value_date() {
    // 상환은 관리자(매입 금융회사)가 은행 입금 내역을 맞춘 뒤 넣는다.
    // 정상·지연과 수수료 기간은 관리자가 넣은 시각이 아니라 은행 입금일로 센다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (advanced, due) = (e.now, e.note(1).await.due_ts);
    let (fin, fin_token) = e.admin_wallet(10_000 * USDC).await;
    // 입금일이 선지급보다 앞이거나 지금보다 뒤면 받지 않는다
    assert_err(e.repay_on(&fin, &fin_token, &s_token, 1, IMO, 10_000 * USDC, advanced - 1).await, HjError::BadPaidOn);
    let now = e.now;
    assert_err(e.repay_on(&fin, &fin_token, &s_token, 1, IMO, 10_000 * USDC, now + 1).await, HjError::BadPaidOn);

    // 채무자는 만기 하루 전에 냈는데 관리자는 유예(5일)가 지난 뒤에야 넣는다. 그 사이 연체로 표시됐다
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_eq!(e.group(&a).await.overdue_open, 1);
    e.repay_on(&fin, &fin_token, &s_token, 1, IMO, 10_000 * USDC, due - DAY).await.unwrap();
    // 입금일로 보면 제때 낸 것이다: 연체가 풀리고 정상 1건, 수수료는 입금일까지 시작된 기간(1)만 붙는다
    let n = e.note(1).await;
    assert_eq!((n.status, n.settled_ts, n.fee_periods), (ST_REPAID, due - DAY, 1));
    let g = e.group(&a).await;
    assert_eq!((g.on_time, g.late, g.overdue_open, g.score), (1, 0, 0, 540));
    let v = e.vessel(IMO).await;
    assert_eq!((v.on_time, v.late, v.overdue_open), (1, 0, 0));
    assert_eq!(e.config().await.impaired_principal, 0);
}
