//! 악의적인 참여자를 가정한 시험: 헐값 상환, 업체가 자기 돈으로 하는 상환, 자기 신고, 혼자 만든 증빙, 한 곳뿐인 검증자,
//! 금고에 돈 던져 넣기, 연체 뒤 먼저 빠져나가기, 한 공급업체 몰아주기.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

const IMO: u32 = 9074729;
const IMO2: u32 = 9321483;

fn params(f: impl FnOnce(&mut Params)) -> Params {
    let mut p = default_params();
    f(&mut p);
    p
}

/// 장부와 금고가 맞는지: 금고 잔액 = 풀 현금 + 닫히기를 기다리는 돈, 준비금 금고 ≥ 공급업체별 적립 합.
async fn assert_books(e: &mut Env, pending: u64) {
    let c = e.config().await;
    assert_eq!(e.balance(vault_pda()).await, c.pool_cash + pending, "금고와 장부가 어긋남");
    assert!(e.balance(reserve_pda()).await >= c.supplier_reserve_total);
    assert!(c.impaired_principal <= c.outstanding_principal);
}

#[tokio::test]
async fn a_token_payment_cannot_close_a_note() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();

    // 누군가(공급업체 자신일 수도 있다) 1단위만 넣고 채권을 닫아 손실을 풀에 넘기려 한다. 상환은 관리자만 넣는다
    let (stranger, stranger_token) = e.wallet(10 * USDC).await;
    assert_err(e.repay(&stranger, &stranger_token, &s_token, 1, IMO, 1).await, HjError::Unauthorized);
    // 관리자가 1단위만 넣어도(은행에 먼저 들어온 일부) 채권은 닫히지 않는다
    let (owner, owner_token) = e.admin_wallet(20_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 1).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.status, n.repaid), (ST_ADVANCED, 1), "채권은 열려 있어야 한다");
    let c = e.config().await;
    assert_eq!((c.outstanding_principal, c.senior_loss_total), (7_500 * USDC - 1, 0));
    assert_eq!(e.vessel(IMO).await.on_time, 0, "이력도 생기지 않는다");
    assert_books(&mut e, 0).await;

    // 감액 합의로 닫는 것은 관리자만 할 수 있다
    assert_err(e.settle_short_by(&s, 1, IMO, &s_token).await, HjError::Unauthorized);
    // 나머지 송금이 들어와 관리자가 액면 전액을 넣으려 해도 실패하지 않고, 남은 액면만큼만 빠져나간다
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    assert_eq!(e.balance(owner_token).await, 10_000 * USDC);
    let n = e.note(1).await;
    assert_eq!((n.status, n.repaid, n.fee_periods), (ST_REPAID, 10_000 * USDC, 1));
    assert_eq!(e.balance(s_token).await, (7_500 + 10_000 - 7_500 - 180 - 100) * USDC);
    assert_eq!(e.config().await.pool_cash, (100_000 + 126) * USDC);
    assert_eq!(e.vessel(IMO).await.on_time, 1);
    assert_books(&mut e, 0).await;
    // 닫힌 채권에는 더 넣을 수 없다
    assert_err(e.repay(&owner, &owner_token, &s_token, 1, IMO, 1).await, HjError::BadStatus);
}

#[tokio::test]
async fn one_attestor_cannot_undo_what_two_confirmed() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    // 출항이 두 곳의 서명으로 확정됐다
    let departure = e.now - 3_600;
    e.depart(0, IMO, arrival, departure).await.unwrap();
    e.depart(1, IMO, arrival, departure).await.unwrap();
    // 한 곳이 다른 시각을 넣어 "아직 정박 중"으로 되돌리려 한다
    let now = e.now;
    assert_err(e.depart(2, IMO, arrival, now).await, HjError::BadDeparture);
    assert_err(e.register(&s, 1, IMO, arrival, USDC, now - 60, now + 60 * DAY).await, HjError::OutsidePortCall);
    // 유효한 심사를 한 곳이 같은 기준일의 다른 값으로 지우려 한다
    let as_of = e.vessel(IMO).await.screened_as_of;
    let a2 = e.att[2].insecure_clone();
    assert_err(e.screen_by(&a2, IMO, true, as_of).await, HjError::ScreeningStale);
    assert_eq!(e.vessel(IMO).await.screen_votes.count_ones(), 2);
}

#[tokio::test]
async fn one_key_cannot_overturn_a_confirmed_screening_with_a_later_date() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let confirmed_as_of = e.vessel(IMO).await.screened_as_of;
    // 하루 뒤 키 하나가 더 늦은 기준일로 "명단에 있음"을 넣는다. 확정된 심사는 그대로 쓰이고 배는 멈추지 않는다
    e.advance_days(1).await;
    let later = e.now;
    let a2 = e.att[2].insecure_clone();
    e.screen_by(&a2, IMO, true, later).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.sanction_listed, v.screened_as_of, v.screen_votes.count_ones()), (false, confirmed_as_of, 2));
    e.register60(&s, 1, IMO, arrival, USDC).await.unwrap();
    // 둘째 키가 같은 새 심사에 서명하면 그때 바뀐다
    let a0 = e.att[0].insecure_clone();
    e.screen_by(&a0, IMO, true, later).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.sanction_listed, v.screened_as_of), (true, later));
    assert_err(e.register60(&s, 2, IMO, arrival, USDC).await, HjError::VesselSanctioned);
}

#[tokio::test]
async fn one_key_cannot_replace_a_confirmed_master_key() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, USDC).await.unwrap();
    e.register60(&s, 2, IMO, arrival, USDC).await.unwrap();
    let (real, other) = (Keypair::new(), Keypair::new());
    e.enroll_master(IMO, arrival, &real.pubkey()).await.unwrap();
    // 키 하나가 다른 선장 키를 올려도 확정된 키가 그대로 쓰인다(지우거나 바꾸지 못한다)
    e.enroll_master_by(2, IMO, arrival, &other.pubkey()).await.unwrap();
    let pc: PortCall = e.load(call_pda(IMO, arrival)).await;
    assert_eq!((pc.master_key, pc.master_votes.count_ones()), (real.pubkey(), 2));
    assert_err(e.countersign(&other, 1, IMO, arrival).await, HjError::BadMasterKey);
    e.countersign(&real, 1, IMO, arrival).await.unwrap();
    // 둘째 키가 같은 새 키에 서명하면 바뀐다(선장이 바뀐 경우)
    e.enroll_master_by(0, IMO, arrival, &other.pubkey()).await.unwrap();
    assert_err(e.countersign(&real, 2, IMO, arrival).await, HjError::BadMasterKey);
    e.countersign(&other, 2, IMO, arrival).await.unwrap();
}

#[tokio::test]
async fn settle_short_needs_money_on_the_table() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 한 푼도 안 들어온 채권은 감액 합의로 닫을 수 없다(그건 상각의 길이다)
    assert_err(e.settle_short(1, IMO, &s_token).await, HjError::NothingPaid);
    // 원금에도 못 미치게 들어온 뒤 합의로 닫으면: 모자란 원금 1,500은 준비금 1,000 → 선순위 500
    let (owner, owner_token) = e.admin_wallet(6_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 6_000 * USDC).await.unwrap();
    assert_eq!(e.config().await.outstanding_principal, 1_500 * USDC);
    e.settle_short(1, IMO, &s_token).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.outstanding_principal, c.senior_loss_total, c.pool_cash), (0, 500 * USDC, 99_500 * USDC));
    let v = e.vessel(IMO).await;
    assert_eq!((v.short_paid, v.on_time, v.outstanding), (1, 1, 0));
    assert_books(&mut e, 0).await;
}

#[tokio::test]
async fn a_supplier_alone_cannot_create_evidence() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    // 인수증이 붙기 전에는 대조할 것이 없다
    assert_err(e.verify_doc(0, 1).await, HjError::DocNotAttached);
    // 공급업체가 해시를 붙이는 것만으로는 증빙이 아니다
    e.attach_receipt(&s, 1, [5; 32]).await.unwrap();
    assert_eq!(e.note(1).await.evidence, 0);
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::NoEvidence);
    // 공급업체나 외부인은 대조 서명을 할 수 없다
    assert_err(e.verify_doc_by(&s, 1).await, HjError::NotAttestor);
    // 검증자 한 곳으로도 모자란다
    e.verify_doc(0, 1).await.unwrap();
    e.verify_doc(0, 1).await.unwrap();
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::NoEvidence);
    e.verify_doc(2, 1).await.unwrap();
    assert_eq!(e.note(1).await.evidence, 1);
    // 대조가 끝난 뒤 서류를 바꿔치기하면 서명이 무효가 된다
    e.attach_receipt(&s, 1, [6; 32]).await.unwrap();
    let n = e.note(1).await;
    assert_eq!((n.evidence, n.doc_votes), (0, 0));
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::NoEvidence);
}

#[tokio::test]
async fn one_attestor_cannot_plant_a_master_key() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, USDC).await.unwrap();
    let fake = Keypair::new();
    let real = Keypair::new();
    // 검증자 한 곳이 공급업체와 짜고 가짜 선장 키를 넣는다: 정족수가 안 되어 서명이 통하지 않는다
    e.enroll_master_by(2, IMO, arrival, &fake.pubkey()).await.unwrap();
    assert_err(e.countersign(&fake, 1, IMO, arrival).await, HjError::BadMasterKey);
    // 다른 검증자가 진짜 키를 올리면 표가 새로 시작된다
    e.enroll_master_by(0, IMO, arrival, &real.pubkey()).await.unwrap();
    assert_err(e.countersign(&real, 1, IMO, arrival).await, HjError::BadMasterKey);
    e.enroll_master_by(1, IMO, arrival, &real.pubkey()).await.unwrap();
    assert_err(e.countersign(&fake, 1, IMO, arrival).await, HjError::BadMasterKey);
    e.countersign(&real, 1, IMO, arrival).await.unwrap();
    assert_eq!(e.note(1).await.evidence, 2);
}

#[tokio::test]
async fn an_unverified_claim_cannot_hurt_a_vessel() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (rival, _) = e.supplier().await;
    // 경쟁 업체가 납품한 적 없는 채권을 올리고 연체로 만들어 남의 배 점수를 깎으려 한다
    e.register60(&rival, 1, IMO, arrival, 50_000 * USDC).await.unwrap();
    e.attach_receipt(&rival, 1, [5; 32]).await.unwrap();
    e.advance_days(66).await;
    assert_err(e.mark_overdue(1, IMO).await, HjError::NoEvidence);
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.score), (0, 500));
}

#[tokio::test]
async fn a_verified_unfinanced_note_can_be_marked_overdue_then_reported_paid() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap(); // 검증자 두 곳이 대조
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.score), (1, 350));
    // 풀의 돈이 나간 적이 없으니 순자산에는 영향이 없다
    assert_eq!(e.config().await.impaired_principal, 0);
    // 늦게 받았다고 신고하면 '신고된 지연'으로 남지만, 업체 신고만으로는 미결 연체와 점수가 그대로다(6회차 G9)
    e.record_payment(&s, 1, IMO, 10_000 * USDC).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.reported_late, v.late, v.score), (1, 1, 0, 350));
    // 검증 키 정족수가 은행 입금을 확인하고 배 계정을 함께 넘기면 미결 연체가 풀린다
    e.attest_paid_with_vessel(1, 1, IMO).await.unwrap();
    assert_eq!(e.vessel(IMO).await.overdue_open, 1);
    e.attest_paid_with_vessel(2, 1, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.reported_late, v.late, v.score), (0, 1, 0, 500));
}

#[tokio::test]
async fn money_thrown_into_the_vault_does_not_move_the_share_price() {
    let mut e = Env::new().await;
    let (_a, _a_token, a_share) = e.investor(1_000 * USDC).await;
    // 첫 예치자가 금고에 큰돈을 그냥 보내 다음 예치자의 지분을 깎아 먹으려 한다
    e.mint_to(&vault_pda(), 1_000_000 * USDC).await;
    let (b, b_token, b_share) = e.investor(1_000 * USDC).await;
    assert_eq!(e.balance(a_share).await, 1_000 * USDC);
    assert_eq!(e.balance(b_share).await, 1_000 * USDC, "장부 기준이라 지분 값은 그대로다");
    // 던져 넣은 돈은 누구의 지분에도 잡히지 않는다
    e.withdraw(&b, &b_token, &b_share, 1_000 * USDC).await.unwrap();
    assert_eq!(e.balance(b_token).await, 1_000 * USDC);
    assert_eq!(e.config().await.pool_cash, 1_000 * USDC);
}

#[tokio::test]
async fn leaving_after_an_overdue_does_not_dump_the_loss_on_others() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (a, a_token, a_share) = e.investor(50_000 * USDC).await;
    let (b, b_token, b_share) = e.investor(50_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.impaired_principal, c.outstanding_principal), (7_500 * USDC, 7_500 * USDC));
    // 연체를 본 투자자 A가 먼저 빠져나간다: 연체 원금 7,500의 절반을 자기 몫에서 덜 받는다
    e.withdraw(&a, &a_token, &a_share, 50_000 * USDC).await.unwrap();
    assert_eq!(e.balance(a_token).await, 46_250 * USDC);
    // 그 뒤 채권이 상각되어도 남은 B가 A의 몫까지 떠안지 않는다
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 0);
    e.withdraw(&b, &b_token, &b_share, 50_000 * USDC).await.unwrap();
    assert_eq!(e.balance(b_token).await, 46_250 * USDC);
    assert_books(&mut e, 0).await;
}

#[tokio::test]
async fn a_late_recovery_goes_to_those_who_stayed() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (a, a_token, a_share) = e.investor(50_000 * USDC).await;
    let (b, b_token, b_share) = e.investor(50_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    e.withdraw(&a, &a_token, &a_share, 50_000 * USDC).await.unwrap();
    // 배가 늦게라도 전액을 갚는다: 연체 표시가 풀리고, 남아 있던 B가 원금과 수수료를 모두 받는다
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.impaired_principal, c.outstanding_principal), (0, 0));
    // 66일이 지나 수수료 기간이 두 번(60일 단위) 붙었다: 수수료 360 중 선순위 몫 252
    assert_eq!(e.note(1).await.fee_periods, 2);
    e.withdraw(&b, &b_token, &b_share, 50_000 * USDC).await.unwrap();
    assert_eq!(e.balance(b_token).await, (100_000 - 46_250 + 252) * USDC);
    // 늦은 만큼의 수수료는 공급업체 몫에서 나갔다
    assert_eq!(e.balance(s_token).await, (7_500 + 10_000 - 7_500 - 360 - 100) * USDC);
}

#[tokio::test]
async fn one_supplier_cannot_take_the_whole_pool() {
    let mut e = Env::with_params(params(|p| p.supplier_cap_bps = 500)).await;
    let arr1 = e.vessel_in_port(IMO).await;
    let arr2 = e.vessel_in_port(IMO2).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 공급업체 한도 5,000. 배를 바꿔 가며 올려도 합산된다
    e.register60(&s, 1, IMO, arr1, 4_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.register60(&s, 2, IMO2, arr2, 4_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO2).await, HjError::SupplierCapExceeded);
    assert_eq!(e.sres(&s.pubkey()).await.outstanding, 3_000 * USDC);
    // 갚고 나면 한도가 다시 열린다
    let (owner, owner_token) = e.admin_wallet(4_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 4_000 * USDC).await.unwrap();
    assert_eq!(e.sres(&s.pubkey()).await.outstanding, 0);
    e.advance(&s, &s_token, 2, IMO2).await.unwrap();
}

#[tokio::test]
async fn only_recent_calls_count_and_calls_cannot_be_split() {
    let mut e = Env::with_params(params(|p| p.min_calls_for_advance = 2)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 같은 정박을 한 시간 뒤 시각으로 한 번 더 올려 기항 횟수를 부풀리려 한다
    e.port_call(0, IMO, arrival + 3_600).await.unwrap();
    assert_err(e.port_call(1, IMO, arrival + 3_600).await, HjError::BadArrivalOrder);
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 1);

    // 400일 뒤에 다시 온 배: 기항은 두 번이지만 1년 안의 것은 한 번뿐이다
    e.advance_days(400).await;
    e.screen(0, IMO, false).await.unwrap();
    e.screen(1, IMO, false).await.unwrap();
    let second = e.now - 3_600;
    e.port_call(0, IMO, second).await.unwrap();
    e.port_call(1, IMO, second).await.unwrap();
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 2);
    e.register60(&s, 1, IMO, second, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::VesselNotRecurring);
    // 열흘 뒤 세 번째 기항이 확정되면 최근 1년 안에 두 번이 된다
    e.advance_days(10).await;
    let third = e.now - 3_600;
    e.port_call(0, IMO, third).await.unwrap();
    e.port_call(2, IMO, third).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
}

#[tokio::test]
async fn pause_blocks_new_risk_but_never_traps_money() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (inv, inv_token, inv_share) = e.investor(100_000 * USDC).await;
    e.mint_to(&inv_token, 1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.register60(&s, 2, IMO, arrival, 1_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();

    // 관리자가 아닌 사람은 멈출 수 없다
    assert_err(e.admin_ix(&s, hangjeok::instruction::SetPaused { paused: true }).await, HjError::Unauthorized);
    e.set_paused(true).await.unwrap();
    assert_err(e.register60(&s, 3, IMO, arrival, USDC).await, HjError::Paused);
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::Paused);
    assert_err(e.deposit(&inv, &inv_token, &inv_share, 1_000 * USDC).await, HjError::Paused);
    // 멈춘 동안에도 갚는 것과 빼는 것은 된다
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 10_000 * USDC).await.unwrap();
    e.withdraw(&inv, &inv_token, &inv_share, 100_000 * USDC).await.unwrap();
    assert_eq!(e.balance(inv_token).await, (1_000 + 100_000 + 126) * USDC);
    e.set_paused(false).await.unwrap();
    e.deposit(&inv, &inv_token, &inv_share, 1_000 * USDC).await.unwrap();
}

#[tokio::test]
async fn admin_handover_takes_two_steps_and_attestors_can_be_rotated() {
    let mut e = Env::new().await;
    let admin = e.admin.insecure_clone();
    let (next, _) = e.wallet(0).await;
    let (thief, _) = e.wallet(0).await;
    e.admin_ix(&admin, hangjeok::instruction::ProposeAdmin { new_admin: next.pubkey() }).await.unwrap();
    // 지명받지 않은 키는 수락할 수 없다
    let accept = |k: &Keypair| ix(
        hangjeok::accounts::AcceptAdmin { new_admin: k.pubkey(), config: config_pda() },
        hangjeok::instruction::AcceptAdmin {},
    );
    assert_err(e.send(&[accept(&thief)], &[&thief]).await, HjError::Unauthorized);
    assert_eq!(e.config().await.admin, admin.pubkey(), "수락 전에는 바뀌지 않는다");
    e.send(&[accept(&next)], &[&next]).await.unwrap();
    assert_eq!(e.config().await.admin, next.pubkey());
    // 옛 관리자는 더는 아무것도 못 한다
    assert_err(e.admin_ix(&admin, hangjeok::instruction::SetPaused { paused: true }).await, HjError::Unauthorized);

    // 검증자 한 자리를 바꾼다: 옛 키는 증명할 수 없고 새 키는 할 수 있다
    let (fresh, _) = e.wallet(0).await;
    let old = e.att[2].insecure_clone();
    // 이미 있는 검증자를 다른 자리에 또 넣을 수는 없다
    let dup = e.att[0].pubkey();
    assert_err(e.admin_ix(&next, hangjeok::instruction::SetAttestor { index: 2, attestor: dup }).await, HjError::BadParams);
    e.admin_ix(&next, hangjeok::instruction::SetAttestor { index: 2, attestor: fresh.pubkey() }).await.unwrap();
    e.open_vessel(IMO).await.unwrap();
    let now = e.now;
    assert_err(e.screen_by(&old, IMO, false, now).await, HjError::NotAttestor);
    e.screen_by(&fresh, IMO, false, now).await.unwrap();
}

#[tokio::test]
async fn a_partly_paid_note_written_off_only_loses_what_is_missing() {
    let mut e = Env::with_params(params(|p| p.supplier_hold_bps = 200)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    e.junior(1_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 5_000 * USDC).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    // 연체로 빠지는 것은 아직 돌아오지 않은 원금 2,500뿐이다
    assert_eq!(e.config().await.impaired_principal, 2_500 * USDC);
    // 연체 중에 1,000이 더 들어오면 그만큼 줄어든다
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 1_000 * USDC).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.impaired_principal, c.outstanding_principal), (1_500 * USDC, 1_500 * USDC));
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    // 손실 1,500: 준비금 1,000 → 선순위 500
    let c = e.config().await;
    assert_eq!((c.senior_loss_total, c.outstanding_principal, c.impaired_principal), (500 * USDC, 0, 0));
    assert_eq!(c.pool_cash, 99_500 * USDC);
    let v = e.vessel(IMO).await;
    assert_eq!((v.defaults, v.overdue_open, v.outstanding), (1, 0, 0));
    assert_books(&mut e, 0).await;
}

#[tokio::test]
async fn an_upheld_dispute_after_a_part_payment_settles_what_came_in() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    e.junior(5_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    let (owner, owner_token) = e.admin_wallet(10_000 * USDC).await;
    e.repay(&owner, &owner_token, &s_token, 1, IMO, 4_000 * USDC).await.unwrap();
    e.open_dispute(1, IMO).await.unwrap();
    // 분쟁이 열리면 돌아오지 않은 원금 3,500이 연체 원금에 들어간다
    assert_eq!(e.config().await.impaired_principal, 3_500 * USDC);
    // 분쟁 중에는 돈을 받지 않는다
    assert_err(e.repay(&owner, &owner_token, &s_token, 1, IMO, 1_000 * USDC).await, HjError::BadStatus);
    // 관리자가 아닌 사람은 판정할 수 없다
    assert_err(e.resolve_dispute_by(&s, 1, IMO, &s_token, true).await, HjError::Unauthorized);
    e.resolve_dispute(1, IMO, &s_token, true).await.unwrap();
    // 돌아오지 않은 원금 3,500은 준비금이 메우고, 배의 이력에는 흠이 남지 않는다
    let c = e.config().await;
    assert_eq!((c.outstanding_principal, c.senior_loss_total, c.pool_cash), (0, 0, 100_000 * USDC));
    assert_eq!(c.impaired_principal, 0);
    assert_eq!(e.balance(reserve_pda()).await, 1_500 * USDC);
    let v = e.vessel(IMO).await;
    assert_eq!((v.defaults, v.short_paid, v.on_time, v.score), (0, 0, 0, 500));
    assert_books(&mut e, 0).await;
}

#[tokio::test]
async fn the_financiers_reviewers_alone_cannot_confirm_a_port_call() {
    // 0번 자리는 운영사의 공개 입항 기록 대조기, 1·2번은 매입 금융사의 검토자다.
    // 입항·출항은 정족수에 더해 0번 자리가 서명해야 확정된다
    let mut e = Env::with_params(params(|p| p.port_attestor_mask = 0b001)).await;
    e.open_vessel(IMO).await.unwrap();
    e.screen(0, IMO, false).await.unwrap();
    e.screen(1, IMO, false).await.unwrap();
    let arrival = e.now - DAY;
    let (s, _) = e.supplier().await;
    let master = Keypair::new();

    // 금융사 검토자 두 곳만 입항에 서명: 정족수(2)는 넘지만 확정되지 않는다
    e.port_call(1, IMO, arrival).await.unwrap();
    e.port_call(2, IMO, arrival).await.unwrap();
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 0);
    assert_err(e.register60(&s, 1, IMO, arrival, 1_000 * USDC).await, HjError::PortCallUnattested);
    assert_err(e.enroll_master_by(1, IMO, arrival, &master.pubkey()).await, HjError::PortCallUnattested);
    // 공개 기록 대조 자리가 서명하면 확정된다
    e.port_call(0, IMO, arrival).await.unwrap();
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 1);
    e.register60(&s, 1, IMO, arrival, 1_000 * USDC).await.unwrap();
    // 선장 키 등록은 입항·출항 확정과 다른 일이라 어느 두 곳이든 된다
    e.enroll_master_by(1, IMO, arrival, &master.pubkey()).await.unwrap();
    e.enroll_master_by(2, IMO, arrival, &master.pubkey()).await.unwrap();

    // 출항도 같다: 금융사 검토자 두 곳만 출항에 서명하면 아직 정박 중으로 본다
    let departure = e.now - 60;
    e.depart(1, IMO, arrival, departure).await.unwrap();
    e.depart(2, IMO, arrival, departure).await.unwrap();
    e.countersign(&master, 1, IMO, arrival).await.unwrap();
    let now = e.now;
    e.register(&s, 2, IMO, arrival, 1_000 * USDC, now - 30, now + 60 * DAY).await.unwrap();
    // 공개 기록 대조 자리가 같은 출항에 서명하면 떠난 것으로 확정되고, 그 뒤에는 선장 서명을 받을 수 없다
    e.depart(0, IMO, arrival, departure).await.unwrap();
    assert_err(e.countersign(&master, 2, IMO, arrival).await, HjError::VesselDeparted);
    // 확정된 출항은 검토자 한 곳이 다른 시각으로 되돌리지 못한다
    assert_err(e.depart(1, IMO, arrival, now).await, HjError::BadDeparture);
}

#[tokio::test]
async fn a_supplier_cannot_repay_its_own_notes_into_the_debtor_record() {
    // 업체가 자기 돈으로 작은 선지급 건을 갚아 채무자 이력을 끌어올리려 한다(제때 갚은 건 다섯이면 A등급).
    // 결제 이력은 금고 상환으로 쌓이므로, 상환은 은행 입금 내역에서 송금인을 맞춘 관리자(매입 금융회사)만 넣는다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let a = gkey(1);
    e.register_debtor(&s, 1, IMO, arrival, 1_000 * USDC, a).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 업체가 자기 돈(다른 계좌)으로 액면 전액을 넣으려 한다
    let mint = e.mint.pubkey();
    let own = e.token_account(&s.pubkey(), &mint).await;
    e.mint_to(&own, 1_000 * USDC).await;
    assert_err(e.repay(&s, &own, &s_token, 1, IMO, 1_000 * USDC).await, HjError::Unauthorized);
    // 검증 키(심사 담당)도 상환을 넣지 못한다
    let a1 = e.att[1].insecure_clone();
    let a1_token = e.token_account(&a1.pubkey(), &mint).await;
    e.mint_to(&a1_token, 1_000 * USDC).await;
    assert_err(e.repay(&a1, &a1_token, &s_token, 1, IMO, 1_000 * USDC).await, HjError::Unauthorized);
    // 채권은 열린 채로, 채무자 그룹과 쌍의 기록은 움직이지 않고, 업체의 돈도 그대로다
    assert_eq!(e.note(1).await.status, ST_ADVANCED);
    let g = e.group(&a).await;
    assert_eq!((g.on_time, g.score), (0, 500));
    assert_eq!(e.pair(&s.pubkey(), &a).await.closed_paid, 0);
    assert_eq!(e.balance(own).await, 1_000 * USDC);
    // 관리자가 넣은 상환만 채무자 이력과 쌍의 닫힌 거래가 된다
    let (fin, fin_token) = e.admin_wallet(1_000 * USDC).await;
    e.repay(&fin, &fin_token, &s_token, 1, IMO, 1_000 * USDC).await.unwrap();
    let g = e.group(&a).await;
    assert_eq!((g.on_time, g.score), (1, 540));
    assert_eq!(e.pair(&s.pubkey(), &a).await.closed_paid, 1);
    assert_books(&mut e, 0).await;
}

#[tokio::test]
async fn lamports_sent_to_the_share_mint_address_do_not_block_the_pool() {
    // 지분 민트 주소(시드 "share")는 배포 전에도 계산된다. 누가 그 주소에 SOL을 미리 보내 두어도 풀은 만들어진다
    let mut e = Env::bare().await;
    e.initialize(default_params()).await.unwrap();
    let payer = e.ctx.payer.pubkey();
    e.send(&[transfer_sol(&payer, &share_pda(), 1_000_000)], &[]).await.unwrap();
    e.init_pool().await.unwrap();
    let c = e.config().await;
    assert_eq!((c.vault, c.share_mint), (vault_pda(), share_pda()));
    // 미리 들어온 lamport가 임대료보다 많아도 그대로 민트가 된다(지분 토큰은 기본 동결이라 승인한 계좌만 받는다)
    let acc = e.ctx.banks_client.get_account(share_pda()).await.unwrap().unwrap();
    assert_eq!(acc.owner, anchor_spl::token_2022::spl_token_2022::ID);
    let (_inv, _t, share) = e.investor(1_000 * USDC).await;
    assert_eq!(e.balance(share).await, 1_000 * USDC);
    assert_eq!(e.supply(share_pda()).await, 1_000 * USDC);

    // 임대료보다 많이 미리 보낸 경우도 막히지 않는다
    let mut e = Env::bare().await;
    e.initialize(default_params()).await.unwrap();
    let payer = e.ctx.payer.pubkey();
    e.send(&[transfer_sol(&payer, &share_pda(), 1_000_000_000)], &[]).await.unwrap();
    e.init_pool().await.unwrap();
    e.investor(1_000 * USDC).await;
}

#[tokio::test]
async fn an_unfinanced_line_is_not_written_off() {
    // 풀의 돈이 나가지 않은 줄은 상각하지 않는다. 메울 손실이 없는데 배에 부도(−300)만 남기 때문이다(5회차 F9).
    // 그 줄은 연체로 남고, 업체가 받았다고 신고하면 닫힌다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    // 다른 줄의 선지급으로 '미확인' 그룹 [0;32] 계정이 생긴다(상각에 쓰는 그룹 계정이 있어도 막혀야 한다)
    e.register60(&s, 1, IMO, arrival, 1_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    e.register60(&s, 2, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(2, IMO).await.unwrap();
    e.advance_days(90).await;
    assert_err(e.write_off(2, IMO, &s_token).await, HjError::BadStatus);
    let v = e.vessel(IMO).await;
    assert_eq!((e.note(2).await.status, v.defaults, v.overdue_open), (ST_OVERDUE, 0, 1));
    e.record_payment(&s, 2, IMO, 10_000 * USDC).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((e.note(2).await.status, v.defaults, v.overdue_open), (ST_REPAID, 0, 1));
    e.attest_paid_with_vessel(1, 2, IMO).await.unwrap();
    e.attest_paid_with_vessel(2, 2, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.defaults, v.overdue_open), (0, 0));
}

#[tokio::test]
async fn a_dollar_mint_with_risky_extensions_is_refused() {
    // 달러 토큰 민트에 영구 위임(발행자가 금고를 옮길 수 있다)이나 이체 수수료(장부가 금고보다 커진다) 확장이 있으면
    // 설정을 만들지 않는다(5회차 F12). 발행자가 모든 이체를 멈추는 Pausable 확장과 민트의 동결 권한도 받지 않는다
    // (6회차 G5: 멈추거나 금고를 동결하면 인출·상환이 모두 막혔다). 확장도 동결 권한도 없는 민트는 받는다
    use anchor_lang::prelude::Pubkey;
    use anchor_spl::token_2022::spl_token_2022::{self, extension::ExtensionType, state::Mint as SplMint};
    async fn make(e: &mut Env, ext: Option<ExtensionType>, freeze: bool) -> Pubkey {
        let (payer, admin, mint) = (e.ctx.payer.pubkey(), e.admin.pubkey(), Keypair::new());
        let exts: Vec<ExtensionType> = ext.into_iter().collect();
        let len = ExtensionType::try_calculate_account_len::<SplMint>(&exts).unwrap();
        let rent = e.ctx.banks_client.get_rent().await.unwrap().minimum_balance(len);
        let mut ixs = vec![create_account(&payer, &mint.pubkey(), rent, len as u64, &token_program())];
        match ext {
            Some(ExtensionType::PermanentDelegate) => ixs.push(
                spl_token_2022::instruction::initialize_permanent_delegate(&token_program(), &mint.pubkey(), &admin).unwrap(),
            ),
            Some(ExtensionType::Pausable) => ixs.push(
                spl_token_2022::extension::pausable::instruction::initialize(&token_program(), &mint.pubkey(), &admin).unwrap(),
            ),
            Some(_) => ixs.push(
                spl_token_2022::extension::transfer_fee::instruction::initialize_transfer_fee_config(
                    &token_program(), &mint.pubkey(), Some(&admin), Some(&admin), 100, u64::MAX,
                )
                .unwrap(),
            ),
            None => {}
        }
        let freeze_authority = freeze.then_some(admin);
        ixs.push(
            spl_token_2022::instruction::initialize_mint2(&token_program(), &mint.pubkey(), &admin, freeze_authority.as_ref(), 6)
                .unwrap(),
        );
        e.send(&ixs, &[&mint]).await.unwrap();
        mint.pubkey()
    }
    let mut e = Env::bare().await;
    let delegate_mint = make(&mut e, Some(ExtensionType::PermanentDelegate), false).await;
    let fee_mint = make(&mut e, Some(ExtensionType::TransferFeeConfig), false).await;
    let pausable_mint = make(&mut e, Some(ExtensionType::Pausable), false).await;
    let freezable_mint = make(&mut e, None, true).await;
    let plain_mint = make(&mut e, None, false).await;
    assert_err(e.initialize_with_mint(default_params(), delegate_mint).await, HjError::MintExtensionNotAllowed);
    assert_err(e.initialize_with_mint(default_params(), fee_mint).await, HjError::MintExtensionNotAllowed);
    assert_err(e.initialize_with_mint(default_params(), pausable_mint).await, HjError::MintExtensionNotAllowed);
    assert_err(e.initialize_with_mint(default_params(), freezable_mint).await, HjError::MintFreezeAuthority);
    e.initialize_with_mint(default_params(), plain_mint).await.unwrap();
}

#[tokio::test]
async fn leaving_in_the_posting_lag_does_not_dump_the_loss_on_others() {
    // 6회차 G1 장면 1: 입금 반영 기간 안에는 다른 사람이 연체 상태로 바꾸지 못한다. 그 사이 만기가 지난 것을 본 투자자가
    // 온전한 값으로 먼저 빠지면 손실을 남은 사람이 혼자 졌다. 이제 만기+유예가 지나면 누가 불러도 돌아오지 않은 원금이
    // 바로 연체 원금(인출 가격에서 빠지는 돈)에 들어가고, 상태와 점수만 반영 기간 뒤로 미룬다
    let mut e = Env::with_params(params(|p| p.posting_lag_secs = 10 * 86_400)).await;
    let arrival = e.vessel_in_port(IMO).await;
    let (a, a_token, a_share) = e.investor(50_000 * USDC).await;
    let (b, b_token, b_share) = e.investor(50_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 7,500
    // 만기 60일 + 유예 5일이 지났고 상환은 없다. 외부인이 부르면 연체 원금만 들어가고 채권·배·채무자 기록은 그대로다
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
    let (n, v) = (e.note(1).await, e.vessel(IMO).await);
    assert_eq!((n.status, n.impaired, v.overdue_open, v.score), (ST_ADVANCED, true, 0, 500));
    assert_eq!(e.group(&n.group_key).await.overdue_open, 0);
    // 반영 기간 안에 다시 부르면 할 일이 없다
    assert_err(e.mark_overdue(1, IMO).await, HjError::PostingLagNotOver);
    // 먼저 빠지는 A는 연체 원금 7,500의 절반을 덜 받는다(예전에는 50,000)
    e.withdraw(&a, &a_token, &a_share, 50_000 * USDC).await.unwrap();
    assert_eq!(e.balance(a_token).await, 46_250 * USDC);
    // 반영 기간 뒤 표시하면 상태와 점수가 바뀌고 연체 원금은 두 번 들어가지 않는다
    e.advance_days(10).await;
    e.mark_overdue(1, IMO).await.unwrap();
    let (n, v) = (e.note(1).await, e.vessel(IMO).await);
    assert_eq!((n.status, v.overdue_open, v.score), (ST_OVERDUE, 1, 350));
    assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
    // 상각: 남은 B도 같은 몫만 진다(예전에는 42,500)
    e.advance_days(90).await;
    e.write_off(1, IMO, &s_token).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 0);
    e.withdraw(&b, &b_token, &b_share, 50_000 * USDC).await.unwrap();
    assert_eq!(e.balance(b_token).await, 46_250 * USDC);
    assert_books(&mut e, 0).await;
}

#[tokio::test]
async fn leaving_during_a_dispute_does_not_dump_the_loss_on_others() {
    // 6회차 G1 장면 2: 선지급 채권이 분쟁에 들어가면 연체로 표시할 수 없어 연체 원금이 0이었다. 이제 분쟁이 열리면
    // 돌아오지 않은 원금이 연체 원금에 들어간다(정족수를 채우는 거래가 설정 계정을 쓰기 가능으로 넘긴 경우)
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (a, a_token, a_share) = e.investor(50_000 * USDC).await;
    let (b, b_token, b_share) = e.investor(50_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap(); // 7,500
    // 만기 전에 정족수가 분쟁을 연다
    e.open_dispute(1, IMO).await.unwrap();
    let (n, v) = (e.note(1).await, e.vessel(IMO).await);
    assert_eq!((n.status, n.impaired, v.disputes_open, v.score), (ST_DISPUTED, true, 1, 500));
    assert_eq!(e.config().await.impaired_principal, 7_500 * USDC);
    // 이미 들어갔으니 다시 넣을 수 없다
    e.advance_days(200).await;
    assert_err(e.mark_overdue(1, IMO).await, HjError::BadStatus);
    // 분쟁을 본 A는 연체 원금을 뺀 값으로 빠진다(예전에는 50,000)
    e.withdraw(&a, &a_token, &a_share, 50_000 * USDC).await.unwrap();
    assert_eq!(e.balance(a_token).await, 46_250 * USDC);
    // 분쟁 인용: 손실 7,500을 두 사람이 나눠 진다(예전에는 B가 42,500)
    e.resolve_dispute(1, IMO, &s_token, true).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 0);
    e.withdraw(&b, &b_token, &b_share, 50_000 * USDC).await.unwrap();
    assert_eq!(e.balance(b_token).await, 46_250 * USDC);
    assert_books(&mut e, 0).await;
}

#[tokio::test]
async fn every_way_out_of_impairment_releases_it_exactly_once() {
    // 연체 원금에서 빠지는 길(전액 상환, 나눠 갚기, 감액 종결, 상각, 분쟁 인용, 만기+유예 전 분쟁 기각)마다 그 채권 몫이
    // 정확히 한 번 빠지고, 연체 원금이 두 번 들어가지 않는지 본다(6회차 G1)
    let mut e = Env::with_params(params(|p| p.posting_lag_secs = 10 * 86_400)).await;
    let arrival = e.vessel_in_port(IMO).await;
    e.investor(200_000 * USDC).await;
    e.junior(30_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    for n in 1..=8u8 {
        e.register60(&s, n, IMO, arrival, 10_000 * USDC).await.unwrap();
        e.receipt(&s, n).await.unwrap();
        e.advance(&s, &s_token, n, IMO).await.unwrap(); // 7,500씩
    }
    let due = e.note(1).await.due_ts;
    let (fin, fin_token) = e.admin_wallet(100_000 * USDC).await;
    const U: u64 = 7_500 * USDC;

    // 채권 1: 만기 전 분쟁 → 만기+유예 전 기각. 들어갔다가 그대로 빠진다
    e.open_dispute(1, IMO).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, U);
    e.resolve_dispute(1, IMO, &s_token, false).await.unwrap();
    let n1 = e.note(1).await;
    assert_eq!((n1.status, n1.impaired, e.config().await.impaired_principal), (ST_ADVANCED, false, 0));

    // 채권 2: 설정 계정을 읽기 전용으로 넘기는 기존 클라이언트의 분쟁은 바로 넣지 않는다. 누구나 mark_overdue로 넣고(만기 전이라도),
    // 두 번은 넣지 않는다. 선지급 전 줄의 취소·기각 명령은 듣지 않는다. 인용되면 손실만큼 빠진다
    e.open_dispute_readonly_by(2, 2, IMO).await.unwrap();
    e.open_dispute_readonly_by(0, 2, IMO).await.unwrap();
    assert_eq!((e.note(2).await.status, e.config().await.impaired_principal), (ST_DISPUTED, 0));
    e.mark_overdue(2, IMO).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, U);
    assert_err(e.mark_overdue(2, IMO).await, HjError::BadStatus);
    assert_err(e.cancel_unadvanced(2).await, HjError::BadStatus);
    assert_err(e.dismiss_unadvanced_dispute(2).await, HjError::BadStatus);
    e.resolve_dispute(2, IMO, &s_token, true).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 0);

    // 채권 3: 만기 전 분쟁 → 만기+유예 뒤 기각. 누구나 다시 넣을 수 있는 때라 연체 원금에 남는다
    e.open_dispute(3, IMO).await.unwrap();
    e.advance_days(66).await; // 만기 + 유예 + 1일, 입금 반영 기간 안
    e.resolve_dispute(3, IMO, &s_token, false).await.unwrap();
    let n3 = e.note(3).await;
    assert_eq!((n3.status, n3.impaired, e.config().await.impaired_principal), (ST_ADVANCED, true, U));

    // 채권 4~7: 반영 기간 안에 다른 사람이 부르면 연체 원금만 들어간다(상태·점수 그대로)
    let score = e.vessel(IMO).await.score;
    for n in [4u8, 5, 6, 7] {
        e.mark_overdue(n, IMO).await.unwrap();
        assert_eq!(e.note(n).await.status, ST_ADVANCED);
    }
    assert_eq!(e.config().await.impaired_principal, 5 * U);
    assert_eq!((e.vessel(IMO).await.overdue_open, e.vessel(IMO).await.score), (0, score));

    // 채권 4: 만기 전날 들어온 입금을 반영 기간 안에 넣는다. 빠지고, 정상이고, 소급 1건
    e.repay_on(&fin, &fin_token, &s_token, 4, IMO, 10_000 * USDC, due - DAY).await.unwrap();
    let c = e.config().await;
    assert_eq!((c.impaired_principal, c.backdated_repayments), (4 * U, 1));
    assert_eq!(e.note(4).await.status, ST_REPAID);

    // 채권 5: 3,000을 받고(원금 3,000만큼 빠진다) 감액 종결(돌아오지 않은 4,500만큼 빠진다)
    e.repay(&fin, &fin_token, &s_token, 5, IMO, 3_000 * USDC).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 4 * U - 3_000 * USDC);
    e.settle_short(5, IMO, &s_token).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 3 * U);

    // 반영 기간 뒤: 채권 6은 연체 상태가 되고(연체 원금은 그대로) 나눠서 늦게 다 갚는다
    e.advance_days(10).await;
    e.mark_overdue(6, IMO).await.unwrap();
    assert_eq!((e.note(6).await.status, e.config().await.impaired_principal), (ST_OVERDUE, 3 * U));
    e.repay(&fin, &fin_token, &s_token, 6, IMO, 2_000 * USDC).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 3 * U - 2_000 * USDC);
    e.repay(&fin, &fin_token, &s_token, 6, IMO, 8_000 * USDC).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 2 * U);

    // 채권 7: 연체 → 분쟁(이미 들어 있어 그대로) → 인용
    e.mark_overdue(7, IMO).await.unwrap();
    e.open_dispute(7, IMO).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 2 * U);
    e.resolve_dispute(7, IMO, &s_token, true).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, U);

    // 채권 3: 연체 표시(두 번 넣지 않는다) → 상각
    e.mark_overdue(3, IMO).await.unwrap();
    assert_eq!((e.note(3).await.status, e.config().await.impaired_principal), (ST_OVERDUE, U));
    e.advance_days(75).await;
    e.write_off(3, IMO, &s_token).await.unwrap();
    assert_eq!(e.config().await.impaired_principal, 0);

    // 채권 1·8은 연체 원금에 들어간 적 없이(채권 1은 기각으로 빠졌다) 늦게 갚힌다. 소급으로 세지 않는다
    for n in [1u8, 8] {
        e.repay(&fin, &fin_token, &s_token, n, IMO, 10_000 * USDC).await.unwrap();
    }
    let c = e.config().await;
    assert_eq!((c.impaired_principal, c.outstanding_principal, c.backdated_repayments), (0, 0, 1));
    assert_books(&mut e, 0).await;
}

#[tokio::test]
async fn a_suppliers_own_report_does_not_clear_an_overdue_line() {
    // 6회차 G9: 금융 없는 줄이 연체로 표시돼 배 점수가 150점 깎인 뒤, 업체가 1단위를 받았다고 신고하면 점수가 돌아왔다.
    // 이제 업체 신고는 점수·미결 연체를 바꾸지 않는다. 검증 키 정족수가 액면 전액의 은행 입금을 확인해야 풀린다.
    // 늦게 받은 건이라 첫 거래 규칙의 '입금으로 닫힌 거래'로는 세지 않는다
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.register60(&s, 2, IMO, arrival, 10_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    e.advance_days(66).await;
    e.mark_overdue(1, IMO).await.unwrap();
    e.mark_overdue(2, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.score), (2, 200));
    // 1단위 신고(줄 1)와 전액 신고(줄 2) 모두 점수를 바꾸지 않는다
    e.record_payment(&s, 1, IMO, 1).await.unwrap();
    e.record_payment(&s, 2, IMO, 10_000 * USDC).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.score, v.reported_late), (2, 200, 2));
    assert_eq!((e.note(1).await.prev_status, e.note(2).await.prev_status), (ST_OVERDUE, ST_OVERDUE));
    // 1단위 신고에는 서명하지 않는다
    assert_err(e.attest_paid_with_vessel(1, 1, IMO).await, HjError::BadStatus);
    // 정족수를 채운 서명에 배 계정이 없으면 아직 풀리지 않고, 다음 서명이 배 계정을 붙이면 풀린다. 한 번만 뺀다
    e.attest_paid(1, 2).await.unwrap();
    e.attest_paid(2, 2).await.unwrap();
    assert_eq!(e.vessel(IMO).await.overdue_open, 2);
    // 다른 배 계정은 받지 않는다
    let arrival2 = e.vessel_in_port(IMO2).await;
    let _ = arrival2;
    assert_err(e.attest_paid_with_vessel(0, 2, IMO2).await, HjError::AccountMismatch);
    e.attest_paid_with_vessel(0, 2, IMO).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.overdue_open, v.score, v.late), (1, 350, 0));
    assert_eq!(e.note(2).await.prev_status, ST_REPAID);
    assert_err(e.attest_paid_with_vessel(1, 2, IMO).await, HjError::BadStatus);
    assert_eq!(e.vessel(IMO).await.overdue_open, 1);
    // 늦게 받은 건은 첫 거래로 세지 않는다
    let nt = e.note(2).await;
    assert_eq!(e.pair(&s.pubkey(), &nt.group_key).await.closed_paid, 0);
}
