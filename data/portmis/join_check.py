"""적재허가서 → PORT-MIS 입항 기록 대조가 하나로 정해지는지 본다.

적재허가서에는 ⑩선명, ⑪등록기호, ⑬국적, ⑨최종입항신고번호가 있다. 이 가운데 PORT-MIS 공개 기록과 바로
맞출 수 있는 후보는 호출부호(clsgn)다. 같은 서식이 조업선 "호출부호"를 영문 "Registration No"로 적으므로 ⑪등록기호를
호출부호로 읽는다(서식 문구에서 나온 해석). 실제 허가서의 등록기호가 PORT-MIS 호출부호와 같은 값인지는 확인하지 않았다.
이 스크립트는 PORT-MIS 안에서 호출부호+시각이 한 건을 가리키는지만 본다.
최근 12개월 입항마다, 그 체류 중의 한 시각(입항 2시간 뒤 또는 체류 중간)과 호출부호로 PORT-MIS를 찾았을 때
후보가 정확히 하나인지 센다. 선명만 쓸 때와도 비교한다.

  python3 -I data/portmis/join_check.py
"""
import csv, datetime as dt
from collections import defaultdict
from pathlib import Path

ROWS = list(csv.DictReader(open(Path(__file__).parent / "calls.csv")))
f = lambda s: dt.datetime.strptime(s, "%Y-%m-%d %H:%M")
END = dt.datetime(2026, 11, 30, 23, 15)
calls = [(r, f(r["arr"]), f(r["dep"])) for r in ROWS if f(r["dep"]) <= END and f(r["dep"]) > f(r["arr"])]
by_cs, by_name = defaultdict(list), defaultdict(list)
for r, a, d in calls:
    by_cs[r["callsign"]].append((a, d, r["vessel"]))
    by_name[r["name"].strip().upper()].append((a, d, r["vessel"]))

def hits(index, key, t):
    return [x for x in index.get(key, []) if x[0] <= t <= x[1]]

recent = [(r, a, d) for r, a, d in calls if a >= dt.datetime(2025, 12, 1)]
for label, pick in [("입항 2시간 뒤", lambda a, d: min(a + dt.timedelta(hours=2), d)), ("체류 중간", lambda a, d: a + (d - a) / 2)]:
    cs1 = nm1 = cs_missing = 0
    for r, a, d in recent:
        t = pick(a, d)
        if not r["callsign"]:
            cs_missing += 1
        h = hits(by_cs, r["callsign"], t) if r["callsign"] else []
        cs1 += len(h) == 1
        nm1 += len(hits(by_name, r["name"].strip().upper(), t)) == 1
    n = len(recent)
    print(f"[{label}] 입항 {n:,}건: 호출부호+시각이 한 건으로 정해짐 {cs1/n:.1%}, 선명+시각 {nm1/n:.1%}, 호출부호 빈 칸 {cs_missing}")
mr = sum(1 for r, a, d in recent if r.get("mrnum"))
print("calls.csv에 적하목록관리번호 열이 있는가:", "mrnum" in ROWS[0])
