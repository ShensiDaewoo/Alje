//! 항적(航跡): 부산항 외항선 납품 채권과 결제 이력. 배로 거래를 찾고, 송장마다 돈 낼 회사를 확인한다.
//!
//! 채권 한 건은 세 가지 기록에 묶인다(독립 확인이 아니다. 관문 2에서 서류 대조는 매입 금융회사 안의 두 사람이 한다).
//!   1. 세관 적재허가번호에서 만든 지문과 그 허가 건 안의 줄 번호(PDA 시드라 이중 등록이 불가능하다).
//!      허가 한 건에 발주 회사가 다른 인보이스가 여럿 붙을 수 있고, 그 합은 허가서 금액합계를 넘지 못한다
//!   2. 검증자 다수가 서명한 그 배의 부산 정박 시간
//!   3. 정박 중에만 가능한 선장 서명(또는 직인된 인수증의 해시)
//! 결제·연체는 선박(IMO) 계정과 채무자 그룹 계정 양쪽에 쌓인다. 선박 기록은 거래를 찾는 열쇠이자
//! 입항 경보의 근거이고, 선지급 조건은 채무자를 알면 채무자 그룹의 이력으로 정한다.

use anchor_lang::prelude::*;
use anchor_spl::token_2022::Token2022;
use anchor_spl::token_2022_extensions::default_account_state::{
    default_account_state_initialize, DefaultAccountStateInitialize,
};
use anchor_spl::token_2022_extensions::permanent_delegate::{
    permanent_delegate_initialize, PermanentDelegateInitialize,
};
use anchor_spl::token_interface::spl_token_2022::{
    extension::{BaseStateWithExtensions, ExtensionType, StateWithExtensions},
    state::{Account as SplAccount, AccountState, Mint as SplMint},
};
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

/// 서류 대조·입금 확인에 서명하는 검증 키의 자리 비트(G-006). 추가 설정의 `doc_attestor_mask`가 0이 아니면 그 자리만 받는다
/// (관문 2 권장 0b110: 매입 금융회사 심사 담당 자리 1·2). 0이면 지금처럼 아무 자리나 받는다. 분쟁 제기는 이 검사를 하지 않는다.
fn doc_attestor_bit(cfg: &Config, key: &Pubkey) -> Result<u8> {
    let bit = attestor_bit(cfg, key)?;
    let mask = cfg.ext.doc_attestor_mask;
    require!(mask == 0 || bit & mask != 0, HjError::SeatNotAllowed);
    Ok(bit)
}

/// 업그레이드 로더의 프로그램 데이터 계정 머리(상태 태그 u32 = 3, 마지막 배포 슬롯 u64, 권한 Option<Pubkey>)에서 업그레이드
/// 권한을 읽는다(G-015). 프로그램 데이터가 아니거나 권한을 고정했으면(None) `None`이다.
fn upgrade_authority(d: &[u8]) -> Option<Pubkey> {
    if d.len() < 45 || d[0..4] != [3, 0, 0, 0] || d[12] != 1 {
        return None;
    }
    Some(Pubkey::new_from_array(d[13..45].try_into().ok()?))
}

/// 켠 질문(④ `require_q4`, ⑦ `require_q7`)의 대조 정족수(G-001·002). 매입 승인과 선지급이 부른다.
fn require_questions(cfg: &Config, n: &Note) -> Result<()> {
    require!(!cfg.ext.require_q4 || enough(n.q_votes[4], cfg), HjError::QuestionUnconfirmed);
    require!(!cfg.ext.require_q7 || enough(n.q_votes[7], cfg), HjError::QuestionUnconfirmed);
    Ok(())
}

/// 입항·출항 확정: 정족수에 더해, 공개 입항 기록을 대조하는 자리(`port_attestor_mask`) 중 한 곳이 서명해야 한다.
/// 금융사 쪽 검토자 키만으로는 배가 왔다거나 떠났다고 확정할 수 없다.
fn port_confirmed(votes: u8, cfg: &Config) -> bool {
    enough(votes, cfg) && votes & cfg.params.port_attestor_mask != 0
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

/// G-019 닫는 명령(`settle_short`, `write_off`, `resolve_dispute`)이 `remaining_accounts` 첫 자리에서 받는 쌍 기록의
/// 미상환 원금을 줄인다. 계정 목록을 바꾸지 않으려고 고른 길이다. 쌍 계정은 이 채권의 공급업체·채무자 그룹 것이어야 하고
/// 쓰기 가능이어야 한다. `pair_limit_required`면 없을 때 `AccountMismatch`(없으면 쌍의 미상환이 남아 한도가 보수적으로 막힌다)
fn pair_release<'r>(cfg: &Config, n: &Note, rest: &'r [AccountInfo<'r>], amount: u64) -> Result<()> {
    let Some(info) = rest.first() else {
        require!(!cfg.ext.pair_limit_required || n.advance == 0, HjError::AccountMismatch);
        return Ok(());
    };
    require!(info.is_writable, HjError::AccountMismatch);
    let mut pr: Account<PairRecord> = Account::try_from(info)?;
    require!(pr.supplier == n.supplier && pr.group_key == n.group_key, HjError::AccountMismatch);
    pr.outstanding = pr.outstanding.saturating_sub(amount);
    pr.exit(&crate::ID)
}

/// G-021 지금 시각의 30일 칸 통계. 칸이 지난 칸이면 비우고 새 번호를 적는다
fn month_stat(cfg: &mut Config, now: i64) -> &mut MonthStat {
    let m = (now.max(0) / MONTH_SECS) as u32;
    let s = &mut cfg.months[(m % 4) as usize];
    if s.month != m {
        *s = MonthStat { month: m, ..Default::default() };
    }
    s
}

/// G-021 칸 번호 `cur - from ..= cur - to`의 합(번호가 맞는 칸만)
fn month_sum(cfg: &Config, cur: u32, from: u32, to: u32) -> MonthStat {
    let mut t = MonthStat::default();
    for k in from..=to {
        let Some(m) = cur.checked_sub(k) else { continue };
        let s = &cfg.months[(m % 4) as usize];
        if s.month != m {
            continue;
        }
        t.advanced_face = t.advanced_face.saturating_add(s.advanced_face);
        t.overdue_principal = t.overdue_principal.saturating_add(s.overdue_principal);
        t.short_loss = t.short_loss.saturating_add(s.short_loss);
        t.closed = t.closed.saturating_add(s.closed);
        t.collect_days = t.collect_days.saturating_add(s.collect_days);
        t.new_notes = t.new_notes.saturating_add(s.new_notes);
    }
    t
}

/// G-021 지금 넘은 멈춤 사유 비트. 기준값이 0인 사유는 보지 않는다. 비율은 최근 3칸(이번 칸 포함)으로 센다
fn stop_reasons(cfg: &Config, now: i64) -> Result<u8> {
    let x = &cfg.ext;
    let cur = (now.max(0) / MONTH_SECS) as u32;
    let w = month_sum(cfg, cur, 0, 2);
    let over = |num: u64, den: u64, bps: u16| bps > 0 && den > 0 && num as u128 * 10_000 > bps as u128 * den as u128;
    let mut f = 0u8;
    if over(w.overdue_principal, w.advanced_face, x.stop_overdue_bps) {
        f |= STOP_OVERDUE;
    }
    if over(w.short_loss, w.advanced_face, x.stop_dilution_bps) {
        f |= STOP_DILUTION;
    }
    if x.stop_collect_days > 0 && w.closed > 0 && w.collect_days > x.stop_collect_days as u64 * w.closed as u64 {
        f |= STOP_COLLECT;
    }
    if x.stop_new_drop_bps > 0 {
        let prev = month_sum(cfg, cur, 1, 3).new_notes as u128;
        let this = month_sum(cfg, cur, 0, 0).new_notes as u128;
        // 이번 칸 < 지난 3칸 평균 × 비율. 지난 3칸이 비어 있으면(막 시작한 풀) 보지 않는다
        if prev > 0 && this * 3 * 10_000 < prev * x.stop_new_drop_bps as u128 {
            f |= STOP_NEW_DROP;
        }
    }
    if x.stop_min_nav > 0 && nav_full(cfg)? < x.stop_min_nav {
        f |= STOP_MIN_NAV;
    }
    Ok(f)
}

/// G-020 상위 캐시에서 이 그룹 줄을 지금 값으로 맞춘다. 대형이거나 0이면 뺀다. 캐시에 없으면 빈 줄에 넣고, 꽉 찼으면 가장 작은
/// 줄보다 클 때 그 줄을 밀어낸다. 밀려난 값이나 들어가지 못한 값은 `evicted_max`에 남는다(캐시 밖 그룹은 모두 그 값 이하)
fn top_touch(cfg: &mut Config, gk: &[u8; 32], outstanding: u64, large: bool) {
    let pos = cfg.top.iter().position(|t| t.outstanding > 0 && t.group_key == *gk);
    if large || outstanding == 0 {
        if let Some(i) = pos {
            cfg.top[i] = TopEntry::default();
        }
        return;
    }
    let entry = TopEntry { group_key: *gk, outstanding };
    if let Some(i) = pos.or_else(|| cfg.top.iter().position(|t| t.outstanding == 0)) {
        cfg.top[i] = entry;
        return;
    }
    let (i, min) = cfg.top.iter().enumerate().map(|(i, t)| (i, t.outstanding)).min_by_key(|&(_, o)| o).unwrap_or((0, 0));
    if outstanding > min {
        cfg.evicted_max = cfg.evicted_max.max(min);
        cfg.top[i] = entry;
    } else {
        cfg.evicted_max = cfg.evicted_max.max(outstanding);
    }
}

/// G-020 그룹의 나가 있는 원금이 줄었다(상환·닫힘). 대형 합과, 캐시에 있으면 그 줄만 줄인다
fn group_shrunk(cfg: &mut Config, g: &Group, by: u64) {
    if by == 0 {
        return;
    }
    if g.large {
        cfg.large_outstanding = cfg.large_outstanding.saturating_sub(by);
    }
    if let Some(i) = cfg.top.iter().position(|t| t.outstanding > 0 && t.group_key == g.group_key) {
        cfg.top[i].outstanding = g.outstanding;
        if g.outstanding == 0 {
            cfg.top[i] = TopEntry::default();
        }
    }
}

/// G-020 상위 5개 합의 보수적 값: 캐시 8줄과 `evicted_max` 다섯 개 중 큰 다섯의 합(실제 합보다 작지 않다)
fn top5_bound(cfg: &Config) -> u64 {
    let mut v = [cfg.evicted_max; 13];
    for (i, t) in cfg.top.iter().enumerate() {
        v[i] = t.outstanding;
    }
    v.sort_unstable_by(|a, b| b.cmp(a));
    v[..5].iter().fold(0u64, |a, x| a.saturating_add(*x))
}

/// G-020 상위 캐시를 그룹 계정 묶음으로 다시 센다. 대형이 아닌 그룹의 나가 있는 원금 합이 장부(`outstanding_principal −
/// large_outstanding`)와 같아야 한다(빠진 그룹이 없다는 뜻). 같은 그룹을 두 번 넣으면 `AccountMismatch`
fn rebuild_top<'r>(cfg: &mut Config, rest: &'r [AccountInfo<'r>]) -> Result<u8> {
    let mut seen: Vec<([u8; 32], u64)> = Vec::with_capacity(rest.len());
    let mut sum: u64 = 0;
    for info in rest {
        let g: Account<Group> = Account::try_from(info)?;
        require!(!seen.iter().any(|(k, _)| *k == g.group_key), HjError::AccountMismatch);
        let o = if g.large { 0 } else { g.outstanding };
        sum = sum.checked_add(o).ok_or(HjError::MathOverflow)?;
        seen.push((g.group_key, o));
    }
    require!(sum == cfg.outstanding_principal.saturating_sub(cfg.large_outstanding), HjError::AccountMismatch);
    seen.sort_unstable_by(|a, b| b.1.cmp(&a.1));
    cfg.top = [TopEntry::default(); 8];
    for (i, (k, o)) in seen.iter().filter(|(_, o)| *o > 0).take(8).enumerate() {
        cfg.top[i] = TopEntry { group_key: *k, outstanding: *o };
    }
    cfg.evicted_max = seen.get(8).map(|x| x.1).unwrap_or(0);
    Ok(rest.len().min(255) as u8)
}

/// 채권의 돈 낼 회사(발주 회사)가 서류 대조로 확인되지 않았는가
fn debtor_unconfirmed(n: &Note) -> bool {
    !(n.debtor_confirmed && n.debtor_key != [0u8; 32])
}

/// 배의 미결 연체 한 건을 더하거나 뺀다. 채무자가 확인되지 않은 채권이면 미확인 연체 칸도 함께 움직인다(G-045)
fn vessel_overdue(v: &mut Vessel, unconfirmed: bool, up: bool) {
    if up {
        v.overdue_open = v.overdue_open.saturating_add(1);
        if unconfirmed {
            v.overdue_open_unconfirmed = v.overdue_open_unconfirmed.saturating_add(1);
        }
    } else {
        v.overdue_open = v.overdue_open.saturating_sub(1);
        if unconfirmed {
            v.overdue_open_unconfirmed = v.overdue_open_unconfirmed.saturating_sub(1);
        }
    }
}

fn refresh_group(g: &mut Group) {
    g.score = group_score(g);
}

/// 채무자 그룹의 점수. 저장된 값이 아니라 항목에서 다시 계산하므로 막 만들어진 그룹도 시작 점수(500)가 나온다.
fn group_score(g: &Group) -> u16 {
    logic::score(&logic::History {
        on_time: g.on_time,
        late: g.late,
        short_paid: g.short_paid,
        overdue_open: g.overdue_open,
        defaults: g.defaults,
    })
}

/// 선지급에 쓰는 채무자 그룹: 검증자 정족수가 서류로 확인한 발주 회사가 있으면 그 회사, 없으면 배의 확정 그룹.
pub fn debtor_group<'a>(n: &'a Note, v: &'a Vessel) -> &'a [u8; 32] {
    if n.debtor_confirmed && n.debtor_key != [0u8; 32] {
        &n.debtor_key
    } else {
        &v.confirmed_group
    }
}

/// 채권 지문 = sha256(허가 지문 ‖ 줄 번호). 체인에서는 시스템 호출로, 네이티브 실행에서는 같은 계산을 하는 순수 함수로 구한다.
fn note_fingerprint(permit_key: &[u8; 32], line: u16) -> [u8; 32] {
    #[cfg(target_os = "solana")]
    {
        let le = line.to_le_bytes();
        let parts: [&[u8]; 2] = [permit_key, &le];
        let mut out = [0u8; 32];
        unsafe {
            anchor_lang::compat::solana_define_syscall::definitions::sol_sha256(
                parts.as_ptr() as *const u8,
                parts.len() as u64,
                out.as_mut_ptr(),
            );
        }
        out
    }
    #[cfg(not(target_os = "solana"))]
    {
        logic::note_fingerprint(permit_key, line)
    }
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

/// 32바이트를 16진수 문자열로(로그용)
fn hex32(b: &[u8; 32]) -> String {
    const H: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(64);
    for x in b {
        s.push(H[(x >> 4) as usize] as char);
        s.push(H[(x & 15) as usize] as char);
    }
    s
}

fn close_note(sr: &mut SupplierReserve, face: u64) {
    sr.open_notes = sr.open_notes.saturating_sub(1);
    sr.open_face = sr.open_face.saturating_sub(face);
}

/// 설정 PDA가 서명하는 금고 이체(0이면 하지 않는다)
fn pda_xfer<'info>(
    cfg: &Account<'info, Config>,
    tp: &Interface<'info, TokenInterface>,
    mint: &InterfaceAccount<'info, Mint>,
    from: AccountInfo<'info>,
    to: AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let seeds: &[&[u8]] = &[SEED_CONFIG, &[cfg.bump]];
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            tp.key(),
            TransferChecked { from, mint: mint.to_account_info(), to, authority: cfg.to_account_info() },
            &[seeds],
        ),
        amount,
        mint.decimals,
    )
}

/// 서명자가 자기 계좌에서 보내는 이체(0이면 하지 않는다)
fn signer_xfer<'info>(
    authority: AccountInfo<'info>,
    tp: &Interface<'info, TokenInterface>,
    mint: &InterfaceAccount<'info, Mint>,
    from: AccountInfo<'info>,
    to: AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token_interface::transfer_checked(
        CpiContext::new(tp.key(), TransferChecked { from, mint: mint.to_account_info(), to, authority }),
        amount,
        mint.decimals,
    )
}

/// 손실을 되돌리는 돈 `amount`를 채권의 손실 칸에 나눈다. 칸마다 아직 돌아오지 않은 몫(손실 − 이미 되돌린 몫)까지 채운다.
/// `junior_first`: 되사기 대금·업체 부채 상계(G-010·G-017)는 후순위 → 선순위(기획 추가 0절 "되사기 대금은 준비금 금고로
/// 받는다". 후순위가 먼저 손실을 졌으므로 후순위 장부로 먼저 돌아간다). 업체 유보금이 진 몫은 채우지 않는다.
/// 아니면 상각 뒤 회수(G-042): 손실의 역순인 선순위 → 후순위 → 업체 유보금. 반환값은 [선순위, 후순위, 유보금, 남는 몫]
fn restore_split(n: &Note, amount: u64, junior_first: bool) -> [u64; 4] {
    let reserve_back = n.recovered.saturating_sub(n.rec_senior).saturating_sub(n.rec_junior);
    let ls = n.loss_senior.saturating_sub(n.rec_senior);
    let lj = n.loss_junior.saturating_sub(n.rec_junior);
    let lr = n.loss_reserve.saturating_sub(reserve_back);
    let mut left = amount;
    let mut take = |cap: u64| {
        let t = left.min(cap);
        left -= t;
        t
    };
    let (s, j, r) = if junior_first {
        let j = take(lj);
        (take(ls), j, 0)
    } else {
        let s = take(ls);
        let j = take(lj);
        (s, j, take(lr))
    };
    [s, j, r, amount - s - j - r]
}

/// 되돌린 몫을 채권에 적는다(`recovered`는 세 칸의 합, 선순위·후순위 몫은 따로)
fn note_restored(n: &mut Note, s: u64, j: u64, r: u64) {
    n.rec_senior += s;
    n.rec_junior += j;
    n.recovered += s + j + r;
}

/// 되돌아온 돈을 장부에 적는다. 선순위 몫은 풀 현금, 후순위 몫은 공동 준비금, 유보금 몫은 그 업체의 유보금이다.
/// 후순위 지분이 하나도 없으면 후순위 몫도 풀 현금으로 둔다(주인 없는 공동 준비금을 만들지 않는다, 5회차 F4).
/// 돌려주는 값은 (풀 금고로 갈 돈, 준비금 금고로 갈 돈)
fn credit_restore(cfg: &mut Config, sr: &mut SupplierReserve, senior: u64, junior: u64, reserve: u64) -> Result<(u64, u64)> {
    let (to_vault, junior) = if cfg.junior_shares_total > 0 { (senior, junior) } else { (senior + junior, 0) };
    cfg.pool_cash = cfg.pool_cash.checked_add(to_vault).ok_or(HjError::MathOverflow)?;
    cfg.junior_cash = cfg.junior_cash.checked_add(junior).ok_or(HjError::MathOverflow)?;
    cfg.supplier_reserve_total = cfg.supplier_reserve_total.checked_add(reserve).ok_or(HjError::MathOverflow)?;
    sr.balance = sr.balance.checked_add(reserve).ok_or(HjError::MathOverflow)?;
    Ok((to_vault, junior + reserve))
}

/// 취소된 채권의 액면을 허가 건 배정액에서 뺀다. 붙은 채권이 다 취소돼 배정액이 0이 되면 금액합계를 비워
/// 같은 공급업체의 다음 줄이 고친 금액합계로 허가 건을 다시 연다(금액합계를 잘못 친 허가서를 바로잡는 길).
/// 공급업체는 남긴다. 비워도 다른 공급업체가 그 허가 건을 가져가지 못한다(허가 지문은 체인에 공개다, 6회차 G7).
/// 줄 수(`lines`)는 그대로라 취소된 줄 번호는 다시 쓸 수 없고, 배는 허가 지문에 들어 있으므로 그대로 둔다.
fn release_permit(pm: &mut Permit, face: u64) {
    pm.allocated = pm.allocated.saturating_sub(face);
    if pm.allocated == 0 {
        pm.total_face = 0;
    }
}

/// 손실을 3층으로 나눈다: 그 공급업체의 유보금 → 풀 공동 준비금(장부 `junior_cash`) → 선순위.
/// 반환값은 (유보금 몫, 공동 준비금 몫, 선순위 손실)이다. 앞의 둘은 준비금 금고에서 풀 금고로 옮긴다.
fn apply_loss(cfg: &mut Config, sr: &mut SupplierReserve, loss: u64) -> (u64, u64, u64) {
    let (from_supplier, from_pooled, senior) = logic::cover_loss_layers(loss, sr.balance, cfg.junior_cash);
    sr.balance -= from_supplier;
    cfg.supplier_reserve_total -= from_supplier;
    cfg.junior_cash -= from_pooled;
    cfg.senior_loss_total = cfg.senior_loss_total.saturating_add(senior);
    (from_supplier, from_pooled, senior)
}

/// 풀 현금 + 돌아오지 않은 선지급 원금(잠긴 수익을 빼기 전).
fn nav_gross(cfg: &Config) -> Result<u64> {
    Ok(cfg.pool_cash.checked_add(cfg.outstanding_principal).ok_or(HjError::MathOverflow)?)
}

/// G-024 지금 아직 잠긴 선순위 수익. 잠김은 `unlock_start`부터 `unlock_end`까지 고르게 풀린다
fn locked_income_at(cfg: &Config, now: i64) -> u64 {
    if cfg.locked_income == 0 || now >= cfg.unlock_end {
        return 0;
    }
    let span = (cfg.unlock_end - cfg.unlock_start).max(1) as u128;
    let left = (cfg.unlock_end - now.max(cfg.unlock_start)) as u128;
    (cfg.locked_income as u128 * left / span) as u64
}

/// 예치할 때 쓰는 순자산: 풀 현금 + 돌아오지 않은 선지급 원금 − 아직 잠긴 선순위 수익(G-024, 끄면 0).
/// 예치·인출·한도·멈춤 사유가 모두 이 값을 쓴다
fn nav_full(cfg: &Config) -> Result<u64> {
    let now = Clock::get()?.unix_timestamp;
    Ok(nav_gross(cfg)?.saturating_sub(locked_income_at(cfg, now)))
}

/// 인출할 때 쓰는 순자산: 연체 원금(`impaired_principal`)은 뺀다. 연체 원금은 만기+유예가 지난 선지급 채권(입금 반영 기간
/// 안이라도 누구나 `mark_overdue`로 넣는다)과 분쟁 중인 선지급 채권의 돌아오지 않은 원금이다. 그래서 만기가 지났거나
/// 분쟁이 열린 것을 본 사람이 먼저 빠져나가 손실을 남에게 넘기지 못한다(6회차 G1).
fn nav_for_exit(cfg: &Config) -> Result<u64> {
    Ok(nav_full(cfg)?.saturating_sub(cfg.impaired_principal))
}

/// 선지급 원금 중 아직 돌아오지 않은 금액. 연체 원금에 잡힌 채권은 상환이 들어올 때마다 연체 원금도 같은 만큼 줄므로,
/// 연체 원금에 잡혀 있는 동안 이 값은 그 채권이 연체 원금에 보태고 있는 금액과 같다.
fn unrecovered(n: &Note) -> u64 {
    n.advance - n.repaid.min(n.advance)
}

/// 선지급한 채권의 돌아오지 않은 원금을 연체 원금에 넣는다(이미 넣었으면 그대로). 빠지는 길은 상환(`repay_note`가
/// 원금만큼 줄이고 `close_out`이 남은 손실만큼 줄인다)과 만기+유예 전 분쟁 기각(`unimpair`) 둘뿐이고, 둘 다 한 번만 뺀다.
fn impair(cfg: &mut Config, n: &mut Note) -> u64 {
    if n.advance == 0 || n.impaired {
        return 0;
    }
    let u = unrecovered(n);
    n.impaired = true;
    cfg.impaired_principal = cfg.impaired_principal.saturating_add(u);
    u
}

/// 연체 원금에서 그 채권 몫을 뺀다(만기+유예 전에 분쟁이 기각됐을 때만 쓴다).
fn unimpair(cfg: &mut Config, n: &mut Note) {
    if n.impaired {
        cfg.impaired_principal = cfg.impaired_principal.saturating_sub(unrecovered(n));
        n.impaired = false;
    }
}

pub struct Closing {
    pub loss: u64,
    pub from_reserve: u64,
    pub senior_loss: u64,
    pub days_late: u32,
}

/// 채권을 닫는다. 그때까지 들어온 돈을 워터폴로 나누고, 모자란 원금은 3층으로 메우고, 선박 이력을 적는다.
/// 선지급한 채권이면 같은 이력을 채무자 그룹에도 적는다.
/// 닫는 길은 넷이다: 전액 상환, 감액 합의, 상각, 이의 인용(취소).
#[allow(clippy::too_many_arguments)]
fn close_out<'info>(
    cfg: &mut Account<'info, Config>,
    v: &mut Account<'info, Vessel>,
    n: &mut Account<'info, Note>,
    sr: &mut Account<'info, SupplierReserve>,
    g: &mut Account<'info, Group>,
    mint: &InterfaceAccount<'info, Mint>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    reserve_vault: &InterfaceAccount<'info, TokenAccount>,
    fee_vault: &InterfaceAccount<'info, TokenAccount>,
    supplier_token: &InterfaceAccount<'info, TokenAccount>,
    token_program: &Interface<'info, TokenInterface>,
    kind: u8,
    now: i64,
) -> Result<Closing> {
    let p = cfg.params;
    let bump = [cfg.bump];
    let seeds: &[&[u8]] = &[SEED_CONFIG, &bump];
    let decimals = mint.decimals;
    let (face, advance, repaid) = (n.face, n.advance, n.repaid);

    // 수수료는 선지급부터 닫힐 때까지 시작된 기간 수만큼 붙는다. 늦게 갚을수록 공급업체 몫에서 더 나간다.
    let periods = if advance > 0 { logic::fee_periods(now - n.advanced_ts, p.fee_period_secs) } else { 0 };
    let fee_total_bps = n.fee_bps.saturating_mul(periods as u16);
    // 나누는 돈은 실제로 금고에 들어온 돈(`repaid`)이다. 전액 입금으로 닫는데 액면보다 적게 들어왔으면 은행 수수료 허용폭 안의
    // 부족분이다(`repay_note`가 확인한다). 그 부족분은 업체 몫에서만 빠져야 하므로, 액면이 다 들어왔을 때의 업체 몫으로
    // 메울 수 있는지 본다. 못 메우면(늦어서 수수료 기간이 많이 붙은 경우) 수수료·준비금이 줄어드니 감액 종결로 간다.
    if kind == CLOSE_FULL && repaid < face {
        let full = logic::waterfall(face, advance, face, fee_total_bps, p.protocol_fee_share_bps, p.reserve_bps);
        require!(full.to_supplier >= face - repaid, HjError::BankChargeExceeded);
    }
    let s = logic::waterfall(face, advance, repaid, fee_total_bps, p.protocol_fee_share_bps, p.reserve_bps);
    let mut hold = logic::supplier_hold(s.to_supplier, face, p.supplier_hold_bps);
    // G-022 유보금 상한: 이 채권이 닫힌 뒤의 열린 액면에 대한 비율까지만 쌓고, 넘는 몫은 같은 거래에서 업체에 보낸다
    let cap_bps = cfg.ext.supplier_hold_cap_bps;
    if cap_bps > 0 {
        let cap = logic::vessel_cap(sr.open_face.saturating_sub(face), cap_bps);
        hold = hold.min(cap.saturating_sub(sr.balance));
    }
    // 준비금 적립은 후순위 지분이 있을 때만 공동 준비금(`junior_cash`)이 된다. 후순위 지분이 하나도 없으면 적립을 수수료 금고로
    // 보낸다(운영 몫). 주인 없는 적립을 다음 후순위 예치자가 1단위로 다 가져가지 못하게 한다(5회차 F4).
    // 이때 손실은 공급업체 유보금 다음 바로 선순위가 진다
    let (to_fee, to_pooled) = if cfg.junior_shares_total > 0 {
        (s.protocol_fee, s.reserve)
    } else {
        (s.protocol_fee.checked_add(s.reserve).ok_or(HjError::MathOverflow)?, 0)
    };

    let outs = [
        (to_fee, fee_vault.to_account_info()),
        (to_pooled + hold, reserve_vault.to_account_info()),
        (s.to_supplier - hold, supplier_token.to_account_info()),
    ];
    for (amt, to) in outs {
        if amt > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    token_program.key(),
                    TransferChecked {
                        from: vault.to_account_info(),
                        mint: mint.to_account_info(),
                        to,
                        authority: cfg.to_account_info(),
                    },
                    &[seeds],
                ),
                amt,
                decimals,
            )?;
        }
    }

    // 원금까지 모자라면 손실을 3층으로 나눈다. 공동 준비금은 금고 잔액이 아니라 장부(`junior_cash`)로 센다.
    let (loss_reserve, loss_junior, senior_loss) = if s.loss > 0 { apply_loss(cfg, sr, s.loss) } else { (0, 0, 0) };
    let from_reserve = loss_reserve + loss_junior;
    // G-043 손실 내역을 채권에 남긴다(되사기 대금·상각 뒤 회수가 이 칸까지 되돌린다)
    n.loss_reserve = loss_reserve;
    n.loss_junior = loss_junior;
    n.loss_senior = senior_loss;
    if from_reserve > 0 {
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                token_program.key(),
                TransferChecked {
                    from: reserve_vault.to_account_info(),
                    mint: mint.to_account_info(),
                    to: vault.to_account_info(),
                    authority: cfg.to_account_info(),
                },
                &[seeds],
            ),
            from_reserve,
            decimals,
        )?;
    }

    // G-024 수익 적립: 선순위 수익을 남은 잠김과 합쳐 적립 기간에 걸쳐 다시 편다(풀 현금에는 지금 들어간다)
    let lock_secs = cfg.ext.income_unlock_secs;
    if lock_secs > 0 && s.senior_yield > 0 {
        let at = Clock::get()?.unix_timestamp;
        let locked = locked_income_at(cfg, at).checked_add(s.senior_yield).ok_or(HjError::MathOverflow)?;
        cfg.locked_income = locked;
        cfg.unlock_start = at;
        cfg.unlock_end = at + lock_secs as i64;
        emit!(IncomeLocked { added: s.senior_yield, locked, until: cfg.unlock_end });
    }
    // 원금 회수분은 들어올 때마다 이미 풀 현금에 더했다. 여기서는 선순위 수익과 준비금이 메운 돈만 더한다.
    cfg.pool_cash = cfg
        .pool_cash
        .checked_add(s.senior_yield)
        .and_then(|x| x.checked_add(from_reserve))
        .ok_or(HjError::MathOverflow)?;
    cfg.outstanding_principal = cfg.outstanding_principal.saturating_sub(s.loss);
    v.outstanding = v.outstanding.saturating_sub(s.loss);
    sr.outstanding = sr.outstanding.saturating_sub(s.loss);
    g.outstanding = g.outstanding.saturating_sub(s.loss);
    group_shrunk(cfg, g, s.loss);
    // 입금일 소급: 연체 원금에 잡힌(연체로 표시됐거나 입금 반영 기간 안에 연체 원금만 반영된) 채권이 만기+유예 안의
    // 은행 입금일로 전액 입금·감액 종결되면 정상으로 센다. 그런 채권 수를 채권마다 한 번 센다(입금을 나눠 넣어도 한 번)
    if (kind == CLOSE_FULL || kind == CLOSE_SHORT) && n.impaired && now <= n.due_ts + p.grace_secs as i64 {
        cfg.backdated_repayments = cfg.backdated_repayments.saturating_add(1);
    }
    if n.impaired {
        cfg.impaired_principal = cfg.impaired_principal.saturating_sub(s.loss);
        n.impaired = false;
    }
    if hold > 0 {
        cfg.supplier_reserve_total = cfg.supplier_reserve_total.saturating_add(hold);
        sr.balance = sr.balance.saturating_add(hold);
    }
    // 상환 때 떼는 준비금 적립은 공동 준비금(후순위의 몫)이 된다(후순위 지분이 없으면 위에서 수수료 금고로 보냈다)
    cfg.junior_cash = cfg.junior_cash.checked_add(to_pooled).ok_or(HjError::MathOverflow)?;
    close_note(sr, face);

    let was_overdue = n.status == ST_OVERDUE;
    let grace = p.grace_secs as i64;
    let days_late = match kind {
        CLOSE_FULL => record_settlement(v, g, was_overdue, debtor_unconfirmed(n), now, n.due_ts, grace, false),
        CLOSE_SHORT => record_settlement(v, g, was_overdue, debtor_unconfirmed(n), now, n.due_ts, grace, true),
        CLOSE_WRITEOFF => {
            if was_overdue {
                vessel_overdue(v, debtor_unconfirmed(n), false);
            }
            v.defaults = v.defaults.saturating_add(1);
            refresh_score(v);
            if advance > 0 {
                if was_overdue {
                    g.overdue_open = g.overdue_open.saturating_sub(1);
                }
                g.defaults = g.defaults.saturating_add(1);
                refresh_group(g);
            }
            0
        }
        _ => {
            refresh_score(v);
            0
        }
    };
    // G-021 통계: 칸은 체인 시각으로 고르고, 회수 일수는 이 닫힘의 입금일(`now`)로 센다
    if advance > 0 {
        let at = Clock::get()?.unix_timestamp;
        let days = ((now - n.advanced_ts).max(0) / 86_400) as u64;
        let ms = month_stat(cfg, at);
        if kind == CLOSE_FULL || kind == CLOSE_SHORT {
            ms.closed = ms.closed.saturating_add(1);
            ms.collect_days = ms.collect_days.saturating_add(days);
        }
        if kind == CLOSE_SHORT || kind == CLOSE_CANCEL {
            ms.short_loss = ms.short_loss.saturating_add(s.loss);
        }
    }
    n.fee_periods = periods;
    n.settled_ts = now;
    n.status = match kind {
        CLOSE_FULL | CLOSE_SHORT => ST_REPAID,
        CLOSE_WRITEOFF => ST_DEFAULTED,
        _ => ST_CANCELLED,
    };
    Ok(Closing { loss: s.loss, from_reserve, senior_loss, days_late })
}

/// 상환이 들어왔을 때 선박과 채무자 그룹의 이력을 갱신하고 지연 일수를 돌려준다.
/// 금고를 거친 상환(선지급한 채권)에서만 불린다.
#[allow(clippy::too_many_arguments)]
fn record_settlement(v: &mut Vessel, g: &mut Group, was_overdue: bool, unconfirmed: bool, now: i64, due: i64, grace: i64, short: bool) -> u32 {
    if was_overdue {
        vessel_overdue(v, unconfirmed, false);
        g.overdue_open = g.overdue_open.saturating_sub(1);
    }
    // 유예를 넘겼으면 지연이다. 지연 일수는 올림 없이 세되 최소 1일로 적는다.
    let is_late = now > due + grace;
    let days_late = if is_late { (((now - due) / DAY) as u32).max(1) } else { 0 };
    if is_late {
        v.late = v.late.saturating_add(1);
        v.total_days_late = v.total_days_late.saturating_add(days_late);
        g.late = g.late.saturating_add(1);
    } else {
        v.on_time = v.on_time.saturating_add(1);
        g.on_time = g.on_time.saturating_add(1);
    }
    if short {
        v.short_paid = v.short_paid.saturating_add(1);
        g.short_paid = g.short_paid.saturating_add(1);
    }
    refresh_score(v);
    refresh_group(g);
    days_late
}

/// 입금 확인 서명 한 표(`attest_paid`, `attest_paid_on`). `paid_at`은 제때·지연을 가르는 시각이다(옛 경로는 업체 신고 시각,
/// 새 경로는 은행 입금일).
/// - 제때 받은 건: 정족수가 모이는 순간 그 공급업체–채무자 쌍의 '입금으로 닫힌 거래'가 한 번 늘어난다(첫 거래 규칙).
/// - 연체로 표시된 뒤 신고한 건: 첫 거래로는 세지 않고, 정족수가 모인 뒤 배 계정(쓰기 가능)을 끝에 붙이면 배의 미결 연체에서 뺀다.
fn paid_vote<'r>(a: &mut AttestPaid<'_>, rest: &'r [AccountInfo<'r>], paid_at: i64) -> Result<()> {
    let cfg = &a.config;
    let bit = doc_attestor_bit(cfg, &a.attestor.key())?;
    let n = &mut a.note;
    // 관문 2: 돈 낼 회사(발주 회사)를 서류 대조로 확인한 송장만 첫 거래로 센다. 배의 관리회사 그룹으로 떨어진 신고가
    // 그 관리회사와의 첫 거래 규칙을 열지 못하게, 쌍의 채무자가 확인된 발주 회사와 같아야 한다
    let gate2 = cfg.params.require_confirmed_debtor;
    require!(!gate2 || (n.debtor_confirmed && n.debtor_key != [0u8; 32]), HjError::DebtorNotConfirmed);
    require!(n.advance == 0 && n.status == ST_REPAID, HjError::BadStatus);
    require!(!gate2 || n.group_key == n.debtor_key, HjError::DebtorNotConfirmed);
    // 액면 전액을 받았다고 신고한 건만 첫 거래로 센다(1단위만 받았다는 신고로 첫 거래 규칙을 열지 못한다).
    // 중계·수취 은행 수수료로 빠진 부족분은 허용폭(설정값과 액면의 0.5% 중 작은 쪽)까지 전액으로 본다
    require!(
        n.repaid.saturating_add(logic::bank_charge_allow(n.face, cfg.params.bank_charge_max)) >= n.face,
        HjError::BadStatus
    );
    // 늦게 받은 건은 첫 거래 규칙에서 세지 않는다. 연체로 표시된 뒤 신고한 건은 미결 연체를 풀 때만 서명한다
    let on_time = paid_at <= n.due_ts + cfg.params.grace_secs as i64;
    require!(on_time || n.prev_status == ST_OVERDUE, HjError::BadStatus);
    let before = enough(n.paid_votes, cfg);
    n.paid_votes |= bit;
    let after = enough(n.paid_votes, cfg);
    if on_time && !before && after {
        let pr = &mut a.pair;
        pr.closed_paid = pr.closed_paid.saturating_add(1);
    }
    if after && n.prev_status == ST_OVERDUE {
        if let Some(info) = rest.first() {
            require!(info.is_writable, HjError::AccountMismatch);
            let mut v: Account<Vessel> = Account::try_from(info)?;
            require!(v.vkey == n.vessel_key, HjError::AccountMismatch);
            vessel_overdue(&mut v, debtor_unconfirmed(n), false);
            refresh_score(&mut v);
            v.exit(&crate::ID)?;
            n.prev_status = ST_REPAID;
        }
    }
    Ok(())
}

#[program]
pub mod hangjeok {
    use super::*;

    // ───────────────────────── 설정 ─────────────────────────

    /// 설정 계정을 만든다. 이 프로그램의 업그레이드 권한을 쥔 키만 부른다(G-015, `NotUpgradeAuthority`). 그래서 배포한 뒤
    /// 남이 먼저 초기화해 관리자 자리를 차지하지 못한다(설정 계정 선점). 업그레이드 로더로 배포하지 않았거나(프로그램 데이터
    /// 계정이 없다) 권한을 이미 고정했으면 초기화할 수 없다. 권한 고정(`scripts/finalize_upgrade.sh`)은 초기화 뒤에 한다.
    pub fn initialize(
        ctx: Context<Initialize>,
        attestors: [Pubkey; 3],
        threshold: u8,
        port_code: [u8; 5],
        params: Params,
    ) -> Result<()> {
        require!(
            upgrade_authority(&ctx.accounts.program_data.try_borrow_data()?) == Some(ctx.accounts.admin.key()),
            HjError::NotUpgradeAuthority
        );
        require!((1..=3).contains(&threshold), HjError::BadParams);
        require!(
            attestors[0] != attestors[1] && attestors[1] != attestors[2] && attestors[0] != attestors[2],
            HjError::BadParams
        );
        require!(
            params.min_tenor_secs > 0
                && params.min_tenor_secs <= params.max_tenor_secs
                && params.writeoff_secs as u64 > params.grace_secs as u64 + params.posting_lag_secs as u64
                && params.protocol_fee_share_bps <= 10_000
                && params.reserve_bps <= 2_000
                && params.vessel_cap_bps > 0
                && params.vessel_cap_bps <= 10_000
                && params.doc_only_haircut_bps <= 5_000
                && params.flag_haircut_bps <= 5_000
                && params.owner_haircut_bps <= 5_000
                && params.supplier_hold_bps <= 2_000
                && params.supplier_cap_bps > 0
                && params.supplier_cap_bps <= 10_000
                && params.min_calls_for_advance <= 4
                && params.recurrence_window_secs > 0
                && params.fee_period_secs > 0
                && params.group_cap_bps > 0
                && params.group_cap_bps <= 10_000
                && params.junior_min_bps <= 10_000
                && params.unknown_debtor_haircut_bps <= 5_000
                && params.port_attestor_mask != 0
                && params.port_attestor_mask < 8
                && params.fee_tier_bps.iter().all(|&f| f <= 2_000),
            HjError::BadParams
        );
        // 달러 토큰 민트의 Token-2022 확장을 본다(5회차 F12). 이체 수수료가 붙으면 장부(`pool_cash`)가 금고 잔액보다 커지고,
        // 이체 훅은 상환·인출을 남의 프로그램에 맡기고, 영구 위임은 발행자가 금고를 옮기게 하고, 기본 계좌 상태(동결)는
        // 새 계좌를 막고, 멈춤(Pausable)은 발행자가 모든 이체를 세운다. 다섯 중 하나라도 있는 민트는 받지 않는다.
        // 동결 권한은 받는다. 규제받는 토큰은 대개 발행자 동결 권한이 있고, 발행자가 금고를 동결할 위험은 운영 전제로 둔다(6회차 G5 뒤 결정).
        // 확장이 없는 옛 토큰 프로그램 민트는 그대로 받는다
        {
            let info = ctx.accounts.mint.to_account_info();
            let data = info.try_borrow_data()?;
            let st = StateWithExtensions::<SplMint>::unpack(&data)?;
            let banned = [
                ExtensionType::TransferFeeConfig,
                ExtensionType::TransferHook,
                ExtensionType::PermanentDelegate,
                ExtensionType::DefaultAccountState,
                ExtensionType::Pausable,
            ];
            require!(
                !st.get_extension_types()?.iter().any(|t| banned.contains(t)),
                HjError::MintExtensionNotAllowed
            );
            // 동결 권한은 받는다. 규제받는 달러·원화 토큰은 대개 발행자 동결 권한이 있고, 그 위험은 운영 전제로 둔다(문서 10절).
        }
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

    /// 7회차 추가 설정(보충 기획 3.0절)을 정한다. 관리자 서명, 풀을 만들기(`init_pool`) 전에 한 번만. 부르지 않으면 모든 칸이 0이고
    /// 0은 이 설정이 생기기 전 동작이다. 정한 뒤 바꾸는 명령은 없다(설정값 바꾸기는 관리자도 못 한다).
    /// `set`과 `retired_attestors`는 프로그램이 적는 칸이라 받은 값을 쓰지 않는다(물러난 키 목록은 0이어야 한다).
    pub fn init_config_ext(ctx: Context<AdminOnly>, ext: ConfigExt) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!(!c.ext.set && c.vault == Pubkey::default(), HjError::ExtAlreadySet);
        // 자리 고정은 정족수를 채울 수 있는 자리 수 이상이어야 한다(아니면 서류 대조가 영영 확정되지 않는다)
        require!(
            ext.doc_attestor_mask < 8
                && (ext.doc_attestor_mask == 0 || ext.doc_attestor_mask.count_ones() >= c.threshold as u32),
            HjError::BadParams
        );
        require!(ext.retired_attestors.iter().all(|k| *k == Pubkey::default()), HjError::BadParams);
        // ④·⑦ 정족수 요구는 질문별 서명이 있어야 채울 수 있고, 매입 승인을 요구하면 유효 기간 상한이 있어야 한다
        require!(!(ext.require_q4 || ext.require_q7) || ext.per_question, HjError::BadParams);
        require!(!ext.require_approval || ext.approval_max_secs > 0, HjError::BadParams);
        require!(ext.supplier_hold_cap_bps <= 10_000, HjError::BadParams);
        // 7회차 P4: 비율 칸은 100% 이하
        require!(
            [ext.large_cap_bps, ext.large_total_bps, ext.top5_bps, ext.stop_overdue_bps, ext.stop_dilution_bps]
                .iter()
                .all(|b| *b <= 10_000),
            HjError::BadParams
        );
        let retired = c.ext.retired_attestors;
        c.ext = ConfigExt { set: true, retired_attestors: retired, ..ext };
        Ok(())
    }

    /// 금고 3개(선지급 재원, 준비금, 운영 수수료)와 선순위 지분 토큰을 만든다.
    pub fn init_pool(ctx: Context<InitPool>) -> Result<()> {
        require!(ctx.accounts.config.vault == Pubkey::default(), HjError::BadStatus);

        // 선순위 지분 토큰: Token-2022, 새 계좌는 기본 동결.
        // 관리자가 승인(동결 해제)한 투자자 계좌만 지분을 받을 수 있다.
        // 영구 위임(설정 PDA): 순자산이 0이 된 뒤 주인이 태우지 않는 지분을 `write_down_worthless`가 0원에 정리한다
        // (6회차 G4). 프로그램 안에서 이 위임을 쓰는 길은 그것 하나다.
        let space = find_mint_account_size(Some(&vec![ExtensionType::DefaultAccountState, ExtensionType::PermanentDelegate]))?;
        let lamports = Rent::get()?.minimum_balance(space);
        let share_seeds: &[&[u8]] = &[SEED_SHARE, &[ctx.bumps.share_mint]];
        let sys = ctx.accounts.system_program.key();
        let share_info = ctx.accounts.share_mint.to_account_info();
        let have = share_info.lamports();
        if have == 0 {
            anchor_lang::system_program::create_account(
                CpiContext::new_with_signer(
                    sys,
                    anchor_lang::system_program::CreateAccount {
                        from: ctx.accounts.admin.to_account_info(),
                        to: share_info.clone(),
                    },
                    &[share_seeds],
                ),
                lamports,
                space as u64,
                &ctx.accounts.share_token_program.key(),
            )?;
        } else {
            // 지분 민트 주소는 배포 전에도 계산할 수 있다. 누가 그 주소에 lamport를 미리 보내 두면 계정 만들기가
            // "이미 쓰는 주소"로 실패하므로, 모자란 임대료만 채우고 공간을 잡은 뒤 소유자를 Token-2022로 넘긴다
            // (주소의 서명은 이 프로그램만 할 수 있어 남이 공간이나 소유자를 미리 정해 둘 수는 없다).
            if have < lamports {
                anchor_lang::system_program::transfer(
                    CpiContext::new(
                        sys,
                        anchor_lang::system_program::Transfer {
                            from: ctx.accounts.admin.to_account_info(),
                            to: share_info.clone(),
                        },
                    ),
                    lamports - have,
                )?;
            }
            anchor_lang::system_program::allocate(
                CpiContext::new_with_signer(
                    sys,
                    anchor_lang::system_program::Allocate { account_to_allocate: share_info.clone() },
                    &[share_seeds],
                ),
                space as u64,
            )?;
            anchor_lang::system_program::assign(
                CpiContext::new_with_signer(
                    sys,
                    anchor_lang::system_program::Assign { account_to_assign: share_info.clone() },
                    &[share_seeds],
                ),
                &ctx.accounts.share_token_program.key(),
            )?;
        }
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
        permanent_delegate_initialize(
            CpiContext::new(
                ctx.accounts.share_token_program.key(),
                PermanentDelegateInitialize {
                    token_program_id: ctx.accounts.share_token_program.to_account_info(),
                    mint: ctx.accounts.share_mint.to_account_info(),
                },
            ),
            &config_key,
        )?;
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
        require!(role == ROLE_SUPPLIER || role == ROLE_INVESTOR || role == ROLE_JUNIOR, HjError::WrongRole);
        let m = &mut ctx.accounts.member;
        m.wallet = wallet;
        m.role = role;
        m.active = true;
        m.id_hash = id_hash;
        m.bump = ctx.bumps.member;
        Ok(())
    }

    /// 회원을 켜거나 끈다. 투자자를 끌 때는 그 지분 계좌를 함께 넘겨 다시 동결한다. 승인(동결 해제)이 그대로면 비활성
    /// 투자자가 다른 투자자에게서 지분을 받고 인출할 수 있다(5회차 F8). 동결된 지분은 옮기지도 소각하지도 못하므로 인출도
    /// 막힌다. 다시 켤 때 동결은 풀지 않는다(승인 `set_investor_approved`를 따로 한다).
    /// 한 투자자에게 지분 계좌를 둘 이상 승인했다면 나머지 계좌는 승인 취소로 따로 동결해야 한다.
    pub fn set_member_active(ctx: Context<SetMemberActive>, active: bool) -> Result<()> {
        let a = ctx.accounts;
        a.member.active = active;
        if !active && a.member.role == ROLE_INVESTOR {
            let share = a.investor_share.as_ref().ok_or(HjError::AccountMismatch)?;
            let share_mint = a.share_mint.as_ref().ok_or(HjError::AccountMismatch)?;
            let program = a.share_token_program.as_ref().ok_or(HjError::AccountMismatch)?;
            require_keys_eq!(share_mint.key(), a.config.share_mint, HjError::AccountMismatch);
            require_keys_eq!(share.mint, a.config.share_mint, HjError::AccountMismatch);
            require_keys_eq!(share.owner, a.member.wallet, HjError::AccountMismatch);
            if !share.is_frozen() {
                let seeds: &[&[u8]] = &[SEED_CONFIG, &[a.config.bump]];
                token_interface::freeze_account(CpiContext::new_with_signer(
                    program.key(),
                    FreezeAccount {
                        account: share.to_account_info(),
                        mint: share_mint.to_account_info(),
                        authority: a.config.to_account_info(),
                    },
                    &[seeds],
                ))?;
            }
        }
        Ok(())
    }

    /// 투자자의 지분 계좌를 승인(동결 해제)하거나 다시 동결한다.
    pub fn set_investor_approved(ctx: Context<SetInvestorApproved>, approved: bool) -> Result<()> {
        let m = &ctx.accounts.member;
        require!(m.role == ROLE_INVESTOR, HjError::WrongRole);
        let seeds: &[&[u8]] = &[SEED_CONFIG, &[ctx.accounts.config.bump]];
        if approved {
            require!(m.active, HjError::MemberInactive);
            // 승인한 계좌의 소유자를 나중에 바꿔 승인 목록을 우회하지 못하게, 소유자 고정 확장이 있는 계좌만 승인한다.
            {
                let info = ctx.accounts.investor_share.to_account_info();
                let data = info.try_borrow_data()?;
                let st = StateWithExtensions::<SplAccount>::unpack(&data)?;
                require!(
                    st.get_extension_types()?.contains(&ExtensionType::ImmutableOwner),
                    HjError::OwnerNotImmutable
                );
            }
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

    /// 멈춤. 새 등록·선지급·예치만 막는다. 상환·인출·연체 표시·상각은 멈춘 동안에도 된다.
    pub fn set_paused(ctx: Context<AdminOnly>, paused: bool) -> Result<()> {
        ctx.accounts.config.paused = paused;
        Ok(())
    }

    /// 검증자 한 자리를 바꾼다(키 분실·탈퇴). 이미 모인 표는 자리 기준이라 그대로 남는다.
    /// 물러난 옛 키는 물러난 키 목록(최근 6개)에 들어가고, 그 목록의 키는 어느 자리에도 다시 올리지 못한다(G-049).
    /// 같은 키를 다른 자리로 옮기면 옛 자리의 서명 비트가 남아 한 키가 두 표가 되므로 막는다.
    pub fn set_attestor(ctx: Context<AdminOnly>, index: u8, attestor: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!((index as usize) < c.attestors.len(), HjError::BadParams);
        require!(!c.attestors.contains(&attestor), HjError::BadParams);
        require!(
            attestor == Pubkey::default() || !c.ext.retired_attestors.contains(&attestor),
            HjError::AttestorRetired
        );
        let old = c.attestors[index as usize];
        if old != Pubkey::default() {
            c.ext.retired_attestors.rotate_left(1);
            c.ext.retired_attestors[5] = old;
        }
        c.attestors[index as usize] = attestor;
        Ok(())
    }

    /// 관리자 교체 1단계: 다음 관리자를 지명한다.
    pub fn propose_admin(ctx: Context<AdminOnly>, new_admin: Pubkey) -> Result<()> {
        ctx.accounts.config.pending_admin = new_admin;
        Ok(())
    }

    /// 관리자 교체 2단계: 지명받은 키가 직접 서명해야 넘어간다(잘못된 주소로 넘기는 사고를 막는다).
    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!(
            c.pending_admin != Pubkey::default() && c.pending_admin == ctx.accounts.new_admin.key(),
            HjError::Unauthorized
        );
        c.admin = c.pending_admin;
        c.pending_admin = Pubkey::default();
        Ok(())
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
        group_key: [u8; 32],
    ) -> Result<()> {
        require!(flag_tier <= FLAG_UNFAVORED, HjError::BadFlagTier);
        let cfg = &ctx.accounts.config;
        let bit = attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let now = Clock::get()?.unix_timestamp;
        let v = &mut ctx.accounts.vessel;
        require!(as_of <= now && as_of >= v.screened_as_of, HjError::ScreeningStale);
        // 정족수로 확정된 심사는 같은 기준일의 다른 값으로 덮어쓸 수 없다. 새 심사는 기준일이 더 뒤여야 한다.
        let same = v.sanction_listed == listed
            && v.list_hash == list_hash
            && v.screened_as_of == as_of
            && v.flag_tier == flag_tier
            && v.group_key == group_key;
        let confirmed = enough(v.screen_votes, cfg);
        require!(!confirmed || same || as_of > v.screened_as_of, HjError::ScreeningStale);
        let votes = if confirmed && !same {
            // 확정된 심사는 새 심사가 정족수에 닿을 때까지 그대로 쓴다. 키 하나가 더 늦은 기준일로
            // "명단에 있음"을 넣어 배를 멈추거나, 선적국 등급·그룹을 바꾸지 못한다. 새 심사는 따로 모은다.
            let pending_same = v.pending_votes != 0
                && v.pending_listed == listed
                && v.pending_list_hash == list_hash
                && v.pending_as_of == as_of
                && v.pending_flag_tier == flag_tier
                && v.pending_group_key == group_key;
            if pending_same {
                v.pending_votes |= bit;
            } else {
                v.pending_listed = listed;
                v.pending_list_hash = list_hash;
                v.pending_as_of = as_of;
                v.pending_flag_tier = flag_tier;
                v.pending_group_key = group_key;
                v.pending_votes = bit;
            }
            let pv = v.pending_votes;
            if enough(pv, cfg) {
                v.sanction_listed = listed;
                v.list_hash = list_hash;
                v.screened_as_of = as_of;
                v.flag_tier = flag_tier;
                v.group_key = group_key;
                v.screen_votes = pv;
                v.pending_votes = 0;
            }
            pv
        } else {
            // 아직 확정되지 않은 심사(또는 확정된 심사와 같은 값)는 표를 더한다. 값이 다르면 새로 센다.
            if v.screen_votes == 0 || !same {
                v.sanction_listed = listed;
                v.list_hash = list_hash;
                v.screened_as_of = as_of;
                v.flag_tier = flag_tier;
                v.group_key = group_key;
                v.screen_votes = bit;
            } else {
                v.screen_votes |= bit;
            }
            v.screen_votes
        };
        // 정족수가 같은 그룹에 서명하면 그 그룹이 확정된다. 바뀌었으면 바뀐 시각을 남긴다(이력을 그 시각으로 나눠 본다).
        if enough(v.screen_votes, cfg) && v.confirmed_group != v.group_key {
            v.confirmed_group = v.group_key;
            v.group_since = as_of;
        }
        emit!(ScreeningAttested { vessel_key: v.vkey, listed, as_of, votes });
        Ok(())
    }

    /// 입항 사실. 연체가 남은 배의 입항이 확정되는 순간 경보 이벤트가 나간다.
    pub fn attest_port_call(ctx: Context<AttestPortCall>, vessel_key: [u8; 32], arrival: i64) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let bit = attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let now = Clock::get()?.unix_timestamp;
        require!(arrival > 0 && arrival <= now, HjError::BadDeliveryTime);
        let pc = &mut ctx.accounts.port_call;
        let before = port_confirmed(pc.arrival_votes, cfg);
        pc.vkey = vessel_key;
        pc.arrival = arrival;
        pc.bump = ctx.bumps.port_call;
        pc.arrival_votes |= bit;
        emit!(PortCallAttested { vessel_key, arrival, votes: pc.arrival_votes });
        let v = &mut ctx.accounts.vessel;
        if !before && port_confirmed(pc.arrival_votes, cfg) {
            // 입항이 확정되는 순간: 기항 횟수를 올리고, 그때 배에 남아 있던 연체를 기록에 남긴다.
            // 같은 정박을 시각만 바꿔 여러 번 세지 못하게, 직전 확정 기항과 일정 간격 이상 떨어져야 한다.
            let newest = v.recent_arrivals[3];
            require!(
                newest == 0 || arrival >= newest + cfg.params.min_call_gap_secs as i64,
                HjError::BadArrivalOrder
            );
            v.recent_arrivals.rotate_left(1);
            v.recent_arrivals[3] = arrival;
            v.calls_confirmed = v.calls_confirmed.saturating_add(1);
            pc.overdue_at_arrival = v.overdue_open;
            pc.outstanding_at_arrival = v.outstanding;
            pc.overdue_unconfirmed_at_arrival = v.overdue_open_unconfirmed;
            if v.overdue_open > 0 {
                emit!(ArrivalAlert {
                    vessel_key,
                    arrival,
                    overdue_open: v.overdue_open,
                    outstanding: v.outstanding,
                    overdue_unconfirmed: v.overdue_open_unconfirmed,
                });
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
        // 정족수로 확정된 출항은 다른 시각을 넣어 되돌릴 수 없다(한 곳이 "아직 정박 중"으로 만들지 못한다).
        require!(
            !(pc.departure != 0 && port_confirmed(pc.departure_votes, cfg)) || pc.departure == departure,
            HjError::BadDeparture
        );
        if pc.departure != departure {
            pc.departure = departure;
            pc.departure_votes = bit;
        } else {
            pc.departure_votes |= bit;
        }
        emit!(DepartureAttested { vessel_key: pc.vkey, arrival: pc.arrival, departure, votes: pc.departure_votes });
        Ok(())
    }

    /// 정박 중인 배의 선장 서명 키를 등록한다. 검증자 정족수가 같은 키에 서명해야 유효하다
    /// (검증자 한 곳이 공급업체와 짜고 가짜 선장 키를 넣을 수 없다).
    pub fn enroll_master_key(ctx: Context<AttestDeparture>, master_key: Pubkey) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let bit = attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let pc = &mut ctx.accounts.port_call;
        require!(port_confirmed(pc.arrival_votes, cfg), HjError::PortCallUnattested);
        require!(!(pc.departure != 0 && port_confirmed(pc.departure_votes, cfg)), HjError::VesselDeparted);
        require!(master_key != Pubkey::default(), HjError::BadMasterKey);
        if enough(pc.master_votes, cfg) && pc.master_key != master_key {
            // 확정된 선장 키는 다른 키가 정족수에 닿을 때까지 그대로 쓴다(한 곳이 키를 지우거나 바꾸지 못한다).
            if pc.pending_master != master_key {
                pc.pending_master = master_key;
                pc.pending_master_votes = bit;
            } else {
                pc.pending_master_votes |= bit;
            }
            if enough(pc.pending_master_votes, cfg) {
                pc.master_key = master_key;
                pc.master_votes = pc.pending_master_votes;
                pc.pending_master = Pubkey::default();
                pc.pending_master_votes = 0;
            }
        } else if pc.master_key != master_key {
            pc.master_key = master_key;
            pc.master_votes = bit;
        } else {
            pc.master_votes |= bit;
        }
        Ok(())
    }

    // ───────────────────────── 채권 ─────────────────────────

    pub fn register_note(
        ctx: Context<RegisterNote>,
        fingerprint: [u8; 32],
        permit_key: [u8; 32],
        line: u16,
        permit_total: u64,
        face: u64,
        delivery_ts: i64,
        due_ts: i64,
        doc_hash: [u8; 32],
        owner_ordered: bool,
        debtor_key: [u8; 32],
    ) -> Result<()> {
        let cfg = &mut ctx.accounts.config;
        let p = cfg.params;
        let now = Clock::get()?.unix_timestamp;
        require!(!cfg.paused, HjError::Paused);
        let m = &ctx.accounts.member;
        require!(m.active, HjError::MemberInactive);
        require!(m.role == ROLE_SUPPLIER, HjError::WrongRole);
        require!(face > 0, HjError::ZeroAmount);
        // G-013: 발주 회사 지문 키를 매입 금융회사만 쥐는 설정에서는 업체가 지문을 적지 않는다(검증 키가 `set_debtor_key`로 넣는다)
        require!(!cfg.ext.debtor_key_by_financier || debtor_key == [0u8; 32], HjError::DebtorKeyBySupplier);
        // 채권 지문은 허가 지문과 줄 번호에서 나온 값이어야 한다. 그래야 같은 허가 건의 같은 줄이 다른 지문으로 다시 올라오지 못한다.
        require!(fingerprint == note_fingerprint(&permit_key, line), HjError::BadFingerprint);

        let v = &mut ctx.accounts.vessel;
        require_screened(v, cfg, now)?;

        let pc = &ctx.accounts.port_call;
        require!(pc.vkey == v.vkey, HjError::AccountMismatch);
        require!(port_confirmed(pc.arrival_votes, cfg), HjError::PortCallUnattested);
        let departed = pc.departure != 0 && port_confirmed(pc.departure_votes, cfg);
        let window_end = if departed { pc.departure } else { pc.arrival + p.max_stay_secs as i64 };
        require!(delivery_ts >= pc.arrival && delivery_ts <= window_end, HjError::OutsidePortCall);
        require!(
            delivery_ts <= now && now - delivery_ts <= p.register_window_secs as i64,
            HjError::BadDeliveryTime
        );
        let tenor = due_ts - delivery_ts;
        require!(tenor >= p.min_tenor_secs as i64 && tenor <= p.max_tenor_secs as i64, HjError::BadTenor);

        // 허가 한 건에 인보이스가 여럿 붙을 수 있다. 첫 채권이 허가 건을 열고, 뒤의 채권은 같은 공급업체·같은 배·같은 금액합계여야 한다.
        // 붙은 채권의 액면 합은 허가서 금액합계를 넘지 못한다(허가서 한 장을 여러 인보이스의 증빙으로 부풀려 쓰지 못한다).
        let pm = &mut ctx.accounts.permit;
        if pm.lines == 0 || pm.supplier == Pubkey::default() {
            // 새 허가 건이다(공급업체가 빈 것은 옛 판이 비운 허가 건뿐이고, 같은 배에서만 다시 연다)
            require!(pm.lines == 0 || pm.vessel_key == v.vkey, HjError::PermitMismatch);
            pm.permit_key = permit_key;
            pm.vessel_key = v.vkey;
            pm.supplier = ctx.accounts.supplier.key();
            pm.total_face = permit_total;
            pm.bump = ctx.bumps.permit;
        } else if pm.allocated == 0 {
            // 붙은 채권이 다 취소돼 비워진 허가 건: 같은 공급업체·같은 배만 고친 금액합계로 다시 연다(6회차 G7)
            require!(
                pm.supplier == ctx.accounts.supplier.key() && pm.vessel_key == v.vkey,
                HjError::PermitMismatch
            );
            pm.total_face = permit_total;
        } else {
            require!(
                pm.supplier == ctx.accounts.supplier.key() && pm.vessel_key == v.vkey && pm.total_face == permit_total,
                HjError::PermitMismatch
            );
        }
        pm.allocated = pm.allocated.checked_add(face).ok_or(HjError::MathOverflow)?;
        require!(pm.allocated <= pm.total_face, HjError::PermitOverAllocated);
        pm.lines = pm.lines.saturating_add(1);

        let n = &mut ctx.accounts.note;
        n.fingerprint = fingerprint;
        n.permit_key = permit_key;
        n.line = line;
        n.supplier = ctx.accounts.supplier.key();
        n.vessel_key = v.vkey;
        n.owner_ordered = owner_ordered;
        // 발주 회사(돈 낼 회사)의 지문. 공급업체가 적은 값이라 검증자 정족수가 서류를 대조하기 전에는 쓰지 않는다.
        n.debtor_key = debtor_key;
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
        let ms = month_stat(cfg, now);
        ms.new_notes = ms.new_notes.saturating_add(1);
        let sr = &mut ctx.accounts.supplier_reserve;
        if sr.supplier == Pubkey::default() {
            sr.supplier = ctx.accounts.supplier.key();
            sr.bump = ctx.bumps.supplier_reserve;
        }
        sr.open_notes = sr.open_notes.saturating_add(1);
        sr.open_face = sr.open_face.saturating_add(face);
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
            pc.master_key != Pubkey::default()
                && enough(pc.master_votes, cfg)
                && pc.master_key == ctx.accounts.master.key(),
            HjError::BadMasterKey
        );
        let departed = pc.departure != 0 && port_confirmed(pc.departure_votes, cfg);
        require!(!departed, HjError::VesselDeparted);
        require!(now <= pc.arrival + cfg.params.max_stay_secs as i64, HjError::VesselDeparted);
        n.evidence = EVIDENCE_MASTER;
        emit!(NoteEvidence { fingerprint: n.fingerprint, evidence: n.evidence });
        Ok(())
    }

    /// 대체 경로 1단계: 공급업체가 서명·직인된 인수증 사진의 해시를 붙인다. 이것만으로는 증빙이 되지 않는다.
    pub fn attach_receipt(ctx: Context<AttachReceipt>, receipt_hash: [u8; 32]) -> Result<()> {
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        require!(receipt_hash != [0u8; 32], HjError::DocNotAttached);
        if n.receipt_hash != receipt_hash {
            // 서류가 바뀌면 앞서 모인 대조 서명은 무효다.
            n.receipt_hash = receipt_hash;
            n.doc_votes = 0;
            // 질문별 서명(G-003)에서는 채무자 확인이 ⑤ 발주서 대조에서 오므로 인수증이 바뀌어도 남긴다(⑤ 서명이 없으면 옛 규칙대로 지운다)
            if n.q_votes[5] == 0 {
                n.debtor_confirmed = false;
            }
            // 질문별 서명(G-003)의 ②③도 같은 서류를 대조한 것이고, 매입 승인(G-004)은 그 대조 위에 선다
            n.q_votes[2] = 0;
            n.q_votes[3] = 0;
            n.approve_votes = 0;
            n.approve_until = 0;
            if n.evidence == EVIDENCE_DOC {
                n.evidence = EVIDENCE_NONE;
            }
        }
        emit!(NoteEvidence { fingerprint: n.fingerprint, evidence: n.evidence });
        Ok(())
    }

    /// 대체 경로 2단계: 검증자가 인수증과 세관 적재허가서 원본을 대조하고 서명한다.
    /// 정족수가 모여야 서류 증빙으로 인정된다. 공급업체 혼자서는 증빙을 만들 수 없다.
    /// 채권에 적힌 발주 회사(채무자)도 이 정족수로만 확인된다.
    pub fn verify_document(ctx: Context<VerifyDocument>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        // 질문별 서명(G-003)을 켠 설정에서는 서명 한 번이 ②③⑤를 함께 확정하는 이 길을 닫는다
        require!(!cfg.ext.per_question, HjError::FeatureOff);
        let bit = doc_attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        require!(n.receipt_hash != [0u8; 32], HjError::DocNotAttached);
        n.doc_votes |= bit;
        if enough(n.doc_votes, cfg) {
            // 검증자는 발주서도 함께 대조하므로, 정족수가 모이면 채권에 적힌 발주 회사(채무자)도 확인된 것으로 본다.
            n.debtor_confirmed = true;
            if n.evidence < EVIDENCE_DOC {
                n.evidence = EVIDENCE_DOC;
            }
        }
        emit!(NoteEvidence { fingerprint: n.fingerprint, evidence: n.evidence });
        Ok(())
    }

    /// 발주 회사(돈 낼 회사) 지문을 매입 금융회사의 심사 담당이 넣는다(G-013). 지문 키를 매입 금융회사만 쥐는 설정
    /// (`debtor_key_by_financier`)에서만 쓴다(아니면 `FeatureOff`). 업체는 발주 회사 이름·사업자번호를 체인 밖으로 보내고 지문은 받지 않는다.
    /// 서명은 서류 대조 자리(자리 고정이 꺼져 있으면 자리 1·2) 한 곳이고, 등록 상태이며 대조 서명이 하나도 없을 때만 넣거나 바꾼다.
    /// 넣은 지문은 서류 대조 정족수가 모여야 채무자로 쓴다(지금 규칙 그대로). 그래서 대조보다 먼저 넣는다.
    pub fn set_debtor_key(ctx: Context<VerifyDocument>, debtor_key: [u8; 32]) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(cfg.ext.debtor_key_by_financier, HjError::FeatureOff);
        let bit = attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let seats = if cfg.ext.doc_attestor_mask != 0 { cfg.ext.doc_attestor_mask } else { 0b110 };
        require!(bit & seats != 0, HjError::SeatNotAllowed);
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED && n.doc_votes == 0 && n.q_votes[5] == 0, HjError::BadStatus);
        n.debtor_key = debtor_key;
        n.debtor_confirmed = false;
        msg!("발주 회사 지문 {}", hex32(&debtor_key));
        Ok(())
    }

    // ───────────────────────── 7회차 P2 심사 칸 ─────────────────────────

    /// 질문별 서류 해시를 붙인다(G-003). 업체(채권 주인) 서명, 등록 상태에서만. `q`는 4(④ 선적완료증명서·적재완료여부 칸 사본),
    /// 5(⑤ 발주서), 7(⑦ 구매 약관·양도 제한 확인 자료), 0(양도 통지서, G-051. 대조 서명은 받지 않는다). ②③은 옛 `attach_receipt`다.
    /// 해시가 바뀌면 그 질문의 대조 서명과 매입 승인을 지운다(인수증과 같은 규칙). ⑤가 바뀌면 채무자 확인도 지운다.
    /// 질문별 서명(`per_question`)을 켠 설정에서만 쓴다.
    pub fn attach_question_doc(ctx: Context<ConsentSettleShort>, q: u8, hash: [u8; 32]) -> Result<()> {
        require!(ctx.accounts.config.ext.per_question, HjError::FeatureOff);
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        require!(hash != [0u8; 32], HjError::DocNotAttached);
        let changed = {
            let slot = match q {
                0 => &mut n.notice_hash,
                4 => &mut n.loading_hash,
                5 => &mut n.po_hash,
                7 => &mut n.terms_hash,
                _ => return err!(HjError::BadParams),
            };
            let c = *slot != hash;
            *slot = hash;
            c
        };
        if changed && q != 0 {
            n.q_votes[q as usize] = 0;
            n.approve_votes = 0;
            n.approve_until = 0;
            if q == 5 {
                n.debtor_confirmed = false;
            }
        }
        msg!("질문 {} 서류 해시 {}", q, hex32(&hash));
        Ok(())
    }

    /// 질문별 대조 서명(G-003). 검증 키(서류 대조 자리 고정 G-006을 따른다), 등록 상태, `q`는 2·3·4·5·7. 그 질문의 서류 해시가
    /// 없으면 `DocNotAttached`(②③은 인수증 해시). ②와 ③이 모두 정족수면 서류 증빙이 되고, ⑤가 정족수면 채권에 적힌 발주 회사가
    /// 확인된다. ④·⑦은 그 칸만 확인된다(화면: "② 허가 사본 대조 · 세관 확인 아님", "④ 적재 완료: 선적완료증명서 사본 대조 · 세관
    /// 확인 아님", "⑦ 양도 가능성: 구매 약관 확인 · 외부 양도는 모름"). 서명은 사람이 서류를 봤다는 기록이지 세관·발주자의 확인이 아니다.
    pub fn attest_question(ctx: Context<VerifyDocument>, q: u8) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(cfg.ext.per_question, HjError::FeatureOff);
        let bit = doc_attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        let h = match q {
            2 | 3 => n.receipt_hash,
            4 => n.loading_hash,
            5 => n.po_hash,
            7 => n.terms_hash,
            _ => return err!(HjError::BadParams),
        };
        require!(h != [0u8; 32], HjError::DocNotAttached);
        n.q_votes[q as usize] |= bit;
        let confirmed = enough(n.q_votes[q as usize], cfg);
        if enough(n.q_votes[2], cfg) && enough(n.q_votes[3], cfg) && n.evidence < EVIDENCE_DOC {
            n.evidence = EVIDENCE_DOC;
        }
        if q == 5 && confirmed {
            n.debtor_confirmed = true;
        }
        emit!(QuestionAttested { fingerprint: n.fingerprint, q, votes: n.q_votes[q as usize], confirmed });
        Ok(())
    }

    /// 매입 승인(G-004). 검증 키(서류 대조 자리), 등록 상태, 증빙이 있고, 관문 2 설정이면 채무자 확인, 켠 질문(④·⑦)의 정족수.
    /// `valid_secs`는 0보다 크고 `approval_max_secs` 이하(`BadParams`). 첫 서명이 기한(지금 + `valid_secs`)을 정하고 뒤 서명은
    /// 더 짧은 쪽으로만 줄인다. 기한이 지난 뒤의 서명은 처음부터 다시 모은다. `require_approval`을 켠 설정에서만 쓴다.
    /// 매입 금융회사 내부 결재는 따로다(이 서명은 두 사람이 이 줄을 사도 된다고 본 기록이다).
    pub fn approve_purchase(ctx: Context<VerifyDocument>, valid_secs: u32) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(cfg.ext.require_approval, HjError::FeatureOff);
        let bit = doc_attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let now = Clock::get()?.unix_timestamp;
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        require!(!n.no_finance, HjError::MarkedNoFinance);
        require!(n.evidence != EVIDENCE_NONE, HjError::NoEvidence);
        require!(
            !cfg.params.require_confirmed_debtor || (n.debtor_confirmed && n.debtor_key != [0u8; 32]),
            HjError::DebtorNotConfirmed
        );
        require_questions(cfg, n)?;
        require!(valid_secs > 0 && valid_secs <= cfg.ext.approval_max_secs, HjError::BadParams);
        let until = now + valid_secs as i64;
        if n.approve_votes == 0 || now > n.approve_until {
            n.approve_votes = bit;
            n.approve_until = until;
        } else {
            n.approve_votes |= bit;
            n.approve_until = n.approve_until.min(until);
        }
        emit!(PurchaseApproved { fingerprint: n.fingerprint, votes: n.approve_votes, until: n.approve_until });
        Ok(())
    }

    /// 매입 승인 거두기(G-005). 관리자 또는 서류 대조 자리의 검증 키 하나. 등록 상태일 때만. 승인 서명과 기한을 지운다.
    /// 줄은 그대로 남고 다시 승인받을 수 있다. 대조 서명은 거두지 않는다.
    pub fn revoke_purchase_approval(ctx: Context<NoteByKey>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(cfg.ext.require_approval, HjError::FeatureOff);
        let k = ctx.accounts.authority.key();
        if k != cfg.admin {
            doc_attestor_bit(cfg, &k)?;
        }
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        n.approve_votes = 0;
        n.approve_until = 0;
        emit!(ApprovalRevoked { fingerprint: n.fingerprint, by: k });
        Ok(())
    }

    /// 금융 미사용 표시(G-009). 업체(채권 주인) 또는 관리자, 등록 상태. 표시한 줄은 선지급하지 않는다(`MarkedNoFinance`).
    /// 되돌리는 명령은 없다(바꾸려면 취소하고 다시 올린다). 수금 신고와 입금 확인은 그대로 된다(첫 거래 기록용).
    pub fn mark_no_finance(ctx: Context<NoteByKey>) -> Result<()> {
        let k = ctx.accounts.authority.key();
        let n = &mut ctx.accounts.note;
        require!(k == n.supplier || k == ctx.accounts.config.admin, HjError::Unauthorized);
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        n.no_finance = true;
        emit!(NoFinanceMarked { fingerprint: n.fingerprint, by: k });
        Ok(())
    }

    /// 보류(G-007). 관리자, `hold_max_secs`가 0이면 `FeatureOff`. `kind` 1 입금 미배분(합산 입금을 송장별로 나누기 전),
    /// 2 보완 대기(송장이 틀린 법인에 갔거나 반려). 등록·선지급 상태에서만. 보류 중에는 선지급하지 않고(`OnHold`),
    /// 관리자가 아닌 연체 표시는 보류를 둔 뒤 `hold_max_secs`가 지날 때까지 연체 원금만 넣고 상태·점수는 둔다.
    /// 연체 원금 반영은 미루지 않는다. 이미 보류 중이면 종류만 바꾸고 보류 시각은 그대로 둔다.
    pub fn set_hold(ctx: Context<NoteByKey>, kind: u8) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(cfg.ext.hold_max_secs > 0, HjError::FeatureOff);
        require!(ctx.accounts.authority.key() == cfg.admin, HjError::Unauthorized);
        require!(kind == HOLD_UNALLOCATED || kind == HOLD_SUPPLEMENT, HjError::BadParams);
        let now = Clock::get()?.unix_timestamp;
        let n = &mut ctx.accounts.note;
        require!(n.status == ST_REGISTERED || n.status == ST_ADVANCED, HjError::BadStatus);
        if n.hold == 0 {
            n.hold_since = now;
        }
        n.hold = kind;
        emit!(NoteHeld { fingerprint: n.fingerprint, kind, since: n.hold_since });
        Ok(())
    }

    /// 보류 풀기(G-007). 관리자. 보완 대기(종류 2)를 풀 때 선지급 전 채권이면 새 만기(`new_due_ts`)를 받는다(정상 접수일이
    /// 없으면 지연을 세지 않는다). 새 만기도 납품일에서 최소·최대 기간 안이어야 한다(`BadTenor`). 선지급한 채권의 만기는 바꾸지 않는다.
    pub fn clear_hold(ctx: Context<NoteByKey>, new_due_ts: Option<i64>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        require!(cfg.ext.hold_max_secs > 0, HjError::FeatureOff);
        require!(ctx.accounts.authority.key() == cfg.admin, HjError::Unauthorized);
        let p = cfg.params;
        let n = &mut ctx.accounts.note;
        require!(n.hold != 0, HjError::NotOnHold);
        if let Some(d) = new_due_ts {
            require!(n.hold == HOLD_SUPPLEMENT, HjError::BadParams);
            require!(n.status == ST_REGISTERED && n.advance == 0, HjError::BadStatus);
            let tenor = d - n.delivery_ts;
            require!(tenor >= p.min_tenor_secs as i64 && tenor <= p.max_tenor_secs as i64, HjError::BadTenor);
            n.due_ts = d;
        }
        let kind = n.hold;
        n.hold = 0;
        n.hold_since = 0;
        emit!(NoteHoldCleared { fingerprint: n.fingerprint, kind, due_ts: n.due_ts });
        Ok(())
    }

    /// 금융을 쓰지 않은 채권의 수금 사실을 공급자가 신고한다.
    /// 스스로 한 신고라 '신고 이력'으로만 남고 점수(선지급 조건)에는 들어가지 않는다. 연체로 표시된 줄을 신고해도
    /// 배의 미결 연체와 점수는 그대로다(6회차 G9). 그 줄은 `prev_status`에 연체를 남기고, 검증 키 정족수가 액면 전액의
    /// 은행 입금을 확인(`attest_paid`, 배 계정을 함께 넘긴다)해야 미결 연체에서 빠진다.
    /// 첫 거래 규칙의 '입금으로 닫힌 거래'로도 세지 않는다. 제때 받았다는 신고에 검증 키 정족수가
    /// 은행 입금 확인(`attest_paid`)을 서명해야 그 공급업체–채무자 쌍의 닫힌 거래가 된다.
    /// 관문 2 설정에서는 서류 대조로 발주 회사가 확인된 송장만 신고를 받는다. 신고한 송장은 더는 대조할 수 없으므로
    /// (대조는 등록 상태에서만 된다) 대조를 먼저 해야 그 송장이 첫 거래로 셀 수 있는 송장으로 남는다.
    pub fn record_payment(ctx: Context<RecordPayment>, amount: u64) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp;
        let gk = *debtor_group(&ctx.accounts.note, &ctx.accounts.vessel);
        let n = &mut ctx.accounts.note;
        require!(n.advance == 0, HjError::BadStatus);
        require!(n.status == ST_REGISTERED || n.status == ST_OVERDUE, HjError::BadStatus);
        // 관문 2: 대조 전 신고를 받으면 그 송장은 돈 낼 회사를 영영 확인할 수 없는 채로 닫힌다
        require!(
            !cfg.params.require_confirmed_debtor || (n.debtor_confirmed && n.debtor_key != [0u8; 32]),
            HjError::DebtorNotConfirmed
        );
        require!(amount > 0, HjError::ZeroAmount);
        let v = &mut ctx.accounts.vessel;
        let late = now > n.due_ts + cfg.params.grace_secs as i64;
        if late {
            v.reported_late = v.reported_late.saturating_add(1);
        } else {
            v.reported_paid = v.reported_paid.saturating_add(1);
        }
        n.repaid = amount;
        n.settled_ts = now;
        // 연체로 표시된 줄이면 미결 연체가 아직 배에 남아 있다는 표시다(정족수 입금 확인이 풀면 닫힘으로 바뀐다)
        n.prev_status = n.status;
        n.status = ST_REPAID;
        // 입금 확인 서명이 들어갈 쌍을 이때 정해 둔다
        n.group_key = gk;
        let pr = &mut ctx.accounts.pair;
        if pr.supplier == Pubkey::default() {
            pr.supplier = n.supplier;
            pr.group_key = gk;
            pr.bump = ctx.bumps.pair;
        }
        close_note(&mut ctx.accounts.supplier_reserve, n.face);
        emit!(PaymentReported { fingerprint: n.fingerprint, vessel_key: n.vessel_key, amount, late });
        Ok(())
    }

    /// 금융을 쓰지 않은 채권의 은행 입금을 검증 키가 확인한다. 공급업체가 액면 전액을 받았다고 신고한 채권에만 서명한다.
    /// - 제때 받았다는 신고: 정족수가 모이는 순간 그 공급업체–채무자 쌍의 '입금으로 닫힌 거래'가 한 번 늘어난다(첫 거래 규칙).
    ///   같은 채권에 서명이 더 들어와도 다시 세지 않는다.
    /// - 연체로 표시된 뒤의 신고: 첫 거래로는 세지 않는다. 정족수가 모인 뒤 배 계정(그 채권의 배 PDA, 쓰기 가능)을 계정 목록
    ///   끝에 하나 더 넘기면 배의 미결 연체에서 한 번 빼고 점수를 다시 계산한다(6회차 G9. 업체 신고만으로는 빠지지 않는다).
    ///   정족수를 채운 서명에 배 계정이 없었으면, 검증 키 아무나 배 계정을 붙여 다시 부르면 된다.
    pub fn attest_paid(ctx: Context<AttestPaid>) -> Result<()> {
        // 은행 입금일을 적는 서명(`attest_paid_on`)과 한 채권에서 섞지 않는다(두 서명이 다른 날로 셀 수 있다)
        require!(ctx.accounts.note.paid_votes_on == 0, HjError::PaidOnMismatch);
        let reported = ctx.accounts.note.settled_ts;
        paid_vote(ctx.accounts, ctx.remaining_accounts, reported)
    }

    /// 은행 입금일을 적는 입금 확인(G-008). `attest_paid`와 같되 제때·지연을 업체 신고 시각이 아니라 은행 입금일(`paid_on`)로 센다.
    /// 첫 서명이 입금일과 송금 참조 해시를 정하고, 다음 서명은 같은 값이어야 한다(`PaidOnMismatch`). 입금일은 납품 뒤이고
    /// 지금보다 앞이어야 한다(`BadPaidOn`). 입금일 없이 받은 서명(`attest_paid`)이 있는 채권에는 쓰지 않는다.
    /// 서류 대조 자리 고정(G-006)이 켜져 있으면 그 자리만 서명한다.
    pub fn attest_paid_on(ctx: Context<AttestPaid>, paid_on: i64, remit_ref: [u8; 32]) -> Result<()> {
        doc_attestor_bit(&ctx.accounts.config, &ctx.accounts.attestor.key())?;
        let now = Clock::get()?.unix_timestamp;
        let n = &mut ctx.accounts.note;
        require!(paid_on >= n.delivery_ts && paid_on <= now, HjError::BadPaidOn);
        if n.paid_votes == 0 {
            n.paid_votes_on = paid_on;
            n.remit_ref = remit_ref;
        } else if n.paid_votes_on != paid_on || n.remit_ref != remit_ref {
            // 값이 다른 서명: 입금일 없는 옛 서명(`attest_paid`)과는 섞지 않고, 정족수가 모인 뒤에는 바꾸지 않는다.
            // 정족수 전이면 앞선 표를 지우고 이 서명의 값으로 다시 모은다(7회차 P1 모의 검토 H-1: 한 자리가 틀린 날짜로
            // 먼저 서명해 채권을 영영 닫지 못하게 하는 것을 막는다. 맞는 두 자리는 한 거래에 함께 서명하면 된다)
            require!(n.paid_votes_on != 0 && !enough(n.paid_votes, &ctx.accounts.config), HjError::PaidOnMismatch);
            n.paid_votes = 0;
            n.paid_votes_on = paid_on;
            n.remit_ref = remit_ref;
        }
        msg!("송금 참조 해시 {} 입금일 {}", hex32(&remit_ref), paid_on);
        paid_vote(ctx.accounts, ctx.remaining_accounts, paid_on)
    }

    /// 만기와 유예가 지나면 누구나 호출할 수 있다(호출자가 서명한다).
    /// 선지급한 채권은 만기와 유예가 지나면 누가 부르든 돌아오지 않은 원금을 바로 연체 원금(인출용 순자산에서 빠지는 돈)에
    /// 넣는다(6회차 G1). 상태(연체)와 점수·미결 연체 건수는 매입 금융회사(관리자)가 부르거나 입금 반영 기간(`posting_lag_secs`)이
    /// 더 지난 뒤에만 바꾼다. 반영 기간 안에 다른 사람이 부르면 연체 원금만 들어가고 채권은 선지급 상태로 남는다(그 뒤 상환이
    /// 들어오면 연체 원금도 빠진다). 둘째 길에서는 은행 입금이 들어왔어도 상환 입력이 늦을 수 있어서, 들어온 돈이 점수에
    /// 연체로 찍히지 않게 한 것이다. 연체 원금이 이미 들어간 채권을 반영 기간 안에 다시 부르면 `PostingLagNotOver`다.
    /// 분쟁 중인 선지급 채권은 만기 전이라도 누구나 불러 연체 원금에 넣는다(상태·점수는 그대로. 분쟁을 여는 거래에
    /// 설정 계정을 쓰기 가능으로 넘기면 `open_dispute`가 그 자리에서 넣는다).
    /// 풀의 돈이 나가지 않은 채권은 증빙(선장 서명이나 검증자 대조)이 있어야 연체로 남길 수 있다.
    /// 증빙 없는 신고만으로 남의 배 점수를 깎을 수 없다.
    /// 선지급한 채권을 연체 상태로 바꿀 때는 채무자 그룹 계정을 함께 넘겨야 한다(선지급하지 않은 채권은 선박 기록만 움직인다).
    pub fn mark_overdue(ctx: Context<MarkOverdue>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let by_admin = ctx.accounts.caller.key() == ctx.accounts.config.admin;
        let cfg = &mut ctx.accounts.config;
        let n = &mut ctx.accounts.note;
        if n.status == ST_DISPUTED {
            // 분쟁 중인 선지급 채권: 판정까지 돌아오지 않은 원금을 연체 원금으로 본다
            require!(n.advance > 0 && !n.impaired, HjError::BadStatus);
            let u = impair(cfg, n);
            emit!(NoteImpaired { fingerprint: n.fingerprint, vessel_key: n.vessel_key, unrecovered: u });
            return Ok(());
        }
        require!(n.status == ST_REGISTERED || n.status == ST_ADVANCED, HjError::BadStatus);
        let overdue_at = n.due_ts + cfg.params.grace_secs as i64;
        require!(now > overdue_at, HjError::NotYetDue);
        require!(n.advance > 0 || n.evidence != EVIDENCE_NONE, HjError::NoEvidence);
        // 보류 중(G-007): 보류 상한 전에는 관리자가 아닌 사람이 상태·점수를 바꾸지 못한다. 선지급한 채권의 돌아오지 않은 원금은
        // 입금 반영 기간과 같은 길로 연체 원금에 넣는다(미루지 않는다)
        if n.hold != 0 && !by_admin && now <= n.hold_since.saturating_add(cfg.ext.hold_max_secs as i64) {
            require!(n.advance > 0 && !n.impaired, HjError::OnHold);
            let u = impair(cfg, n);
            emit!(NoteImpaired { fingerprint: n.fingerprint, vessel_key: n.vessel_key, unrecovered: u });
            return Ok(());
        }
        if n.advance > 0 && !by_admin && now <= overdue_at + cfg.params.posting_lag_secs as i64 {
            // 입금 반영 기간 안의 다른 사람: 연체 원금만 넣고 상태·점수는 그대로 둔다. 이미 넣었으면 할 일이 없다
            require!(!n.impaired, HjError::PostingLagNotOver);
            let u = impair(cfg, n);
            emit!(NoteImpaired { fingerprint: n.fingerprint, vessel_key: n.vessel_key, unrecovered: u });
            return Ok(());
        }
        // 실데이터 배포 설정(G-011, `overdue_admin_only`): 상태·점수는 매입 금융회사(관리자)만 바꾼다. 다른 사람은 입금 반영 기간이
        // 지나도 선지급한 채권의 돌아오지 않은 원금을 연체 원금에 넣기만 하고(6회차 G1 장치는 그대로), 이미 넣었거나
        // 선지급하지 않은 채권이면 할 일이 없다
        if cfg.ext.overdue_admin_only && !by_admin {
            require!(n.advance > 0 && !n.impaired, HjError::Unauthorized);
            let u = impair(cfg, n);
            emit!(NoteImpaired { fingerprint: n.fingerprint, vessel_key: n.vessel_key, unrecovered: u });
            return Ok(());
        }
        // 돌아오지 않은 원금을 인출용 순자산에서 뺀다(입금 반영 기간 안에 이미 뺐으면 그대로).
        impair(cfg, n);
        if n.advance > 0 {
            let u = unrecovered(n);
            let ms = month_stat(cfg, now);
            ms.overdue_principal = ms.overdue_principal.saturating_add(u);
        }
        n.prev_status = n.status;
        n.status = ST_OVERDUE;
        let v = &mut ctx.accounts.vessel;
        vessel_overdue(v, debtor_unconfirmed(n), true);
        refresh_score(v);
        if n.advance > 0 {
            // 선지급한 채권의 연체는 그 채무자 그룹의 이력에도 남는다. 그래서 그룹 계정이 꼭 와야 한다.
            let g = ctx.accounts.group.as_mut().ok_or(HjError::AccountMismatch)?;
            g.overdue_open = g.overdue_open.saturating_add(1);
            refresh_group(g);
        }
        emit!(NoteOverdue { fingerprint: n.fingerprint, vessel_key: n.vessel_key, score_after: v.score });
        Ok(())
    }

    /// 채무자 측 이의. 분쟁 중인 건은 연체로 세지 않는다.
    /// 검증자 정족수가 서명해야 분쟁 상태가 된다(한 곳이 혼자 채권을 묶어 둘 수 없다).
    pub fn open_dispute(ctx: Context<OpenDispute>) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let bit = attestor_bit(cfg, &ctx.accounts.attestor.key())?;
        let n = &mut ctx.accounts.note;
        require!(
            n.status == ST_REGISTERED || n.status == ST_ADVANCED || n.status == ST_OVERDUE,
            HjError::BadStatus
        );
        n.dispute_votes |= bit;
        if !enough(n.dispute_votes, cfg) {
            return Ok(());
        }
        let v = &mut ctx.accounts.vessel;
        if n.status == ST_OVERDUE {
            vessel_overdue(v, debtor_unconfirmed(n), false);
            if n.advance > 0 {
                // 연체로 적어 둔 채무자 그룹 이력도 함께 되돌린다.
                let g = ctx.accounts.group.as_mut().ok_or(HjError::AccountMismatch)?;
                g.overdue_open = g.overdue_open.saturating_sub(1);
                refresh_group(g);
            }
        }
        v.disputes_open = v.disputes_open.saturating_add(1);
        refresh_score(v);
        n.prev_status = n.status;
        n.status = ST_DISPUTED;
        emit!(NoteDisputed { fingerprint: n.fingerprint, vessel_key: n.vessel_key });
        // 분쟁에 들어간 선지급 채권은 판정까지 돌아오지 않은 원금을 연체 원금으로 본다(6회차 G1). 분쟁을 본 사람이 먼저
        // 빠져나가 손실을 남에게 넘기지 못하게 한다. 설정 계정은 이 명령의 계정 목록에서 읽기 전용이라(기존 클라이언트와
        // 맞추려고 그대로 둔다), 정족수를 채우는 거래가 설정 계정을 쓰기 가능으로 넘길 때만 여기서 넣는다. 아니면 누구나
        // `mark_overdue`로 넣는다(같은 거래에 붙여도 된다)
        if n.advance > 0 && !n.impaired && ctx.accounts.config.to_account_info().is_writable {
            let cfg = &mut ctx.accounts.config;
            let u = impair(cfg, n);
            cfg.exit(&crate::ID)?;
            emit!(NoteImpaired { fingerprint: n.fingerprint, vessel_key: n.vessel_key, unrecovered: u });
        }
        Ok(())
    }

    /// 이의가 받아들여지면(upheld) 채권을 취소하고 선박 이력에 흠을 남기지 않는다.
    /// 이미 선지급한 금액 중 돌아오지 않은 부분은 3층으로 메우고, 공급자에 대한 상환청구는 체인 밖에서 한다.
    pub fn resolve_dispute(ctx: Context<CloseNote>, upheld: bool) -> Result<()> {
        require!(ctx.accounts.authority.key() == ctx.accounts.config.admin, HjError::Unauthorized);
        let now = Clock::get()?.unix_timestamp;
        let a = ctx.accounts;
        require!(a.note.status == ST_DISPUTED, HjError::BadStatus);
        a.note.dispute_votes = 0;
        a.vessel.disputes_open = a.vessel.disputes_open.saturating_sub(1);
        if !upheld {
            a.note.status = a.note.prev_status;
            // 선지급 상태에서 분쟁에 들어가며 연체 원금에 넣은 채권은, 아직 만기+유예 전이면 기각과 함께 뺀다.
            // 만기+유예가 지났으면 누구나 다시 넣을 수 있으므로 그대로 둔다(선지급 상태에서 연체 원금에 들어가는 것은
            // 만기+유예 뒤이거나 분쟁일 때뿐이라, 만기+유예 전의 선지급 채권이 연체 원금에 있으면 분쟁이 넣은 것이다)
            if a.note.status == ST_ADVANCED && now <= a.note.due_ts + a.config.params.grace_secs as i64 {
                unimpair(&mut a.config, &mut a.note);
            }
            if a.note.status == ST_OVERDUE {
                vessel_overdue(&mut a.vessel, debtor_unconfirmed(&a.note), true);
                if a.note.advance > 0 {
                    a.group.overdue_open = a.group.overdue_open.saturating_add(1);
                    refresh_group(&mut a.group);
                }
            }
            refresh_score(&mut a.vessel);
        } else {
            // 취소된 채권의 액면은 허가 건의 배정액에서 뺀다(고친 인보이스를 새 줄로 다시 올릴 수 있게).
            // 배정액이 줄어드는 길은 둘(이 분쟁 인용과 선지급 전 취소 `cancel_unadvanced`)뿐이라 허가 건 계정이 꼭 와야 한다.
            // 상환·감액·상각으로 닫힌 채권은 그대로 남는다.
            let pm = a.permit.as_mut().ok_or(HjError::AccountMismatch)?;
            release_permit(pm, a.note.face);
            let c = close_out(
                &mut a.config, &mut a.vessel, &mut a.note, &mut a.supplier_reserve, &mut a.group, &a.mint, &a.vault,
                &a.reserve_vault, &a.fee_vault, &a.supplier_token, &a.token_program, CLOSE_CANCEL, now,
            )?;
            pair_release(&a.config, &a.note, ctx.remaining_accounts, c.loss)?;
        }
        emit!(DisputeResolved { fingerprint: a.note.fingerprint, vessel_key: a.note.vessel_key, upheld });
        Ok(())
    }

    /// 선지급 전 송장 정정: 돈이 나가지 않은 채권을 관리자가 취소한다. 허가 건 배정액과 공급업체의 열린 채권 수에서 뺀다.
    /// 적어 낸 발주 회사 지문은 바꿀 수 없고, 선지급하지 않은 줄에는 분쟁 판정에 쓰는 채무자 그룹 계정이 없을 수 있으므로
    /// (관문 2 설정에서는 생기지 않는다) 채무자를 잘못 적은 줄도 이 길로 취소하고 새 줄로 다시 올린다.
    /// 등록 상태이거나 분쟁 상태인 줄만 취소한다. 연체로 표시된 줄은 바로 취소하지 못하고, 검증 키 정족수가 분쟁을 연 뒤에만
    /// 취소한다(연체 표시를 관리자 서명 하나로 지우지 못하게). 분쟁이 근거 없으면 `dismiss_unadvanced_dispute`로 되돌린다.
    /// 결제 이력에는 흠을 남기지 않는다. 선지급한 채권은 이 길로 취소하지 못한다(분쟁 판정과 손실 순서로 간다).
    pub fn cancel_unadvanced(ctx: Context<CancelUnadvanced>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.authority.key() == a.config.admin, HjError::Unauthorized);
        require!(a.note.advance == 0, HjError::BadStatus);
        match a.note.status {
            ST_REGISTERED => {}
            ST_DISPUTED => {
                // 분쟁에 들어갈 때 연체였다면 그때 이미 미결 연체에서 뺐다
                a.vessel.disputes_open = a.vessel.disputes_open.saturating_sub(1);
                a.note.dispute_votes = 0;
            }
            _ => return err!(HjError::BadStatus),
        }
        release_permit(&mut a.permit, a.note.face);
        close_note(&mut a.supplier_reserve, a.note.face);
        a.note.status = ST_CANCELLED;
        a.note.settled_ts = Clock::get()?.unix_timestamp;
        refresh_score(&mut a.vessel);
        Ok(())
    }

    /// 선지급 전 줄의 분쟁 기각. 돈이 나가지 않은 줄에는 분쟁 판정(`resolve_dispute`)에 쓰는 채무자 그룹 계정이 없을 수 있어
    /// (관문 2 설정에서는 생기지 않는다) 관리자가 이 명령으로 분쟁 전 상태(등록 또는 연체)와 배의 미결 건수를 되돌린다.
    /// 분쟁이 받아들여지면(물건이 달랐다) `cancel_unadvanced`로 취소한다.
    pub fn dismiss_unadvanced_dispute(ctx: Context<CancelUnadvanced>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.authority.key() == a.config.admin, HjError::Unauthorized);
        require!(a.note.advance == 0 && a.note.status == ST_DISPUTED, HjError::BadStatus);
        a.note.dispute_votes = 0;
        a.vessel.disputes_open = a.vessel.disputes_open.saturating_sub(1);
        a.note.status = a.note.prev_status;
        if a.note.status == ST_OVERDUE {
            vessel_overdue(&mut a.vessel, debtor_unconfirmed(&a.note), true);
        }
        refresh_score(&mut a.vessel);
        emit!(DisputeResolved { fingerprint: a.note.fingerprint, vessel_key: a.note.vessel_key, upheld: false });
        Ok(())
    }

    // ───────────────────────── 풀 ─────────────────────────

    pub fn deposit(ctx: Context<PoolMove>, amount: u64) -> Result<()> {
        require!(amount > 0, HjError::ZeroAmount);
        let m = &ctx.accounts.member;
        require!(m.active, HjError::MemberInactive);
        require!(m.role == ROLE_INVESTOR, HjError::WrongRole);
        let cfg = &ctx.accounts.config;
        require!(!cfg.paused, HjError::Paused);
        // G-023(`deposit_at_exit_nav`): 예치도 인출과 같은 값(연체 원금을 뺀 순자산)으로 매긴다. 끄면 연체 원금을 포함한 순자산이다
        // (연체가 있는 동안 들어온 예치가 비싸게 산다)
        let nav = if cfg.ext.deposit_at_exit_nav { nav_for_exit(cfg)? } else { nav_full(cfg)? };
        // 손실로 선순위 순자산이 0이 된 뒤 새 예치를 1:1로 받으면 가치 0인 옛 지분이 새 돈을 나눠 갖는다(5회차 F3).
        // 옛 지분을 먼저 0원에 소각해야(`withdraw`) 새 예치를 받는다
        require!(ctx.accounts.share_mint.supply == 0 || nav > 0, HjError::SeniorWipedOut);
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
        let cfg = &mut ctx.accounts.config;
        cfg.pool_cash = cfg.pool_cash.checked_add(amount).ok_or(HjError::MathOverflow)?;
        emit!(Deposited { investor: ctx.accounts.investor.key(), amount, shares });
        Ok(())
    }

    /// 선순위 인출. 연체 원금을 뺀 순자산(`nav_for_exit`)으로 값을 매긴다. 마지막 지분을 다 태울 때 순자산이 남으면
    /// (연체 원금만큼 덜 받는 경우) 그 돈이 지분 없이 남아 회수될 때 다음 예치자가 1단위로 다 가져가므로
    /// `LastSharesHoldRecovery`로 막는다(한 단위라도 남기면 회수된 돈은 그 지분으로 간다, 6회차 G3).
    pub fn withdraw(ctx: Context<PoolMove>, shares: u64) -> Result<()> {
        require!(shares > 0, HjError::ZeroAmount);
        let cfg = &ctx.accounts.config;
        let supply = ctx.accounts.share_mint.supply;
        // 마지막 지분이면 잠긴 수익(G-024)도 그 지분의 몫이다(나눌 다른 지분이 없다). 잠김이 없으면 지금과 같다
        let last = shares >= supply;
        let nav = if last { nav_gross(cfg)?.saturating_sub(cfg.impaired_principal) } else { nav_for_exit(cfg)? };
        let amount = logic::amount_for_shares(shares, supply, nav).ok_or(HjError::MathOverflow)?;
        require!(amount <= cfg.pool_cash, HjError::InsufficientLiquidity);
        require!(!last || nav_gross(cfg)? == amount, HjError::LastSharesHoldRecovery);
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
        // 순자산이 0이면 지분은 0원에 소각된다(옮길 돈이 없다)
        if amount > 0 {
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
        }
        let cfg = &mut ctx.accounts.config;
        cfg.pool_cash -= amount;
        if last {
            cfg.locked_income = 0;
        }
        emit!(Withdrawn { investor: ctx.accounts.investor.key(), amount, shares });
        Ok(())
    }

    /// 선지급. 증빙 등급과 점수로 비율과 수수료가 정해진다.
    /// 점수는 채무자를 알면 채무자 그룹의 것, 모르면 선박의 것이다.
    pub fn advance(ctx: Context<Advance>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &ctx.accounts.config;
        let p = cfg.params;
        require!(!cfg.paused, HjError::Paused);
        // G-021 새 매입 멈춤(누구나 `check_stop`으로 켜고 관리자가 `clear_stop`으로 푼다). 관리자 멈춤(`paused`)과 따로다
        require!(cfg.stop_flags == 0, HjError::PurchasesStopped);
        let m = &ctx.accounts.member;
        require!(m.active, HjError::MemberInactive);
        let n = &ctx.accounts.note;
        require!(n.status == ST_REGISTERED, HjError::BadStatus);
        require!(n.evidence != EVIDENCE_NONE, HjError::NoEvidence);
        require!(now <= n.due_ts, HjError::BadStatus);
        // 7회차 P2: 금융 미사용 표시(G-009), 보류(G-007), 켠 질문(G-001·002), 매입 승인과 그 기한(G-004·005)
        require!(!n.no_finance, HjError::MarkedNoFinance);
        require!(n.hold == 0, HjError::OnHold);
        require_questions(cfg, n)?;
        if cfg.ext.require_approval {
            require!(enough(n.approve_votes, cfg), HjError::PurchaseNotApproved);
            require!(now <= n.approve_until, HjError::ApprovalExpired);
        }
        let v = &ctx.accounts.vessel;
        require_screened(v, cfg, now)?;

        // 다시 오는 배만: 최근 기간 안에 확정된 부산 기항이 일정 횟수에 못 미치면 선지급하지 않는다.
        require!(
            logic::calls_within(&v.recent_arrivals, now, p.recurrence_window_secs) >= p.min_calls_for_advance as u32,
            HjError::VesselNotRecurring
        );

        // 채무자를 알면 채무자의 이력으로, 모르면 배의 이력으로 값을 매긴다. 배는 거래를 찾는 열쇠다.
        // 채무자는 검증자가 서류로 확인한 발주 회사이고, 없으면 배의 확정 그룹이다. 둘 다 없으면(지문 0) 모르는 것이다.
        let gk = *debtor_group(n, v);
        let known = gk != [0u8; 32];
        // 관문 2 설정: 돈 낼 회사를 서류 대조로 확인하지 못한 송장은 사지 않는다(배·관리회사 기록으로 값을 매기는 길을 닫는다).
        require!(
            !p.require_confirmed_debtor || (n.debtor_confirmed && n.debtor_key != [0u8; 32]),
            HjError::DebtorNotConfirmed
        );
        // 공급업체–채무자 쌍의 첫 거래는 기록만 하고, 그 쌍의 채권이 입금으로 닫힌 뒤부터 매입 후보로 본다.
        // 채무자를 모르는 건(지문 0)은 아래에서 값을 깎으므로 여기서는 보지 않는다.
        require!(
            !known || ctx.accounts.pair.closed_paid >= p.min_paid_deals_before_advance as u32,
            HjError::FirstDealNotClosed
        );
        let score = if known { group_score(&ctx.accounts.group) } else { v.score };
        let t = logic::tier(score);
        // 소유자 명의 주문이 아니거나 선적국이 우선특권 인정 선적국이 아니면 같은 증빙에서도 덜 준다.
        // 채권 자체에 적힌 발주 회사가 검증자 대조로 확인되지 않은 건은 값을 깎는다. 비워 두는 쪽이 이득을 보지 않게.
        // 배의 확정 그룹(관리회사)을 알아서 그 이력으로 값을 매기는 건이라도, 채권의 발주 회사가 비어 있으면 깎는다.
        // 이 삭감은 수신인(소유자 명의) 삭감과 별개라서 둘 다 해당하면 둘 다 더해진다.
        let unconfirmed = !(n.debtor_confirmed && n.debtor_key != [0u8; 32]);
        // G-046(`no_owner_haircut_if_confirmed`): 켜면 돈 낼 회사를 확인한 송장에는 수신인 삭감을 붙이지 않는다. 기본은 끔(지금처럼 깎는다)
        let owner_cut = n.owner_ordered || (cfg.ext.no_owner_haircut_if_confirmed && !unconfirmed);
        let extra = (if owner_cut { 0 } else { p.owner_haircut_bps })
            .saturating_add(if v.flag_tier == FLAG_FAVORED { 0 } else { p.flag_haircut_bps })
            .saturating_add(if unconfirmed { p.unknown_debtor_haircut_bps } else { 0 });
        // 관문 2 설정에서는 선장 서명이 있어도 서류 대조 비율로 산다. 선장 서명은 물건을 받았다는 증빙일 뿐이고,
        // 관문 2가 사는 근거(돈 낼 회사를 확인한 서류 대조)는 같으므로 비율을 올리지 않는다. 채권의 증빙 기록은 그대로 둔다
        let ev = if p.require_confirmed_debtor { n.evidence.min(EVIDENCE_DOC) } else { n.evidence };
        let bps = logic::advance_bps(t, ev, p.doc_only_haircut_bps, extra)
            .ok_or(if known { HjError::DebtorNotEligible } else { HjError::VesselNotEligible })?;
        let amount = logic::advance_amount(n.face, bps);
        require!(amount > 0, HjError::ZeroAmount);
        require!(amount <= cfg.pool_cash, HjError::InsufficientLiquidity);
        let nav = nav_full(cfg)?;
        require!(
            v.outstanding.checked_add(amount).ok_or(HjError::MathOverflow)? <= logic::vessel_cap(nav, p.vessel_cap_bps),
            HjError::VesselCapExceeded
        );
        // 한 공급업체에 몰리는 것도 막는다(가짜 채권을 여러 배에 나눠 올리는 경우).
        require!(
            ctx.accounts.supplier_reserve.outstanding.checked_add(amount).ok_or(HjError::MathOverflow)?
                <= logic::vessel_cap(nav, p.supplier_cap_bps),
            HjError::SupplierCapExceeded
        );
        // 채무자 그룹 한도: 같은 회사가 낼 돈은 배가 달라도 합쳐서 센다. 채무자를 모르는 건들은 한 그룹으로 묶인다.
        // G-020 대형 채무자(신용등급을 확인한 그룹)는 `large_cap_bps`를 쓰고(0이면 그대로), 대형 전체 합도 본다
        let group_after = ctx.accounts.group.outstanding.checked_add(amount).ok_or(HjError::MathOverflow)?;
        let large = ctx.accounts.group.large;
        if large && cfg.ext.large_cap_bps > 0 {
            require!(group_after <= logic::vessel_cap(nav, cfg.ext.large_cap_bps), HjError::LargeCapExceeded);
        } else {
            require!(group_after <= logic::vessel_cap(nav, p.group_cap_bps), HjError::GroupCapExceeded);
        }
        if large && cfg.ext.large_total_bps > 0 {
            require!(
                cfg.large_outstanding.checked_add(amount).ok_or(HjError::MathOverflow)?
                    <= logic::vessel_cap(nav, cfg.ext.large_total_bps),
                HjError::LargeTotalExceeded
            );
        }
        // G-019 쌍별 약정 한도: 심사 단위는 공급업체–채무자 쌍이다(7.5절). 정한 한도가 있으면 넘지 않고, 한도 필수 설정이면
        // 정하지 않은 쌍에는 선지급하지 않는다
        {
            let pr = &ctx.accounts.pair;
            require!(!cfg.ext.pair_limit_required || pr.limit > 0, HjError::PairLimitNotSet);
            require!(
                pr.limit == 0 || pr.outstanding.checked_add(amount).ok_or(HjError::MathOverflow)? <= pr.limit,
                HjError::PairCapExceeded
            );
        }
        // 후순위 비율: 이 선지급까지 더한 미상환 원금에 대해 후순위 값(장부 `junior_cash` − 연체 원금)이 최소 비율
        // 이상이어야 한다. 후순위 인출 바닥(연체 원금 + 미상환 원금 × 최소 비율)과 같은 값이다. 연체 원금은 곧 공동
        // 준비금에서 나갈 돈이라, 빼지 않으면 후순위가 이미 다 쓰인 풀에서도 새 선지급이 나간다(6회차 G6)
        let junior_value = cfg.junior_cash.saturating_sub(cfg.impaired_principal);
        let outstanding_after = cfg.outstanding_principal.checked_add(amount).ok_or(HjError::MathOverflow)?;
        require!(junior_value >= logic::vessel_cap(outstanding_after, p.junior_min_bps), HjError::JuniorBelowMinimum);

        // G-017 업체 부채 상계: 업체에 보낼 돈에서 부채를 떼어 되사기 대금과 같은 순서(후순위 몫 → 선순위 몫)로 되돌린다.
        // 선지급 원금·비율·수수료는 원래 금액이다. 후순위 몫은 준비금 금고로 옮기므로 이때는 준비금 금고를 쓰기 가능으로 넘긴다.
        // 후순위 지분이 하나도 없으면 후순위 몫도 풀 현금으로 둔다(credit_restore 와 같다)
        let sr = &ctx.accounts.supplier_reserve;
        let offset = if cfg.ext.debt_offset { sr.debt.min(amount) } else { 0 };
        let off_junior_part = offset.min(sr.debt - sr.debt_senior);
        let off_senior = offset - off_junior_part;
        let (off_vault, off_junior) = if cfg.junior_shares_total > 0 { (off_senior, off_junior_part) } else { (offset, 0) };
        let a = &ctx.accounts;
        pda_xfer(&a.config, &a.token_program, &a.mint, a.vault.to_account_info(), a.supplier_token.to_account_info(), amount - offset)?;
        pda_xfer(&a.config, &a.token_program, &a.mint, a.vault.to_account_info(), a.reserve_vault.to_account_info(), off_junior)?;

        let fee = logic::fee_bps(t, &p.fee_tier_bps);
        let n = &mut ctx.accounts.note;
        n.advance = amount;
        n.fee_bps = fee;
        n.advanced_ts = now;
        n.status = ST_ADVANCED;
        let v = &mut ctx.accounts.vessel;
        v.outstanding += amount;
        let sr = &mut ctx.accounts.supplier_reserve;
        sr.outstanding += amount;
        if offset > 0 {
            sr.debt -= offset;
            sr.debt_senior -= off_senior;
            emit!(DebtOffset { fingerprint: n.fingerprint, supplier: sr.supplier, amount: offset, debt_after: sr.debt });
        }
        let g = &mut ctx.accounts.group;
        if g.group_key != gk || g.bump == 0 {
            g.group_key = gk;
            g.bump = ctx.bumps.group;
        }
        g.outstanding += amount;
        // 새로 만들어진 그룹에도 시작 점수가 적히게 한다.
        refresh_group(g);
        n.group_key = gk;
        let pr = &mut ctx.accounts.pair;
        if pr.supplier == Pubkey::default() {
            pr.supplier = n.supplier;
            pr.group_key = gk;
            pr.bump = ctx.bumps.pair;
        }
        pr.outstanding = pr.outstanding.saturating_add(amount);
        let cfg = &mut ctx.accounts.config;
        cfg.pool_cash = cfg.pool_cash - amount + off_vault;
        cfg.junior_cash += off_junior;
        cfg.outstanding_principal += amount;
        let ms = month_stat(cfg, now);
        ms.advanced_face = ms.advanced_face.saturating_add(n.face);
        // G-020 대형 합과 상위 캐시. 상위 5개 합(보수적)은 이 선지급까지 넣고 본다
        let (g_large, g_out) = (ctx.accounts.group.large, ctx.accounts.group.outstanding);
        if g_large {
            cfg.large_outstanding = cfg.large_outstanding.saturating_add(amount);
        }
        top_touch(cfg, &gk, g_out, g_large);
        if !g_large && cfg.ext.top5_bps > 0 {
            require!(top5_bound(cfg) <= logic::vessel_cap(nav, cfg.ext.top5_bps), HjError::Top5Exceeded);
        }
        emit!(NoteAdvanced { fingerprint: n.fingerprint, vessel_key: n.vessel_key, advance: amount, advance_bps: bps, fee_bps: fee, score });
        Ok(())
    }

    /// 상환. 결제 이력(채무자 그룹의 정상·지연, 공급업체–채무자 쌍의 닫힌 거래)이 이 상환으로 쌓이므로
    /// 관리자(매입 금융회사)만 넣는다. 매입 금융회사는 은행 입금 내역에서 송금인이 확인된 채무자(또는 그 지급 대리인)이고
    /// 금액이 그 송장과 맞을 때만 넣는다. 업체가 자기 돈으로 메운 돈은 상환이 아니다(그 채권은 연체·상각으로 둔다).
    /// `paid_on`은 은행 내역의 입금일이다. 정상·지연 판정과 수수료 기간은 관리자가 넣은 시각이 아니라 이 날로 센다.
    /// `remit_ref`는 송금 참조의 해시다. 둘 다 채권 계정에 남는다(입금일은 가장 늦은 것, 송금 참조는 마지막 것).
    /// 연체 원금에 잡힌 채권(연체로 표시됐거나 입금 반영 기간 안에 연체 원금만 반영된 채권)이 만기+유예 안의 입금일로 닫히면
    /// 정상으로 세되, 입금일 소급 건수(`backdated_repayments`)를 채권마다 한 번 센다.
    /// 여러 번에 나눠 들어와도 되고, 액면을 다 채우는 순간 채권이 닫힌다.
    /// 들어온 돈은 선지급 원금부터 채운다(그만큼은 바로 풀 현금이 된다). 원금을 넘는 부분은 닫힐 때
    /// 수수료 → 준비금 → 공급자 순으로 나눈다. 일부만 내고 채권을 닫아 버리는 길은 없다.
    /// `bank_charge`는 은행 내역에서 확인한 중계·수취 은행 수수료로 빠진 부족분이다. 허용폭(설정값과 액면의 0.5% 중 작은 쪽) 안이고
    /// 이 입금으로 받은 합계와 더해 액면이 될 때만(마지막 입금) 적는다. 그러면 전액 입금으로 닫고(정상·지연은 입금일로, 쌍의 닫힌 거래도 센다)
    /// 부족분은 업체 몫에서 뺀다. 허용폭을 넘는 부족분은 감액 종결(`settle_short`)로 간다.
    pub fn repay_note(ctx: Context<RepayNote>, amount: u64, paid_on: i64, remit_ref: [u8; 32], bank_charge: u64) -> Result<()> {
        require!(ctx.accounts.payer.key() == ctx.accounts.config.admin, HjError::Unauthorized);
        require!(amount > 0, HjError::ZeroAmount);
        let now = Clock::get()?.unix_timestamp;
        let a = ctx.accounts;
        require!(a.note.advance > 0, HjError::BadStatus);
        require!(a.note.status == ST_ADVANCED || a.note.status == ST_OVERDUE, HjError::BadStatus);
        // 입금일은 선지급 뒤(채권 계정에 등록 시각 칸이 없어 그보다 늦은 선지급 시각으로 본다)이고 지금보다 앞이어야 한다.
        require!(paid_on >= a.note.advanced_ts && paid_on <= now, HjError::BadPaidOn);
        msg!("송금 참조 해시 {} 입금일 {}", hex32(&remit_ref), paid_on);
        require!(
            bank_charge <= logic::bank_charge_allow(a.note.face, a.config.params.bank_charge_max),
            HjError::BankChargeExceeded
        );
        // 남은 액면까지만 받는다. 누가 먼저 조금 넣어 두어도 선주의 송금이 실패하지 않고, 넘는 돈은 빠져나가지 않는다.
        let amount = amount.min(a.note.face - a.note.repaid);
        require!(amount > 0, HjError::Overpayment);
        let total = a.note.repaid + amount;
        // 은행 수수료 차감은 액면을 채우는 마지막 입금에만 적는다
        require!(bank_charge == 0 || total + bank_charge == a.note.face, HjError::BankChargeExceeded);

        token_interface::transfer_checked(
            CpiContext::new(
                a.token_program.key(),
                TransferChecked {
                    from: a.payer_token.to_account_info(),
                    mint: a.mint.to_account_info(),
                    to: a.vault.to_account_info(),
                    authority: a.payer.to_account_info(),
                },
            ),
            amount,
            a.mint.decimals,
        )?;

        // 입금일과 송금 참조를 채권에 남긴다. 입금일 소급은 채권이 닫힐 때 센다(`close_out`)
        a.note.paid_on = a.note.paid_on.max(paid_on);
        a.note.remit_ref = remit_ref;

        let principal = total.min(a.note.advance) - a.note.repaid.min(a.note.advance);
        a.config.pool_cash = a.config.pool_cash.checked_add(principal).ok_or(HjError::MathOverflow)?;
        a.config.outstanding_principal = a.config.outstanding_principal.saturating_sub(principal);
        if a.note.impaired {
            a.config.impaired_principal = a.config.impaired_principal.saturating_sub(principal);
        }
        a.vessel.outstanding = a.vessel.outstanding.saturating_sub(principal);
        a.supplier_reserve.outstanding = a.supplier_reserve.outstanding.saturating_sub(principal);
        a.group.outstanding = a.group.outstanding.saturating_sub(principal);
        group_shrunk(&mut a.config, &a.group, principal);
        a.pair.outstanding = a.pair.outstanding.saturating_sub(principal);
        a.note.repaid = total;
        emit!(NotePayment { fingerprint: a.note.fingerprint, vessel_key: a.note.vessel_key, amount, repaid_total: total });

        if total + bank_charge == a.note.face {
            if bank_charge > 0 {
                msg!("중계·수취 은행 수수료로 빠진 부족분 {}: 전액 입금으로 닫고 업체 몫에서 뺀다", bank_charge);
                a.note.bank_charge = bank_charge;
            }
            // 정상·지연 판정은 은행 입금일로 한다(관리자가 늦게 넣었다고 채무자의 지연이 되지 않는다).
            let last_paid_on = a.note.paid_on;
            let c = close_out(
                &mut a.config, &mut a.vessel, &mut a.note, &mut a.supplier_reserve, &mut a.group, &a.mint, &a.vault,
                &a.reserve_vault, &a.fee_vault, &a.supplier_token, &a.token_program, CLOSE_FULL, last_paid_on,
            )?;
            // 금고로 전액 들어와 닫힌 채권은 그 공급업체–채무자 쌍의 '입금으로 닫힌 거래'다(늦게 들어와도 센다).
            a.pair.closed_paid = a.pair.closed_paid.saturating_add(1);
            emit!(NoteSettled { fingerprint: a.note.fingerprint, vessel_key: a.note.vessel_key, repaid: total, days_late: c.days_late, loss: c.loss, score_after: a.vessel.score });
        }
        Ok(())
    }

    /// 감액 합의. 선주와 공급업체가 깎인 금액으로 끝내기로 했을 때 관리자가 닫는다.
    /// 그때까지 들어온 돈으로 정산하고, 선박 이력에는 '감액'으로 남는다.
    /// 정상·지연과 수수료 기간은 관리자가 닫은 시각이 아니라 마지막 은행 입금일(`paid_on`)로 센다
    /// (업체 동의를 받느라 늦게 닫았다고 채무자의 지연이 되지 않는다).
    /// 업체 동의 설정(G-018, `require_supplier_consent`)에서는 업체가 `consent_settle_short`로 동의한 최소 회수액 이상 들어왔을 때만 닫는다.
    pub fn settle_short(ctx: Context<CloseNote>) -> Result<()> {
        require!(ctx.accounts.authority.key() == ctx.accounts.config.admin, HjError::Unauthorized);
        let a = ctx.accounts;
        require!(a.note.advance > 0, HjError::BadStatus);
        require!(a.note.status == ST_ADVANCED || a.note.status == ST_OVERDUE, HjError::BadStatus);
        require!(a.note.repaid > 0, HjError::NothingPaid);
        require!(
            !a.config.ext.require_supplier_consent
                || (a.note.short_consent > 0 && a.note.repaid >= a.note.short_consent),
            HjError::SupplierConsentMissing
        );
        // 들어온 돈이 있으면 상환이 한 번 이상 들어왔으므로 입금일이 있다(선지급 시각 이후)
        let last_paid_on = a.note.paid_on;
        let c = close_out(
            &mut a.config, &mut a.vessel, &mut a.note, &mut a.supplier_reserve, &mut a.group, &a.mint, &a.vault,
            &a.reserve_vault, &a.fee_vault, &a.supplier_token, &a.token_program, CLOSE_SHORT, last_paid_on,
        )?;
        pair_release(&a.config, &a.note, ctx.remaining_accounts, c.loss)?;
        emit!(NoteSettled { fingerprint: a.note.fingerprint, vessel_key: a.note.vessel_key, repaid: a.note.repaid, days_late: c.days_late, loss: c.loss, score_after: a.vessel.score });
        Ok(())
    }

    /// 업체(채권 주인)가 감액 종결에 동의한다(G-018). `min_repaid`는 동의한 최소 회수액이고, 들어온 돈이 그 이상이어야
    /// 관리자가 감액 종결(`settle_short`)로 닫는다. 업체 동의 설정(`require_supplier_consent`)에서만 쓴다(아니면 `FeatureOff`).
    /// 선지급했고 아직 닫히지 않은 채권에만, 액면 아래 값으로. 닫히기 전에는 다시 불러 값을 바꿀 수 있다.
    /// 되사기는 여전히 체인 밖 계약이다.
    pub fn consent_settle_short(ctx: Context<ConsentSettleShort>, min_repaid: u64) -> Result<()> {
        require!(ctx.accounts.config.ext.require_supplier_consent, HjError::FeatureOff);
        let n = &mut ctx.accounts.note;
        require!(n.advance > 0 && (n.status == ST_ADVANCED || n.status == ST_OVERDUE), HjError::BadStatus);
        require!(min_repaid > 0, HjError::ZeroAmount);
        require!(min_repaid < n.face, HjError::BadParams);
        n.short_consent = min_repaid;
        msg!("감액 종결 동의: 최소 회수액 {}", min_repaid);
        Ok(())
    }

    /// 상각. 연체가 상각 기한을 넘긴 선지급 채권을 관리자(매입 금융회사)가 닫는다.
    /// 그때까지 들어온 돈으로 정산하고, 모자란 원금은 공급업체 유보금 → 공동 준비금 → 선순위 순으로 메운다.
    pub fn write_off(ctx: Context<CloseNote>) -> Result<()> {
        require!(ctx.accounts.authority.key() == ctx.accounts.config.admin, HjError::Unauthorized);
        let now = Clock::get()?.unix_timestamp;
        let a = ctx.accounts;
        require!(a.note.status == ST_OVERDUE, HjError::BadStatus);
        // 풀의 돈이 나가지 않은 줄은 상각하지 않는다(메울 손실이 없고, 배에 부도만 남는다). 그 줄은 연체로 남고,
        // 업체가 받았다고 신고하거나 분쟁을 거쳐 취소한다(5회차 F9)
        require!(a.note.advance > 0, HjError::BadStatus);
        require!(now > a.note.due_ts + a.config.params.writeoff_secs as i64, HjError::NotYetDue);
        let c = close_out(
            &mut a.config, &mut a.vessel, &mut a.note, &mut a.supplier_reserve, &mut a.group, &a.mint, &a.vault,
            &a.reserve_vault, &a.fee_vault, &a.supplier_token, &a.token_program, CLOSE_WRITEOFF, now,
        )?;
        pair_release(&a.config, &a.note, ctx.remaining_accounts, c.loss)?;
        emit!(NoteWrittenOff { fingerprint: a.note.fingerprint, vessel_key: a.note.vessel_key, from_reserve: c.from_reserve, senior_loss: c.senior_loss, score_after: a.vessel.score });
        Ok(())
    }

    /// 후순위 예치. 돈은 준비금 금고로 들어가고, 공동 준비금(장부 `junior_cash`, 금고 잔액이 아니다)에 대한 지분이 장부에 적힌다.
    /// 손실은 공급업체 유보금 다음, 선순위 앞에서 이 돈이 진다. 상환 때 떼는 준비금 적립도 이 몫으로 쌓인다
    /// (후순위 지분이 하나도 없을 때의 적립은 수수료 금고로 간다).
    pub fn junior_deposit(ctx: Context<JuniorMove>, amount: u64) -> Result<()> {
        require!(amount > 0, HjError::ZeroAmount);
        let m = &ctx.accounts.member;
        require!(m.active, HjError::MemberInactive);
        require!(m.role == ROLE_JUNIOR, HjError::WrongRole);
        let cfg = &ctx.accounts.config;
        require!(!cfg.paused, HjError::Paused);
        // 공동 준비금은 금고 잔액이 아니라 장부로 센다(금고에 먼지를 던져 넣어 아래 규칙을 건너뛰지 못한다).
        // 예치도 인출과 같은 값(공동 준비금 − 연체 원금)으로 매긴다. 연체 원금을 빼지 않고 받으면 옛 후순위가 그 차이만큼
        // 새 예치를 가져가고, 상각 뒤 새 후순위가 손실을 나눠 진다(5회차 F11). 연체가 정상 상환으로 풀리면 그 차이는
        // 새 예치 쪽이 얻는다(연체를 손실로 보고 매기는 쪽을 골랐다)
        let priced = cfg.junior_cash.saturating_sub(cfg.impaired_principal);
        // 손실로(또는 연체 원금이 공동 준비금 이상이라) 지분 값이 0이면 새 예치를 1:1로 받을 때 가치 0인 옛 지분이
        // 새 돈을 나눠 갖는다. 옛 지분을 먼저 소각하거나(0원 소각은 바닥 검사 없이 된다) 연체가 정리돼야 새 예치를 받는다.
        // 공동 준비금이 0이면 남이 버티는 지분도 누구나 `write_down_worthless`로 정리할 수 있다(6회차 G4)
        require!(cfg.junior_shares_total == 0 || priced > 0, HjError::JuniorWipedOut);
        // 지분이 하나도 없는데 연체 원금이 공동 준비금보다 많으면, 1:1로 받은 새 돈이 곧바로 이미 난 손실(선순위 몫)을
        // 메운다. 연체가 상환이나 상각으로 정리된 뒤 받는다
        require!(cfg.junior_shares_total > 0 || cfg.impaired_principal <= cfg.junior_cash, HjError::JuniorDeficit);
        let shares = logic::shares_for_deposit(amount, cfg.junior_shares_total, priced).ok_or(HjError::MathOverflow)?;
        require!(shares > 0, HjError::ZeroAmount);
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.provider_token.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.reserve_vault.to_account_info(),
                    authority: ctx.accounts.provider.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        let pos = &mut ctx.accounts.position;
        if pos.owner == Pubkey::default() {
            pos.owner = ctx.accounts.provider.key();
            pos.bump = ctx.bumps.position;
        }
        pos.shares = pos.shares.checked_add(shares).ok_or(HjError::MathOverflow)?;
        let cfg = &mut ctx.accounts.config;
        cfg.junior_shares_total = cfg.junior_shares_total.checked_add(shares).ok_or(HjError::MathOverflow)?;
        cfg.junior_cash = cfg.junior_cash.checked_add(amount).ok_or(HjError::MathOverflow)?;
        Ok(())
    }

    /// 후순위 인출. 연체로 표시된 원금은 후순위가 먼저 진다고 보고 그만큼 뺀 값으로 돌려준다.
    /// 빠진 뒤에도 공동 준비금이 (연체 원금 + 미상환 원금 × 최소 비율) 이상 남아야 한다. 돌려줄 돈이 0인 소각(값이 0인
    /// 지분)은 준비금을 줄이지 않으므로 이 검사 없이 된다. 마지막 지분을 다 태울 때 공동 준비금이 남으면(연체 원금이
    /// 남아 그만큼 덜 받는 경우) 그 돈이 지분 없이 남아 다음 예치자에게 가므로 `LastSharesHoldRecovery`로 막는다
    /// (한 단위라도 남기면 회수된 돈은 그 지분으로 간다).
    pub fn junior_withdraw(ctx: Context<JuniorMove>, shares: u64) -> Result<()> {
        require!(shares > 0 && shares <= ctx.accounts.position.shares, HjError::ZeroAmount);
        let cfg = &ctx.accounts.config;
        let pooled = cfg.junior_cash;
        let exit_nav = pooled.saturating_sub(cfg.impaired_principal);
        let amount = logic::amount_for_shares(shares, cfg.junior_shares_total, exit_nav).ok_or(HjError::MathOverflow)?;
        let floor = cfg
            .impaired_principal
            .checked_add(logic::vessel_cap(cfg.outstanding_principal, cfg.params.junior_min_bps))
            .ok_or(HjError::MathOverflow)?;
        // 돌려줄 돈이 0이면(공동 준비금이 손실로 0이거나 연체 원금이 공동 준비금 이상) 소각해도 준비금이 줄지 않는다.
        // 미상환 원금이 남아 있어도 값 0인 지분을 0원에 소각할 수 있어야 새 예치를 받는다(6회차 G4)
        require!(amount == 0 || pooled.saturating_sub(amount) >= floor, HjError::JuniorLocked);
        require!(
            shares < cfg.junior_shares_total || pooled == amount,
            HjError::LastSharesHoldRecovery
        );
        if amount > 0 {
            let seeds: &[&[u8]] = &[SEED_CONFIG, &[cfg.bump]];
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    TransferChecked {
                        from: ctx.accounts.reserve_vault.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.provider_token.to_account_info(),
                        authority: ctx.accounts.config.to_account_info(),
                    },
                    &[seeds],
                ),
                amount,
                ctx.accounts.mint.decimals,
            )?;
        }
        ctx.accounts.position.shares -= shares;
        ctx.accounts.config.junior_shares_total -= shares;
        ctx.accounts.config.junior_cash -= amount;
        Ok(())
    }

    /// 값이 0인 지분 정리(6회차 G4). 누구나 부른다. 지분이 손실로 0원이 됐는데 주인이 태우지 않으면(키 분실, 해산,
    /// 버티기) 새 예치가 영영 막히므로, 그 지분을 0으로 만든다. 돈은 움직이지 않는다.
    /// - 후순위: `position`을 넘긴다. 공동 준비금(장부 `junior_cash`)이 0일 때만 된다(값이 0이라도 공동 준비금이
    ///   남아 있으면 연체가 회수될 때 그 지분 몫이 돌아오므로 정리하지 않는다).
    /// - 선순위: `share_mint`, `holder_share`, `share_token_program`을 넘긴다. 순자산(풀 현금 + 미상환 원금)이 0일 때만
    ///   된다. 지분 민트의 영구 위임(설정 PDA, `init_pool`이 둔다)으로 그 계좌의 지분을 모두 태운다. 동결된 계좌는
    ///   풀었다가 다시 동결한다. 영구 위임이 없는 옛 지분 민트에서는 실패한다.
    /// 둘 다 넘겨도 된다. 하나도 없으면 `AccountMismatch`, 값이 0이 아니면 `BadStatus`, 정리할 지분이 없으면 `ZeroAmount`다.
    pub fn write_down_worthless(ctx: Context<WriteDownWorthless>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.position.is_some() || a.holder_share.is_some(), HjError::AccountMismatch);
        let mut holder = Pubkey::default();
        let mut junior_shares = 0u64;
        let mut senior_shares = 0u64;
        if let Some(pos) = a.position.as_mut() {
            require!(a.config.junior_cash == 0, HjError::BadStatus);
            junior_shares = pos.shares;
            require!(junior_shares > 0, HjError::ZeroAmount);
            pos.shares = 0;
            a.config.junior_shares_total = a.config.junior_shares_total.saturating_sub(junior_shares);
            holder = pos.owner;
        }
        if let Some(share) = a.holder_share.as_ref() {
            let share_mint = a.share_mint.as_ref().ok_or(HjError::AccountMismatch)?;
            let program = a.share_token_program.as_ref().ok_or(HjError::AccountMismatch)?;
            require_keys_eq!(share_mint.key(), a.config.share_mint, HjError::AccountMismatch);
            require_keys_eq!(share.mint, a.config.share_mint, HjError::AccountMismatch);
            require!(nav_full(&a.config)? == 0, HjError::BadStatus);
            senior_shares = share.amount;
            require!(senior_shares > 0, HjError::ZeroAmount);
            let seeds: &[&[u8]] = &[SEED_CONFIG, &[a.config.bump]];
            let frozen = share.is_frozen();
            if frozen {
                token_interface::thaw_account(CpiContext::new_with_signer(
                    program.key(),
                    ThawAccount {
                        account: share.to_account_info(),
                        mint: share_mint.to_account_info(),
                        authority: a.config.to_account_info(),
                    },
                    &[seeds],
                ))?;
            }
            token_interface::burn(
                CpiContext::new_with_signer(
                    program.key(),
                    Burn {
                        mint: share_mint.to_account_info(),
                        from: share.to_account_info(),
                        authority: a.config.to_account_info(),
                    },
                    &[seeds],
                ),
                senior_shares,
            )?;
            if frozen {
                token_interface::freeze_account(CpiContext::new_with_signer(
                    program.key(),
                    FreezeAccount {
                        account: share.to_account_info(),
                        mint: share_mint.to_account_info(),
                        authority: a.config.to_account_info(),
                    },
                    &[seeds],
                ))?;
            }
            holder = share.owner;
        }
        emit!(WrittenDown { holder, junior_shares, senior_shares });
        Ok(())
    }

    /// 열린 채권이 하나도 없는 공급업체가 자기 이름으로 쌓인 유보금을 돌려받는다.
    // ───────────────────────── 7회차 P4 한도·멈춤·수익 ─────────────────────────

    /// 쌍별 약정 한도(G-019). 관리자. 심사 단위는 공급업체–채무자 쌍이다(7.5절). 0이면 한도 없음. 쌍 기록이 아직 없으면
    /// 만든다(관리자가 임대료를 낸다). 지금 나가 있는 원금보다 낮게 정해도 되고, 그러면 그 쌍의 새 선지급만 막힌다.
    /// 채무자 그룹을 모르는 건들은 빈 그룹 키(0) 한 쌍으로 묶인다(`debtor_group`과 같다). 그 쌍에도 한도를 정할 수 있다
    pub fn set_pair_limit(ctx: Context<SetPairLimit>, supplier: Pubkey, group_key: [u8; 32], limit: u64) -> Result<()> {
        require!(ctx.accounts.admin.key() == ctx.accounts.config.admin, HjError::Unauthorized);
        require!(supplier != Pubkey::default(), HjError::BadParams);
        let pr = &mut ctx.accounts.pair;
        if pr.supplier == Pubkey::default() {
            pr.supplier = supplier;
            pr.group_key = group_key;
            pr.bump = ctx.bumps.pair;
        }
        pr.limit = limit;
        emit!(PairLimitSet { supplier, group_key, limit });
        Ok(())
    }

    /// 대형 채무자 표시(G-020). 관리자. rating_hash: 신용등급 확인 자료의 해시(대형이면 0이 아니어야 한다). 그룹 계정이 없으면
    /// 만든다. 표시를 바꾸면 그 그룹의 나가 있는 원금이 대형 합으로 들어가거나 빠지고, 상위 캐시에서 빠지거나 들어간다
    pub fn set_group_large(ctx: Context<SetGroupLarge>, group_key: [u8; 32], large: bool, rating_hash: [u8; 32]) -> Result<()> {
        require!(ctx.accounts.admin.key() == ctx.accounts.config.admin, HjError::Unauthorized);
        require!(!large || rating_hash != [0u8; 32], HjError::BadParams);
        let g = &mut ctx.accounts.group;
        if g.group_key != group_key || g.bump == 0 {
            g.group_key = group_key;
            g.bump = ctx.bumps.group;
            refresh_group(g);
        }
        let cfg = &mut ctx.accounts.config;
        if g.large != large {
            cfg.large_outstanding = if large {
                cfg.large_outstanding.checked_add(g.outstanding).ok_or(HjError::MathOverflow)?
            } else {
                cfg.large_outstanding.saturating_sub(g.outstanding)
            };
        }
        g.large = large;
        g.rating_hash = rating_hash;
        top_touch(cfg, &group_key, g.outstanding, large);
        emit!(GroupLargeSet { group_key, large, rating_hash });
        Ok(())
    }

    /// 상위 캐시 다시 세기(G-020). 누구나. `remaining_accounts`에 나가 있는 원금이 있는 대형 아닌 그룹 계정을 모두 넣는다
    /// (빠지면 `AccountMismatch`). 캐시가 밀려난 값 때문에 너무 보수적으로 막을 때 쓴다. 한 거래에 들어가는 계정 수가 한계다
    pub fn recompute_top(ctx: Context<CheckStop>) -> Result<()> {
        let groups = rebuild_top(&mut ctx.accounts.config, ctx.remaining_accounts)?;
        emit!(TopRecomputed { groups, evicted_max: ctx.accounts.config.evicted_max });
        Ok(())
    }

    /// 새 매입 멈춤 사유 검사(G-021). 누구나. 기준값을 넘은 사유의 비트를 켠다(끄지 않는다). 넘은 것이 없으면 `StopNotTriggered`.
    /// 켜지면 `advance`가 `PurchasesStopped`로 막힌다. 상환·인출·연체 표시·상각은 그대로 된다
    pub fn check_stop(ctx: Context<CheckStop>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &mut ctx.accounts.config;
        let found = stop_reasons(cfg, now)?;
        require!(found != 0, HjError::StopNotTriggered);
        cfg.stop_flags |= found;
        emit!(PurchasesStoppedEvent { found, flags: cfg.stop_flags, at: now });
        Ok(())
    }

    /// 새 매입 멈춤 풀기(G-021). 관리자. 넘는 값이 다 없어진 뒤에만(`PurchasesStopped`). evidence_hash: 푼 근거 자료의 해시
    pub fn clear_stop(ctx: Context<AdminOnly>, evidence_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &mut ctx.accounts.config;
        require!(cfg.stop_flags != 0, HjError::StopNotTriggered);
        require!(stop_reasons(cfg, now)? == 0, HjError::PurchasesStopped);
        let prev_flags = cfg.stop_flags;
        cfg.stop_flags = 0;
        emit!(StopCleared { prev_flags, evidence_hash, at: now });
        Ok(())
    }

    // ───────────────────────── 7회차 P3 돈의 길 ─────────────────────────

    /// 되사기 대금(G-010). 업체(채권 주인)가 내고 관리자가 함께 서명한다(체인 밖 되사기 계약을 매입 금융회사가 확인했다는 뜻).
    /// 손실이 난 채 닫힌 채권(감액 종결, 상각, 분쟁 인정 취소)에만. 돈은 업체 계좌에서 후순위 몫(공동 준비금, 준비금 금고) →
    /// 선순위 몫(풀 현금, 풀 금고) 순으로 그 채권의 손실까지 간다(기획 추가 0절, 넘으면 `BuybackExceedsLoss`).
    /// 업체 자기 유보금이 진 몫은 받지 않는다.
    /// 채무자의 상환이 아니므로 점수·부도·감액 기록은 그대로다. `ref_hash`는 되사기 계약·송금 참조의 해시
    pub fn receive_buyback(ctx: Context<ReceiveBuyback>, amount: u64, ref_hash: [u8; 32]) -> Result<()> {
        let a = ctx.accounts;
        require!(a.admin.key() == a.config.admin, HjError::Unauthorized);
        require!(amount > 0, HjError::ZeroAmount);
        let n = &a.note;
        require!(matches!(n.status, ST_REPAID | ST_DEFAULTED | ST_CANCELLED) && !n.debt_booked, HjError::BadStatus);
        let [s, j, _, rest] = restore_split(n, amount, true);
        require!(rest == 0, HjError::BuybackExceedsLoss);
        let (to_vault, to_reserve) = credit_restore(&mut a.config, &mut a.supplier_reserve, s, j, 0)?;
        let auth = a.supplier.to_account_info();
        signer_xfer(auth.clone(), &a.token_program, &a.mint, a.supplier_token.to_account_info(), a.vault.to_account_info(), to_vault)?;
        signer_xfer(auth, &a.token_program, &a.mint, a.supplier_token.to_account_info(), a.reserve_vault.to_account_info(), to_reserve)?;
        note_restored(&mut a.note, s, j, 0);
        emit!(BuybackReceived { fingerprint: a.note.fingerprint, amount, to_senior: to_vault, to_junior: to_reserve, ref_hash });
        Ok(())
    }

    /// 업체 부채로 옮기기(G-017). 관리자. 업체 부채 설정(`debt_offset`)에서만. 감액 종결·분쟁 인정 취소로 손실이 난 채권에만
    /// (상각은 지급 불능이라 넣지 않는다). 선순위·후순위가 진 손실 중 아직 돌아오지 않은 몫을 업체 부채에 더하고, 다음 선지급에서
    /// 뗀다. 한 채권에 한 번이고, 옮긴 뒤에는 그 채권의 되사기 대금을 받지 않는다
    pub fn book_supplier_debt(ctx: Context<BookSupplierDebt>) -> Result<()> {
        let a = ctx.accounts;
        require!(a.config.ext.debt_offset, HjError::FeatureOff);
        require!(a.admin.key() == a.config.admin, HjError::Unauthorized);
        let n = &mut a.note;
        require!(matches!(n.status, ST_REPAID | ST_CANCELLED) && !n.debt_booked, HjError::BadStatus);
        let [s, j, _, _] = restore_split(n, u64::MAX, true);
        let amount = s + j;
        require!(amount > 0, HjError::NothingToRecover);
        n.debt_booked = true;
        let sr = &mut a.supplier_reserve;
        sr.debt = sr.debt.checked_add(amount).ok_or(HjError::MathOverflow)?;
        sr.debt_senior = sr.debt_senior.checked_add(s).ok_or(HjError::MathOverflow)?;
        emit!(SupplierDebtBooked { fingerprint: n.fingerprint, supplier: sr.supplier, amount, debt_after: sr.debt });
        Ok(())
    }

    /// 수수료 금고 인출(G-040). 관리자. 받는 계좌의 주인이 설정의 수수료 수령인(`fee_recipient`)이어야 한다
    /// (`FeeRecipientMismatch`). 수령인이 빈 키면 `FeatureOff`. 수령인은 바꾸는 명령이 없다
    pub fn withdraw_fees(ctx: Context<WithdrawFees>, amount: u64) -> Result<()> {
        let a = &ctx.accounts;
        let to = a.config.ext.fee_recipient;
        require!(to != Pubkey::default(), HjError::FeatureOff);
        require!(a.admin.key() == a.config.admin, HjError::Unauthorized);
        require!(a.recipient_token.owner == to, HjError::FeeRecipientMismatch);
        require!(amount > 0, HjError::ZeroAmount);
        pda_xfer(&a.config, &a.token_program, &a.mint, a.fee_vault.to_account_info(), a.recipient_token.to_account_info(), amount)?;
        emit!(FeesWithdrawn { to, amount });
        Ok(())
    }

    /// 상각 뒤 회수(G-042). 관리자, 상각한 채권만. 은행 입금 규칙은 `repay_note`와 같다(입금일은 선지급 뒤, 지금 앞. 송금인 대조는
    /// 운영 규칙). 받은 돈은 손실의 역순(선순위 → 후순위 → 업체 유보금)으로 각 칸의 손실까지 되돌리고, 남으면 업체 몫이다.
    /// 액면 − 상각 전 받은 돈 − 이미 회수한 돈까지만 받는다(그 위는 받지 않는다, 다 받았으면 `NothingToRecover`).
    /// 부도 수·점수는 그대로이고, 채무자 그룹의 회수 건수(`recovered`)만 채권마다 한 번 오른다
    pub fn recover_written_off(ctx: Context<RecoverWrittenOff>, amount: u64, paid_on: i64, remit_ref: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = ctx.accounts;
        require!(a.payer.key() == a.config.admin, HjError::Unauthorized);
        require!(a.note.status == ST_DEFAULTED, HjError::BadStatus);
        require!(paid_on >= a.note.advanced_ts && paid_on <= now, HjError::BadPaidOn);
        let n = &a.note;
        let left = n.face.saturating_sub(n.repaid).saturating_sub(n.debtor_recovered);
        let amount = amount.min(left);
        require!(amount > 0, HjError::NothingToRecover);
        let [s, j, r, rest] = restore_split(n, amount, false);
        let (to_vault, to_reserve) = credit_restore(&mut a.config, &mut a.supplier_reserve, s, j, r)?;
        let auth = a.payer.to_account_info();
        let from = a.payer_token.to_account_info();
        signer_xfer(auth.clone(), &a.token_program, &a.mint, from.clone(), a.vault.to_account_info(), to_vault)?;
        signer_xfer(auth.clone(), &a.token_program, &a.mint, from.clone(), a.reserve_vault.to_account_info(), to_reserve)?;
        signer_xfer(auth, &a.token_program, &a.mint, from, a.supplier_token.to_account_info(), rest)?;
        let n = &mut a.note;
        if n.debtor_recovered == 0 {
            a.group.recovered = a.group.recovered.saturating_add(1);
        }
        note_restored(n, s, j, r);
        n.debtor_recovered += amount;
        n.paid_on = n.paid_on.max(paid_on);
        n.remit_ref = remit_ref;
        msg!("송금 참조 해시 {} 입금일 {}", hex32(&remit_ref), paid_on);
        emit!(WrittenOffRecovered { fingerprint: n.fingerprint, amount, to_senior: s, to_junior: j, to_reserve: r, to_supplier: rest });
        Ok(())
    }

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
    /// G-015: 이 프로그램의 프로그램 데이터 계정. 주소는 업그레이드 로더가 프로그램 ID 하나로 만드는 PDA라 바꿔치기할 수 없고,
    /// 주인이 업그레이드 로더인 계정만 받는다. 업그레이드 권한이 관리자와 같아야 초기화한다. 머리 45바이트만 직접 읽는다
    /// (anchor의 `ProgramData` 해독기는 bincode를 끌어와 .so가 약 58KB 커진다).
    /// CHECK: 주소(시드)와 주인(업그레이드 로더)을 제약으로 보고, 내용은 `upgrade_authority`가 읽는다
    #[account(
        seeds = [crate::ID.as_ref()], bump, seeds::program = anchor_lang::solana_program::bpf_loader_upgradeable::ID,
        owner = anchor_lang::solana_program::bpf_loader_upgradeable::ID
    )]
    pub program_data: UncheckedAccount<'info>,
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
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ HjError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
}

#[derive(Accounts)]
pub struct SetMemberActive<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = admin @ HjError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_MEMBER, member.wallet.as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    /// 투자자를 끌 때 필수(지분 민트, 그 투자자의 지분 계좌, Token-2022). 그 밖에는 비워 둔다
    pub share_mint: Option<Box<InterfaceAccount<'info, Mint>>>,
    #[account(mut)]
    pub investor_share: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub share_token_program: Option<Program<'info, Token2022>>,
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
#[instruction(fingerprint: [u8; 32], permit_key: [u8; 32])]
pub struct RegisterNote<'info> {
    #[account(mut)]
    pub supplier: Signer<'info>,
    #[account(seeds = [SEED_MEMBER, supplier.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, vessel.vkey.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(seeds = [SEED_CALL, port_call.vkey.as_ref(), &port_call.arrival.to_le_bytes()], bump = port_call.bump)]
    pub port_call: Account<'info, PortCall>,
    #[account(init_if_needed, payer = supplier, space = 8 + SupplierReserve::INIT_SPACE, seeds = [SEED_SRES, supplier.key().as_ref()], bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    #[account(init, payer = supplier, space = 8 + Note::INIT_SPACE, seeds = [SEED_NOTE, fingerprint.as_ref()], bump)]
    pub note: Box<Account<'info, Note>>,
    /// 이 채권이 붙는 세관 적재허가 건. 첫 채권이 만들고, 같은 허가 건의 다른 줄은 여기에 더해진다.
    #[account(init_if_needed, payer = supplier, space = 8 + Permit::INIT_SPACE, seeds = [SEED_PERMIT, permit_key.as_ref()], bump)]
    pub permit: Box<Account<'info, Permit>>,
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

/// 업체의 감액 종결 동의(`consent_settle_short`)와 질문별 서류 해시 붙이기(`attach_question_doc`). 채권 주인만 서명한다.
#[derive(Accounts)]
pub struct ConsentSettleShort<'info> {
    pub supplier: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump, has_one = supplier @ HjError::Unauthorized)]
    pub note: Box<Account<'info, Note>>,
}

/// 채권 하나에 관리자·업체·검증 키 중 하나가 서명하는 명령(매입 승인 거두기, 금융 미사용 표시, 보류)의 계정 묶음.
/// 누가 서명할 수 있는지는 명령 안에서 본다.
#[derive(Accounts)]
pub struct NoteByKey<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
}

/// 서류 대조(`verify_document`)와 발주 회사 지문 넣기(`set_debtor_key`)의 계정 묶음.
#[derive(Accounts)]
pub struct VerifyDocument<'info> {
    pub attestor: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Account<'info, Note>,
}

#[derive(Accounts)]
pub struct RecordPayment<'info> {
    #[account(mut)]
    pub supplier: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump, has_one = supplier @ HjError::Unauthorized)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    /// 이 채권의 공급업체–채무자 쌍 기록(채무자는 선지급 때와 같은 방식으로 정한다)
    #[account(init_if_needed, payer = supplier, space = 8 + PairRecord::INIT_SPACE, seeds = [SEED_PAIR, note.supplier.as_ref(), debtor_group(&note, &vessel).as_ref()], bump)]
    pub pair: Box<Account<'info, PairRecord>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AttestPaid<'info> {
    pub attestor: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    /// 수금 신고 때 정한 공급업체–채무자 쌍 기록
    #[account(mut, seeds = [SEED_PAIR, note.supplier.as_ref(), note.group_key.as_ref()], bump = pair.bump)]
    pub pair: Box<Account<'info, PairRecord>>,
}

#[derive(Accounts)]
pub struct MarkOverdue<'info> {
    /// 표시하는 사람. 선지급한 채권은 관리자(매입 금융회사)가 아니면 입금 반영 기간이 더 지나야 한다
    pub caller: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Account<'info, Vessel>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Account<'info, Note>,
    /// 선지급한 채권이면 필수(그 채권의 채무자 그룹). 선지급하지 않은 채권은 비워 둔다.
    #[account(mut, seeds = [SEED_GROUP, note.group_key.as_ref()], bump = group.bump)]
    pub group: Option<Box<Account<'info, Group>>>,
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
    /// 선지급한 채권이 연체 상태에서 분쟁으로 넘어갈 때 필수(그 채권의 채무자 그룹). 그 밖에는 비워 둔다.
    #[account(mut, seeds = [SEED_GROUP, note.group_key.as_ref()], bump = group.bump)]
    pub group: Option<Box<Account<'info, Group>>>,
}

/// 채권을 닫는 세 명령(감액 합의, 상각, 이의 판정)이 함께 쓰는 계정 묶음.
#[derive(Accounts)]
pub struct CloseNote<'info> {
    /// 감액 합의, 상각, 이의 판정 모두 관리자여야 한다(명령 안에서 검사).
    pub authority: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch, has_one = fee_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    #[account(mut, seeds = [SEED_GROUP, note.group_key.as_ref()], bump = group.bump)]
    pub group: Box<Account<'info, Group>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub fee_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = note.supplier, token::token_program = token_program)]
    pub supplier_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    /// 이의가 받아들여져 채권을 취소할 때 필수(그 채권이 붙은 허가 건). 감액 합의와 상각에서는 비워 둔다.
    #[account(mut, seeds = [SEED_PERMIT, note.permit_key.as_ref()], bump = permit.bump)]
    pub permit: Option<Box<Account<'info, Permit>>>,
}

/// 선지급 전 취소(`cancel_unadvanced`)와 선지급 전 줄의 분쟁 기각(`dismiss_unadvanced_dispute`)의 계정 묶음.
/// 돈이 오가지 않으므로 금고와 채무자 그룹 계정이 없다.
#[derive(Accounts)]
pub struct CancelUnadvanced<'info> {
    /// 관리자여야 한다(명령 안에서 검사)
    pub authority: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    #[account(mut, seeds = [SEED_PERMIT, note.permit_key.as_ref()], bump = permit.bump)]
    pub permit: Box<Account<'info, Permit>>,
}

#[derive(Accounts)]
pub struct PoolMove<'info> {
    pub investor: Signer<'info>,
    #[account(seeds = [SEED_MEMBER, investor.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = share_mint @ HjError::AccountMismatch)]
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
    #[account(mut)]
    pub supplier: Signer<'info>,
    #[account(seeds = [SEED_MEMBER, supplier.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump, has_one = supplier @ HjError::Unauthorized)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, supplier.key().as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    #[account(init_if_needed, payer = supplier, space = 8 + Group::INIT_SPACE, seeds = [SEED_GROUP, debtor_group(&note, &vessel).as_ref()], bump)]
    pub group: Box<Account<'info, Group>>,
    /// 이 공급업체와 이 채무자 그룹의 거래 기록. 첫 거래는 여기서 막는다
    #[account(init_if_needed, payer = supplier, space = 8 + PairRecord::INIT_SPACE, seeds = [SEED_PAIR, supplier.key().as_ref(), debtor_group(&note, &vessel).as_ref()], bump)]
    pub pair: Box<Account<'info, PairRecord>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    /// 쓰지 않는다. 후순위 비율은 장부(`junior_cash` − 연체 원금)로 센다. 명령의 계정 목록을 바꾸지 않으려고 남겨 둔다
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = supplier, token::token_program = token_program)]
    pub supplier_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JuniorMove<'info> {
    #[account(mut)]
    pub provider: Signer<'info>,
    #[account(seeds = [SEED_MEMBER, provider.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(init_if_needed, payer = provider, space = 8 + JuniorPosition::INIT_SPACE, seeds = [SEED_JUNIOR, provider.key().as_ref()], bump)]
    pub position: Box<Account<'info, JuniorPosition>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = provider, token::token_program = token_program)]
    pub provider_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

/// 값이 0인 지분 정리. 후순위만, 선순위만, 둘 다 넘길 수 있다(빈 자리는 이 프로그램 주소를 넘긴다).
#[derive(Accounts)]
pub struct WriteDownWorthless<'info> {
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// 정리할 후순위 위치(누구의 것이든)
    #[account(mut)]
    pub position: Option<Box<Account<'info, JuniorPosition>>>,
    /// 선순위 지분 민트(설정의 `share_mint`)
    #[account(mut)]
    pub share_mint: Option<Box<InterfaceAccount<'info, Mint>>>,
    /// 정리할 선순위 지분 계좌(누구의 것이든)
    #[account(mut)]
    pub holder_share: Option<Box<InterfaceAccount<'info, TokenAccount>>>,
    pub share_token_program: Option<Program<'info, Token2022>>,
}

#[derive(Accounts)]
pub struct RepayNote<'info> {
    /// 관리자(매입 금융회사)여야 한다(명령 안에서 검사). 은행 입금을 맞춘 뒤 자기 계좌에서 금고로 넣는다
    pub payer: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch, has_one = fee_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_VESSEL, note.vessel_key.as_ref()], bump = vessel.bump)]
    pub vessel: Box<Account<'info, Vessel>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    #[account(mut, seeds = [SEED_GROUP, note.group_key.as_ref()], bump = group.bump)]
    pub group: Box<Account<'info, Group>>,
    /// 이 채권의 공급업체–채무자 쌍 기록(선지급할 때 만들어진다)
    #[account(mut, seeds = [SEED_PAIR, note.supplier.as_ref(), note.group_key.as_ref()], bump = pair.bump)]
    pub pair: Box<Account<'info, PairRecord>>,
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

/// 대형 채무자 표시(G-020)
#[derive(Accounts)]
#[instruction(group_key: [u8; 32])]
pub struct SetGroupLarge<'info> {
    /// 관리자여야 한다(명령 안에서 검사). 그룹 계정이 없으면 만들고 임대료를 낸다
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init_if_needed, payer = admin, space = 8 + Group::INIT_SPACE, seeds = [SEED_GROUP, group_key.as_ref()], bump)]
    pub group: Box<Account<'info, Group>>,
    pub system_program: Program<'info, System>,
}

/// 새 매입 멈춤 사유 검사(G-021). 누구나. 상위 캐시 다시 세기(G-020)도 같은 계정 묶음을 쓴다
#[derive(Accounts)]
pub struct CheckStop<'info> {
    pub caller: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
}

/// 쌍별 약정 한도(G-019)
#[derive(Accounts)]
#[instruction(supplier: Pubkey, group_key: [u8; 32])]
pub struct SetPairLimit<'info> {
    /// 관리자여야 한다(명령 안에서 검사). 쌍 기록이 없으면 만들고 임대료를 낸다
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init_if_needed, payer = admin, space = 8 + PairRecord::INIT_SPACE, seeds = [SEED_PAIR, supplier.as_ref(), group_key.as_ref()], bump)]
    pub pair: Box<Account<'info, PairRecord>>,
    pub system_program: Program<'info, System>,
}

/// 되사기 대금(G-010): 업체와 관리자가 함께 서명한다
#[derive(Accounts)]
pub struct ReceiveBuyback<'info> {
    pub supplier: Signer<'info>,
    /// 관리자여야 한다(명령 안에서 검사)
    pub admin: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump, has_one = supplier @ HjError::Unauthorized)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, supplier.key().as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = supplier, token::token_program = token_program)]
    pub supplier_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

/// 업체 부채로 옮기기(G-017)
#[derive(Accounts)]
pub struct BookSupplierDebt<'info> {
    /// 관리자여야 한다(명령 안에서 검사)
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
}

/// 수수료 금고 인출(G-040)
#[derive(Accounts)]
pub struct WithdrawFees<'info> {
    /// 관리자여야 한다(명령 안에서 검사)
    pub admin: Signer<'info>,
    #[account(seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = fee_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub fee_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::token_program = token_program)]
    pub recipient_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

/// 상각 뒤 회수(G-042)
#[derive(Accounts)]
pub struct RecoverWrittenOff<'info> {
    /// 관리자(매입 금융회사)여야 한다(명령 안에서 검사). 은행 입금을 맞춘 뒤 자기 계좌에서 넣는다
    pub payer: Signer<'info>,
    #[account(mut, seeds = [SEED_CONFIG], bump = config.bump, has_one = mint @ HjError::AccountMismatch, has_one = vault @ HjError::AccountMismatch, has_one = reserve_vault @ HjError::AccountMismatch)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SEED_NOTE, note.fingerprint.as_ref()], bump = note.bump)]
    pub note: Box<Account<'info, Note>>,
    #[account(mut, seeds = [SEED_SRES, note.supplier.as_ref()], bump = supplier_reserve.bump)]
    pub supplier_reserve: Box<Account<'info, SupplierReserve>>,
    #[account(mut, seeds = [SEED_GROUP, note.group_key.as_ref()], bump = group.bump)]
    pub group: Box<Account<'info, Group>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = payer, token::token_program = token_program)]
    pub payer_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub reserve_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, token::mint = mint, token::authority = note.supplier, token::token_program = token_program)]
    pub supplier_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}
