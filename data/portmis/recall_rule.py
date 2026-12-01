"""프로그램의 재입항 규칙(이번 입항 포함 최근 365일 안 확정 기항 2회 = 이번 입항 전 1년 안에 한 번 이상)을
채우는 입항의 비율을 최근 12개월(2025-12-01 ~ 2026-11-30)에 대해 센다. 같은 정박을 두 번 세지 않도록
12시간 안의 이전 입항은 세지 않는다(프로그램의 min_call_gap_secs와 같은 역할).

  python3 -I data/portmis/recall_rule.py
"""
import csv, datetime as dt
from collections import defaultdict
from pathlib import Path

rows = list(csv.DictReader(open(Path(__file__).parent / "calls.csv")))
f = lambda s: dt.datetime.strptime(s, "%Y-%m-%d %H:%M")
by = defaultdict(list)
for r in rows:
    by[r["vessel"]].append(f(r["arr"]))
start, end = dt.datetime(2025, 12, 1), dt.datetime(2026, 12, 1)
for label, keep in [("전체", lambda r: True), ("컨테이너선", lambda r: r["group"] == "container")]:
    ok = tot = 0
    for r in rows:
        a = f(r["arr"])
        if not (start <= a < end) or not keep(r):
            continue
        tot += 1
        ok += any(a - dt.timedelta(days=365) <= x < a - dt.timedelta(hours=12) for x in by[r["vessel"]])
    print(f"{label}: {ok:,} / {tot:,} = {ok / tot:.1%}")
