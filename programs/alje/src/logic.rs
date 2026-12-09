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

/// 건당 수수료(bps, 액면 기준). 등급별 요율은 설정에 있다(`Params::fee_tier_bps`, A·B·C·D 순).
pub fn fee_bps(t: Tier, table: &[u16; 4]) -> u16 {
    match t {
        Tier::A => table[0],
        Tier::B => table[1],
        Tier::C => table[2],
        Tier::D => table[3],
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

/// 중계·수취 은행 수수료로 볼 수 있는 부족분의 상한: 설정값(`bank_charge_max`)과 액면의 0.5% 중 작은 쪽.
pub fn bank_charge_allow(face: u64, max: u64) -> u64 {
    max.min(face / 200)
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

/// 채권 지문: sha256(허가 지문 ‖ 줄 번호(리틀엔디언 u16)).
/// 허가 한 건에 인보이스가 여럿 붙을 수 있으므로 줄 번호까지 넣어야 채권 하나를 가리킨다.
pub fn note_fingerprint(permit_key: &[u8; 32], line: u16) -> [u8; 32] {
    let mut m = [0u8; 34];
    m[..32].copy_from_slice(permit_key);
    m[32..].copy_from_slice(&line.to_le_bytes());
    sha256(&m)
}

/// SHA-256(FIPS 180-4). 체인에서는 시스템 호출을 쓰고(lib.rs), 이 구현은 네이티브 실행과 시험에서 쓴다.
/// 둘의 결과가 같다는 것은 바이트코드 시험과 검증기 흐름이 확인한다.
pub fn sha256(msg: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] =
        [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    // 덧붙임: 0x80, 0으로 채움, 마지막 8바이트에 비트 길이
    let mut data = msg.to_vec();
    data.push(0x80);
    while data.len() % 64 != 56 {
        data.push(0);
    }
    data.extend_from_slice(&((msg.len() as u64) * 8).to_be_bytes());
    for block in data.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([block[4 * i], block[4 * i + 1], block[4 * i + 2], block[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let mut v = h;
        for i in 0..64 {
            let s1 = v[4].rotate_right(6) ^ v[4].rotate_right(11) ^ v[4].rotate_right(25);
            let ch = (v[4] & v[5]) ^ (!v[4] & v[6]);
            let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = v[0].rotate_right(2) ^ v[0].rotate_right(13) ^ v[0].rotate_right(22);
            let mj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
            let t2 = s0.wrapping_add(mj);
            v = [t1.wrapping_add(t2), v[0], v[1], v[2], v[3].wrapping_add(t1), v[4], v[5], v[6]];
        }
        for i in 0..8 {
            h[i] = h[i].wrapping_add(v[i]);
        }
    }
    let mut out = [0u8; 32];
    for i in 0..8 {
        out[4 * i..4 * i + 4].copy_from_slice(&h[i].to_be_bytes());
    }
    out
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
    fn bank_charge_allowance_is_the_smaller_of_the_setting_and_half_a_percent() {
        assert_eq!(bank_charge_allow(10_000_000_000, 30_000_000), 30_000_000);
        assert_eq!(bank_charge_allow(1_000_000_000, 30_000_000), 5_000_000);
        assert_eq!(bank_charge_allow(10_000_000_000, 0), 0);
        assert_eq!(bank_charge_allow(199, u64::MAX), 0);
        // 허용폭 안의 부족분은 업체 몫에서만 빠진다(원금·수수료·준비금은 그대로)
        let face = 10_000_000_000;
        let adv = advance_amount(face, 7_500);
        let full = waterfall(face, adv, face, 180, 3_000, 100);
        let short = waterfall(face, adv, face - 25_000_000, 180, 3_000, 100);
        assert_eq!((short.pool_principal, short.senior_yield, short.protocol_fee, short.reserve), (full.pool_principal, full.senior_yield, full.protocol_fee, full.reserve));
        assert_eq!(short.to_supplier, full.to_supplier - 25_000_000);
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

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn sha256_matches_known_vectors() {
        // FIPS 180-4 예제(빈 입력, "abc", 두 블록에 걸치는 56바이트)
        assert_eq!(hex(&sha256(b"")), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(hex(&sha256(b"abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(
            hex(&sha256(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn note_fingerprint_depends_on_permit_and_line() {
        // tools/test_tools.py의 같은 이름 시험과 같은 값이어야 한다(체인 밖 도구와 프로그램이 같은 지문을 만든다)
        let pk: [u8; 32] = core::array::from_fn(|i| i as u8);
        assert_eq!(hex(&note_fingerprint(&pk, 1)), "f111dba7ff399b0ec0f076b0859a035b8286d233517602d41a2dab7c7d1bbbca");
        assert_eq!(hex(&note_fingerprint(&pk, 258)), "6f8f8aa9199ab9d6304d9eccef549d5cbb3a4dcbc129331879bb8f8739097457");
        assert_ne!(note_fingerprint(&pk, 1), note_fingerprint(&pk, 2));
        assert_ne!(note_fingerprint(&pk, 1), note_fingerprint(&[9; 32], 1));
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
