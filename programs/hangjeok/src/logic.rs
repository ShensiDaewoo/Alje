//! 체인 상태와 무관한 순수 계산. 전부 네이티브 단위 테스트로 검증한다.

pub const BPS: u64 = 10_000;
pub const DAY: i64 = 86_400;

/// IMO 번호 검증: 7자리, 앞 6자리에 7..2를 곱해 더한 값의 끝자리가 마지막 자리와 같아야 한다.
pub fn imo_valid(imo: u32) -> bool {
    if !(1_000_000..=9_999_999).contains(&imo) {
        return false;
    }
    let mut n = imo;
    let check = n % 10;
    n /= 10;
    let mut sum = 0u32;
    for w in 2..=7 {
        sum += (n % 10) * w;
        n /= 10;
    }
    sum % 10 == check
}

/// 선박 계정에 쌓이는 결제 이력.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct History {
    pub on_time: u32,
    pub late: u32,
    pub short_paid: u32,
    pub overdue_open: u32,
    pub defaults: u32,
}

pub const SCORE_START: i64 = 500;
pub const SCORE_MAX: i64 = 1000;

/// 선박 점수(0~1000). 이력이 없으면 500에서 시작한다.
/// 분쟁 중인 건은 어느 항목에도 들어오지 않으므로 점수에 영향이 없다.
pub fn score(h: &History) -> u16 {
    let bonus = (h.on_time as i64 * 40).min(400);
    let s = SCORE_START + bonus
        - h.late as i64 * 60
        - h.short_paid as i64 * 40
        - h.overdue_open as i64 * 150
        - h.defaults as i64 * 300;
    s.clamp(0, SCORE_MAX) as u16
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tier {
    A,
    B,
    C,
    /// 선지급 불가
    D,
}

pub fn tier(score: u16) -> Tier {
    match score {
        700..=u16::MAX => Tier::A,
        500..=699 => Tier::B,
        300..=499 => Tier::C,
        _ => Tier::D,
    }
}

pub const EVIDENCE_NONE: u8 = 0;
/// 직인된 인수증 사진의 해시만 있는 경우
pub const EVIDENCE_DOC: u8 = 1;
/// 정박 중 선장 키로 직접 서명한 경우
pub const EVIDENCE_MASTER: u8 = 2;

/// 선지급 비율(bps). 선지급할 수 없으면 None.
/// `extra_haircut_bps`는 선적국 등급과 소유자 명의 미충족에서 오는 추가 삭감 합계다.
pub fn advance_bps(t: Tier, evidence: u8, doc_only_haircut_bps: u16, extra_haircut_bps: u16) -> Option<u16> {
    let base: u16 = match t {
        Tier::A => 9_000,
        Tier::B => 8_500,
        Tier::C => 8_000,
        Tier::D => return None,
    };
    let rate = match evidence {
        EVIDENCE_MASTER => base,
        EVIDENCE_DOC => base.saturating_sub(doc_only_haircut_bps),
        _ => return None,
    };
    Some(rate.saturating_sub(extra_haircut_bps))
}

/// 건당 수수료(bps, 액면 기준).
pub fn fee_bps(t: Tier) -> u16 {
    match t {
        Tier::A => 120,
        Tier::B => 180,
        Tier::C => 250,
        Tier::D => 0,
    }
}

fn mul_bps(x: u64, bps: u16) -> u64 {
    ((x as u128) * (bps as u128) / (BPS as u128)) as u64
}

pub fn advance_amount(face: u64, bps: u16) -> u64 {
    mul_bps(face, bps)
}

/// 상환금 배분 결과. `pool_principal + senior_yield`는 금고에 남고 나머지는 금고에서 나간다.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Split {
    pub pool_principal: u64,
    pub senior_yield: u64,
    pub protocol_fee: u64,
    pub reserve: u64,
    pub to_supplier: u64,
    /// 선지급 원금 중 회수하지 못한 금액
    pub loss: u64,
}

/// 워터폴: 선지급 원금 → 수수료(운영 몫, 선순위 수익) → 준비금 → 공급자(유보금 반환).
/// 상환액이 모자라면 공급자 몫부터 줄고, 원금까지 모자라면 `loss`가 생긴다.
pub fn waterfall(
    face: u64,
    advance: u64,
    repaid: u64,
    fee_bps: u16,
    protocol_fee_share_bps: u16,
    reserve_bps: u16,
) -> Split {
    let mut left = repaid;
    let pool_principal = left.min(advance);
    left -= pool_principal;
    let loss = advance - pool_principal;

    let fee = left.min(mul_bps(face, fee_bps));
    left -= fee;
    let protocol_fee = mul_bps(fee, protocol_fee_share_bps);
    let senior_yield = fee - protocol_fee;

    let reserve = left.min(mul_bps(face, reserve_bps));
    left -= reserve;

    Split { pool_principal, senior_yield, protocol_fee, reserve, to_supplier: left, loss }
}

/// 상환 때 공급업체 몫에서 따로 쌓아 둘 금액.
pub fn supplier_hold(to_supplier: u64, face: u64, hold_bps: u16) -> u64 {
    to_supplier.min(mul_bps(face, hold_bps))
}

/// 손실 배분. 그 공급업체가 쌓아 둔 유보금 → 풀 공동 준비금 → 선순위 순이다.
/// 다른 공급업체의 적립분은 돌려줄 돈이라 건드리지 않는다(`pooled_available`에 들어 있지 않다).
/// 돌려주는 값: (공급업체 유보금에서, 공동 준비금에서, 선순위 손실)
pub fn cover_loss_layers(loss: u64, supplier_balance: u64, pooled_available: u64) -> (u64, u64, u64) {
    let from_supplier = loss.min(supplier_balance);
    let from_pooled = (loss - from_supplier).min(pooled_available);
    (from_supplier, from_pooled, loss - from_supplier - from_pooled)
}

/// 예치금에 대해 발행할 지분 수. 첫 예치는 1:1.
pub fn shares_for_deposit(amount: u64, total_shares: u64, nav: u64) -> Option<u64> {
    if total_shares == 0 || nav == 0 {
        return Some(amount);
    }
    u64::try_from((amount as u128) * (total_shares as u128) / (nav as u128)).ok()
}

/// 지분을 태웠을 때 돌려줄 금액.
pub fn amount_for_shares(shares: u64, total_shares: u64, nav: u64) -> Option<u64> {
    if total_shares == 0 {
        return None;
    }
    u64::try_from((shares as u128) * (nav as u128) / (total_shares as u128)).ok()
}

/// 수수료 기간 수. 선지급부터 닫힐 때까지 시작된 기간마다 한 번, 최소 1번 최대 `MAX_FEE_PERIODS`번.
pub const MAX_FEE_PERIODS: i64 = 12;
pub fn fee_periods(elapsed_secs: i64, period_secs: u32) -> u8 {
    let p = (period_secs as i64).max(1);
    let e = elapsed_secs.max(0);
    ((e + p - 1) / p).clamp(1, MAX_FEE_PERIODS) as u8
}

/// 주어진 시각들 가운데 최근 `window` 안에 든 것의 수.
pub fn calls_within(arrivals: &[i64], now: i64, window_secs: u32) -> u32 {
    arrivals.iter().filter(|&&a| a > 0 && now - a <= window_secs as i64).count() as u32
}

/// 한 선박에 몰릴 수 있는 한도.
pub fn vessel_cap(nav: u64, cap_bps: u16) -> u64 {
    mul_bps(nav, cap_bps)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imo_checksum() {
        // 9074729: 9*7+0*6+7*5+4*4+7*3+2*2 = 139 → 9
        assert!(imo_valid(9074729));
        assert!(imo_valid(9321483));
        assert!(!imo_valid(9074728));
        assert!(!imo_valid(123456));
        assert!(!imo_valid(12345678));
    }

    #[test]
    fn score_moves_with_history() {
        let mut h = History::default();
        assert_eq!(score(&h), 500);
        h.on_time = 5;
        assert_eq!(score(&h), 700);
        assert_eq!(tier(score(&h)), Tier::A);
        h.on_time = 50; // 가점 상한
        assert_eq!(score(&h), 900);
        h.overdue_open = 1;
        h.late = 2;
        assert_eq!(score(&h), 900 - 150 - 120);
        h.defaults = 3;
        assert_eq!(score(&h), 0);
        assert_eq!(tier(0), Tier::D);
    }

    #[test]
    fn overdue_blocks_new_vessel() {
        // 이력 없는 선박이 한 번 연체하면 C, 부도 한 번이면 D
        let h = History { overdue_open: 1, ..Default::default() };
        assert_eq!(tier(score(&h)), Tier::C);
        let h = History { defaults: 1, ..Default::default() };
        assert_eq!(tier(score(&h)), Tier::D);
        assert_eq!(advance_bps(Tier::D, EVIDENCE_MASTER, 1000, 0), None);
    }

    #[test]
    fn evidence_sets_rate() {
        assert_eq!(advance_bps(Tier::B, EVIDENCE_MASTER, 1000, 0), Some(8_500));
        assert_eq!(advance_bps(Tier::B, EVIDENCE_DOC, 1000, 0), Some(7_500));
        assert_eq!(advance_bps(Tier::A, EVIDENCE_NONE, 1000, 0), None);
        // 선적국 등급·소유자 명의 미충족은 같은 증빙에서 추가로 깎는다
        assert_eq!(advance_bps(Tier::B, EVIDENCE_MASTER, 1000, 1_000), Some(7_500));
        assert_eq!(advance_bps(Tier::B, EVIDENCE_DOC, 1000, 1_000), Some(6_500));
        assert_eq!(advance_bps(Tier::C, EVIDENCE_DOC, 1000, 9_000), Some(0));
    }

    #[test]
    fn waterfall_full_repay_conserves() {
        let face = 10_000_000_000; // 10,000.000000
        let adv = advance_amount(face, 8_500);
        let s = waterfall(face, adv, face, 180, 3_000, 100);
        assert_eq!(s.loss, 0);
        assert_eq!(s.pool_principal, adv);
        assert_eq!(s.senior_yield + s.protocol_fee, 180_000_000);
        assert_eq!(s.protocol_fee, 54_000_000);
        assert_eq!(s.reserve, 100_000_000);
        assert_eq!(
            s.pool_principal + s.senior_yield + s.protocol_fee + s.reserve + s.to_supplier,
            face
        );
        // 공급자는 선지급과 잔액을 합쳐 액면에서 수수료·준비금만 뺀 금액을 받는다
        assert_eq!(adv + s.to_supplier, face - 180_000_000 - 100_000_000);
    }

    #[test]
    fn waterfall_short_pay_hits_supplier_first() {
        let face = 10_000_000_000;
        let adv = advance_amount(face, 8_500);
        // 5% 깎여 들어온 경우: 공급자 몫만 줄고 풀은 온전하다
        let s = waterfall(face, adv, 9_500_000_000, 180, 3_000, 100);
        assert_eq!(s.loss, 0);
        assert_eq!(s.pool_principal, adv);
        assert_eq!(s.to_supplier, 9_500_000_000 - adv - 180_000_000 - 100_000_000);
        // 선지급보다 적게 들어온 경우: 손실 발생, 수수료·준비금·공급자 몫은 0
        let s = waterfall(face, adv, 8_000_000_000, 180, 3_000, 100);
        assert_eq!(s.loss, 500_000_000);
        assert_eq!((s.senior_yield, s.protocol_fee, s.reserve, s.to_supplier), (0, 0, 0, 0));
    }

    #[test]
    fn waterfall_never_creates_money() {
        let mut x: u64 = 0x9E37_79B9_7F4A_7C15;
        for _ in 0..20_000 {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            let face = 1 + x % 50_000_000_000;
            let bps = [7_000u16, 7_500, 8_000, 8_500, 9_000][(x >> 20) as usize % 5];
            let adv = advance_amount(face, bps);
            let repaid = (x >> 8) % (face * 2);
            let s = waterfall(face, adv, repaid, 250, 3_000, 100);
            assert_eq!(
                s.pool_principal + s.senior_yield + s.protocol_fee + s.reserve + s.to_supplier,
                repaid
            );
            assert_eq!(s.pool_principal + s.loss, adv);
        }
    }

    #[test]
    fn loss_cover_order() {
        // 공급업체 유보금 → 공동 준비금 → 선순위
        assert_eq!(cover_loss_layers(500, 800, 1_000), (500, 0, 0));
        assert_eq!(cover_loss_layers(500, 200, 1_000), (200, 300, 0));
        assert_eq!(cover_loss_layers(500, 200, 100), (200, 100, 200));
        assert_eq!(cover_loss_layers(500, 0, 0), (0, 0, 500));
        assert_eq!(cover_loss_layers(0, 50, 50), (0, 0, 0));
    }

    #[test]
    fn supplier_hold_is_capped_by_what_the_supplier_gets() {
        assert_eq!(supplier_hold(1_220, 10_000, 200), 200);
        assert_eq!(supplier_hold(150, 10_000, 200), 150);
        assert_eq!(supplier_hold(0, 10_000, 200), 0);
        assert_eq!(supplier_hold(1_000, 10_000, 0), 0);
    }

    #[test]
    fn loss_layers_never_create_or_lose_money() {
        let mut x: u64 = 0xD1B5_4A32_D192_ED03;
        for _ in 0..20_000 {
            x ^= x << 13; x ^= x >> 7; x ^= x << 17;
            let loss = x % 1_000_000;
            let sup = (x >> 11) % 600_000;
            let pool = (x >> 23) % 600_000;
            let (a, b, c) = cover_loss_layers(loss, sup, pool);
            assert_eq!(a + b + c, loss);
            assert!(a <= sup && b <= pool);
            // 앞 층이 남아 있으면 뒤 층은 쓰이지 않는다
            if a < loss.min(sup) || (b > 0 && a < sup) { panic!("순서 위반"); }
            if c > 0 { assert_eq!((a, b), (sup, pool)); }
        }
    }

    #[test]
    fn fee_periods_count_started_periods() {
        let p = 60 * 86_400;
        assert_eq!(fee_periods(0, p), 1);
        assert_eq!(fee_periods(40 * DAY, p), 1);
        assert_eq!(fee_periods(60 * DAY, p), 1);
        assert_eq!(fee_periods(60 * DAY + 1, p), 2);
        assert_eq!(fee_periods(155 * DAY, p), 3);
        assert_eq!(fee_periods(10_000 * DAY, p), 12);
        assert_eq!(fee_periods(-5, p), 1);
        assert_eq!(fee_periods(100, 0), 12);
    }

    #[test]
    fn recent_calls_only() {
        let now = 1_000 * DAY;
        let a = [0, now - 400 * DAY, now - 300 * DAY, now - DAY];
        assert_eq!(calls_within(&a, now, 365 * 86_400), 2);
        assert_eq!(calls_within(&a, now, 500 * 86_400), 3);
        assert_eq!(calls_within(&[0; 4], now, u32::MAX), 0);
    }

    #[test]
    fn shares_roundtrip() {
        assert_eq!(shares_for_deposit(1_000, 0, 0), Some(1_000));
        // 수익이 쌓여 순자산이 10% 늘면 같은 돈으로 받는 지분이 줄어든다
        assert_eq!(shares_for_deposit(1_100, 1_000, 1_100), Some(1_000));
        assert_eq!(amount_for_shares(1_000, 2_000, 2_200), Some(1_100));
        assert_eq!(amount_for_shares(1, 0, 0), None);
    }
}
