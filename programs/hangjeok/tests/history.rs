//! 결제 이력이 선박에 쌓이고, 그 이력이 다음 거래 조건과 손실 배분을 바꾸는지.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_signer::Signer;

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
    // 후순위 예치 1,000
    e.junior(1_000 * USDC).await;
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
    e.junior(10_000 * USDC).await;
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
    // 입금일과 송금 참조는 채권에 남고, 연체 표시 뒤 유예 안으로 들어온 입금일은 소급 1건으로 따로 센다
    assert_eq!((n.paid_on, n.remit_ref), (due - DAY, [7; 32]));
    let c = e.config().await;
    assert_eq!((c.impaired_principal, c.backdated_repayments), (0, 1));
}

#[tokio::test]
async fn a_short_settlement_counts_lateness_from_the_bank_date() {
    // 감액 종결도 관리자가 닫은 시각이 아니라 마지막 은행 입금일로 정상·지연과 수수료 기간을 센다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let due = e.note(1).await.due_ts;
    let (fin, fin_token) = e.admin_wallet(10_000 * USDC).await;
    // 채무자가 만기 하루 전에 합의한 감액 금액(9,500)을 냈고 관리자는 그날 넣는다
    e.advance_days(59).await;
    e.repay_on(&fin, &fin_token, &s_token, 1, IMO, 9_500 * USDC, due - DAY).await.unwrap();
    // 업체 서면 동의를 받느라 7일 뒤(유예 5일 지남)에 감액 종결한다
    e.advance_days(7).await;
    e.settle_short(1, IMO, &s_token).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.settled_ts, n.fee_periods), (due - DAY, 1));
    // 입금일로 보면 제때 낸 감액이다: 정상 +40, 감액 −40 = 500(B). 지연으로 세면 400(C)이었다
    let g = e.group(&a).await;
    assert_eq!((g.on_time, g.late, g.short_paid, g.score), (1, 0, 1, 500));
    // 소급이 아니다(연체로 표시된 적이 없다)
    assert_eq!(e.config().await.backdated_repayments, 0);
}

#[tokio::test]
async fn a_payment_short_by_a_bank_charge_closes_as_paid() {
    // 해외 송금은 중계·수취 은행 수수료가 빠진 채 들어오는 일이 많다. 허용폭(설정값 30과 액면의 0.5% 중 작은 쪽) 안의 부족분은
    // 매입 금융회사가 마지막 입금에 적어 넣으면 전액 입금으로 닫는다. 부족분은 업체 몫에서만 빠진다
    let mut p = default_params();
    p.bank_charge_max = 30 * USDC;
    let mut e = Env::with_params(p).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);
    for n in [1, 2] {
        e.register_debtor(&s, n, IMO, arrival, 10_000 * USDC, a).await.unwrap();
        e.receipt(&s, n).await.unwrap();
        e.advance(&s, &s_token, n, IMO).await.unwrap();
    }
    let (fin, fin_token) = e.admin_wallet(20_000 * USDC).await;
    // 비교용: 줄 1은 액면 전액이 들어왔다
    e.repay(&fin, &fin_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    let after_full = e.balance(s_token).await;
    let fee_after_full = e.balance(fee_pda()).await;
    // 줄 2는 25가 빠진 9,975가 들어왔다. 허용폭을 넘게 적거나, 마지막 입금이 아닌데 적으면 받지 않는다
    assert_err(e.repay_with_charge(&fin, &fin_token, &s_token, 2, IMO, 9_969 * USDC, 31 * USDC).await, HjError::BankChargeExceeded);
    assert_err(e.repay_with_charge(&fin, &fin_token, &s_token, 2, IMO, 5_000 * USDC, 25 * USDC).await, HjError::BankChargeExceeded);
    assert_err(e.repay_with_charge(&fin, &fin_token, &s_token, 2, IMO, 10_000 * USDC, 25 * USDC).await, HjError::BankChargeExceeded);
    e.repay_with_charge(&fin, &fin_token, &s_token, 2, IMO, 9_975 * USDC, 25 * USDC).await.unwrap();
    let n = e.note(2).await;
    assert_eq!((n.status, n.repaid, n.bank_charge), (ST_REPAID, 9_975 * USDC, 25 * USDC));
    // 업체는 줄 1보다 정확히 25 덜 받는다(잔액 2,220 대신 2,195). 수수료·준비금·풀 원금은 그대로다
    // (후순위 지분이 없어 준비금 적립 100도 수수료 금고로 간다: 54 + 100)
    assert_eq!(after_full - 15_000 * USDC, (10_000 - 7_500 - 180 - 100) * USDC);
    assert_eq!(e.balance(s_token).await - after_full, (9_975 - 7_500 - 180 - 100) * USDC);
    assert_eq!(e.balance(fee_pda()).await - fee_after_full, 154 * USDC);
    let c = e.config().await;
    assert_eq!((c.outstanding_principal, c.senior_loss_total), (0, 0));
    // 감액이 아니라 전액 입금으로 닫혔다: 정상 2건, 감액 0건, 쌍의 닫힌 거래 2건
    let g = e.group(&a).await;
    assert_eq!((g.on_time, g.short_paid, g.score), (2, 0, 580));
    assert_eq!(e.pair(&s.pubkey(), &a).await.closed_paid, 2);

    // 금융을 쓰지 않은 첫 거래도 허용폭 안의 부족분은 전액으로 보고 입금 확인 서명을 받는다
    let (s2, _) = e.supplier().await;
    e.register_debtor(&s2, 3, IMO, arrival, 1_000 * USDC, a).await.unwrap();
    e.receipt(&s2, 3).await.unwrap();
    e.record_payment(&s2, 3, IMO, 995 * USDC).await.unwrap();
    e.attest_paid(1, 3).await.unwrap();
    e.attest_paid(2, 3).await.unwrap();
    assert_eq!(e.pair(&s2.pubkey(), &a).await.closed_paid, 1);
    // 액면 1,000의 허용폭은 5(0.5%)다. 6이 빠진 신고는 세지 않는다
    e.register_debtor(&s2, 4, IMO, arrival, 1_000 * USDC, a).await.unwrap();
    e.receipt(&s2, 4).await.unwrap();
    e.record_payment(&s2, 4, IMO, 994 * USDC).await.unwrap();
    assert_err(e.attest_paid(1, 4).await, HjError::BadStatus);
}

#[tokio::test]
async fn a_shortfall_above_the_allowance_is_short() {
    // 허용폭(액면 10,000의 0.5% = 50)을 넘는 부족분은 은행 수수료로 닫지 못하고 감액 종결로 간다
    let mut p = default_params();
    p.bank_charge_max = 100 * USDC;
    // B등급 수수료를 2.5%로 올린다(아래에서 수수료 기간이 쌓이면 업체 몫이 바닥나게)
    p.fee_tier_bps = [120, 250, 250, 0];
    let mut e = Env::with_params(p).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);
    e.register_debtor(&s, 1, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (fin, fin_token) = e.admin_wallet(10_000 * USDC).await;
    assert_err(e.repay_with_charge(&fin, &fin_token, &s_token, 1, IMO, 9_940 * USDC, 60 * USDC).await, HjError::BankChargeExceeded);
    e.repay(&fin, &fin_token, &s_token, 1, IMO, 9_940 * USDC).await.unwrap();
    assert_eq!(e.note(1).await.status, ST_ADVANCED);
    e.settle_short(1, IMO, &s_token).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.status, n.bank_charge), (ST_REPAID, 0));
    let g = e.group(&a).await;
    assert_eq!((g.on_time, g.short_paid, g.score), (1, 1, 500));
    assert_eq!(e.balance(s_token).await, (9_940 - 250 - 100) * USDC);

    // 허용폭 안이어도 업체 몫으로 메우지 못하면(늦게 들어와 수수료 기간이 쌓인 경우) 전액 입금으로 닫지 않는다
    e.register_debtor(&s, 2, IMO, arrival, 10_000 * USDC, a).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    e.mint_to(&fin_token, 10_000 * USDC).await;
    // 선지급 뒤 수수료 기간 12번(최대): 수수료 B 2.5% × 12 = 30%가 원금 뒤에 남는 2,500을 다 먹어 업체 몫이 0이다
    e.advance_days(11 * 60 + 1).await;
    let late = e.now;
    assert_err(
        e.repay_charge_fp(&fin, &fin_token, &s_token, fp(2), IMO, 9_975 * USDC, late, 25 * USDC).await,
        HjError::BankChargeExceeded
    );
}

#[tokio::test]
async fn a_stranger_waits_out_the_posting_lag_before_marking_a_financed_line_overdue() {
    // 둘째 길에서는 은행 입금이 들어왔어도 상환 입력이 늦을 수 있다. 그 사이 아무나 연체로 표시하면 같은 채무자의 다른 송장이
    // 낮은 등급 조건으로 팔리고, 나중에 입금일로 정상 처리돼도 그 조건은 돌아오지 않는다(5회차 F7).
    // 입금 반영 기간 동안 선지급한 채권은 매입 금융회사(관리자)만 연체로 표시한다
    let mut p = default_params();
    p.posting_lag_secs = 3 * DAY as u32;
    let mut e = Env::with_params(p).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);
    // 줄 1·3·5: 60일 만기, 줄 2: 120일 만기. 줄 4: 선지급하지 않은 60일 만기
    for (n, face) in [(1u8, 10_000 * USDC), (3, 1_000 * USDC), (5, 1_000 * USDC), (4, 1_000 * USDC)] {
        e.register_debtor(&s, n, IMO, arrival, face, a).await.unwrap();
        e.receipt(&s, n).await.unwrap();
    }
    let (d, due2) = (e.now, e.now + 120 * DAY);
    e.register_full(&s, 2, IMO, arrival, 10_000 * USDC, d, due2, true, a).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    for n in [1u8, 3, 5] {
        e.advance(&s, &s_token, n, IMO).await.unwrap();
    }
    let due1 = e.note(1).await.due_ts;

    // 만기 + 유예 + 1일: 다른 사람이 부르면 선지급한 줄은 돌아오지 않은 원금만 연체 원금에 들어가고(인출 가격에서 빠진다),
    // 상태와 점수는 그대로다(6회차 G1). 같은 줄을 반영 기간 안에 다시 부르면 할 일이 없다. 선지급하지 않은 줄은 바로 표시한다
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    e.mark_overdue(5, IMO).await.unwrap();
    assert_err(e.mark_overdue(1, IMO).await, HjError::PostingLagNotOver);
    assert_eq!(e.config().await.impaired_principal, 8_250 * USDC);
    assert_eq!((e.note(1).await.status, e.note(1).await.impaired, e.note(5).await.status), (ST_ADVANCED, true, ST_ADVANCED));
    assert_eq!((e.group(&a).await.overdue_open, e.group(&a).await.score, e.vessel(IMO).await.overdue_open), (0, 500, 0));
    e.mark_overdue(4, IMO).await.unwrap();
    // 그 사이 같은 채무자의 다른 송장은 B등급 조건(75%, 1.8%)으로 팔린다
    e.screen(0, IMO, false).await.unwrap();
    e.screen(1, IMO, false).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    let n2 = e.note(2).await;
    assert_eq!((n2.advance, n2.fee_bps), (7_500 * USDC, 180));
    // 매입 금융회사는 입금 반영 기간 안에도 표시한다(입금이 없는 것을 자기 계좌로 안다)
    let admin = e.admin.insecure_clone();
    e.mark_overdue_by(&admin, 3, IMO).await.unwrap();
    assert_eq!(e.group(&a).await.overdue_open, 1);
    // 줄 1은 만기 전날 들어온 입금을 늦게 넣었다. 점수에는 연체가 찍힌 적이 없고 정상 1건이 된다. 연체 원금에서는 빠지고,
    // 연체 원금에 잡힌 뒤 유예 안의 입금일로 닫혔으므로 소급 입금으로 한 번 센다
    let (fin, fin_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay_on(&fin, &fin_token, &s_token, 1, IMO, 10_000 * USDC, due1 - DAY).await.unwrap();
    assert_eq!(e.note(1).await.status, ST_REPAID);
    let c = e.config().await;
    assert_eq!((c.backdated_repayments, c.impaired_principal), (1, 1_500 * USDC));
    // 입금 반영 기간이 지나면 누구나 표시한다(줄 5는 연체 원금에 이미 들어 있어 두 번 넣지 않는다)
    e.advance_days(3).await;
    e.mark_overdue(5, IMO).await.unwrap();
    let g = e.group(&a).await;
    assert_eq!((g.on_time, g.overdue_open), (1, 2));
    assert_eq!(e.config().await.impaired_principal, 1_500 * USDC);

    // 설정 검사: 유예 + 입금 반영 기간은 상각 기한보다 짧아야 한다
    let mut e = Env::bare().await;
    let mut p = default_params();
    p.posting_lag_secs = p.writeoff_secs - p.grace_secs;
    assert_err(e.initialize(p).await, HjError::BadParams);
    p.posting_lag_secs -= 1;
    e.initialize(p).await.unwrap();
}
