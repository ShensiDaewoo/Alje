//! 항적(航跡): 부산항 기항채권과 선박 결제 이력.
//!
//! 채권 한 건은 세 가지 독립된 증거에 묶인다.
//!   1. 세관 적재허가번호에서 만든 지문(PDA 시드라 이중 등록이 불가능하다)
//!   2. 검증자 다수가 서명한 그 배의 부산 정박 시간
//!   3. 정박 중에만 가능한 선장 서명(또는 직인된 인수증의 해시)
//! 결제·연체·분쟁은 채무자가 아니라 선박(IMO) 계정에 쌓인다.

use anchor_lang::prelude::*;
use anchor_spl::token_2022::Token2022;
use anchor_spl::token_2022_extensions::default_account_state::{
    default_account_state_initialize, DefaultAccountStateInitialize,
};
use anchor_spl::token_interface::spl_token_2022::{extension::ExtensionType, state::AccountState};
use anchor_spl::token_interface::{
    self, find_mint_account_size, Burn, FreezeAccount, InitializeMint2, Mint, MintTo, ThawAccount,
    TokenAccount, TokenInterface, TransferChecked,
};

pub mod errors;
pub mod events;
pub mod logic;
pub mod state;

use errors::HjError;
use events::*;
use logic::{DAY, EVIDENCE_DOC, EVIDENCE_MASTER, EVIDENCE_NONE};
use state::*;

declare_id!("BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t");

fn attestor_bit(cfg: &Config, key: &Pubkey) -> Result<u8> {
    cfg.attestors
        .iter()
        .position(|a| a == key)
        .map(|i| 1u8 << i)
        .ok_or_else(|| error!(HjError::NotAttestor))
}

fn enough(votes: u8, cfg: &Config) -> bool {
    votes.count_ones() >= cfg.threshold as u32
}

fn refresh_score(v: &mut Vessel) {
    v.score = logic::score(&logic::History {
        on_time: v.on_time,
        late: v.late,
        short_paid: v.short_paid,
        overdue_open: v.overdue_open,
        defaults: v.defaults,
    });
}

fn require_screened(v: &Vessel, cfg: &Config, now: i64) -> Result<()> {
    require!(enough(v.screen_votes, cfg), HjError::ScreeningStale);
    require!(
        now - v.screened_as_of <= cfg.params.screening_max_age_secs as i64,
        HjError::ScreeningStale
    );
    require!(!v.sanction_listed, HjError::VesselSanctioned);
    Ok(())
}

fn close_note(sr: &mut SupplierReserve) {
    sr.open_notes = sr.open_notes.saturating_sub(1);
}

/// 손실을 3층으로 나눈다: 그 공급업체의 유보금 → 풀 공동 준비금 → 선순위.
/// 반환값은 (준비금 금고에서 풀 금고로 옮길 금액, 선순위 손실)이다.
fn apply_loss(cfg: &mut Config, sr: &mut SupplierReserve, reserve_balance: u64, loss: u64) -> (u64, u64) {
    let pooled_available = reserve_balance.saturating_sub(cfg.supplier_reserve_total);
    let (from_supplier, from_pooled, senior) = logic::cover_loss_layers(loss, sr.balance, pooled_available);
    sr.balance -= from_supplier;
    cfg.supplier_reserve_total -= from_supplier;
    cfg.senior_loss_total = cfg.senior_loss_total.saturating_add(senior);
    (from_supplier + from_pooled, senior)
}

/// 상환이 들어왔을 때 선박 이력을 갱신하고 지연 일수를 돌려준다.
fn record_settlement(v: &mut Vessel, was_overdue: bool, now: i64, due: i64, grace: i64, short: bool) -> u32 {
    if was_overdue {
        v.overdue_open = v.overdue_open.saturating_sub(1);
    }
    // 유예를 넘겼으면 지연이다. 지연 일수는 올림 없이 세되 최소 1일로 적는다.
    let is_late = now > due + grace;
    let days_late = if is_late { (((now - due) / DAY) as u32).max(1) } else { 0 };
    if is_late {
        v.late = v.late.saturating_add(1);
        v.total_days_late = v.total_days_late.saturating_add(days_late);
    } else {
        v.on_time = v.on_time.saturating_add(1);
    }
    if short {
        v.short_paid = v.short_paid.saturating_add(1);
    }
    refresh_score(v);
    days_late
}

#[program]
pub mod hangjeok {
    use super::*;

    // ───────────────────────── 설정 ─────────────────────────

    pub fn initialize(
        ctx: Context<Initialize>,
        attestors: [Pubkey; 3],
        threshold: u8,
        port_code: [u8; 5],
        params: Params,
    ) -> Result<()> {
        require!((1..=3).contains(&threshold), HjError::BadParams);
        require!(
            attestors[0] != attestors[1] && attestors[1] != attestors[2] && attestors[0] != attestors[2],
            HjError::BadParams
        );
        require!(
            params.min_tenor_secs > 0
                && params.min_tenor_secs <= params.max_tenor_secs
                && params.writeoff_secs > params.grace_secs
                && params.protocol_fee_share_bps <= 10_000
                && params.reserve_bps <= 2_000
                && params.vessel_cap_bps > 0
                && params.vessel_cap_bps <= 10_000
                && params.doc_only_haircut_bps <= 5_000
                && params.flag_haircut_bps <= 5_000
                && params.owner_haircut_bps <= 5_000
                && params.supplier_hold_bps <= 2_000,
            HjError::BadParams
        );
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.attestors = attestors;
        c.threshold = threshold;
        c.port_code = port_code;
        c.mint = ctx.accounts.mint.key();
        c.params = params;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    /// 금고 3개(선지급 재원, 준비금, 운영 수수료)와 선순위 지분 토큰을 만든다.
    pub fn init_pool(ctx: Context<InitPool>) -> Result<()> {
        require!(ctx.accounts.config.vault == Pubkey::default(), HjError::BadStatus);

        // 선순위 지분 토큰: Token-2022, 새 계좌는 기본 동결.
        // 관리자가 승인(동결 해제)한 투자자 계좌만 지분을 받을 수 있다.
        let space = find_mint_account_size(Some(&vec![ExtensionType::DefaultAccountState]))?;
        let lamports = Rent::get()?.minimum_balance(space);
        let share_seeds: &[&[u8]] = &[SEED_SHARE, &[ctx.bumps.share_mint]];
        anchor_lang::system_program::create_account(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.key(),
                anchor_lang::system_program::CreateAccount {
                    from: ctx.accounts.admin.to_account_info(),
                    to: ctx.accounts.share_mint.to_account_info(),
                },
                &[share_seeds],
            ),
            lamports,
            space as u64,
            &ctx.accounts.share_token_program.key(),
        )?;
        default_account_state_initialize(
            CpiContext::new(
                ctx.accounts.share_token_program.key(),
                DefaultAccountStateInitialize {
                    token_program_id: ctx.accounts.share_token_program.to_account_info(),
                    mint: ctx.accounts.share_mint.to_account_info(),
                },
            ),
            &AccountState::Frozen,
        )?;
        let config_key = ctx.accounts.config.key();
        token_interface::initialize_mint2(
            CpiContext::new(
                ctx.accounts.share_token_program.key(),
                InitializeMint2 { mint: ctx.accounts.share_mint.to_account_info() },
            ),
            ctx.accounts.mint.decimals,
            &config_key,
            Some(&config_key),
        )?;

        let c = &mut ctx.accounts.config;
        c.vault = ctx.accounts.vault.key();
        c.reserve_vault = ctx.accounts.reserve_vault.key();
        c.fee_vault = ctx.accounts.fee_vault.key();
        c.share_mint = ctx.accounts.share_mint.key();
        Ok(())
    }

    pub fn register_member(ctx: Context<RegisterMember>, wallet: Pubkey, role: u8, id_hash: [u8; 32]) -> Result<()> {
        require!(role == ROLE_SUPPLIER || role == ROLE_INVESTOR, HjError::WrongRole);
        let m = &mut ctx.accounts.member;
        m.wallet = wallet;
        m.role = role;
        m.active = true;
        m.id_hash = id_hash;
        m.bump = ctx.bumps.member;
        Ok(())
    }

    pub fn set_member_active(ctx: Context<SetMemberActive>, active: bool) -> Result<()> {
        ctx.accounts.member.active = active;
        Ok(())
    }

    /// 투자자의 지분 계좌를 승인(동결 해제)하거나 다시 동결한다.
    pub fn set_investor_approved(ctx: Context<SetInvestorApproved>, approved: bool) -> Result<()> {
        let m = &ctx.accounts.member;
        require!(m.role == ROLE_INVESTOR, HjError::WrongRole);
        let seeds: &[&[u8]] = &[SEED_CONFIG, &[ctx.accounts.config.bump]];
        if approved {
            require!(m.active, HjError::MemberInactive);
            token_interface::thaw_account(CpiContext::new_with_signer(
                ctx.accounts.share_token_program.key(),
                ThawAccount {
                    account: ctx.accounts.investor_share.to_account_info(),
                    mint: ctx.accounts.share_mint.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ))
        } else {
            token_interface::freeze_account(CpiContext::new_with_signer(
                ctx.accounts.share_token_program.key(),
                FreezeAccount {
                    account: ctx.accounts.investor_share.to_account_info(),
                    mint: ctx.accounts.share_mint.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ))
        }
    }

    // ───────────────────────── 선박 ─────────────────────────

    /// 선박 계정은 검증자만 연다. 주소는 IMO가 아니라 회원 공유 키로 만든 선박 지문이라,
    /// 체인만 봐서는 어느 배인지 알 수 없다. IMO 체크섬은 지문을 만드는 쪽(tools/fingerprint.py)이 검사한다.
    pub fn open_vessel(ctx: Context<OpenVessel>, vessel_key: [u8; 32]) -> Result<()> {
        attestor_bit(&ctx.accounts.config, &ctx.accounts.attestor.key())?;
        let v = &mut ctx.accounts.vessel;
        v.vkey = vessel_key;
        v.bump = ctx.bumps.vessel;
        refresh_score(v);
        Ok(())
    }

    /// 제재 심사 결과. 검증자들이 같은 (결과, 명단 해시, 기준일, 선적국 등급)에 서명해야 유효해진다.
    pub fn attest_screening(
        ctx: Context<AttestVessel>,
        listed: bool,
        list_hash: [u8; 32],
        as_of: i64,
        flag_tier: u8,
    ) -> Result<()> {
        require!(flag_tier <= FLAG_UNFAVORED, HjError::BadFlagTier);
        let cfg = &ctx.accounts.config;
        let bit = attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let now = Clock::get()?.unix_timestamp;
        let v = &mut ctx.accounts.vessel;
        require!(as_of <= now && as_of >= v.screened_as_of, HjError::ScreeningStale);
        if v.screen_votes == 0
            || v.sanction_listed != listed
            || v.list_hash != list_hash
            || v.screened_as_of != as_of
            || v.flag_tier != flag_tier
        {
            v.sanction_listed = listed;
            v.list_hash = list_hash;
            v.screened_as_of = as_of;
            v.flag_tier = flag_tier;
            v.screen_votes = bit;
        } else {
            v.screen_votes |= bit;
        }
        emit!(ScreeningAttested { vessel_key: v.vkey, listed, as_of, votes: v.screen_votes });
        Ok(())
    }

    /// 입항 사실. 연체가 남은 배의 입항이 확정되는 순간 경보 이벤트가 나간다.
    pub fn attest_port_call(ctx: Context<AttestPortCall>, vessel_key: [u8; 32], arrival: i64) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let bit = attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let now = Clock::get()?.unix_timestamp;
        require!(arrival > 0 && arrival <= now, HjError::BadDeliveryTime);
        let pc = &mut ctx.accounts.port_call;
        let before = enough(pc.arrival_votes, cfg);
        pc.vkey = vessel_key;
        pc.arrival = arrival;
        pc.bump = ctx.bumps.port_call;
        pc.arrival_votes |= bit;
        emit!(PortCallAttested { vessel_key, arrival, votes: pc.arrival_votes });
        let v = &mut ctx.accounts.vessel;
        if !before && enough(pc.arrival_votes, cfg) {
            // 입항이 확정되는 순간: 기항 횟수를 올리고, 그때 배에 남아 있던 연체를 기록에 남긴다.
            v.calls_confirmed = v.calls_confirmed.saturating_add(1);
            pc.overdue_at_arrival = v.overdue_open;
            pc.outstanding_at_arrival = v.outstanding;
            if v.overdue_open > 0 {
                emit!(ArrivalAlert { vessel_key, arrival, overdue_open: v.overdue_open, outstanding: v.outstanding });
            }
        }
        Ok(())
    }

    pub fn attest_departure(ctx: Context<AttestDeparture>, departure: i64) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let bit = attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let now = Clock::get()?.unix_timestamp;
        let pc = &mut ctx.accounts.port_call;
        require!(departure >= pc.arrival && departure <= now, HjError::BadDeparture);
        if pc.departure != departure {
            pc.departure = departure;
            pc.departure_votes = bit;
        } else {
            pc.departure_votes |= bit;
        }
        emit!(DepartureAttested { vessel_key: pc.vkey, arrival: pc.arrival, departure, votes: pc.departure_votes });
        Ok(())
    }

    /// 정박 중인 배의 선장 서명 키를 등록한다(검증자가 선장 신원을 확인한 뒤).
    pub fn enroll_master_key(ctx: Context<AttestDeparture>, master_key: Pubkey) -> Result<()> {
        let cfg = &ctx.accounts.config;
        attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let pc = &mut ctx.accounts.port_call;
        require!(enough(pc.arrival_votes, cfg), HjError::PortCallUnattested);
        require!(!(pc.departure != 0 && enough(pc.departure_votes, cfg)), HjError::VesselDeparted);
        pc.master_key = master_key;
        Ok(())
    }

    // ───────────────────────── 채권 ─────────────────────────

    pub fn register_note(
        ctx: Context<RegisterNote>,
        fingerprint: [u8; 32],
        face: u64,
        delivery_ts: i64,
        due_ts: i64,
        doc_hash: [u8; 32],
        owner_ordered: bool,
    ) -> Result<()> {
        let cfg = &mut ctx.accounts.config;
        let p = cfg.params;
        let now = Clock::get()?.unix_timestamp;
        let m = &ctx.accounts.member;
        require!(m.active, HjError::MemberInactive);
        require!(m.role == ROLE_SUPPLIER, HjError::WrongRole);
        require!(face > 0, HjError::ZeroAmount);

        let v = &mut ctx.accounts.vessel;
        require_screened(v, cfg, now)?;

        let pc = &ctx.accounts.port_call;
        require!(pc.vkey == v.vkey, HjError::AccountMismatch);
        require!(enough(pc.arrival_votes, cfg), HjError::PortCallUnattested);
        let departed = pc.departure != 0 && enough(pc.departure_votes, cfg);
        let window_end = if departed { pc.departure } else { pc.arrival + p.max_stay_secs as i64 };
        require!(delivery_ts >= pc.arrival && delivery_ts <= window_end, HjError::OutsidePortCall);
        require!(
            delivery_ts <= now && now - delivery_ts <= p.register_window_secs as i64,
            HjError::BadDeliveryTime
        );
        let tenor = due_ts - delivery_ts;
        require!(tenor >= p.min_tenor_secs as i64 && tenor <= p.max_tenor_secs as i64, HjError::BadTenor);

        let n = &mut ctx.accounts.note;
        n.fingerprint = fingerprint;
        n.supplier = ctx.accounts.supplier.key();
        n.vessel_key = v.vkey;
        n.owner_ordered = owner_ordered;
        n.port_call = pc.key();
        n.face = face;
        n.delivery_ts = delivery_ts;
        n.due_ts = due_ts;
        n.doc_hash = doc_hash;
        n.evidence = EVIDENCE_NONE;
        n.status = ST_REGISTERED;
        n.bump = ctx.bumps.note;

        v.note_count = v.note_count.saturating_add(1);
        v.lifetime_face = v.lifetime_face.saturating_add(face);
        cfg.note_count = cfg.note_count.saturating_add(1);
        let sr = &mut ctx.accounts.supplier_reserve;
        if sr.supplier == Pubkey::default() {
            sr.supplier = ctx.accounts.supplier.key();
            sr.bump = ctx.bumps.supplier_reserve;
        }
        sr.open_notes = sr.open_notes.saturating_add(1);
        emit!(NoteRegistered { fingerprint, vessel_key: v.vkey, supplier: n.supplier, face, due_ts });
        Ok(())
    }

    /// 선장 서명. 트랜잭션에 선장 키가 직접 서명해야 하고, 배가 아직 항구에 있어야 한다.
    /// 체인 시각으로 판정하므로 나중에 소급해서 만들 수 없다.
    pub fn countersign_note(ctx: Context<CountersignNote>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp;
        let pc = &ctx.accounts.port_call;
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        require!(n.port_call == pc.key(), HjError::AccountMismatch);
        require!(
            pc.master_key != Pubkey::default() && pc.master_key == ctx.accounts.master.key(),
            HjError::BadMasterKey
        );
        let departed = pc.departure != 0 && enough(pc.departure_votes, cfg);
        require!(!departed, HjError::VesselDeparted);
        require!(now <= pc.arrival + cfg.params.max_stay_secs as i64, HjError::VesselDeparted);
        n.evidence = EVIDENCE_MASTER;
        emit!(NoteEvidence { fingerprint: n.fingerprint, evidence: n.evidence });
        Ok(())
    }

    /// 대체 경로: 서명·직인된 인수증 사진의 해시. 선지급 비율이 낮게 적용된다.
    pub fn attach_receipt(ctx: Context<AttachReceipt>, receipt_hash: [u8; 32]) -> Result<()> {
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        n.receipt_hash = receipt_hash;
        if n.evidence < EVIDENCE_DOC {
            n.evidence = EVIDENCE_DOC;
        }
        emit!(NoteEvidence { fingerprint: n.fingerprint, evidence: n.evidence });
        Ok(())
    }

    /// 금융을 쓰지 않은 채권의 수금 사실을 공급자가 기록한다. 이력만 쌓는 용도.
    pub fn record_payment(ctx: Context<RecordPayment>, amount: u64) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp;
        let n = &mut ctx.accounts.note;
        require!(n.advance == 0, HjError::BadStatus);
        require!(n.status == ST_REGISTERED || n.status == ST_OVERDUE, HjError::BadStatus);
        require!(amount > 0, HjError::ZeroAmount);
        let v = &mut ctx.accounts.vessel;
        let days_late = record_settlement(
            v,
            n.status == ST_OVERDUE,
            now,
            n.due_ts,
            cfg.params.grace_secs as i64,
            amount < n.face,
        );
        n.repaid = amount;
        n.settled_ts = now;
        n.status = ST_REPAID;
        close_note(&mut ctx.accounts.supplier_reserve);
        emit!(NoteSettled { fingerprint: n.fingerprint, vessel_key: n.vessel_key, repaid: amount, days_late, loss: 0, score_after: v.score });
        Ok(())
    }

    /// 만기와 유예가 지나면 누구나 호출할 수 있다.
    pub fn mark_overdue(ctx: Context<MarkOverdue>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp;
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED || n.status == ST_ADVANCED, HjError::BadStatus);
        require!(now > n.due_ts + cfg.params.grace_secs as i64, HjError::NotYetDue);
        n.prev_status = n.status;
        n.status = ST_OVERDUE;
        let v = &mut ctx.accounts.vessel;
        v.overdue_open = v.overdue_open.saturating_add(1);
        refresh_score(v);
        emit!(NoteOverdue { fingerprint: n.fingerprint, vessel_key: n.vessel_key, score_after: v.score });
        Ok(())
    }

    /// 채무자 측 이의. 분쟁 중인 건은 연체로 세지 않는다.
    pub fn open_dispute(ctx: Context<OpenDispute>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let n = &mut ctx.accounts.note;
        require!(
            n.status == ST_REGISTERED || n.status == ST_ADVANCED || n.status == ST_OVERDUE,
            HjError::BadStatus
        );
        let v = &mut ctx.accounts.vessel;
        if n.status == ST_OVERDUE {
            v.overdue_open = v.overdue_open.saturating_sub(1);
        }
        v.disputes_open = v.disputes_open.saturating_add(1);
        refresh_score(v);
        n.prev_status = n.status;
        n.status = ST_DISPUTED;
        emit!(NoteDisputed { fingerprint: n.fingerprint, vessel_key: n.vessel_key });
        Ok(())
    }

    /// 이의가 받아들여지면(upheld) 채권을 취소하고 선박 이력에 흠을 남기지 않는다.
    /// 이미 선지급한 금액이 있으면 준비금으로 메우고, 공급자에 대한 상환청구는 체인 밖에서 한다.
    pub fn resolve_dispute(ctx: Context<ResolveDispute>, upheld: bool) -> Result<()> {
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_DISPUTED, HjError::BadStatus);
        let v = &mut ctx.accounts.vessel;
        v.disputes_open = v.disputes_open.saturating_sub(1);
        if !upheld {
            n.status = n.prev_status;
            if n.status == ST_OVERDUE {
                v.overdue_open = v.overdue_open.saturating_add(1);
            }
            refresh_score(v);
        } else {
            let loss = n.advance;
            if loss > 0 {
                let reserve_balance = ctx.accounts.reserve_vault.amount;
                let (from_reserve, _senior) =
                    apply_loss(&mut ctx.accounts.config, &mut ctx.accounts.supplier_reserve, reserve_balance, loss);
                if from_reserve > 0 {
                    let seeds: &[&[u8]] = &[SEED_CONFIG, &[ctx.accounts.config.bump]];
                    token_interface::transfer_checked(
                        CpiContext::new_with_signer(
                            ctx.accounts.token_program.key(),
                            TransferChecked {
                                from: ctx.accounts.reserve_vault.to_account_info(),
                                mint: ctx.accounts.mint.to_account_info(),
                                to: ctx.accounts.vault.to_account_info(),
                                authority: ctx.accounts.config.to_account_info(),
                            },
                            &[seeds],
                        ),
                        from_reserve,
                        ctx.accounts.mint.decimals,
                    )?;
                }
                let cfg = &mut ctx.accounts.config;
                cfg.outstanding_principal = cfg.outstanding_principal.saturating_sub(loss);
                v.outstanding = v.outstanding.saturating_sub(loss);
            }
            close_note(&mut ctx.accounts.supplier_reserve);
            refresh_score(v);
            n.status = ST_CANCELLED;
        }
        emit!(DisputeResolved { fingerprint: n.fingerprint, vessel_key: n.vessel_key, upheld });
        Ok(())
    }

    // ───────────────────────── 풀 ─────────────────────────

    pub fn deposit(ctx: Context<PoolMove>, amount: u64) -> Result<()> {
        require!(amount > 0, HjError::ZeroAmount);
        let m = &ctx.accounts.member;
        require!(m.active, HjError::MemberInactive);
        require!(m.role == ROLE_INVESTOR, HjError::WrongRole);
        let cfg = &ctx.accounts.config;
        let nav = ctx.accounts.vault.amount.checked_add(cfg.outstanding_principal).ok_or(HjError::MathOverflow)?;
        let shares = logic::shares_for_deposit(amount, ctx.accounts.share_mint.supply, nav).ok_or(HjError::MathOverflow)?;
        require!(shares > 0, HjError::ZeroAmount);
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.investor_token.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.investor.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        let seeds: &[&[u8]] = &[SEED_CONFIG, &[cfg.bump]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.share_token_program.key(),
                MintTo {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    to: ctx.accounts.investor_share.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            shares,
        )?;
        emit!(Deposited { investor: ctx.accounts.investor.key(), amount, shares });
        Ok(())
    }

    pub fn withdraw(ctx: Context<PoolMove>, shares: u64) -> Result<()> {
        require!(shares > 0, HjError::ZeroAmount);
        let cfg = &ctx.accounts.config;
        let nav = ctx.accounts.vault.amount.checked_add(cfg.outstanding_principal).ok_or(HjError::MathOverflow)?;
        let amount = logic::amount_for_shares(shares, ctx.accounts.share_mint.supply, nav).ok_or(HjError::MathOverflow)?;
        require!(amount <= ctx.accounts.vault.amount, HjError::InsufficientLiquidity);
        token_interface::burn(
            CpiContext::new(
                ctx.accounts.share_token_program.key(),
                Burn {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    from: ctx.accounts.investor_share.to_account_info(),
                    authority: ctx.accounts.investor.to_account_info(),
                },
            ),
            shares,
        )?;
        let seeds: &[&[u8]] = &[SEED_CONFIG, &[cfg.bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.investor_token.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        emit!(Withdrawn { investor: ctx.accounts.investor.key(), amount, shares });
        Ok(())
    }

    /// 선지급. 증빙 등급과 선박 점수로 비율과 수수료가 정해진다.
    pub fn advance(ctx: Context<Advance>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &ctx.accounts.config;
        let p = cfg.params;
        let m = &ctx.accounts.member;
        require!(m.active, HjError::MemberInactive);
        let n = &ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        require!(n.evidence != EVIDENCE_NONE, HjError::NoEvidence);
        require!(now <= n.due_ts, HjError::BadStatus);
        let v = &ctx.accounts.vessel;
        require_screened(v, cfg, now)?;

        // 다시 오는 배만: 확정된 부산 기항이 일정 횟수에 못 미치면 선지급하지 않는다.
        require!(v.calls_confirmed >= p.min_calls_for_advance as u32, HjError::VesselNotRecurring);

        let t = logic::tier(v.score);
        // 소유자 명의 주문이 아니거나 선적국이 우대 대상이 아니면 같은 증빙에서도 덜 준다.
        let extra = (if n.owner_ordered { 0 } else { p.owner_haircut_bps })
            .saturating_add(if v.flag_tier == FLAG_FAVORED { 0 } else { p.flag_haircut_bps });
        let bps = logic::advance_bps(t, n.evidence, p.doc_only_haircut_bps, extra).ok_or(HjError::VesselNotEligible)?;
        let amount = logic::advance_amount(n.face, bps);
        require!(amount > 0, HjError::ZeroAmount);
        let vault_amount = ctx.accounts.vault.amount;
        require!(amount <= vault_amount, HjError::InsufficientLiquidity);
        let nav = vault_amount.checked_add(cfg.outstanding_principal).ok_or(HjError::MathOverflow)?;
        require!(
            v.outstanding.checked_add(amount).ok_or(HjError::MathOverflow)? <= logic::vessel_cap(nav, p.vessel_cap_bps),
            HjError::VesselCapExceeded
        );

        let seeds: &[&[u8]] = &[SEED_CONFIG, &[cfg.bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.supplier_token.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;

        let fee = logic::fee_bps(t);
        let score = v.score;
        let n = &mut ctx.accounts.note;
        n.advance = amount;
        n.fee_bps = fee;
        n.status = ST_ADVANCED;
        let v = &mut ctx.accounts.vessel;
        v.outstanding += amount;
        let cfg = &mut ctx.accounts.config;
        cfg.outstanding_principal += amount;
        emit!(NoteAdvanced { fingerprint: n.fingerprint, vessel_key: n.vessel_key, advance: amount, advance_bps: bps, fee_bps: fee, score });
        Ok(())
    }

    /// 상환. 들어온 돈을 워터폴 순서로 나눈다: 선지급 원금 → 수수료 → 준비금 → 공급자.
    pub fn repay_note(ctx: Context<RepayNote>, amount: u64) -> Result<()> {
        require!(amount > 0, HjError::ZeroAmount);
        let now = Clock::get()?.unix_timestamp;
        let p = ctx.accounts.config.params;
        let bump = ctx.accounts.config.bump;
        let n = &ctx.accounts.note;
        require!(n.advance > 0, HjError::BadStatus);
        require!(n.status == ST_ADVANCED || n.status == ST_OVERDUE, HjError::BadStatus);
        let was_overdue = n.status == ST_OVERDUE;
        let (face, advance, fee_bps, due) = (n.face, n.advance, n.fee_bps, n.due_ts);
        let decimals = ctx.accounts.mint.decimals;

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.payer_token.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.payer.to_account_info(),
                },
            ),
            amount,
            decimals,
        )?;

        let s = logic::waterfall(face, advance, amount, fee_bps, p.protocol_fee_share_bps, p.reserve_bps);
        // 공급업체 몫의 일부는 그 공급업체 이름으로 준비금 금고에 쌓아 둔다.
        let hold = logic::supplier_hold(s.to_supplier, face, p.supplier_hold_bps);
        let seeds: &[&[u8]] = &[SEED_CONFIG, &[bump]];
        let outs = [
            (s.protocol_fee, ctx.accounts.fee_vault.to_account_info()),
            (s.reserve + hold, ctx.accounts.reserve_vault.to_account_info()),
            (s.to_supplier - hold, ctx.accounts.supplier_token.to_account_info()),
        ];
        for (amt, to) in outs {
            if amt > 0 {
                token_interface::transfer_checked(
                    CpiContext::new_with_signer(
                        ctx.accounts.token_program.key(),
                        TransferChecked {
                            from: ctx.accounts.vault.to_account_info(),
                            mint: ctx.accounts.mint.to_account_info(),
                            to,
                            authority: ctx.accounts.config.to_account_info(),
                        },
                        &[seeds],
                    ),
                    amt,
                    decimals,
                )?;
            }
        }

        // 원금까지 모자라면 손실을 3층으로 나눈다. 손실이 있으면 이번 상환에서 준비금 금고로 들어간 몫은 없다.
        let reserve_balance = ctx.accounts.reserve_vault.amount;
        let (from_reserve, _senior) = if s.loss > 0 {
            apply_loss(&mut ctx.accounts.config, &mut ctx.accounts.supplier_reserve, reserve_balance, s.loss)
        } else {
            (0, 0)
        };
        if from_reserve > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    TransferChecked {
                        from: ctx.accounts.reserve_vault.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                        authority: ctx.accounts.config.to_account_info(),
                    },
                    &[seeds],
                ),
                from_reserve,
                decimals,
            )?;
        }

        let cfg = &mut ctx.accounts.config;
        cfg.outstanding_principal = cfg.outstanding_principal.saturating_sub(advance);
        if hold > 0 {
            cfg.supplier_reserve_total = cfg.supplier_reserve_total.saturating_add(hold);
            ctx.accounts.supplier_reserve.balance = ctx.accounts.supplier_reserve.balance.saturating_add(hold);
        }
        close_note(&mut ctx.accounts.supplier_reserve);
        let v = &mut ctx.accounts.vessel;
        v.outstanding = v.outstanding.saturating_sub(advance);
        let days_late = record_settlement(v, was_overdue, now, due, p.grace_secs as i64, amount < face);
        let n = &mut ctx.accounts.note;
        n.repaid = amount;
        n.settled_ts = now;
        n.status = ST_REPAID;
        emit!(NoteSettled { fingerprint: n.fingerprint, vessel_key: n.vessel_key, repaid: amount, days_late, loss: s.loss, score_after: v.score });
        Ok(())
    }

    /// 상각. 손실은 준비금 → 선순위 순으로 반영되고 선박 이력에 부도로 남는다.
    pub fn write_off(ctx: Context<WriteOff>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = ctx.accounts.config.params;
        let bump = ctx.accounts.config.bump;
        let n = &ctx.accounts.note;
        require!(n.status == ST_OVERDUE, HjError::BadStatus);
        require!(now > n.due_ts + p.writeoff_secs as i64, HjError::NotYetDue);
        let loss = n.advance;
        let reserve_balance = ctx.accounts.reserve_vault.amount;
        let (from_reserve, senior_loss) =
            apply_loss(&mut ctx.accounts.config, &mut ctx.accounts.supplier_reserve, reserve_balance, loss);
        if from_reserve > 0 {
            let seeds: &[&[u8]] = &[SEED_CONFIG, &[bump]];
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    TransferChecked {
                        from: ctx.accounts.reserve_vault.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                        authority: ctx.accounts.config.to_account_info(),
                    },
                    &[seeds],
                ),
                from_reserve,
                ctx.accounts.mint.decimals,
            )?;
        }
        let cfg = &mut ctx.accounts.config;
        cfg.outstanding_principal = cfg.outstanding_principal.saturating_sub(loss);
        close_note(&mut ctx.accounts.supplier_reserve);
        let v = &mut ctx.accounts.vessel;
        v.outstanding = v.outstanding.saturating_sub(loss);
        v.overdue_open = v.overdue_open.saturating_sub(1);
        v.defaults = v.defaults.saturating_add(1);
        refresh_score(v);
        let n = &mut ctx.accounts.note;
        n.settled_ts = now;
        n.status = ST_DEFAULTED;
        emit!(NoteWrittenOff { fingerprint: n.fingerprint, vessel_key: n.vessel_key, from_reserve, senior_loss, score_after: v.score });
        Ok(())
    }

    /// 열린 채권이 하나도 없는 공급업체가 자기 이름으로 쌓인 유보금을 돌려받는다.
    pub fn release_supplier_reserve(ctx: Context<ReleaseSupplierReserve>) -> Result<()> {
        let sr = &ctx.accounts.supplier_reserve;
        require!(sr.open_notes == 0, HjError::ReserveLocked);
        let amount = sr.balance;
        require!(amount > 0, HjError::NothingToRelease);
        let seeds: &[&[u8]] = &[SEED_CONFIG, &[ctx.accounts.config.bump]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.reserve_vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.supplier_token.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        let cfg = &mut ctx.accounts.config;
        cfg.supplier_reserve_total = cfg.supplier_reserve_total.saturating_sub(amount);
        ctx.accounts.supplier_reserve.balance = 0;
        Ok(())
    }
}

// ───────────────────────── 계정 ─────────────────────────

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [SEED_CONFIG], bump)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitPool<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ HjError::Unauthorized, has_one = mint @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(init, payer = admin, seeds = [SEED_VAULT], bump, token::mint = mint, token::authority = config, token::token_program = token_program)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(init, payer = admin, seeds = [SEED_RESERVE], bump, token::mint = mint, token::authority = config, token::token_program = token_program)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(init, payer = admin, seeds = [SEED_FEE], bump, token::mint = mint, token::authority = config, token::token_program = token_program)]
    pub fee_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: 이 명령 안에서 Token-2022 민트로 만든다(주소는 시드로 고정).
    #[account(mut, seeds = [SEED_SHARE], bump)]
    pub share_mint: UncheckedAccount<'info>,
    /// 달러 토큰의 프로그램(SPL Token 또는 Token-2022)
    pub token_program: Interface<'info, TokenInterface>,
    /// 지분 토큰은 항상 Token-2022
    pub share_token_program: Program<'info, Token2022>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetInvestorApproved<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ HjError::Unauthorized, has_one = share_mint @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [SEED_MEMBER, investor_share.owner.as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    pub share_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = share_mint, token::token_program = share_token_program)]
    pub investor_share: Box<InterfaceAccount<'info, TokenAccount>>,
    pub share_token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
#[instruction(wallet: Pubkey)]
pub struct RegisterMember<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ HjError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin, space = 8 + Member::INIT_SPACE, seeds = [SEED_MEMBER, wallet.as_ref()], bump)]
    pub member: Account<'info, Member>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetMemberActive<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ HjError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_MEMBER, member.wallet.as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
}

#[derive(Accounts)]
#[instruction(vessel_key: [u8; 32])]
pub struct OpenVessel<'info> {
    #[account(mut)]
    pub attestor: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = attestor, space = 8 + Vessel::INIT_SPACE, seeds = [SEED_VESSEL, vessel_key.as_ref()], bump)]
    pub vessel: Account<'info, Vessel>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AttestVessel<'info> {
    pub attestor: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, vessel.vkey.as_ref()], bump = vessel.bump)]
    pub vessel: Account<'info, Vessel>,
}

#[derive(Accounts)]
#[instruction(vessel_key: [u8; 32], arrival: i64)]
pub struct AttestPortCall<'info> {
    #[account(mut)]
    pub attestor: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Account<'info, Vessel>,
    #[account(init_if_needed, payer = attestor, space = 8 + PortCall::INIT_SPACE, seeds = [SEED_CALL, vessel_key.as_ref(), &arrival.to_le_bytes()], bump)]
    pub port_call: Account<'info, PortCall>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AttestDeparture<'info> {
    pub attestor: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_CALL, port_call.vkey.as_ref(), &port_call.arrival.to_le_bytes()], bump = port_call.bump)]
    pub port_call: Account<'info, PortCall>,
}

#[derive(Accounts)]
#[instruction(fingerprint: [u8; 32])]
pub struct RegisterNote<'info> {
    #[account(mut)]
    pub supplier: Signer<'info>,
    #[account(seeds = [SEED_MEMBER, supplier.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, vessel.vkey.as_ref()], bump = vessel.bump)]
    pub vessel: Account<'info, Vessel>,
    #[account(seeds = [SEED_CALL, port_call.vkey.as_ref(), &port_call.arrival.to_le_bytes()], bump = port_call.bump)]
    pub port_call: Account<'info, PortCall>,
    #[account(init_if_needed, payer = supplier, space = 8 + SupplierReserve::INIT_SPACE, seeds = [SEED_SRES, supplier.key().as_ref()], bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    #[account(init, payer = supplier, space = 8 + Note::INIT_SPACE, seeds = [SEED_NOTE, fingerprint.as_ref()], bump)]
    pub note: Account<'info, Note>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CountersignNote<'info> {
    pub master: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [SEED_CALL, port_call.vkey.as_ref(), &port_call.arrival.to_le_bytes()], bump = port_call.bump)]
    pub port_call: Account<'info, PortCall>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Account<'info, Note>,
}

#[derive(Accounts)]
pub struct AttachReceipt<'info> {
    pub supplier: Signer<'info>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump, has_one = supplier @ HjError::Unauthorized)]
    pub note: Account<'info, Note>,
}

#[derive(Accounts)]
pub struct RecordPayment<'info> {
    pub supplier: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Account<'info, Vessel>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump, has_one = supplier @ HjError::Unauthorized)]
    pub note: Account<'info, Note>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
}

#[derive(Accounts)]
pub struct MarkOverdue<'info> {
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Account<'info, Vessel>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Account<'info, Note>,
}

#[derive(Accounts)]
pub struct OpenDispute<'info> {
    pub attestor: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Account<'info, Vessel>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Account<'info, Note>,
}

#[derive(Accounts)]
pub struct ResolveDispute<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ HjError::Unauthorized, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct PoolMove<'info> {
    pub investor: Signer<'info>,
    #[account(seeds = [SEED_MEMBER, investor.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = share_mint @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub share_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = investor, token::token_program = token_program)]
    pub investor_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = share_mint, token::authority = investor, token::token_program = share_token_program)]
    pub investor_share: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub share_token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct Advance<'info> {
    pub supplier: Signer<'info>,
    #[account(seeds = [SEED_MEMBER, supplier.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump, has_one = supplier @ HjError::Unauthorized)]
    pub note: Box<Account<'info, Note>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = supplier, token::token_program = token_program)]
    pub supplier_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct RepayNote<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch, has_one = fee_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = payer, token::token_program = token_program)]
    pub payer_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub fee_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = note.supplier, token::token_program = token_program)]
    pub supplier_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct WriteOff<'info> {
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct ReleaseSupplierReserve<'info> {
    pub supplier: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_SRES, supplier.key().as_ref()], bump = supplier_reserve.bump, has_one = supplier @ HjError::Unauthorized)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = supplier, token::token_program = token_program)]
    pub supplier_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}
