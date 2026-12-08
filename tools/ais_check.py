# 사용: python3 tools/ais_check.py --positions data/ais/positions_synth.csv --calls 가져온줄.json [--tolerance-hours 6] [--out 결과.json]
"""공개 위치 신호(AIS) 대조의 대역(G-031). 합성 위치 파일에서 부산 정박 구역 다각형 안에 머문 창을 만들고,
PORT-MIS 입출항 시각과 6시간 넘게 어긋나면 "사람 확인"을 단다. 실제 AIS는 쓰지 않는다(수신은 책상 밖).

  python3 tools/portmis_import.py --in data/portmis/calls_synth.csv --out /tmp/calls.json
  python3 tools/ais_check.py --positions data/ais/positions_synth.csv --calls /tmp/calls.json

입력
  --positions  CSV: mmsi, callsign, ts(한국 시각), lat, lon, origin. # 줄은 설명이다. 지금 파일은 합성이다.
  --calls      portmis_import.py 결과({rows: [...]}). 호출부호로 위치와 잇는다.
규칙
  정박 구역 = 아래 BUSAN 다각형(부산 신항·북항·감천·남외항 묘박지를 대충 감싼 선. 항계 경계가 아니다).
  창 = 구역 안 신호가 이어진 구간(신호 사이가 --gap-hours, 기본 3시간을 넘으면 끊는다). 창의 시작·끝은 구역 안 첫·마지막 신호.
  위치 파일이 덮는 기간(첫 신호 하루 전 ~ 마지막 신호 하루 뒤)에 입항한 공개 줄만 본다.
  공개 줄마다: 겹치는 창이 없으면 "사람 확인(위치 신호 없음)", 입항·출항과 창의 시작·끝 차가 --tolerance-hours 를 넘으면 "사람 확인".
  공개 줄과 겹치지 않는 창은 "사람 확인(공개 입항 기록 없음)".
  출처가 다른 줄끼리(합성 위치와 실제 공개 줄)는 잇지 않는다(RealVesselSynthetic).
결과는 사람이 볼 목록이다. 입항 서명을 대신하지 않는다.
"""
import argparse, csv, io, json, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from portmis_import import kst, parse_time  # noqa: E402

# (위도, 경도). 대충 그린 정박 구역(합성 대역용)
BUSAN = [(35.14, 128.74), (35.14, 129.12), (35.02, 129.15), (34.98, 129.00), (35.00, 128.74)]
FLAG = "사람 확인"


def inside(lat, lon, poly=BUSAN):
    """광선 교차법"""
    hit = False
    n = len(poly)
    for i in range(n):
        (y1, x1), (y2, x2) = poly[i], poly[(i + 1) % n]
        if (y1 > lat) != (y2 > lat):
            x = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
            if lon < x:
                hit = not hit
    return hit


def read_positions(text):
    lines = [l for l in (text or "").lstrip("﻿").splitlines() if l.strip() and not l.lstrip().startswith("#")]
    out = []
    for r in csv.DictReader(io.StringIO("\n".join(lines))):
        out.append(dict(mmsi=r["mmsi"].strip(), callsign=r["callsign"].strip().upper(), ts=parse_time(r["ts"]),
                        lat=float(r["lat"]), lon=float(r["lon"]), origin=(r.get("origin") or "합성").strip()))
    return out


def windows(positions, gap_hours=3.0):
    """호출부호별 정박 구역 안 창 목록"""
    by = {}
    for p in sorted(positions, key=lambda p: (p["callsign"], p["ts"])):
        by.setdefault(p["callsign"], []).append(p)
    out = []
    for cs, ps in by.items():
        cur = None
        for p in ps:
            if inside(p["lat"], p["lon"]):
                if cur and p["ts"] - cur["end"] <= gap_hours * 3600:
                    cur["end"] = p["ts"]
                    cur["pings"] += 1
                else:
                    cur = dict(callsign=cs, mmsi=p["mmsi"], origin=p["origin"], start=p["ts"], end=p["ts"], pings=1)
                    out.append(cur)
            else:
                cur = None
    return out


def check(positions, calls, tolerance_hours=6.0, gap_hours=3.0):
    wins = windows(positions, gap_hours)
    rows = calls.get("rows", []) if isinstance(calls, dict) else calls
    if not positions:
        return dict(windows=[], calls=[], orphans=[], flags=0)
    lo, hi = min(p["ts"] for p in positions) - 86400, max(p["ts"] for p in positions) + 86400
    tol = tolerance_hours * 3600
    used, out = set(), []
    for r in rows:
        arr = r.get("arr_unix") or parse_time(r.get("arr"))
        if not (lo <= arr <= hi):
            continue
        dep = r.get("dep_unix") or (parse_time(r["dep"]) if r.get("dep") else None)
        cs = (r.get("callsign") or "").upper()
        mine = [i for i, w in enumerate(wins) if w["callsign"] == cs and w["start"] <= (dep or arr + 86400) + tol and w["end"] >= arr - tol]
        reasons = []
        if any(wins[i]["origin"] != (r.get("origin") or "합성") for i in mine):
            mine = [i for i in mine if wins[i]["origin"] == (r.get("origin") or "합성")]
            reasons.append("출처가 다른 위치 신호는 잇지 않음(RealVesselSynthetic)")
        if not mine:
            reasons.append(f"{FLAG}(위치 신호 없음)")
            out.append(dict(callsign=cs, name=r.get("name", ""), arr=kst(arr), dep=kst(dep) if dep else "", window=None, flag=True, reasons=reasons))
            continue
        used.update(mine)
        w = dict(start=min(wins[i]["start"] for i in mine), end=max(wins[i]["end"] for i in mine))
        d_arr = (w["start"] - arr) / 3600
        if abs(w["start"] - arr) > tol:
            reasons.append(f"{FLAG}(정박 구역 진입이 입항과 {d_arr:+.1f}시간 차)")
        if dep and abs(w["end"] - dep) > tol:
            reasons.append(f"{FLAG}(정박 구역 이탈이 출항과 {(w['end'] - dep) / 3600:+.1f}시간 차)")
        out.append(dict(callsign=cs, name=r.get("name", ""), arr=kst(arr), dep=kst(dep) if dep else "",
                        window=dict(start=kst(w["start"]), end=kst(w["end"])), flag=any(FLAG in x for x in reasons), reasons=reasons))
    orphans = [dict(callsign=w["callsign"], mmsi=w["mmsi"], start=kst(w["start"]), end=kst(w["end"]), reasons=[f"{FLAG}(공개 입항 기록 없음)"])
               for i, w in enumerate(wins) if i not in used]
    return dict(windows=[dict(w, start=kst(w["start"]), end=kst(w["end"])) for w in wins], calls=out, orphans=orphans,
                flags=sum(1 for c in out if c["flag"]) + len(orphans), tolerance_hours=tolerance_hours)


def main(argv=None):
    ap = argparse.ArgumentParser(description="합성 위치 신호와 PORT-MIS 입출항 대조(사람 확인 목록)")
    ap.add_argument("--positions", required=True); ap.add_argument("--calls", required=True)
    ap.add_argument("--tolerance-hours", type=float, default=6.0); ap.add_argument("--gap-hours", type=float, default=3.0)
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    try:
        res = check(read_positions(Path(a.positions).read_text(encoding="utf-8")), json.loads(Path(a.calls).read_text(encoding="utf-8")),
                    a.tolerance_hours, a.gap_hours)
    except (ValueError, OSError, KeyError) as e:
        sys.exit(f"입력 오류: {e}")
    print(f"# 위치 신호 대조(합성 대역, 허용 {a.tolerance_hours:g}시간)\n")
    for c in res["calls"]:
        w = f"구역 안 {c['window']['start']} ~ {c['window']['end']}" if c["window"] else "구역 안 창 없음"
        print(f"- {c['name'] or c['callsign']} 입항 {c['arr']} 출항 {c['dep'] or '-'} · {w}" + (f" · {' / '.join(c['reasons'])}" if c["reasons"] else " · 맞음"))
    for o in res["orphans"]:
        print(f"- {o['callsign']} 구역 안 {o['start']} ~ {o['end']} · {' / '.join(o['reasons'])}")
    print(f"\n{FLAG} {res['flags']}건. 실제 AIS가 아니라 합성 위치 파일이다.")
    if a.out:
        Path(a.out).write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
