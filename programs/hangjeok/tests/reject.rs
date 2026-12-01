//! 거절되어야 하는 것들이 실제로 거절되는지.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

const IMO: u32 = 9074729;
const IMO2: u32 = 9321483;

#[tokio::test]
async fn same_fingerprint_cannot_be_registered_twice() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (a, _) = e.supplier().await;
    let (b, _) = e.supplier().await;
    e.register60(&a, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    // 같은 적재허가번호에서 나온 지문으로 다른 공급자가 다시 등록을 시도한다
    let r = e.register60(&b, 1, IMO, arrival, 10_000 * USDC).await;
    assert!(r.is_err());
    let n = e.note(1).await;
    assert_eq!(n.supplier, a.pubkey());
    assert_eq!(e.config().await.note_count, 1);
}

#[tokio::test]
async fn sanctioned_vessel_is_refused() {
    let mut e = Env::new().await;
    let arrival = e.now - DAY;
    e.open_vessel(IMO).await.unwrap();
    e.screen(0, IMO, true).await.unwrap();
    e.screen(1, IMO, true).await.unwrap();
    e.port_call(0, IMO, arrival).await.unwrap();
    e.port_call(1, IMO, arrival).await.unwrap();
    let (s, _) = e.supplier().await;
    assert_err(e.register60(&s, 1, IMO, arrival, 1_000 * USDC).await, HjError::VesselSanctioned);
}

#[tokio::test]
async fn one_attestor_is_not_enough() {
    let mut e = Env::new().await;
    let arrival = e.now - DAY;
    let (s, _) = e.supplier().await;
    e.open_vessel(IMO).await.unwrap();
    e.screen(0, IMO, false).await.unwrap();
    e.port_call(0, IMO, arrival).await.unwrap();
    e.port_call(1, IMO, arrival).await.unwrap();
    // 제재 심사에 한 곳만 서명
    assert_err(e.register60(&s, 1, IMO, arrival, 1_000 * USDC).await, HjError::ScreeningStale);

    // 심사는 두 곳, 입항은 한 곳만 서명
    e.open_vessel(IMO2).await.unwrap();
    e.screen(0, IMO2, false).await.unwrap();
    e.screen(2, IMO2, false).await.unwrap();
    e.port_call(2, IMO2, arrival).await.unwrap();
    assert_err(e.register60(&s, 2, IMO2, arrival, 1_000 * USDC).await, HjError::PortCallUnattested);
}

#[tokio::test]
async fn disagreeing_attestors_do_not_add_up() {
    let mut e = Env::new().await;
    let arrival = e.now - DAY;
    let (s, _) = e.supplier().await;
    e.open_vessel(IMO).await.unwrap();
    // 한 곳은 "명단에 없음", 다른 곳은 "명단에 있음": 표가 합쳐지지 않는다
    e.screen(0, IMO, false).await.unwrap();
    e.screen(1, IMO, true).await.unwrap();
    e.port_call(0, IMO, arrival).await.unwrap();
    e.port_call(1, IMO, arrival).await.unwrap();
    assert_err(e.register60(&s, 1, IMO, arrival, 1_000 * USDC).await, HjError::ScreeningStale);
    assert_eq!(e.vessel(IMO).await.screen_votes.count_ones(), 1);
}

#[tokio::test]
async fn outsider_cannot_attest() {
    let mut e = Env::new().await;
    e.open_vessel(IMO).await.unwrap();
    let (stranger, _) = e.wallet(0).await;
    let now = e.now;
    assert_err(e.screen_by(&stranger, IMO, false, now).await, HjError::NotAttestor);
}

#[tokio::test]
async fn delivery_must_fall_inside_the_port_call() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let now = e.now;
    // 입항 전 납품
    assert_err(e.register(&s, 1, IMO, arrival, USDC, arrival - 3_600, now + 60 * DAY).await, HjError::OutsidePortCall);
    // 출항이 증명된 뒤의 납품
    let departure = now - 6 * 3_600;
    e.depart(0, IMO, arrival, departure).await.unwrap();
    e.depart(1, IMO, arrival, departure).await.unwrap();
    assert_err(e.register(&s, 2, IMO, arrival, USDC, now - 3_600, now + 60 * DAY).await, HjError::OutsidePortCall);
    // 정박 중 납품은 통과
    e.register(&s, 3, IMO, arrival, USDC, departure - 3_600, now + 60 * DAY).await.unwrap();
}

#[tokio::test]
async fn stale_screening_and_bad_tenor() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let now = e.now;
    assert_err(e.register(&s, 1, IMO, arrival, USDC, now, now + 3 * DAY).await, HjError::BadTenor);
    assert_err(e.register(&s, 2, IMO, arrival, USDC, now, now + 200 * DAY).await, HjError::BadTenor);
    // 심사 유효 기간(30일)이 지나면 새 심사 없이는 등록할 수 없다
    e.advance_days(31).await;
    let now = e.now;
    let arrival2 = now - DAY;
    e.port_call(0, IMO, arrival2).await.unwrap();
    e.port_call(1, IMO, arrival2).await.unwrap();
    assert_err(e.register(&s, 3, IMO, arrival2, USDC, now, now + 60 * DAY).await, HjError::ScreeningStale);
}

#[tokio::test]
async fn only_an_attestor_can_open_a_vessel() {
    let mut e = Env::new().await;
    let (stranger, _) = e.wallet(0).await;
    assert_err(e.open_vessel_by(&stranger, IMO).await, HjError::NotAttestor);
    e.open_vessel(IMO).await.unwrap();
    // 같은 선박 지문으로는 두 번 열 수 없다
    assert!(e.open_vessel(IMO).await.is_err());
    // 체인에는 IMO가 아니라 지문만 있다
    let v = e.vessel(IMO).await;
    assert_eq!(v.vkey, vkey(IMO));
    assert!(!v.vkey.windows(4).any(|w| w == IMO.to_le_bytes()), "지문에 IMO가 그대로 드러나면 안 된다");
}

#[tokio::test]
async fn master_signature_rules() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, USDC).await.unwrap();
    let master = Keypair::new();
    let impostor = Keypair::new();
    // 키가 등록되기 전에는 누구도 선장으로 서명할 수 없다
    assert_err(e.countersign(&impostor, 1, IMO, arrival).await, HjError::BadMasterKey);
    e.enroll_master(IMO, arrival, &master.pubkey()).await.unwrap();
    assert_err(e.countersign(&impostor, 1, IMO, arrival).await, HjError::BadMasterKey);
    // 배가 떠난 뒤에는 진짜 선장 키로도 서명할 수 없다
    let departure = e.now;
    e.depart(0, IMO, arrival, departure).await.unwrap();
    e.depart(1, IMO, arrival, departure).await.unwrap();
    assert_err(e.countersign(&master, 1, IMO, arrival).await, HjError::VesselDeparted);
    assert_eq!(e.note(1).await.evidence, 0);
}

#[tokio::test]
async fn advance_needs_evidence_role_and_liquidity() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, s_token) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, 10_000 * USDC).await.unwrap();
    // 증빙 없음
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::NoEvidence);
    e.receipt(&s, 1).await.unwrap();
    // 풀이 비어 있음
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::InsufficientLiquidity);
    // 투자자 역할로는 채권을 등록할 수 없다
    let (inv, _, _) = e.investor(1_000 * USDC).await;
    assert_err(e.register60(&inv, 2, IMO, arrival, USDC).await, HjError::WrongRole);
    // 풀이 선지급액보다 작음
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::InsufficientLiquidity);
}

#[tokio::test]
async fn single_vessel_cap_is_enforced() {
    let mut p = default_params();
    p.vessel_cap_bps = 500; // 순자산의 5%
    let mut e = Env::with_params(p).await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, s_token) = e.supplier().await;
    e.investor(100_000 * USDC).await;
    // 한도 5,000. 첫 건 4,000 × 75% = 3,000은 통과
    e.register60(&s, 1, IMO, arrival, 4_000 * USDC).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    e.advance(&s, &s_token, 1, IMO).await.unwrap();
    // 둘째 건 4,000 × 75% = 3,000을 더하면 6,000으로 한도를 넘는다
    e.register60(&s, 2, IMO, arrival, 4_000 * USDC).await.unwrap();
    e.receipt(&s, 2).await.unwrap();
    assert_err(e.advance(&s, &s_token, 2, IMO).await, HjError::VesselCapExceeded);
    assert_eq!(e.vessel(IMO).await.outstanding, 3_000 * USDC);
}

#[tokio::test]
async fn only_admin_and_only_owner() {
    let mut e = Env::new().await;
    let arrival = e.vessel_in_port(IMO).await;
    let (s, _) = e.supplier().await;
    let (other, _) = e.supplier().await;
    e.register60(&s, 1, IMO, arrival, USDC).await.unwrap();
    // 남의 채권에 인수증을 붙일 수 없다
    assert_err(e.receipt(&other, 1).await, HjError::Unauthorized);
    // 남의 채권을 "받았다"고 기록할 수 없다
    assert_err(e.record_payment(&other, 1, IMO, USDC).await, HjError::Unauthorized);
    // 아직 만기 전이면 연체로 표시할 수 없다
    assert_err(e.mark_overdue(1, IMO).await, HjError::NotYetDue);
    // 비활성 회원은 등록할 수 없다
    let admin = e.admin.insecure_clone();
    let i = ix(
        hangjeok::accounts::SetMemberActive { admin: admin.pubkey(), config: config_pda(), member: member_pda(&s.pubkey()) },
        hangjeok::instruction::SetMemberActive { active: false },
    );
    e.send(&[i], &[&admin]).await.unwrap();
    assert_err(e.register60(&s, 2, IMO, arrival, USDC).await, HjError::MemberInactive);
    // 관리자가 아닌 사람은 회원을 등록할 수 없다
    let stranger = Keypair::new();
    let i = ix(
        hangjeok::accounts::RegisterMember {
            admin: other.pubkey(),
            config: config_pda(),
            member: member_pda(&stranger.pubkey()),
            system_program: anchor_lang::system_program::ID,
        },
        hangjeok::instruction::RegisterMember { wallet: stranger.pubkey(), role: ROLE_SUPPLIER, id_hash: [0; 32] },
    );
    assert_err(e.send(&[i], &[&other]).await, HjError::Unauthorized);
}
