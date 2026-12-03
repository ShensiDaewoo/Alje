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

#[tokio::test]
async fn a_deactivated_investor_cannot_take_or_redeem_shares() {
    // 투자자를 비활성으로 바꾸면 그 지분 계좌도 다시 동결된다(5회차 F8). 다른 투자자가 지분을 넘길 수 없고 인출도 막힌다
    let mut e = Env::new().await;
    let (inv1, _t1, share1) = e.investor(10_000 * USDC).await;
    let (inv2, t2, share2) = e.investor(10_000 * USDC).await;
    // 투자자를 끄려면 그 투자자의 지분 계좌를 넘겨야 한다
    assert_err(e.set_member_active(&inv2.pubkey(), false, None).await, HjError::AccountMismatch);
    assert_err(e.set_member_active(&inv2.pubkey(), false, Some(share1)).await, HjError::AccountMismatch);
    e.set_member_active(&inv2.pubkey(), false, Some(share2)).await.unwrap();
    let ix = spl_token_2022::instruction::transfer_checked(
        &spl_token_2022::ID, &share1, &share_pda(), &share2, &inv1.pubkey(), &[], 5_000 * USDC, 6,
    )
    .unwrap();
    assert_eq!(err_code(&e.send(&[ix], &[&inv1]).await), Some(TOKEN_ACCOUNT_FROZEN));
    assert_eq!(err_code(&e.withdraw(&inv2, &t2, &share2, 10_000 * USDC).await), Some(TOKEN_ACCOUNT_FROZEN));
    // 비활성인 동안에는 다시 승인하지 못한다. 다시 켜도 동결은 그대로고, 승인을 따로 받아야 인출한다
    assert_err(e.approve_investor(&share2, &inv2.pubkey(), true).await, HjError::MemberInactive);
    e.set_member_active(&inv2.pubkey(), true, None).await.unwrap();
    assert_eq!(err_code(&e.withdraw(&inv2, &t2, &share2, 10_000 * USDC).await), Some(TOKEN_ACCOUNT_FROZEN));
    e.approve_investor(&share2, &inv2.pubkey(), true).await.unwrap();
    e.withdraw(&inv2, &t2, &share2, 10_000 * USDC).await.unwrap();
    assert_eq!(e.balance(t2).await, 10_000 * USDC);
    // 이미 동결된 계좌의 투자자도 끌 수 있다
    e.approve_investor(&share1, &inv1.pubkey(), false).await.unwrap();
    e.set_member_active(&inv1.pubkey(), false, Some(share1)).await.unwrap();
}
