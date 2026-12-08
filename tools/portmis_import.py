# 사용: python3 tools/portmis_import.py --in data/portmis/calls.csv --origin 실제 [--since YYYY-MM-DD] [--out 결과.json]
"""PORT-MIS 선박입출항현황 내려받기 파일(CSV)을 앱이 받는 공개 입항 기록 JSON으로 바꾼다(G-030, 대역).

  python3 tools/portmis_import.py --in data/portmis/calls.csv --origin 실제 --since 2026-11-01 --out /tmp/calls.json
  python3 tools/portmis_import.py --in data/portmis/calls_synth.csv --out /tmp/synth.json     # origin 칸이 있는 파일

실시간 조회는 하지 않는다. 사람이 내려받은 파일(또는 data/portmis/fetch_portmis.py가 만든 calls.csv)을 읽기만 한다.
칸: vessel(PORT-MIS 선박고유번호), callsign(호출부호), name(선명), flag(선적국), arr(입항, 한국 시각 YYYY-MM-DD HH:MM),
    dep(출항, 비면 정박 중), berth(선석), agent(신고 대리점), origin("실제" 또는 "합성").
origin: 줄마다 "실제"(공개 기록 그대로) 또는 "합성"(시연용으로 만든 줄)이다. 파일에 origin 칸이 없으면 --origin 으로 정한다.
  칸도 --origin 도 없으면 멈춘다(실제 줄과 합성 줄을 섞어 부르지 않으려는 것). 칸과 --origin 이 다르면 그 줄은 받지 않는다.
규칙(서버도 같다): 실제 줄의 배에는 합성 채권·연체·경보를 붙이지 않는다(RealVesselSynthetic). 실제 줄은 화면에 체류 시간만 보인다.
받지 않는 줄: 필수 칸(vessel, callsign, arr)이 빈 줄, 시각을 읽을 수 없는 줄, 출항이 입항보다 앞선 줄, 같은 배·같은 입항 시각이 두 번 나온 줄.
"""
import argparse, csv, datetime as dt, io, json, sys

ORIGINS = ("실제", "합성")
FIELDS = ("vessel", "callsign", "name", "flag", "arr", "dep", "berth", "agent")
KST = dt.timezone(dt.timedelta(hours=9))


def parse_time(s):
    """'YYYY-MM-DD HH:MM'(한국 시각) → unix 초. 빈 값은 None. 읽을 수 없으면 ValueError"""
    s = (s or "").strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y%m%d%H%M"):
        try:
            return int(dt.datetime.strptime(s, fmt).replace(tzinfo=KST).timestamp())
        except ValueError:
            pass
    raise ValueError(f"시각을 읽을 수 없다: {s!r}")


def kst(ts):
    return dt.datetime.fromtimestamp(ts, KST).strftime("%Y-%m-%d %H:%M")


def read_rows(text):
    text = (text or "").lstrip("﻿")
    return [{(k or "").strip(): (v or "").strip() for k, v in r.items() if k is not None} for r in csv.DictReader(io.StringIO(text))]


def convert(rows, origin=None, since=None):
    """rows: CSV 줄(dict). 돌려주는 값: dict(rows=[...], rejected=[{line, reason}], counts={실제, 합성})"""
    if origin is not None and origin not in ORIGINS:
        raise ValueError(f"--origin 은 '실제' 또는 '합성'이다: {origin!r}")
    if not rows:
        return dict(rows=[], rejected=[], counts={o: 0 for o in ORIGINS})
    head = set(rows[0])
    missing = [c for c in ("vessel", "callsign", "arr") if c not in head]
    if missing:
        raise ValueError("칸이 없다: " + ", ".join(missing))
    if "origin" not in head and origin is None:
        raise ValueError("origin 칸이 없다. --origin 실제|합성 으로 이 파일의 출처를 정한다")
    since_ts = parse_time(since + " 00:00") if since else None
    out, rejected, seen = [], [], set()
    for i, r in enumerate(rows, start=2):
        o = r.get("origin", "") or origin or ""
        if "origin" in r and origin is not None and r["origin"] and r["origin"] != origin:
            rejected.append(dict(line=i, reason=f"origin 칸({r['origin']})과 --origin({origin})이 다르다"))
            continue
        if o not in ORIGINS:
            rejected.append(dict(line=i, reason=f"origin 은 '실제' 또는 '합성'이다: {o!r}"))
            continue
        if not r.get("vessel") or not r.get("callsign") or not r.get("arr"):
            rejected.append(dict(line=i, reason="vessel, callsign, arr 가운데 빈 칸이 있다"))
            continue
        try:
            arr, dep = parse_time(r["arr"]), parse_time(r.get("dep"))
        except ValueError as e:
            rejected.append(dict(line=i, reason=str(e)))
            continue
        if dep is not None and dep < arr:
            rejected.append(dict(line=i, reason="출항이 입항보다 앞선다"))
            continue
        if since_ts is not None and arr < since_ts:
            continue
        key = (r["vessel"], arr)
        if key in seen:
            rejected.append(dict(line=i, reason="같은 배, 같은 입항 시각이 이미 있다"))
            continue
        seen.add(key)
        row = {f: r.get(f, "") for f in FIELDS}
        row.update(line=i, origin=o, arr=kst(arr), dep=kst(dep) if dep else "", arr_unix=arr, dep_unix=dep,
                   dwell_hours=round((dep - arr) / 3600, 1) if dep else None)
        out.append(row)
    counts = {o: sum(1 for x in out if x["origin"] == o) for o in ORIGINS}
    return dict(rows=out, rejected=rejected, counts=counts)


def main(argv=None):
    ap = argparse.ArgumentParser(description="PORT-MIS 내려받기 CSV → 공개 입항 기록 JSON(실제/합성 표시)")
    ap.add_argument("--in", dest="inp", required=True, help="CSV 파일(- 이면 표준 입력)")
    ap.add_argument("--origin", choices=ORIGINS, help="파일에 origin 칸이 없을 때 이 파일의 출처")
    ap.add_argument("--since", help="이 날(YYYY-MM-DD, 한국 시각) 이후 입항만")
    ap.add_argument("--out", help="결과 JSON 파일(없으면 표준 출력)")
    a = ap.parse_args(argv)
    try:
        text = sys.stdin.read() if a.inp == "-" else open(a.inp, encoding="utf-8").read()
        if a.since:
            dt.date.fromisoformat(a.since)
        res = convert(read_rows(text), a.origin, a.since)
    except (ValueError, OSError) as e:
        sys.exit(f"입력 오류: {e}")
    res = dict(source=a.inp, since=a.since, **res,
               note="실제 줄의 배에는 합성 채권, 연체, 경보를 붙이지 않는다. 실제 줄은 화면에 체류 시간만 보인다.")
    body = json.dumps(res, ensure_ascii=False, indent=1)
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            f.write(body)
    else:
        print(body)
    print(f"받은 줄: 실제 {res['counts']['실제']}, 합성 {res['counts']['합성']}, 받지 않은 줄 {len(res['rejected'])}", file=sys.stderr)


if __name__ == "__main__":
    main()
