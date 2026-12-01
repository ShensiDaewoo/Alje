//! 선순위 지분 토큰: Token-2022, 새 계좌는 기본 동결. 승인된 투자자 계좌만 받을 수 있다.
mod common;
use anchor_spl::token_2022::spl_token_2022;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_signer::Signer;

/// Token-2022의 "계좌가 동결됨" 오류 코드
const TOKEN_ACCOUNT_FROZEN: u32 = 17;

#[tokio::test]
async fn unapproved_account_cannot_receive_shares() {
    let mut e = Env::new().await;
    let (inv, inv_token) = e.wallet(10_000 * USDC).await;
    e.member(&inv.pubkey(), ROLE_INVESTOR).await.unwrap();
    let share = e.share_account(&inv.pubkey()).await;
    // 회원이어도 지분 계좌가 승인되기 전에는 예치가 통째로 되돌려진다
    let r = e.deposit(&inv, &inv_token, &share, 10_000 * USDC).await;
    assert_eq!(err_code(&r), Some(TOKEN_ACCOUNT_FROZEN));
    assert_eq!(e.balance(inv_token).await, 10_000 * USDC);
    assert_eq!(e.balance(vault_pda()).await, 0);

    e.approve_investor(&share, &inv.pubkey(), true).await.unwrap();
    e.deposit(&inv, &inv_token, &share, 10_000 * USDC).await.unwrap();
    assert_eq!(e.balance(share).await, 10_000 * USDC);
}

#[tokio::test]
async fn shares_cannot_leave_the_allowlist() {
    let mut e = Env::new().await;
    let (inv, _inv_token, inv_share) = e.investor(10_000 * USDC).await;
    // 승인받지 않은 사람의 지분 계좌로는 보낼 수 없다
    let (stranger, _) = e.wallet(0).await;
    let stranger_share = e.share_account(&stranger.pubkey()).await;
    let ix = spl_token_2022::instruction::transfer_checked(
        &spl_token_2022::ID, &inv_share, &share_pda(), &stranger_share, &inv.pubkey(), &[], 1_000 * USDC, 6,
    ).unwrap();
    let r = e.send(&[ix], &[&inv]).await;
    assert_eq!(err_code(&r), Some(TOKEN_ACCOUNT_FROZEN));
    assert_eq!(e.balance(inv_share).await, 10_000 * USDC);
}

#[tokio::test]
async fn approval_is_admin_only_and_revocable() {
    let mut e = Env::new().await;
    let (inv, inv_token, inv_share) = e.investor(10_000 * USDC).await;
    // 공급자 역할 회원의 계좌는 승인 대상이 아니다
    let (sup, _) = e.supplier().await;
    let sup_share = e.share_account(&sup.pubkey()).await;
    assert_err(e.approve_investor(&sup_share, &sup.pubkey(), true).await, HjError::WrongRole);
    // 승인을 거두면 지분을 태워 인출하는 것도 막힌다(제재 등 사유 발생 시)
    e.approve_investor(&inv_share, &inv.pubkey(), false).await.unwrap();
    let r = e.withdraw(&inv, &inv_token, &inv_share, 1_000 * USDC).await;
    assert_eq!(err_code(&r), Some(TOKEN_ACCOUNT_FROZEN));
    e.approve_investor(&inv_share, &inv.pubkey(), true).await.unwrap();
    e.withdraw(&inv, &inv_token, &inv_share, 1_000 * USDC).await.unwrap();
    assert_eq!(e.balance(inv_token).await, 1_000 * USDC);
}
