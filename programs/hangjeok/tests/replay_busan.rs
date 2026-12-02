//! 공개 자료로 한 척을 처음부터 끝까지 재현한다.
//!
//! 기항 사실(입항·출항 시각)은 해양수산부 PORT-MIS 공개 조회에서 받은 `data/portmis/calls.csv`의
//! 실제 기록을 그대로 읽는다(라이베리아 선적 컨테이너선 한 척, 2024-12 ~ 2025-10 부산 신항 6회).
//! 이 시험에서 그 배는 "시연선 V-01"이라고만 부른다. 공개 파일에서 그 배의 줄은 PORT-MIS 선박 번호(`vessel` 열)로만 찾고,
//! 선명은 시험 어디에도 적지 않는다.
//! 채권(금액, 만기, 상환, 연체)과 선박 번호(IMO)는 모두 합성이고 그 배와 무관하다.
//! 그 배나 선사·대리점의 실제 결제 사실을 말하지 않는다.
mod common;
use common::*;
use hangjeok::errors::HjError;
use hangjeok::state::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

/// 합성 IMO(체크섬만 맞춘 값). 실제 배의 IMO가 아니다.
const IMO: u32 = 9074729;
/// 공개 파일(calls.csv)에서 입항·출항 시각을 찾는 열쇠: PORT-MIS 선박 번호(`vessel` 열). 출력이나 채권·연체 기록에는 쓰지 않는다.
/// 아래의 채권과 연체는 합성이고 이 번호의 배와 무관하다.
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

#[tokio::test]
async fn replay_one_real_vessel_from_public_port_records() {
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
    let (owner, owner_token) = e.wallet(100_000 * USDC).await;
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

    // 기항 3(2025-03-11)
    let (a3, d3) = c[2];
    arrive(&mut e, a3).await;
    depart(&mut e, a3, d3).await;
    // 기항 4(2025-04-28)에서 납품한 채권(합성)을 선지급하고, 이번에는 갚지 않았다고 가정한다.
    // 이 연체는 시연선 V-01에 얹은 가정이고 실제 배의 결제와 무관하다
    let (a4, d4) = c[3];
    arrive(&mut e, a4).await;
    let d4_delivery = a4 + 3_600 * 2;
    e.set_time(d4_delivery + 600).await;
    e.register(&s, 4, IMO, a4, 10_000 * USDC, d4_delivery, d4_delivery + 60 * DAY).await.unwrap();
    e.receipt(&s, 4).await.unwrap();
    e.advance(&s, &s_token, 4, IMO).await.unwrap();
    depart(&mut e, a4, d4).await;
    e.set_time(d4_delivery + 66 * DAY).await;
    e.mark_overdue(4, IMO).await.unwrap();

    // 기항 5(2025-07-21): 연체가 남은 채로 다시 들어온다. 입항이 확정되는 순간 경보가 남는다.
    let (a5, d5) = c[4];
    arrive(&mut e, a5).await;
    let pc: PortCall = e.load(call_pda(IMO, a5)).await;
    assert_eq!((pc.overdue_at_arrival, pc.outstanding_at_arrival), (1, 7_500 * USDC));
    // 업체가 이 경보를 보고 움직일 수 있는 시간은 실제 체류 37.7시간뿐이다
    assert_eq!((d5 - a5) / 60, 2264);
    depart(&mut e, a5, d5).await;
    // 출항 뒤 늦게라도 갚으면 연체가 풀리고 '지연'으로 남는다
    e.repay(&owner, &owner_token, &s_token, 4, IMO, 10_000 * USDC).await.unwrap();

    // 기항 6(2025-10-14)
    let (a6, d6) = c[5];
    arrive(&mut e, a6).await;
    depart(&mut e, a6, d6).await;
    let v = e.vessel(IMO).await;
    assert_eq!(v.calls_confirmed, 6);
    assert_eq!((v.on_time, v.late, v.overdue_open, v.defaults), (1, 1, 0, 0));
    // 최근 네 번의 확정 기항이 남아 있다(다시 오는 배 판정에 쓴다)
    assert_eq!(v.recent_arrivals, [c[2].0, c[3].0, c[4].0, c[5].0]);
}
