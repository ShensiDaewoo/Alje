use anchor_lang::prelude::*;

pub const SEED_CONFIG: &[u8] = b"config";
pub const SEED_MEMBER: &[u8] = b"member";
pub const SEED_VESSEL: &[u8] = b"vessel";
pub const SEED_CALL: &[u8] = b"call";
pub const SEED_NOTE: &[u8] = b"note";
pub const SEED_VAULT: &[u8] = b"vault";
pub const SEED_RESERVE: &[u8] = b"reserve";
pub const SEED_FEE: &[u8] = b"fee";
pub const SEED_SHARE: &[u8] = b"share";

pub const ROLE_SUPPLIER: u8 = 1;
pub const ROLE_INVESTOR: u8 = 2;

pub const ST_REGISTERED: u8 = 0;
pub const ST_ADVANCED: u8 = 1;
pub const ST_REPAID: u8 = 2;
pub const ST_OVERDUE: u8 = 3;
pub const ST_DISPUTED: u8 = 4;
pub const ST_DEFAULTED: u8 = 5;
pub const ST_CANCELLED: u8 = 6;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug)]
pub struct Params {
    /// 납품일부터 만기까지 허용 범위(초). 기간은 모두 초 단위라 데모에서는 짧게, 운영에서는 일 단위로 둔다
    pub min_tenor_secs: u32,
    pub max_tenor_secs: u32,
    /// 만기 뒤 연체로 보기 전 유예(초)
    pub grace_secs: u32,
    /// 만기 뒤 상각까지(초)
    pub writeoff_secs: u32,
    /// 제재 심사 유효 기간(초)
    pub screening_max_age_secs: u32,
    /// 출항 증명이 아직 없을 때 인정하는 최대 정박 기간(초)
    pub max_stay_secs: u32,
    /// 납품 뒤 등록할 수 있는 기간(초)
    pub register_window_secs: u32,
    /// 수수료 중 운영 몫(bps)
    pub protocol_fee_share_bps: u16,
    /// 상환 때 준비금으로 떼는 비율(액면 기준 bps)
    pub reserve_bps: u16,
    /// 한 선박에 몰릴 수 있는 한도(순자산 기준 bps)
    pub vessel_cap_bps: u16,
    /// 선장 서명 없이 서류만 있을 때 선지급 비율에서 깎는 폭(bps)
    pub doc_only_haircut_bps: u16,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// 독립 검증자 3곳. 제재 심사와 정박 사실은 이 중 `threshold`곳이 같은 값에 서명해야 유효하다.
    pub attestors: [Pubkey; 3],
    pub threshold: u8,
    /// UN/LOCODE (예: KRPUS)
    pub port_code: [u8; 5],
    pub mint: Pubkey,
    pub share_mint: Pubkey,
    pub vault: Pubkey,
    pub reserve_vault: Pubkey,
    pub fee_vault: Pubkey,
    pub params: Params,
    /// 선지급했고 아직 돌아오지 않은 원금
    pub outstanding_principal: u64,
    /// 준비금으로도 메우지 못해 선순위가 떠안은 손실 누계
    pub senior_loss_total: u64,
    pub note_count: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Member {
    pub wallet: Pubkey,
    pub role: u8,
    pub active: bool,
    /// 사업자번호 등 신원 자료의 해시. 원문은 체인에 올리지 않는다.
    pub id_hash: [u8; 32],
    pub bump: u8,
}

/// 선박 계정. IMO 번호 하나에 하나만 존재하고, 그 배의 모든 채권 이력이 여기에 쌓인다.
#[account]
#[derive(InitSpace)]
pub struct Vessel {
    pub imo: u32,
    pub sanction_listed: bool,
    /// 심사에 쓴 제재 명단 파일의 해시
    pub list_hash: [u8; 32],
    pub screened_as_of: i64,
    /// 같은 심사 결과에 서명한 검증자 비트맵
    pub screen_votes: u8,
    pub on_time: u32,
    pub late: u32,
    pub short_paid: u32,
    pub overdue_open: u32,
    pub defaults: u32,
    pub disputes_open: u32,
    pub total_days_late: u32,
    /// 이 배에 대해 선지급했고 아직 돌아오지 않은 원금
    pub outstanding: u64,
    pub lifetime_face: u64,
    pub note_count: u32,
    pub score: u16,
    pub bump: u8,
}

/// 기항 기록. (IMO, 입항 시각)마다 하나.
#[account]
#[derive(InitSpace)]
pub struct PortCall {
    pub imo: u32,
    pub arrival: i64,
    pub arrival_votes: u8,
    /// 0이면 아직 정박 중
    pub departure: i64,
    pub departure_votes: u8,
    /// 정박 중 검증자가 등록한 선장 서명 키. 기본값이면 미등록.
    pub master_key: Pubkey,
    /// 입항이 확정된 순간 이 배에 남아 있던 연체 건수. 0보다 크면 "미수 선박의 입항"이다.
    pub overdue_at_arrival: u32,
    /// 그때의 미상환 선지급 원금
    pub outstanding_at_arrival: u64,
    pub bump: u8,
}

/// 기항채권 한 건.
#[account]
#[derive(InitSpace)]
pub struct Note {
    /// HMAC(적재허가번호 ‖ IMO ‖ 공급자 사업자번호). 이 값이 PDA 시드라 같은 채권은 두 번 등록되지 않는다.
    pub fingerprint: [u8; 32],
    pub supplier: Pubkey,
    pub imo: u32,
    pub port_call: Pubkey,
    pub face: u64,
    pub delivery_ts: i64,
    pub due_ts: i64,
    pub doc_hash: [u8; 32],
    pub receipt_hash: [u8; 32],
    pub evidence: u8,
    pub status: u8,
    pub prev_status: u8,
    pub advance: u64,
    pub fee_bps: u16,
    pub repaid: u64,
    pub settled_ts: i64,
    pub bump: u8,
}
