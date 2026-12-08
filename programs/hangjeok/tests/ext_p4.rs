//! 7회차 P4(보충 기획 3.4절): 한도·멈춤·수익. 배 기록 나누기(G-045), 쌍별 약정 한도(G-019), 새 매입 멈춤(G-021),
//! 대형 채무자와 상위 5개(G-020). 모든 칸이 0이면 지금 동작이라는 것은 기존 시험이 본다.
mod common;
use common::*;
use hangjeok::state::*;

const IMO: u32 = 9074729;
const FACE: u64 = 10_000 * USDC;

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
