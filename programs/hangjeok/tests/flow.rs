mod common;
use common::*;
use hangjeok::state::*;
use solana_signer::Signer;

const IMO: u32 = 9074729;

/// 등록 → 선장 서명 → 선지급 → 만기 내 상환 → 투자자 인출까지 한 번에.
#[tokio::test]
async fn full_cycle() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (inv, inv_token, inv_share) = e.investor(100_000 * USDC).await;
    let (sup, sup_token) = e.supplier().await;
    let master = solana_keypair::Keypair::new();
    e.enroll_master(IMO, arrival, &master.pubkey()).await.unwrap();

    let face = 10_000 * USDC;
    e.register60(&sup, 1, IMO, arrival, face).await.unwrap();
    e.countersign(&master, 1, IMO, arrival).await.unwrap();
    e.advance(&sup, &sup_token, 1, IMO).await.unwrap();

    // 이력 없는 선박(500점, B등급) + 선장 서명 → 85% 선지급, 수수료 1.8%
    assert_eq!(e.balance(sup_token).await, 8_500 * USDC);
    let n = e.note(1).await;
    assert_eq!((n.status, n.advance, n.fee_bps), (ST_ADVANCED, 8_500 * USDC, 180));
    assert_eq!(e.config().await.outstanding_principal, 8_500 * USDC);

    // 40일 뒤 선주 측이 액면 전액을 갚는다
    e.advance_days(40).await;
    let (owner, owner_token) = e.admin_wallet(face).await;
    e.repay(&owner, &owner_token, &sup_token, 1, IMO, face).await.unwrap();

    // 워터폴: 원금 8,500 → 수수료 180(운영 54, 선순위 126) → 준비금 100 → 공급자 1,220.
    // 후순위 지분이 없으므로 준비금 적립 100은 공동 준비금이 아니라 수수료 금고로 간다(54 + 100)
    assert_eq!(e.balance(fee_pda()).await, 154 * USDC);
    assert_eq!(e.balance(reserve_pda()).await, 0);
    assert_eq!(e.config().await.junior_cash, 0);
    assert_eq!(e.balance(sup_token).await, (8_500 + 1_220) * USDC);
    assert_eq!(e.balance(vault_pda()).await, (100_000 + 126) * USDC);
    assert_eq!(e.config().await.outstanding_principal, 0);

    let v = e.vessel(IMO).await;
    assert_eq!((v.on_time, v.late, v.outstanding, v.score), (1, 0, 0, 540));
    assert_eq!(e.note(1).await.status, ST_REPAID);

    // 투자자는 지분을 모두 태우고 원금과 수익을 돌려받는다
    let shares = e.balance(inv_share).await;
    e.withdraw(&inv, &inv_token, &inv_share, shares).await.unwrap();
    assert_eq!(e.balance(inv_token).await, (100_000 + 126) * USDC);
    assert_eq!(e.supply(share_pda()).await, 0);
}
