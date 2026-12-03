//! 공개 자료로 한 척을 처음부터 끝까지 재현한다.
//!
//! 기항 사실(입항·출항 시각)은 해양수산부 PORT-MIS 공개 조회에서 받은 `data/portmis/calls.csv`의
//! 실제 기록을 그대로 읽는다(라이베리아 선적 컨테이너선 한 척, 2024-12 ~ 2025-10 부산 신항 6회).
//! 이 시험에서 그 배는 "시연선 V-01"이라고만 부른다. 공개 파일에서 그 배의 줄은 PORT-MIS 선박 번호(`vessel` 열)로만 찾고,
//! 선명은 시험 어디에도 적지 않는다.
//! 채권(금액, 만기, 상환)과 선박 번호(IMO)는 모두 합성이고 그 배와 무관하다.
//! 그 배나 선사·대리점의 실제 결제 사실을 말하지 않는다.
//! 이 배는 공개 파일(calls.csv)에서 찾을 수 있다. 그래서 이 시험에는 합성 연체를 붙이지 않는다.
//! 연체가 남은 배의 입항 경보는 지어낸 시각의 합성선으로 history.rs에서 시험한다.
//!
//! 시험은 둘이다. 같은 실제 기항 시각을 두 설정으로 돌린다.
//! - `replay_on_the_captain_signature_path`: 관문 2에서는 쓰지 않는 경로(선장 서명, 85%). 예전 기본 설정 그대로 남겨 둔다.
//! - `replay_on_gate2_settings`: 관문 2 설정(돈 낼 회사를 확인한 송장만, 입항 확정에 공개 기록 대조 자리 0 필수,
//!   서류 대조는 심사 담당 두 사람(자리 1·2), 첫 거래는 은행 입금 확인 서명으로 닫힌 뒤에만 선지급.
//!   첫 거래의 대조는 입금이 들어온 날 하고 같은 날 신고와 입금 확인까지 마친다(기획서 3.5))과
//!   첫해 조건(B등급 수수료 1.2%, 준비금 0.5%, 수신인이 발주 법인이라 70%). 상환은 관리자가 은행 입금일을 적어 넣는다.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::logic::{note_fingerprint, sha256, EVIDENCE_DOC};
use hangjeok::state::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

/// 합성 IMO(체크섬만 맞춘 값). 실제 배와 겹치는지 확인하지 않았다.
const IMO: u32 = 9074729;
/// 공개 파일(calls.csv)에서 입항·출항 시각을 찾는 열쇠: PORT-MIS 선박 번호(`vessel` 열). 출력이나 채권·연체 기록에는 쓰지 않는다.
/// 아래의 채권은 합성이고 이 번호의 배와 무관하다.
const LOOKUP_ID: &str = "HOJY";
/// 시험 안에서 이 배를 부르는 이름
const DEMO_NAME: &str = "시연선 V-01";

/// "YYYY-MM-DD HH:MM"(한국 시각) → 유닉스 시각(UTC).
fn kst(s: &str) -> i64 {
    let n = |a: usize, b: usize| s[a..b].parse::<i64>().unwrap();
    let (y, m, d, hh, mm) = (n(0, 4), n(5, 7), n(8, 10), n(11, 13), n(14, 16));
    // 그레고리력 날짜 → 1970-01-01부터의 일수
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    days * DAY + hh * 3_600 + mm * 60 - 9 * 3_600
}

/// calls.csv에서 시연선 V-01의 (입항, 출항)을 시간순으로 읽는다.
fn calls() -> Vec<(i64, i64)> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/portmis/calls.csv");
    let text = std::fs::read_to_string(path).expect("data/portmis/calls.csv가 없다");
    let mut lines = text.lines();
    let header: Vec<&str> = lines.next().unwrap().split(',').collect();
    let col = |name: &str| header.iter().position(|h| *h == name).unwrap();
    let (i_id, i_arr, i_dep) = (col("vessel"), col("arr"), col("dep"));
    let mut out: Vec<(i64, i64)> = lines
        .map(|l| l.split(',').collect::<Vec<_>>())
        .filter(|f| f.len() > i_dep && f[i_id] == LOOKUP_ID)
        .map(|f| (kst(f[i_arr]), kst(f[i_dep])))
        .collect();
    out.sort();
    out
}

/// 검증자 두 곳이 심사(우선특권 인정 선적국)와 입항·출항을 증명한다. 출항은 나중에 따로 증명할 수 있게 뺀다.
async fn arrive(e: &mut Env, arrival: i64) {
    e.set_time(arrival + 3_600).await;
    e.screen_flag(0, IMO, false, FLAG_FAVORED).await.unwrap();
    e.screen_flag(1, IMO, false, FLAG_FAVORED).await.unwrap();
    e.port_call(0, IMO, arrival).await.unwrap();
    e.port_call(1, IMO, arrival).await.unwrap();
}

async fn depart(e: &mut Env, arrival: i64, departure: i64) {
    if e.now < departure + 60 {
        e.set_time(departure + 60).await;
    }
    e.depart(0, IMO, arrival, departure).await.unwrap();
    e.depart(1, IMO, arrival, departure).await.unwrap();
}

/// 관문 2에서는 쓰지 않는 경로(선장 서명). 선장 서명 85%로 선지급한다. 관문 2 설정으로 같은 기록을 돌리는 시험은 아래에 있다.
#[tokio::test]
async fn replay_on_the_captain_signature_path() {
    let c = calls();
    assert_eq!(c.len(), 6, "공개 자료에 {DEMO_NAME}의 부산 입항이 6번 있다");
    // 실제 체류 시간: 21.9, 28.0, 20.3, 31.7, 37.7, 33.9시간
    let stays: Vec<i64> = c.iter().map(|(a, d)| (d - a) / 60).collect();
    assert_eq!(stays, vec![1314, 1680, 1220, 1902, 2264, 2033]);

    let mut p = default_params();
    p.min_calls_for_advance = 2;
    let mut e = Env::with_params(p).await;
    e.set_time(c[0].0).await;
    e.investor(100_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (owner, owner_token) = e.admin_wallet(100_000 * USDC).await;
    e.open_vessel(IMO).await.unwrap();

    // 기항 1(2024-12-01): 처음 보는 배. 선용품 채권(합성)은 등록되지만 선지급은 안 된다.
    let (a1, d1) = c[0];
    arrive(&mut e, a1).await;
    e.set_time(a1 + 3 * 3_600).await;
    e.register(&s, 1, IMO, a1, 10_000 * USDC, a1 + 2 * 3_600, a1 + 2 * 3_600 + 60 * DAY).await.unwrap();
    e.receipt(&s, 1).await.unwrap();
    assert_err(e.advance(&s, &s_token, 1, IMO).await, HjError::VesselNotRecurring);
    // 그 배는 21.9시간 뒤 떠났다. 떠난 뒤의 납품은 이 기항에 붙일 수 없다.
    depart(&mut e, a1, d1).await;
    let late = d1 + 3_600;
    e.set_time(late).await;
    assert_err(e.register(&s, 9, IMO, a1, USDC, late, late + 60 * DAY).await, HjError::OutsidePortCall);
    // 금융을 쓰지 않은 1번 채권은 업체가 받았다고 신고한다(점수에는 들어가지 않는다).
    e.set_time(a1 + 30 * DAY).await;
    e.record_payment(&s, 1, IMO, 10_000 * USDC).await.unwrap();

    // 기항 2(2025-01-19): 1년 안의 두 번째 확정 기항. 이제 선지급 대상이다.
    let (a2, d2) = c[1];
    arrive(&mut e, a2).await;
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 2);
    let master = Keypair::new();
    e.enroll_master(IMO, a2, &master.pubkey()).await.unwrap();
    let delivery = a2 + 3 * 3_600;
    e.set_time(delivery).await;
    e.register(&s, 2, IMO, a2, 10_000 * USDC, delivery, delivery + 60 * DAY).await.unwrap();
    // 정박 중(실제 체류 28시간 안)에는 선장이 직접 서명할 수 있다
    e.countersign(&master, 2, IMO, a2).await.unwrap();
    e.advance(&s, &s_token, 2, IMO).await.unwrap();
    assert_eq!(e.note(2).await.advance, 8_500 * USDC, "우선특권 인정 선적국 + 선장 서명 = 85%");
    // 출항 직전에 실은 다른 채권은 등록만 해 두고, 선장 서명은 미처 받지 못했다
    e.set_time(d2 - 3_600).await;
    e.register(&s, 3, IMO, a2, USDC, d2 - 7_200, d2 - 7_200 + 60 * DAY).await.unwrap();
    depart(&mut e, a2, d2).await;
    // 배가 떠난 뒤에는 진짜 선장 키로도 서명할 수 없다(실제 체류 28시간이 서명 창이다)
    assert_err(e.countersign(&master, 3, IMO, a2).await, HjError::VesselDeparted);
    // 만기 안에 금고로 상환된다
    e.set_time(delivery + 55 * DAY).await;
    e.repay(&owner, &owner_token, &s_token, 2, IMO, 10_000 * USDC).await.unwrap();
    let v = e.vessel(IMO).await;
    assert_eq!((v.on_time, v.reported_paid, v.score), (1, 1, 540));

    // 기항 3~6(2025-03-11, 04-28, 07-21, 10-14): 실제 입항·출항 시각으로 기항만 확정한다(채권은 붙이지 않는다)
    for &(a, d) in &c[2..] {
        arrive(&mut e, a).await;
        let pc: PortCall = e.load(call_pda(IMO, a)).await;
        assert_eq!((pc.overdue_at_arrival, pc.outstanding_at_arrival), (0, 0));
        depart(&mut e, a, d).await;
    }
    let v = e.vessel(IMO).await;
    assert_eq!(v.calls_confirmed, 6);
    assert_eq!((v.on_time, v.late, v.overdue_open, v.defaults), (1, 0, 0, 0));
    // 최근 네 번의 확정 기항이 남아 있다(다시 오는 배 판정에 쓴다)
    assert_eq!(v.recent_arrivals, [c[2].0, c[3].0, c[4].0, c[5].0]);
}

// ───────────── 관문 2 설정으로 같은 실제 기항을 돌린다 ─────────────

/// 시험용 등록부 비밀키(매입 금융회사가 가진다). 실제 키가 아니다.
const REGISTRY_KEY: &[u8; 32] = b"replay-busan-test-registry-key!!";
/// 합성 허가번호. 세관 적재허가신청서(별지 제3호)의 신청번호 형식 YYYY-999X9999-99-99999를 따르고 연도는 2099다. 실제 허가 건이 아니다.
const PERMIT_1: &str = "2099-999Z9999-01-00001";
const PERMIT_2: &str = "2099-999Z9999-01-00002";

fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    if key.len() > 64 { k[..32].copy_from_slice(&sha256(key)) } else { k[..key.len()].copy_from_slice(key) }
    let inner: Vec<u8> = k.iter().map(|b| b ^ 0x36).chain(msg.iter().copied()).collect();
    let outer: Vec<u8> = k.iter().map(|b| b ^ 0x5c).chain(sha256(&inner)).collect();
    sha256(&outer)
}

/// 허가 지문 = HMAC-SHA256(등록부 비밀키, "정규화한 허가번호|IMO"). tools/fingerprint.py의 permit_key와 같은 계산이다.
/// 매입 금융회사가 원본 허가서의 허가번호와 IMO로 계산해 업체에 건넨다. IMO는 이 파일의 합성 IMO다.
fn permit_key(permit_no: &str) -> [u8; 32] {
    let p: String = permit_no.to_uppercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    hmac_sha256(REGISTRY_KEY, format!("{p}|{IMO:07}").as_bytes())
}

fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

/// 관문 2 설정(scripts/flow.mjs의 설정과 같은 값. 기간은 실제 날짜 단위)과 첫해 조건(낮춘 수수료, 준비금 0.5%)
fn gate2_params() -> Params {
    let mut p = default_params();
    p.min_calls_for_advance = 2;
    p.require_confirmed_debtor = true;
    p.port_attestor_mask = 0b001;
    p.min_paid_deals_before_advance = 1;
    p.unknown_debtor_haircut_bps = 500;
    p.fee_tier_bps = [80, 120, 180, 0];
    p.reserve_bps = 50;
    p.supplier_hold_bps = 200;
    p.vessel_cap_bps = 3_000;
    p.supplier_cap_bps = 3_000;
    p.group_cap_bps = 3_000;
    p.junior_min_bps = 1_500;
    p
}

#[tokio::test]
async fn replay_on_gate2_settings() {
    let c = calls();
    assert_eq!(c.len(), 6, "공개 자료에 {DEMO_NAME}의 부산 입항이 6번 있다");
    // 매입 금융회사가 계산하는 허가 지문과 채권 지문. 체인 밖 도구(tools/fingerprint.py, 같은 키·허가번호·IMO)와 같은 값이다
    let (pk1, pk2) = (permit_key(PERMIT_1), permit_key(PERMIT_2));
    assert_eq!(hex(&pk1), "a6c824d93eb7447995251f6ee0627233942106bec514a4b7ad9e58810193ae8a");
    assert_eq!(hex(&pk2), "3d4a4ea106c79a2e013ececf64feb68a7192182e58a6594f0aa917b6f6c40eec");
    let (f1, f2, f3) = (note_fingerprint(&pk1, 1), note_fingerprint(&pk2, 1), note_fingerprint(&pk2, 2));
    assert_eq!(hex(&f2), "14aac24e8aa390b3c93cc725cbb846021070f61419c46309c1c5a4a1b786795c");
    // 합성 발주 회사(돈 낼 회사)의 그룹 지문
    let buyer = gkey(41);

    let mut e = Env::with_params(gate2_params()).await;
    e.set_time(c[0].0).await;
    e.investor(100_000 * USDC).await;
    e.junior(10_000 * USDC).await;
    let (s, s_token) = e.supplier().await;
    let (admin, admin_token) = e.admin_wallet(100_000 * USDC).await;
    let (r1, r2) = (e.att[1].insecure_clone(), e.att[2].insecure_clone());
    e.open_vessel(IMO).await.unwrap();

    // 기항 1(2024-12-01): 이 업체와 이 발주 회사의 첫 거래. 금융은 쓰지 않는다. 서류(인수증·적재허가서·발주서)는 업체가 보관한다
    let (a1, d1) = c[0];
    arrive(&mut e, a1).await;
    let t1 = a1 + 3 * 3_600;
    e.set_time(t1).await;
    e.register_raw(&s, f1, pk1, 1, 2_000 * USDC, IMO, a1, 2_000 * USDC, t1 - 3_600, t1 - 3_600 + 60 * DAY, false, buyer).await.unwrap();
    e.attach_receipt_fp(&s, f1, [5; 32]).await.unwrap();
    // 처음 보는 배이고, 서류 대조 전이라 증빙도 없다
    assert_err(e.advance_fp(&s, &s_token, f1, IMO).await, HjError::NoEvidence);
    depart(&mut e, a1, d1).await;
    // 30일 뒤 입금이 들어온 날(기획서 3.5): 심사 담당 두 사람(자리 1·2)이 서류를 원본과 대조하고,
    // 같은 날 업체가 받았다고 신고하고, 두 사람이 은행 입금을 확인한다
    e.set_time(a1 + 30 * DAY).await;
    e.verify_doc_fp(&r1, f1).await.unwrap();
    e.verify_doc_fp(&r2, f1).await.unwrap();
    assert!(e.note_fp(f1).await.debtor_confirmed, "심사 담당 두 사람의 대조로 발주 회사가 확인된다");
    // 대조가 끝나도 기항이 한 번뿐인 배라 사지 않는다
    assert_err(e.advance_fp(&s, &s_token, f1, IMO).await, HjError::VesselNotRecurring);
    e.record_payment_fp(&s, f1, IMO, 2_000 * USDC).await.unwrap();
    // 업체 신고만으로는 입금으로 닫힌 거래가 아니다
    assert_eq!(e.pair(&s.pubkey(), &buyer).await.closed_paid, 0);
    e.attest_paid_fp(1, f1).await.unwrap();
    e.attest_paid_fp(2, f1).await.unwrap();
    assert_eq!(e.pair(&s.pubkey(), &buyer).await.closed_paid, 1);

    // 기항 2(2025-01-19): 같은 업체가 같은 발주 회사 앞으로 허가 한 건(금액합계 11,000)에 두 줄을 납품했다
    let (a2, d2) = c[1];
    arrive(&mut e, a2).await;
    assert_eq!(e.vessel(IMO).await.calls_confirmed, 2);
    let delivery = a2 + 3 * 3_600;
    let due = delivery + 60 * DAY;
    e.set_time(delivery + 3_600).await;
    e.register_raw(&s, f2, pk2, 1, 11_000 * USDC, IMO, a2, 10_000 * USDC, delivery, due, false, buyer).await.unwrap();
    e.register_raw(&s, f3, pk2, 2, 11_000 * USDC, IMO, a2, 1_000 * USDC, delivery, due, false, buyer).await.unwrap();
    // 줄 1: 서류를 심사 담당 두 사람이 대조한다
    e.attach_receipt_fp(&s, f2, [5; 32]).await.unwrap();
    e.verify_doc_fp(&r1, f2).await.unwrap();
    e.verify_doc_fp(&r2, f2).await.unwrap();
    // 줄 2: 정박 중 선장 서명만 받았다(관문 2에서는 쓰지 않는 경로). 발주 회사가 서류로 확인되지 않아 사지 않는다
    let master = Keypair::new();
    e.enroll_master(IMO, a2, &master.pubkey()).await.unwrap();
    e.countersign_fp(&master, f3, IMO, a2).await.unwrap();
    assert_err(e.advance_fp(&s, &s_token, f3, IMO).await, HjError::DebtorNotConfirmed);
    // 첫 거래가 은행 입금 확인으로 닫혀 있으므로 줄 1은 산다. 채무자 이력(첫 금융, 500점 B등급)으로 값을 매긴다: B 85% − 서류 대조 10%p − 수신인이 선장 및 선주가 아님 5%p = 70%, 수수료 1.2%
    e.advance_fp(&s, &s_token, f2, IMO).await.unwrap();
    let n2 = e.note_fp(f2).await;
    assert_eq!((n2.advance, n2.fee_bps, n2.group_key, n2.evidence), (7_000 * USDC, 120, buyer, EVIDENCE_DOC));
    let g = e.group(&buyer).await;
    assert_eq!((g.score, g.outstanding), (500, 7_000 * USDC));
    assert_eq!(e.balance(s_token).await, 7_000 * USDC);
    // 사지 않은 줄 2는 관리자가 선지급 전에 취소한다(허가 건 배정액에서 1,000이 빠진다)
    e.cancel_unadvanced_fp(&admin, f3).await.unwrap();
    let pm: Permit = e.load(permit_pda(&pk2)).await;
    assert_eq!((pm.total_face, pm.allocated, pm.lines), (11_000 * USDC, 10_000 * USDC, 2));
    depart(&mut e, a2, d2).await;

    // 상환: 은행 입금일은 납품 52일 뒤, 관리자(매입 금융회사)가 송금인을 맞춘 뒤 사흘 뒤에 금고에 넣는다(만기 전)
    let paid_on = delivery + 52 * DAY;
    e.set_time(paid_on + 3 * DAY).await;
    e.repay_fp(&admin, &admin_token, &s_token, f2, IMO, 10_000 * USDC, paid_on).await.unwrap();
    let n2 = e.note_fp(f2).await;
    assert_eq!((n2.status, n2.settled_ts, n2.fee_periods), (ST_REPAID, paid_on, 1));
    // 업체가 받은 합계 = 액면 10,000 − 수수료 120 − 준비금 50 − 유보 200
    assert_eq!(e.balance(s_token).await, 9_630 * USDC);
    assert_eq!(e.balance(fee_pda()).await, 36 * USDC);
    assert_eq!(e.config().await.pool_cash, 100_084 * USDC);
    let g = e.group(&buyer).await;
    assert_eq!((g.on_time, g.late, g.overdue_open, g.defaults, g.score, g.outstanding), (1, 0, 0, 0, 540, 0));
    let sr = e.sres(&s.pubkey()).await;
    assert_eq!((sr.balance, sr.open_notes, sr.outstanding), (200 * USDC, 0, 0));

    // 기항 3~6: 실제 입항·출항 시각으로 기항만 확정한다. 열린 채권이 없으니 입항 경보도 없다
    for &(a, d) in &c[2..] {
        arrive(&mut e, a).await;
        let pc: PortCall = e.load(call_pda(IMO, a)).await;
        assert_eq!((pc.overdue_at_arrival, pc.outstanding_at_arrival), (0, 0));
        depart(&mut e, a, d).await;
    }
    let v = e.vessel(IMO).await;
    assert_eq!(v.calls_confirmed, 6);
    assert_eq!((v.on_time, v.late, v.overdue_open, v.defaults, v.reported_paid, v.outstanding), (1, 0, 0, 0, 1, 0));
}
