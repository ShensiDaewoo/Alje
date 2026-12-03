//! 공용 등록부(설계 시연). 여러 매입 금융회사가 같은 송장을 두 번 사지 않게, 송장 지문(채권 지문)마다 계정 하나를 먼저 잡은
//! 금융회사만 그 송장을 산다. 계정 주소가 지문에서 나오므로 두 번째로 잡으려는 거래는 "이미 있는 계정"으로 실패한다.
//!
//! 이 프로그램은 항적(hangjeok)과 이어져 있지 않다. 항적의 선지급은 이 등록부를 부르지 않고(CPI 없음),
//! 선지급 전에 등록부를 확인하거나 잡게 하는 연결은 설계다. 여기서는 선점과 경합 규칙만 코드와 시험으로 보인다.
use anchor_lang::prelude::*;

declare_id!("4rufgeKnwvwi1xD8djoC6FsA71h4GPpszoWLaXnqHmDJ");

pub const SEED_CLAIM: &[u8] = b"claim";

#[program]
pub mod registry {
    use super::*;

    /// 송장을 잡는다. 지문당 계정이 하나라 먼저 들어온 금융회사만 성공한다(같은 블록에 들어와도 하나만 된다).
    /// 지문은 허가 지문과 줄 번호의 해시다(항적의 채권 지문과 같은 값). 송장 내용은 체인에 올리지 않는다.
    pub fn claim(ctx: Context<ClaimInvoice>, fingerprint: [u8; 32]) -> Result<()> {
        let c = &mut ctx.accounts.claim;
        c.financier = ctx.accounts.financier.key();
        c.claimed_ts = Clock::get()?.unix_timestamp;
        c.bump = ctx.bumps.claim;
        emit!(Claimed { fingerprint, financier: c.financier, claimed_ts: c.claimed_ts });
        Ok(())
    }

    /// 잡은 송장을 놓는다(사지 않기로 했거나 송장이 취소됐을 때). 잡은 금융회사만 서명할 수 있고, 계정 임대료는 그 회사에 돌아간다.
    /// 놓은 뒤에는 다른 금융회사가 같은 송장을 잡을 수 있다.
    pub fn release(ctx: Context<ReleaseInvoice>, fingerprint: [u8; 32]) -> Result<()> {
        emit!(Released { fingerprint, financier: ctx.accounts.financier.key() });
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(fingerprint: [u8; 32])]
pub struct ClaimInvoice<'info> {
    #[account(mut)]
    pub financier: Signer<'info>,
    #[account(init, payer = financier, space = 8 + Claim::INIT_SPACE, seeds = [SEED_CLAIM, fingerprint.as_ref()], bump)]
    pub claim: Account<'info, Claim>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(fingerprint: [u8; 32])]
pub struct ReleaseInvoice<'info> {
    #[account(mut)]
    pub financier: Signer<'info>,
    #[account(
        mut,
        seeds = [SEED_CLAIM, fingerprint.as_ref()],
        bump = claim.bump,
        has_one = financier @ RegistryError::NotClaimant,
        close = financier
    )]
    pub claim: Account<'info, Claim>,
}

/// 송장 하나의 선점 기록
#[account]
#[derive(InitSpace)]
pub struct Claim {
    /// 이 송장을 잡은 매입 금융회사
    pub financier: Pubkey,
    /// 잡은 시각(체인 시각)
    pub claimed_ts: i64,
    pub bump: u8,
}

#[event]
pub struct Claimed {
    pub fingerprint: [u8; 32],
    pub financier: Pubkey,
    pub claimed_ts: i64,
}

#[event]
pub struct Released {
    pub fingerprint: [u8; 32],
    pub financier: Pubkey,
}

#[error_code]
pub enum RegistryError {
    #[msg("이 송장을 잡은 매입 금융회사만 놓을 수 있습니다")]
    NotClaimant,
}
