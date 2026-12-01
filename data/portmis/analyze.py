"""Analyse Busan foreign-going arrivals fetched by fetch_portmis.py.

Usage: python3 -I analyze.py DATADIR [OUT_CSV]

Definitions
- call     = one row (unique vsslInnb, etryptYear, etryptCo); arrival = etryptDt, departure = tkoffDt
- vessel   = vsslInnb (PORT-MIS internal vessel key)
- window   = data span; Y1 = first 12 months, Y2 = last 12 months
- return12 = another Busan call with arrival in (arr+12h, arr+365d]; computed only for index
             calls in Y1 so that every index call has a full 365-day follow-up (no right-censoring)
"""
import collections
import csv
import datetime as dt
import glob
import json
import os
import statistics
import sys

FAV = {"LR", "MH", "PA", "BZ"}
UNFAV = {"RU", "KR", "DE", "GB", "SG", "HK", "CN"}

TYPE_GROUP = {
    "풀컨테이너선": "container", "세미(혼재)컨테이너선": "container",
    "산물선(벌크선)": "bulk", "시멘트운반선": "bulk",
    "일반화물선": "general_cargo", "냉동.냉장선": "reefer",
    "석유제품 운반선": "tanker", "케미칼 운반선": "tanker", "원유운반선": "tanker",
    "기타 유조선": "tanker", "LPG 운반선": "gas", "LNG 운반선": "gas",
    "자동차운반선": "car_carrier",
    "원양 어선": "fishing", "연근해 어선": "fishing",
    "여객선": "passenger_ferry", "국제카페리": "passenger_ferry", "크루즈선": "cruise",
}


def grp(kind):
    return TYPE_GROUP.get(kind or "", "other")


def fcls(code):
    return "FAVORED" if code in FAV else "UNFAVORED" if code in UNFAV else "UNKNOWN"


def ts(s):
    if not s or len(s) < 12:
        return None
    return dt.datetime.strptime(s[:12], "%Y%m%d%H%M")


def pct(a, b):
    return f"{100.0 * a / b:5.1f}%" if b else "  n/a"


def load(d):
    calls = {}
    for fn in sorted(glob.glob(os.path.join(d, "busan_arr_*.json"))):
        for r in json.load(open(fn, encoding="utf-8"))["rows"]:
            k = (r["vsslInnb"], r["etryptYear"], r["etryptCo"])
            a = ts(r["etryptDt"])
            if a is None:
                continue
            calls[k] = {"vessel": r["vsslInnb"], "name": r["vsslNm"], "callsign": r["clsgn"],
                        "arr": a, "dep": ts(r["tkoffDt"]), "flag": r["vsslNltyCd"] or "",
                        "flag_nm": r["vsslNltyNm"] or "", "kind": r["vsslKindNm"] or "",
                        "group": grp(r["vsslKindNm"]), "purpose": r["etryptPurpsNm"] or "",
                        "gt": r.get("intrlGrtg") or r.get("grtg"), "bbc": r.get("bbcKorYn"),
                        "berth": r.get("laidupFcltyNm") or "", "prev": r.get("prvsDpmprtPrtNm") or "",
                        "next": r.get("nxlnptPrtNm") or "", "agent": r.get("satmntEntrpsNm") or ""}
    return sorted(calls.values(), key=lambda c: c["arr"])


def main():
    d = sys.argv[1]
    calls = load(d)
    t0 = min(c["arr"] for c in calls).replace(hour=0, minute=0)
    t1 = max(c["arr"] for c in calls)
    y1_end = t0 + dt.timedelta(days=365)
    y2_start = t1 - dt.timedelta(days=365)
    print(f"calls={len(calls)} vessels={len({c['vessel'] for c in calls})} span {t0:%Y-%m-%d}..{t1:%Y-%m-%d %H:%M}")

    by_v = collections.defaultdict(list)
    for c in calls:
        by_v[c["vessel"]].append(c)
    for v in by_v.values():
        v.sort(key=lambda c: c["arr"])

    # --- return within 365 days (Y1 index calls, full follow-up) ---
    def next_within(c, days=365, min_gap_days=0.5):
        lst = by_v[c["vessel"]]
        for o in lst:
            if o["arr"] > c["arr"] + dt.timedelta(days=min_gap_days):
                return (o["arr"] - c["arr"]) <= dt.timedelta(days=days)
        return False

    y1 = [c for c in calls if c["arr"] < y1_end]
    first_y1 = {}
    for c in y1:
        first_y1.setdefault(c["vessel"], c)
    print(f"\n[1] Return to Busan within 365 days. Index calls in Y1 = {t0:%Y-%m-%d}..{y1_end:%Y-%m-%d} (full 12-month follow-up)")
    rc = sum(next_within(c) for c in y1)
    rv = sum(next_within(c) for c in first_y1.values())
    print(f"  call-weighted : {rc}/{len(y1)} = {pct(rc, len(y1))}  (P(return | a random arrival))")
    print(f"  vessel-weighted (first Y1 call per vessel): {rv}/{len(first_y1)} = {pct(rv, len(first_y1))}")
    # sensitivity: 180-day return
    r180 = sum(next_within(c, 180) for c in first_y1.values())
    print(f"  vessel-weighted, return within 180 days: {pct(r180, len(first_y1))}")
    r14 = sum(next_within(c, 365, 14) for c in first_y1.values())
    r14c = sum(next_within(c, 365, 14) for c in y1)
    print(f"  sensitivity, next call must be >=14 days after index arrival (drops quick re-entries): "
          f"vessel {pct(r14, len(first_y1))}, call {pct(r14c, len(y1))}")
    gaps = []
    for v in by_v.values():
        for i in range(len(v) - 1):
            if v[i]["dep"]:
                gaps.append((v[i + 1]["arr"] - v[i]["dep"]).total_seconds() / 86400)
    if gaps:
        print(f"  consecutive-call gaps (next arrival - prev departure): n={len(gaps)} "
              f"median {statistics.median(gaps):.1f} d; <=3 d: {pct(sum(g <= 3 for g in gaps), len(gaps))}")
    y2v = {c["vessel"] for c in calls if c["arr"] > y2_start}
    y1v = set(first_y1)
    print(f"  Y1 vessels seen again in Y2: {pct(len(y1v & y2v), len(y1v))}; Y2 vessels not seen in Y1: {pct(len(y2v - y1v), len(y2v))}")

    # --- fixed calendar-window counts (Y2 = last 365 days) ---
    y2 = [c for c in calls if c["arr"] > y2_start]
    cnt = collections.Counter(c["vessel"] for c in y2)
    ge2 = sum(1 for n in cnt.values() if n >= 2)
    print(f"\n[2] Fixed window Y2 = {y2_start:%Y-%m-%d}..{t1:%Y-%m-%d}: vessels={len(cnt)} calls={len(y2)}")
    print(f"  vessels with >=2 calls in window: {ge2}/{len(cnt)} = {pct(ge2, len(cnt))}")
    print(f"  calls made by vessels with >=2 calls: {pct(sum(n for n in cnt.values() if n >= 2), len(y2))}")
    hist = collections.Counter(min(n, 12) for n in cnt.values())
    print("  calls-per-vessel histogram (12=12+):", dict(sorted(hist.items())))
    # same on Y1 for stability
    cnt1 = collections.Counter(c["vessel"] for c in y1)
    print(f"  (Y1 check) vessels with >=2 calls: {pct(sum(1 for n in cnt1.values() if n >= 2), len(cnt1))} of {len(cnt1)}")
    # 24-month: any 365-day rolling window containing >=2 calls
    any2 = sum(1 for v in by_v.values() if any(
        (v[i + 1]["arr"] - v[i]["arr"]) <= dt.timedelta(days=365) and
        (v[i + 1]["arr"] - v[i]["arr"]) > dt.timedelta(hours=12) for i in range(len(v) - 1)))
    print(f"  (24m span) vessels having two calls <=365d apart somewhere: {any2}/{len(by_v)} = {pct(any2, len(by_v))}")

    # --- flags (Y2) ---
    print(f"\n[3] Flag mix in Y2 (vessel-weighted uses each vessel's flag on its latest Y2 call)")
    vflag = {}
    for c in y2:
        vflag[c["vessel"]] = c
    fv = collections.Counter(fcls(c["flag"]) for c in vflag.values())
    fc = collections.Counter(fcls(c["flag"]) for c in y2)
    for k in ("FAVORED", "UNFAVORED", "UNKNOWN"):
        print(f"  {k:9s} vessels {fv[k]:5d} {pct(fv[k], len(vflag))}   calls {fc[k]:5d} {pct(fc[k], len(y2))}")
    top = collections.Counter((c["flag"], c["flag_nm"]) for c in vflag.values()).most_common(20)
    topc = collections.Counter(c["flag"] for c in y2)
    print("  top flags (vessels / calls):")
    for (f, n), m in top:
        print(f"    {f} {n:8s} {m:5d} {pct(m, len(vflag))}   {topc[f]:5d} {pct(topc[f], len(y2))}  [{fcls(f)}]")
    bbc = sum(1 for c in vflag.values() if c["bbc"] == "Y")
    print(f"  foreign-flag vessels flagged 국적취득조건부나용선(BBCHP, bbcKorYn=Y): {bbc}")

    # returners x flag class (Y1 vessel cohort)
    print("\n[4] Y1 vessel cohort: return-within-365d by flag class and by type group")
    tab = collections.defaultdict(lambda: [0, 0])
    tabg = collections.defaultdict(lambda: [0, 0])
    for c in first_y1.values():
        r = next_within(c)
        tab[fcls(c["flag"])][0] += r; tab[fcls(c["flag"])][1] += 1
        tabg[c["group"]][0] += r; tabg[c["group"]][1] += 1
    for k, (a, b) in sorted(tab.items()):
        print(f"  {k:9s} {a:5d}/{b:5d} {pct(a, b)}")
    for k, (a, b) in sorted(tabg.items(), key=lambda x: -x[1][1]):
        print(f"  {k:16s} {a:5d}/{b:5d} {pct(a, b)}")
    tabp = collections.defaultdict(lambda: [0, 0])
    for c in first_y1.values():
        tabp[c["purpose"]][0] += next_within(c); tabp[c["purpose"]][1] += 1
    print("  by purpose of first Y1 call:")
    for k, (a, b) in sorted(tabp.items(), key=lambda x: -x[1][1]):
        print(f"    {k:10s} {a:5d}/{b:5d} {pct(a, b)}")
    # flag class x type group (vessel shares)
    print("  flag class share of Y1 vessels within each type group (FAV/UNFAV/UNK):")
    fg = collections.defaultdict(collections.Counter)
    for c in first_y1.values():
        fg[c["group"]][fcls(c["flag"])] += 1
    for g, cn in sorted(fg.items(), key=lambda x: -sum(x[1].values())):
        n = sum(cn.values())
        print(f"    {g:16s} n={n:5d} {pct(cn['FAVORED'], n)} {pct(cn['UNFAVORED'], n)} {pct(cn['UNKNOWN'], n)}")
    # the design-relevant cell: FAVORED and returning
    fr = sum(1 for c in first_y1.values() if fcls(c["flag"]) == "FAVORED" and next_within(c))
    print(f"  FAVORED AND returns within 365d: {fr}/{len(first_y1)} = {pct(fr, len(first_y1))} of Y1 vessels")
    frc = sum(1 for c in y1 if fcls(c["flag"]) == "FAVORED" and next_within(c))
    print(f"  ... call-weighted: {pct(frc, len(y1))} of Y1 calls")

    # --- stay length (Y2, calls with departure) ---
    print("\n[5] Stay (departure - arrival), Y2 calls whose departure time is <= last arrival in data"
          " (later tkoffDt values are declared/planned departures of vessels still in port), hours:"
          " median [p25-p75] n")
    st = collections.defaultdict(list)
    for c in y2:
        if c["dep"] and c["arr"] <= c["dep"] <= t1:
            h = (c["dep"] - c["arr"]).total_seconds() / 3600
            st[c["group"]].append(h); st["ALL"].append(h)
    for k, v in sorted(st.items(), key=lambda x: -len(x[1])):
        q = statistics.quantiles(v, n=4) if len(v) > 3 else [float("nan")] * 3
        print(f"  {k:16s} {statistics.median(v):7.1f} [{q[0]:6.1f}-{q[2]:7.1f}] n={len(v)}")
    nodep = sum(1 for c in y2 if not c["dep"] or c["dep"] > t1)
    print(f"  Y2 calls excluded (no departure, or departure after {t1:%Y-%m-%d %H:%M} = planned): {nodep}")
    pur = collections.Counter(c["purpose"] for c in y2)
    print("  arrival purpose (Y2 calls):", ", ".join(f"{k}:{pct(v, len(y2)).strip()}" for k, v in pur.most_common(10)))
    print("  type groups (Y2 calls):", ", ".join(f"{k}:{pct(v, len(y2)).strip()}" for k, v in collections.Counter(c['group'] for c in y2).most_common()))

    if len(sys.argv) > 2:
        with open(sys.argv[2], "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            cols = ["vessel", "callsign", "name", "flag", "flag_nm", "kind", "group", "gt", "bbc",
                    "arr", "dep", "purpose", "berth", "prev", "next", "agent"]
            w.writerow(cols)
            for c in calls:
                w.writerow([c[k].strftime("%Y-%m-%d %H:%M") if isinstance(c[k], dt.datetime) else c[k] for k in cols])
        print(f"\nwrote {sys.argv[2]}")


if __name__ == "__main__":
    main()
