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
pub const SEED_SRES: &[u8] = b"sres";
pub const SEED_GROUP: &[u8] = b"group";
pub const SEED_JUNIOR: &[u8] = b"junior";
pub const SEED_PERMIT: &[u8] = b"permit";
pub const SEED_PAIR: &[u8] = b"pair";

/// 선적국 등급: 선적국법이 수리·선용품 공급 채권에 선박우선특권을 주는지.
pub const FLAG_UNKNOWN: u8 = 0;
pub const FLAG_FAVORED: u8 = 1;
pub const FLAG_UNFAVORED: u8 = 2;

pub const ROLE_SUPPLIER: u8 = 1;
pub const ROLE_INVESTOR: u8 = 2;
/// 후순위(먼저 손실을 지는 자금)를 대는 회원. 여전사의 의무 보유분과 스폰서(미정)를 상정한다. 공공 정책 자금은 기본 경로가 아니다.
pub const ROLE_JUNIOR: u8 = 3;

pub const ST_REGISTERED: u8 = 0;
pub const ST_ADVANCED: u8 = 1;
/// G-021 새 매입 멈춤 비트
pub const STOP_OVERDUE: u8 = 1;
pub const STOP_DILUTION: u8 = 2;
pub const STOP_COLLECT: u8 = 4;
pub const STOP_NEW_DROP: u8 = 8;
pub const STOP_MIN_NAV: u8 = 16;
/// G-021 통계 칸의 길이(30일)
pub const MONTH_SECS: i64 = 2_592_000;
pub const ST_REPAID: u8 = 2;
pub const ST_OVERDUE: u8 = 3;
pub const ST_DISPUTED: u8 = 4;
pub const ST_DEFAULTED: u8 = 5;
pub const ST_CANCELLED: u8 = 6;

/// 채권이 닫히는 네 가지 길
/// 보류 종류(G-007)
pub const HOLD_UNALLOCATED: u8 = 1;
pub const HOLD_SUPPLEMENT: u8 = 2;

pub const CLOSE_FULL: u8 = 0;
pub const CLOSE_SHORT: u8 = 1;
pub const CLOSE_WRITEOFF: u8 = 2;
pub const CLOSE_CANCEL: u8 = 3;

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
    /// 선적국이 우선특권 인정 선적국이 아니거나 확인되지 않았을 때 깎는 폭(bps)
    pub flag_haircut_bps: u16,
    /// 인보이스 수신인이 "선장 및 선주"가 아닐 때 깎는 폭(bps)
    pub owner_haircut_bps: u16,
    /// 선지급을 받으려면 그 배의 기항이 이만큼 확정돼 있어야 한다("다시 오는 배만")
    pub min_calls_for_advance: u16,
    /// 상환 때 공급업체 몫에서 떼어 그 공급업체 이름으로 쌓아 두는 비율(액면 기준 bps)
    pub supplier_hold_bps: u16,
    /// 한 공급업체에 몰릴 수 있는 한도(순자산 기준 bps)
    pub supplier_cap_bps: u16,
    /// "다시 오는 배"를 셀 때 보는 기간(초). 이 기간 안의 확정 기항만 센다
    pub recurrence_window_secs: u32,
    /// 같은 배의 서로 다른 기항으로 인정하는 최소 간격(초)
    pub min_call_gap_secs: u32,
    /// 수수료를 매기는 단위 기간(초). 선지급 뒤 이 기간이 시작될 때마다 등급별 요율이 한 번씩 붙는다
    pub fee_period_secs: u32,
    /// 한 채무자 그룹(실소유·관리회사)에 몰릴 수 있는 한도(순자산 기준 bps)
    pub group_cap_bps: u16,
    /// 후순위가 빠져나갈 때 남아 있어야 하는 공동 준비금(미상환 원금 대비 bps)
    pub junior_min_bps: u16,
    /// 채무자를 확인하지 못한 건(그룹 지문이 0이거나 적어 낸 발주 회사가 대조되지 않은 건)에서 깎는 폭(bps).
    /// 수신인 삭감과 따로 더해진다. 운영 권장값은 500, 0이면 깎지 않는다
    pub unknown_debtor_haircut_bps: u16,
    /// 공급업체–채무자 쌍의 첫 거래는 기록만 한다: 그 쌍의 채권이 입금으로 닫힌 건수가 이만큼 있어야 선지급한다.
    /// 채무자를 아는 건(그룹 지문이 0이 아닌 건)에만 적용한다. 0이면 보지 않는다
    pub min_paid_deals_before_advance: u16,
    /// 입항·출항 확정에 꼭 들어가야 하는 검증자 자리(비트맵). 공개 입항 기록을 대조하는 운영사 자리를 가리킨다.
    /// 정족수에 더해 이 자리 중 한 곳 이상이 서명해야 확정된다
    pub port_attestor_mask: u8,
    /// 등급별 건당 수수료(bps, 액면 기준, A·B·C·D 순)
    pub fee_tier_bps: [u16; 4],
    /// 관문 2 설정: 돈 낼 회사(발주 회사)가 서류 대조로 확인되지 않은 송장은 선지급하지 않는다.
    /// 끄면 확인되지 않은 송장도 배·관리회사 쪽 기록으로 값을 매기고 `unknown_debtor_haircut_bps`만큼 깎아 산다
    pub require_confirmed_debtor: bool,
    /// 중계·수취 은행 수수료로 볼 수 있는 부족분의 상한(달러 토큰 최소 단위). 실제 허용폭은 이 값과 액면의 0.5% 중 작은 쪽이다.
    /// 허용폭 안의 부족분은 매입 금융회사가 마지막 입금에 적어 넣으면 전액 입금으로 닫고, 부족분은 업체 몫에서 뺀다. 0이면 허용하지 않는다
    pub bank_charge_max: u64,
    /// 입금 반영 기간(초). 둘째 길(매입 금융회사 계좌로 입금)에서는 은행 입금이 체인의 상환 입력보다 늦게 반영될 수 있다.
    /// 선지급한 채권은 만기와 유예가 지나면 매입 금융회사(관리자)가 바로 연체로 표시하고, 다른 사람은 이 기간이 더 지나야 표시한다
    pub posting_lag_secs: u32,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// 검증 키 3개. 자리 0은 운영자의 공개 입항 기록 대조, 자리 1·2는 매입 금융회사 심사 담당. 독립 확인이 아니다.
    /// 제재 심사와 정박 사실은 이 중 `threshold`개가 같은 값에 서명해야 유효하다.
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
    /// 준비금 금고 안에서 공급업체별 적립분(유보)의 합. 공동 준비금은 금고 잔액이 아니라 장부(`junior_cash`)로 센다
    /// (금고에 그냥 보낸 돈은 어느 쪽에도 들어가지 않는다).
    pub supplier_reserve_total: u64,
    pub bump: u8,
    /// 풀이 가진 현금(장부). 금고 잔액이 아니라 이 값으로 순자산을 계산하므로,
    /// 누가 금고에 돈을 그냥 보내도 지분 값이 바뀌지 않는다.
    pub pool_cash: u64,
    /// 연체 원금: 만기+유예가 지났거나(연체 표시 전, 입금 반영 기간 안이라도) 분쟁 중인 선지급 채권의 아직 돌아오지 않은
    /// 원금 합. 인출할 때는 순자산에서 뺀다.
    pub impaired_principal: u64,
    /// 멈춤 상태에서는 새 등록·선지급·예치가 막힌다(상환·인출·상각은 계속 된다)
    pub paused: bool,
    /// 관리자 교체는 두 단계: 지명 → 지명받은 쪽의 수락
    pub pending_admin: Pubkey,
    /// 후순위 지분 총량(장부). 후순위의 몫은 공동 준비금(`junior_cash`)이다.
    pub junior_shares_total: u64,
    /// 공동 준비금(후순위의 몫)의 장부. 후순위 예치·인출, 상환 때 준비금 적립, 손실 배분에서만 움직인다.
    /// 준비금 금고 잔액이 아니라 이 값으로 지분 값을 매기므로, 누가 금고에 돈을 그냥 보내도 후순위 지분 값과
    /// "바닥난 옛 지분을 먼저 소각" 규칙이 바뀌지 않는다(선순위의 `pool_cash`와 같은 방식).
    pub junior_cash: u64,
    /// 연체로 표시된 뒤 들어온 상환 중 은행 입금일이 만기+유예 안이라 정상으로 센 건수(입금일 소급).
    /// 입금일은 매입 금융회사가 적어 넣는 값이라 이 수를 따로 세어 조회에 보인다
    pub backdated_repayments: u64,
    /// 7회차 추가 설정(보충 기획 3.0절). `Params`를 늘리지 않으려고 맨 끝에 둔다(가운데 칸이 밀리면 해독기가 깨진다).
    /// `init_config_ext`로 풀을 만들기 전에 한 번만 정하고, 부르지 않으면 모든 칸이 0이며 0은 이 칸이 생기기 전 동작이다
    pub ext: ConfigExt,
    // ── 7회차 P4(추가 설정 뒤에 덧붙임) ──
    /// G-021 30일 칸 통계(고리 4칸)
    pub months: [MonthStat; 4],
    /// G-021 새 매입 멈춤 비트(1 연체율, 2 감액률, 4 회수 일수, 8 새 등록 감소, 16 선순위 순자산). 0이 아니면 선지급하지 않는다
    pub stop_flags: u8,
    /// G-020 대형 채무자 그룹들의 나가 있는 원금 합
    pub large_outstanding: u64,
    /// G-020 대형이 아닌 그룹 중 나가 있는 원금이 큰 그룹 캐시(최대 8줄, 정확한 값)
    pub top: [TopEntry; 8],
    /// G-020 캐시에서 밀려났거나 들어가지 못한 그룹 값의 최대. 캐시 밖 그룹은 모두 이 값 이하다
    pub evicted_max: u64,
    /// G-024 아직 순자산에 다 넣지 않은 선순위 수익(`unlock_start`에 잠긴 양). 지금 잠긴 몫은 끝까지 남은 시간에 비례한다
    pub locked_income: u64,
    pub unlock_start: i64,
    pub unlock_end: i64,
}

/// 7회차 추가 설정. 모두 0(거짓)이면 이 칸이 생기기 전과 같게 돈다. 바꾸는 명령은 없다(설정값 바꾸기는 관리자도 못 한다).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug, Default, PartialEq)]
pub struct ConfigExt {
    /// `init_config_ext`를 불렀는가(두 번째는 `ExtAlreadySet`)
    pub set: bool,
    /// G-006 서류 대조 자리 고정: 서류 대조·입금 확인에 서명할 수 있는 검증 키 자리(비트맵). 0이면 아무 자리. 관문 2 권장 0b110
    pub doc_attestor_mask: u8,
    /// G-011 실데이터 배포의 연체 표시 권한: 선지급한 채권의 연체 상태·점수는 관리자만 바꾼다(남은 연체 원금만 넣는다)
    pub overdue_admin_only: bool,
    /// G-013 발주 회사 지문은 매입 금융회사(검증 키 `set_debtor_key`)만 넣는다. 업체가 등록 때 적으면 `DebtorKeyBySupplier`
    pub debtor_key_by_financier: bool,
    /// G-018 감액 종결은 업체가 동의(`consent_settle_short`)한 최소 회수액 이상 들어왔을 때만
    pub require_supplier_consent: bool,
    /// G-023 선순위 예치도 연체 원금을 뺀 순자산(인출과 같은 값)으로 지분을 매긴다
    pub deposit_at_exit_nav: bool,
    /// G-046 확인된 채무자 앞 송장에는 수신인(소유자 명의 아님) 삭감을 붙이지 않는다. 기본 false(지금처럼 깎는다)
    pub no_owner_haircut_if_confirmed: bool,
    /// G-049 물러난 검증 키(`set_attestor`가 바꾼 옛 키). 가장 최근 6개만 남는 고리다. 여기 있는 키는 어느 자리에도 다시 올리지 못한다
    pub retired_attestors: [Pubkey; 6],
    // ── P2 심사 칸(G-001~G-009). 0·false면 지금 동작 ──
    /// G-003: 질문별 대조 서명(`attach_question_doc`, `attest_question`). 켜면 옛 `verify_document`는 `FeatureOff`
    pub per_question: bool,
    /// G-001: 선지급·매입 승인이 ④ 적재 완료 정족수를 요구한다(서식이 [미]라 권장 끔). `per_question`이 있어야 켠다
    pub require_q4: bool,
    /// G-002: 선지급·매입 승인이 ⑦ 양도 가능성 정족수를 요구한다. `per_question`이 있어야 켠다
    pub require_q7: bool,
    /// G-004: 선지급이 매입 승인 정족수(`approve_purchase`)와 유효 기간을 요구한다
    pub require_approval: bool,
    /// G-005: 매입 승인 유효 기간의 상한(초). `require_approval`이면 0보다 커야 한다. 권장 3일
    pub approval_max_secs: u32,
    /// G-007: 보류 상한(초). 0이면 보류 명령(`set_hold`, `clear_hold`)을 쓰지 않는다. 권장 30일
    pub hold_max_secs: u32,
    // ── P3 돈의 길(G-010~G-042). 0·false·빈 키면 지금 동작 ──
    /// G-022: 업체 유보금 상한(그 업체의 열린 채권 액면에 대한 bps). 0이면 상한 없음. 권장 500
    pub supplier_hold_cap_bps: u16,
    /// G-017: 업체 부채(`book_supplier_debt`)를 다음 선지급에서 뗀다
    pub debt_offset: bool,
    /// G-040: 수수료 금고 인출(`withdraw_fees`)을 받는 계좌의 주인. 빈 키면 인출하지 않는다
    pub fee_recipient: Pubkey,
    // ── P4 한도·멈춤·수익(G-019~G-024). 0·false면 지금 동작 ──
    /// G-019: 쌍별 약정 한도를 정하지 않은 쌍(`limit == 0`)에는 선지급하지 않는다(`PairLimitNotSet`). 닫는 명령은 쌍 계정을 받아야 한다
    pub pair_limit_required: bool,
    /// G-021 새 매입 멈춤 사유(`check_stop`). 0이면 그 사유는 보지 않는다. 연체율: 최근 3칸(30일 칸) 연체 표시 원금 / 선지급 액면(bps)
    pub stop_overdue_bps: u16,
    /// G-021 감액률: 최근 3칸 감액 종결·이의 인용 손실 / 선지급 액면(bps)
    pub stop_dilution_bps: u16,
    /// G-021 평균 회수 일수: 최근 3칸에 전액·감액으로 닫힌 채권의 선지급부터 입금일까지 평균 일수
    pub stop_collect_days: u16,
    /// G-021 새 등록 감소: 이번 칸 새 등록이 지난 3칸 평균의 이 비율(bps) 아래면
    pub stop_new_drop_bps: u16,
    /// G-021 선순위 순자산(`nav_full`, 한도와 같은 값)이 이 값 아래면
    pub stop_min_nav: u64,
    /// G-020 대형 채무자(관리자 `set_group_large`, 신용등급 확인 자료 해시)의 그룹 한도(bps). 0이면 대형도 `group_cap_bps`
    pub large_cap_bps: u16,
    /// G-020 대형 채무자 전체의 나가 있는 원금 합 한도(bps). 0이면 보지 않는다
    pub large_total_bps: u16,
    /// G-020 대형이 아닌 채무자 그룹 상위 5개의 나가 있는 원금 합 한도(bps, 보수적 합). 0이면 보지 않는다
    pub top5_bps: u16,
    /// G-024 수익 적립: 채권이 닫혀 선순위 수익이 풀 현금이 될 때 그 몫을 이 기간(초)에 걸쳐 고르게 순자산에 넣는다.
    /// 0이면 지금처럼 바로 넣는다(상환 직전 예치·직후 인출로 기다리지 않은 수익을 가져가는 길, 6회차 G2)
    pub income_unlock_secs: u32,
}

/// G-020 상위 채무자 그룹 캐시 한 줄. outstanding 0이면 빈 줄
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug, Default, PartialEq)]
pub struct TopEntry {
    pub group_key: [u8; 32],
    pub outstanding: u64,
}

/// G-021 30일 칸 하나의 통계. 칸 번호는 유닉스 초 / 2,592,000(달력 달이 아니다). 고리 4칸을 돌려 쓴다
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace, Debug, Default, PartialEq)]
pub struct MonthStat {
    pub month: u32,
    /// 이 칸에 선지급한 채권의 액면 합
    pub advanced_face: u64,
    /// 이 칸에 연체로 표시된(상태가 연체로 바뀐) 선지급 채권의 돌아오지 않은 원금 합
    pub overdue_principal: u64,
    /// 이 칸에 감액 종결·이의 인용 취소로 닫힌 선지급 채권의 손실 합
    pub short_loss: u64,
    /// 이 칸에 전액 상환·감액 종결로 닫힌 선지급 채권 수
    pub closed: u32,
    /// 그 채권들의 선지급부터 (마지막) 입금일까지 일수 합
    pub collect_days: u64,
    /// 이 칸에 새로 등록된 채권 수
    pub new_notes: u32,
}

/// 채무자 그룹별 미상환 선지급 원금. 그룹 지문이 없는(확인되지 않은) 배들은 모두 '미확인' 그룹 하나로 묶인다.
#[account]
#[derive(InitSpace)]
pub struct Group {
    pub group_key: [u8; 32],
    pub outstanding: u64,
    pub bump: u8,
    /// 이 채무자의 결제 이력. 선지급한 채권에서만 쌓이고, 선박 계정의 같은 항목과 함께 움직인다.
    /// 지문이 0이 아닌(알려진) 채무자의 선지급 조건은 선박 점수가 아니라 이 점수로 정한다
    pub on_time: u32,
    pub late: u32,
    pub short_paid: u32,
    pub overdue_open: u32,
    pub defaults: u32,
    pub score: u16,
    /// G-042: 상각 뒤 회수(`recover_written_off`)가 들어온 채권 수. 부도 수·점수는 그대로 둔다
    pub recovered: u32,
    // ── 7회차 P4(끝에 덧붙임) ──
    /// G-020 대형 채무자(관리자 `set_group_large`). 켜져 있으면 그룹 한도가 `large_cap_bps`이고 상위 5개 합에서 빠진다
    pub large: bool,
    /// G-020 신용등급 확인 자료의 해시
    pub rating_hash: [u8; 32],
}

/// 세관 적재허가 한 건. 허가서 한 장에 발주 회사가 다른 품목이 함께 적힐 수 있으므로,
/// 허가 한 건에 채권(인보이스 한 줄)이 여럿 붙는다. 붙은 채권의 액면 합은 허가서의 금액합계를 넘지 못한다.
#[account]
#[derive(InitSpace)]
pub struct Permit {
    /// HMAC(등록부 비밀키, 적재허가번호 ‖ IMO). 체인 밖에서 만든다(tools/fingerprint.py)
    pub permit_key: [u8; 32],
    pub vessel_key: [u8; 32],
    /// 이 허가 건의 첫 채권을 올린 공급업체. 다른 공급업체는 같은 허가 건에 채권을 붙일 수 없다.
    /// 붙은 채권이 다 취소돼도(배정액 0) 그대로 남는다(다른 공급업체가 비워진 허가 건을 가져가지 못한다)
    pub supplier: Pubkey,
    /// 허가서의 금액합계. 첫 채권을 올릴 때 정해진다. 붙은 채권이 다 취소돼 배정액이 0이 되면 비워지고,
    /// 같은 공급업체가 다음에 올리는 줄이 고친 금액합계로 다시 정한다(그 밖에는 바뀌지 않는다)
    pub total_face: u64,
    /// 이 허가 건에 붙어 있는 채권의 액면 합. 취소된 채권(이의 인용, 선지급 전 취소)의 액면만 빠진다
    pub allocated: u64,
    /// 등록된 줄 수(취소돼도 줄지 않는다. 같은 줄 번호는 다시 쓸 수 없다)
    pub lines: u16,
    pub bump: u8,
}

/// 공급업체–채무자 쌍의 거래 기록. 첫 거래는 기록만 하고, 그 쌍의 채권이 입금으로 닫힌 뒤부터 매입 후보로 본다.
#[account]
#[derive(InitSpace)]
pub struct PairRecord {
    pub supplier: Pubkey,
    /// 채무자 그룹 지문(선지급 때 쓰는 것과 같은 값: 확인된 발주 회사, 없으면 배의 확정 그룹)
    pub group_key: [u8; 32],
    /// 이 쌍의 채권 중 입금으로 닫힌 건수: 금고로 전액 상환된 선지급 채권과, 제때 받았다고 신고한 금융 미사용 채권 중
    /// 검증 키 정족수가 은행 입금을 확인한 것. 공급업체 자신의 신고만으로는 세지 않는다
    pub closed_paid: u32,
    pub bump: u8,
    // ── 7회차 P4(끝에 덧붙임) ──
    /// G-019 쌍별 약정 한도(관리자 `set_pair_limit`). 0이면 한도 없음(`pair_limit_required`면 선지급하지 않는다)
    pub limit: u64,
    /// 이 쌍으로 선지급했고 아직 돌아오지 않은 원금(선지급 때 더하고, 상환·감액 종결·상각·분쟁 인정 취소 때 뺀다)
    pub outstanding: u64,
}

/// 후순위 지분. 토큰이 아니라 장부다(후순위는 여전사·정책 자금처럼 소수의 기관이 대는 돈이라 유통할 이유가 없다).
#[account]
#[derive(InitSpace)]
pub struct JuniorPosition {
    pub owner: Pubkey,
    pub shares: u64,
    pub bump: u8,
}

/// 공급업체별 적립 유보금. 그 공급업체의 채권이 부도나면 풀 공동 준비금보다 먼저 쓰이고,
/// 열린 채권이 없을 때 돌려받는다. 토큰은 준비금 금고에 있고 이 계정은 귀속만 적는다.
#[account]
#[derive(InitSpace)]
pub struct SupplierReserve {
    pub supplier: Pubkey,
    pub balance: u64,
    pub open_notes: u32,
    pub bump: u8,
    /// 이 공급업체 채권으로 선지급했고 아직 돌아오지 않은 원금
    pub outstanding: u64,
    // ── 7회차 P3(끝에 덧붙임) ──
    /// G-017 업체 부채: 감액 종결·분쟁 인정으로 선순위·후순위가 진 손실 중 아직 돌아오지 않은 몫(`book_supplier_debt`).
    /// `debt_senior`는 그중 선순위 몫(후순위 몫을 먼저 되돌리고 나중에 되돌린다)
    pub debt: u64,
    pub debt_senior: u64,
    /// G-022 이 업체의 열린 채권 액면 합(등록 때 더하고 닫히거나 취소될 때 뺀다). 유보금 상한의 바탕
    pub open_face: u64,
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
    /// HMAC(회원 공유 키, "VESSEL|IMO"). IMO 번호는 체인에 올라가지 않는다.
    pub vkey: [u8; 32],
    pub sanction_listed: bool,
    /// 심사에 쓴 제재 명단 파일의 해시
    pub list_hash: [u8; 32],
    pub screened_as_of: i64,
    /// 같은 심사 결과에 서명한 검증자 비트맵
    pub screen_votes: u8,
    /// 심사 때 검증자들이 함께 서명한 선적국 등급(FLAG_*)
    pub flag_tier: u8,
    /// 확정된 부산 기항 횟수
    pub calls_confirmed: u32,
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
    /// 공급업체가 스스로 신고한 수금(금융을 쓰지 않은 건). 조회에는 보이지만 점수에는 넣지 않는다.
    pub reported_paid: u32,
    pub reported_late: u32,
    /// 최근 확정 기항 시각(오래된 것부터). "다시 오는 배" 판정에 쓴다.
    pub recent_arrivals: [i64; 4],
    /// 심사 때 검증자들이 함께 서명한 채무자 그룹 지문(관리회사·실소유 회사 번호의 HMAC). 0이면 미확인
    pub group_key: [u8; 32],
    /// 정족수로 확정된 그룹. 선지급 한도는 이 그룹 단위로 센다
    pub confirmed_group: [u8; 32],
    /// 확정된 그룹이 바뀐 기준 시각. 이력 화면은 이 시각을 경계로 나눠 보여 준다
    pub group_since: i64,
    /// 심사가 정족수로 확정된 뒤 들어온 새 심사(기준일이 더 뒤). 정족수가 같은 값에 서명해야 위의 확정 심사를 바꾼다.
    /// 그 전까지 확정 심사(명단 여부, 선적국 등급, 그룹, 기준일)가 그대로 쓰인다
    pub pending_listed: bool,
    pub pending_list_hash: [u8; 32],
    pub pending_as_of: i64,
    pub pending_flag_tier: u8,
    pub pending_group_key: [u8; 32],
    pub pending_votes: u8,
    // ── 7회차 P4(끝에 덧붙임) ──
    /// G-045 미결 연체 중 돈 낼 회사(발주 회사)가 확인되지 않은 것만. 공유 화면의 배 경보는 이 값만 쓴다
    /// (확인된 채무자의 연체는 그 채무자 기록에 남고, 배에는 `overdue_open`으로만 남는다)
    pub overdue_open_unconfirmed: u32,
}

/// 기항 기록. (IMO, 입항 시각)마다 하나.
#[account]
#[derive(InitSpace)]
pub struct PortCall {
    pub vkey: [u8; 32],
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
    /// 같은 선장 키에 서명한 검증자 비트맵
    pub master_votes: u8,
    /// 선장 키가 정족수로 확정된 뒤 들어온 다른 키. 정족수가 같은 키에 서명해야 위의 확정 키를 바꾼다
    pub pending_master: Pubkey,
    pub pending_master_votes: u8,
    // ── 7회차 P4(끝에 덧붙임) ──
    /// G-045 입항이 확정된 순간의 미결 연체 중 채무자 미확인 건수(`Vessel::overdue_open_unconfirmed`)
    pub overdue_unconfirmed_at_arrival: u32,
}

/// 외항선 납품 채권 한 건(허가 건의 줄 하나).
#[account]
#[derive(InitSpace)]
pub struct Note {
    /// sha256(허가 지문 ‖ 줄 번호). 이 값이 PDA 시드라 같은 허가 건의 같은 줄은 두 번 등록되지 않는다.
    pub fingerprint: [u8; 32],
    pub supplier: Pubkey,
    pub vessel_key: [u8; 32],
    pub port_call: Pubkey,
    pub face: u64,
    pub delivery_ts: i64,
    pub due_ts: i64,
    pub doc_hash: [u8; 32],
    pub receipt_hash: [u8; 32],
    pub evidence: u8,
    /// 인보이스 수신인을 "선장 및 선주"로 한 주문인가
    pub owner_ordered: bool,
    pub status: u8,
    pub prev_status: u8,
    pub advance: u64,
    pub fee_bps: u16,
    pub repaid: u64,
    pub settled_ts: i64,
    pub bump: u8,
    /// 인수증·적재허가서를 원본과 대조했다고 서명한 검증자 비트맵
    pub doc_votes: u8,
    pub advanced_ts: i64,
    /// 돌아오지 않은 원금이 연체 원금(`impaired_principal`)에 들어가 인출용 순자산에서 빠져 있는가. 연체 상태뿐 아니라
    /// 입금 반영 기간 안에 연체 원금만 반영된 선지급 상태, 분쟁 상태에서도 참일 수 있다
    pub impaired: bool,
    /// 닫힐 때 실제로 붙은 수수료 기간 수
    pub fee_periods: u8,
    /// 선지급할 때 실제로 쓴 채무자 그룹(확인된 발주 회사, 없으면 배의 확정 그룹).
    /// 나중에 배의 그룹이 바뀌어도 이 채권은 이 그룹 한도에서 빠진다.
    /// 금융을 쓰지 않은 채권은 수금 신고 때 정한 공급업체–채무자 쌍의 채무자를 적는다(입금 확인 서명이 이 쌍에 들어간다)
    pub group_key: [u8; 32],
    /// 분쟁 제기에 서명한 검증자 비트맵. 정족수가 되어야 분쟁 상태가 된다
    pub dispute_votes: u8,
    /// 공급업체가 적은 발주 회사(돈 낼 회사)의 지문. 그룹 지문과 같은 방식의 HMAC이고 0이면 모름
    pub debtor_key: [u8; 32],
    /// 검증자 정족수가 서류(발주서 포함)를 원본과 대조했는가. 그래야 위 지문을 채무자로 쓴다
    pub debtor_confirmed: bool,
    /// 이 채권이 붙은 허가 건의 지문과 그 안의 줄 번호
    pub permit_key: [u8; 32],
    pub line: u16,
    /// 금융을 쓰지 않은 채권의 은행 입금을 확인했다고 서명한 검증자 비트맵(정족수가 되면 첫 거래 규칙에서 센다)
    pub paid_votes: u8,
    /// 중계·수취 은행 수수료로 인정한 부족분(허용폭 안). 받은 돈(`repaid`)과 더하면 액면이다
    pub bank_charge: u64,
    /// 매입 금융회사가 넣은 상환 중 가장 늦은 은행 입금일. 전액 입금·감액 종결의 정상·지연과 수수료 기간은 이 날로 센다
    pub paid_on: i64,
    /// 마지막으로 넣은 상환의 송금 참조 해시(은행 내역의 참조 번호를 해시한 값). 금융을 쓰지 않은 채권은
    /// 입금 확인 서명(`attest_paid_on`)이 적은 송금 참조 해시
    pub remit_ref: [u8; 32],
    /// G-008 금융을 쓰지 않은 채권의 입금 확인 서명(`attest_paid_on`)이 적은 은행 입금일. 첫 서명이 정하고 다음 서명은 같아야 한다.
    /// 0이면 입금일 없이 서명한 옛 경로(`attest_paid`, 업체 신고 시각으로 센다)이거나 서명 전이다
    pub paid_votes_on: i64,
    /// G-018 업체가 감액 종결에 동의한 최소 회수액(0이면 동의 없음)
    pub short_consent: u64,
    // ── 7회차 P2 심사 칸(끝에 덧붙임) ──
    /// 질문 ①~⑦의 대조 서명 비트(번호가 곧 자리, 0번은 비움). ②③은 인수증 해시(`receipt_hash`)를 대조한다
    pub q_votes: [u8; 8],
    /// ⑤ 발주서 해시
    pub po_hash: [u8; 32],
    /// ④ 선(기)적완료증명서 또는 허가서 적재완료여부 칸 사본의 해시
    pub loading_hash: [u8; 32],
    /// ⑦ 구매 약관·양도 제한 확인 자료의 해시
    pub terms_hash: [u8; 32],
    /// 양도 통지서 해시(G-051). 대조 서명은 받지 않는다
    pub notice_hash: [u8; 32],
    /// 매입 승인 서명 비트와 유효 기한(G-004·005)
    pub approve_votes: u8,
    pub approve_until: i64,
    /// 금융 미사용 표시(G-009). 되돌리지 않는다
    pub no_finance: bool,
    /// 보류 종류(G-007): 0 없음, 1 입금 미배분, 2 보완 대기. 보류를 둔 시각
    pub hold: u8,
    pub hold_since: i64,
    // ── 7회차 P3 돈의 길(끝에 덧붙임) ──
    /// G-043 손실 내역: 닫을 때 모자란 원금을 업체 유보금·공동 준비금(후순위)·선순위가 얼마씩 졌나
    pub loss_reserve: u64,
    pub loss_junior: u64,
    pub loss_senior: u64,
    /// 그 손실 중 되돌아온 돈의 합(되사기 대금 `receive_buyback`, 상각 뒤 회수 `recover_written_off`). 칸별로는
    /// `rec_senior`·`rec_junior`와 나머지(업체 유보금 몫)
    pub recovered: u64,
    /// G-042 상각 뒤 채무자에게서 받은 돈의 합(손실을 다 채우고 남은 몫은 업체에 간다). 액면 − 받은 돈까지만 받는다
    pub debtor_recovered: u64,
    /// G-017 이 채권의 남은 손실을 업체 부채로 옮겼다(되사기 대금은 더 받지 않는다)
    pub debt_booked: bool,
    /// 되돌아온 돈 중 선순위·후순위 칸 몫. 되사기는 후순위부터, 상각 뒤 회수는 선순위부터 채우므로 칸별로 센다
    pub rec_senior: u64,
    pub rec_junior: u64,
}
