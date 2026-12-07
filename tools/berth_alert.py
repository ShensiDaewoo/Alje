# 사용: python3 tools/berth_alert.py --schedule data/portis/berth_schedule_synth.csv --watch 지켜볼배.json [--days 3] [--asof "YYYY-MM-DD HH:MM"]
"""선석 배정 단계 경보(G-028, 대역). 연체가 남은 배가 선석 표에 n일 안 입항 예정으로 올라 있으면 경보를 낸다.
입항이 확정된 뒤의 경보(프로그램의 ArrivalAlert)보다 앞당겨 알리려는 것이다. 컨테이너선은 하루 안팎에 떠난다.

  python3 tools/berth_alert.py --schedule data/portis/berth_schedule_synth.csv --watch /tmp/watch.json --days 3

입력
  --schedule  선석 표 CSV: callsign, name, berth, eta(한국 시각) 또는 eta_offset_h(기준 시각에서 몇 시간 뒤), origin. # 줄은 설명이다.
              지금 표는 합성이다(data/portis/berth_schedule_synth.csv). 포트아이 접근은 확인하지 못했다.
  --watch     지켜볼 배: [{callsign, name, label, overdue_open, origin}] 또는 {vessels: [...]}. 앱은 연체가 남은 합성선을 넣는다.
규칙
  같은 배 = 호출부호와 선명이 둘 다 같다(하나만 같으면 경보하지 않고 이유를 적는다).
  입항 예정이 기준 시각 뒤 --days 일 안이면 경보. 이미 지난 예정은 경보하지 않는다.
  선석 표의 줄과 지켜볼 배의 출처(origin)가 다르면 붙이지 않는다(RealVesselSynthetic: 실제 배에 합성 경보를 붙이지 않는다).
"""
import argparse, csv, datetime as dt, io, json, re, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from portmis_import import kst, parse_time  # noqa: E402

CAVEAT = "합성 선석 표(포트아이 접근은 확인하지 못했습니다)"


def norm(s):
    return re.sub(r"[\s.,()·\-]", "", s or "").casefold()


def read_schedule(text):
    lines = [l for l in (text or "").lstrip("﻿").splitlines() if l.strip() and not l.lstrip().startswith("#")]
    return [{(k or "").strip(): (v or "").strip() for k, v in r.items() if k is not None} for r in csv.DictReader(io.StringIO("\n".join(lines)))]


def alerts(schedule, watch, asof, days=3):
    """schedule: 선석 표 줄, watch: 지켜볼 배, asof: 기준 시각(unix 초)"""
    vs = watch.get("vessels", []) if isinstance(watch, dict) else watch
    horizon = asof + days * 86400
    out, skipped = [], []
    for r in schedule:
        if r.get("eta"):
            eta = parse_time(r["eta"])
        elif r.get("eta_offset_h") not in (None, ""):
            eta = asof + int(round(float(r["eta_offset_h"]) * 3600))
        else:
            raise ValueError(f"입항 예정(eta 또는 eta_offset_h)이 없는 줄: {r}")
        cs = (r.get("callsign") or "").upper()
        for v in vs:
            same_cs = cs and cs == (v.get("callsign") or "").upper()
            same_nm = norm(r.get("name")) == norm(v.get("name"))
            if not (same_cs or same_nm):
                continue
            who = v.get("label") or v.get("name") or cs
            if not (same_cs and same_nm):
                skipped.append(dict(vessel=who, code="NameOrCallsignMismatch", reason=f"호출부호와 선명 가운데 하나만 같다(표 {cs} {r.get('name')})"))
                continue
            if (r.get("origin") or "합성") != (v.get("origin") or "합성"):
                skipped.append(dict(vessel=who, code="RealVesselSynthetic", reason="실제 배에는 합성 경보를 붙이지 않습니다"))
                continue
            if not (asof < eta <= horizon):
                continue
            hours = (eta - asof) / 3600
            out.append(dict(vessel=who, name=v.get("name", ""), callsign=cs, berth=r.get("berth", ""), eta=kst(eta), eta_unix=eta,
                            hours=round(hours, 1), overdue_open=int(v.get("overdue_open") or v.get("overdueOpen") or 0),
                            origin=r.get("origin") or "합성",
                            text=f"{who}: {hours:.0f}시간 뒤 {r.get('berth') or '선석 미상'} 입항 예정 · 열린 연체 {int(v.get('overdue_open') or v.get('overdueOpen') or 0)}건 · {CAVEAT}"))
    out.sort(key=lambda a: a["eta_unix"])
    return dict(asof=kst(asof), asof_unix=asof, days=days, alerts=out, skipped=skipped, caveat=CAVEAT)


def main(argv=None):
    ap = argparse.ArgumentParser(description="선석 표의 입항 예정으로 연체가 남은 배를 미리 알린다(합성 표)")
    ap.add_argument("--schedule", required=True); ap.add_argument("--watch", required=True)
    ap.add_argument("--days", type=float, default=3); ap.add_argument("--asof", help="기준 시각(한국 시각 YYYY-MM-DD HH:MM). 없으면 지금")
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    try:
        asof = parse_time(a.asof) if a.asof else int(time.time())
        res = alerts(read_schedule(Path(a.schedule).read_text(encoding="utf-8")), json.loads(Path(a.watch).read_text(encoding="utf-8")), asof, a.days)
    except (ValueError, OSError) as e:
        sys.exit(f"입력 오류: {e}")
    print(f"# 선석 배정 단계 경보 · 기준 {res['asof']} · {a.days:g}일 안\n\n{CAVEAT}\n")
    print("\n".join("- " + x["text"] for x in res["alerts"]) or "경보 없음")
    for x in res["skipped"]:
        print(f"- 붙이지 않음: {x['vessel']}: {x['reason']}({x['code']})")
    if a.out:
        Path(a.out).write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
