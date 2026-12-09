//! 공용 등록부(설계 시연). 여러 매입 금융회사가 같은 송장을 두 번 사지 않게, 송장 지문(채권 지문)마다 계정 하나를 먼저 잡은
//! 금융회사만 그 송장을 산다. 계정 주소가 지문에서 나오므로 두 번째로 잡으려는 거래는 "이미 있는 계정"으로 실패한다.
//!
//! 송장을 잡을 수 있는 것은 등록부 설정(`RegistryConfig`)의 회원 금융회사 목록에 있는 키뿐이다(6회차 G8). 지문은 체인에
//! 공개이므로, 목록이 없으면 금융회사가 아닌 키가 공개된 지문을 먼저 잡거나 놓이는 순간 다시 잡아 진짜 매입을 막는다.
//!
//! 이 프로그램은 알제(hangjeok)과 이어져 있지 않다. 알제의 선지급은 이 등록부를 부르지 않고(CPI 없음),
//! 선지급 전에 등록부를 확인하거나 잡게 하는 연결은 설계다. 여기서는 선점과 경합 규칙만 코드와 시험으로 보인다.
use anchor_lang::prelude::*;

declare_id!("4rufgeKnwvwi1xD8djoC6FsA71h4GPpszoWLaXnqHmDJ");

pub const SEED_CLAIM: &[u8] = b"claim";
pub const SEED_CONFIG: &[u8] = b"config";
/// 회원 금융회사 목록의 최대 길이
pub const MAX_FINANCIERS: usize = 8;

#[program]
pub mod registry {
    use super::*;

    /// 회원 금융회사 목록을 정한다(통째로 바꾼다, 최대 `MAX_FINANCIERS`). 설정 계정이 없으면 만들고 처음 서명한 키가
    /// 등록부 관리자가 된다(설정 선점을 막으려고 배포와 같은 때 부른다). 그 뒤에는 관리자만 목록을 바꾼다.
    /// 목록에서 빠진 금융회사도 이미 잡은 송장은 놓을 수 있다.
    pub fn set_financiers(ctx: Context<SetFinanciers>, financiers: Vec<Pubkey>) -> Result<()> {
        require!(financiers.len() <= MAX_FINANCIERS, RegistryError::TooManyFinanciers);
        let c = &mut ctx.accounts.config;
        if c.admin == Pubkey::default() {
            c.admin = ctx.accounts.admin.key();
            c.bump = ctx.bumps.config;
        }
        require_keys_eq!(c.admin, ctx.accounts.admin.key(), RegistryError::NotAdmin);
        c.financiers = financiers;
        Ok(())
    }

    /// 송장을 잡는다. 지문당 계정이 하나라 먼저 들어온 금융회사만 성공한다(같은 블록에 들어와도 하나만 된다).
    /// 서명자가 회원 금융회사 목록에 있어야 한다(`NotFinancier`).
    /// 지문은 허가 지문과 줄 번호의 해시다(알제의 채권 지문과 같은 값). 송장 내용은 체인에 올리지 않는다.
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
pub struct SetFinanciers<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init_if_needed, payer = admin, space = 8 + RegistryConfig::INIT_SPACE, seeds = [SEED_CONFIG], bump)]
    pub config: Account<'info, RegistryConfig>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(fingerprint: [u8; 32])]
pub struct ClaimInvoice<'info> {
    #[account(mut)]
    pub financier: Signer<'info>,
    #[account(
        seeds = [SEED_CONFIG],
        bump = config.bump,
        constraint = config.financiers.contains(&financier.key()) @ RegistryError::NotFinancier
    )]
    pub config: Account<'info, RegistryConfig>,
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

/// 등록부 설정: 관리자와 송장을 잡을 수 있는 회원 금융회사 목록
#[account]
#[derive(InitSpace)]
pub struct RegistryConfig {
    pub admin: Pubkey,
    #[max_len(8)]
    pub financiers: Vec<Pubkey>,
    pub bump: u8,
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
    #[msg("등록부의 회원 금융회사 목록에 없는 키는 송장을 잡을 수 없습니다")]
    NotFinancier,
    #[msg("등록부 관리자만 회원 금융회사 목록을 바꿀 수 있습니다")]
    NotAdmin,
    #[msg("회원 금융회사 목록이 너무 깁니다")]
    TooManyFinanciers,
}
