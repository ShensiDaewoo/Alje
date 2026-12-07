"""소개서 2장의 체류 시간 분포를 data/portmis/calls.csv에서 다시 센다(analyze.py [5]와 같은 규칙)."""
import csv, json, statistics, sys
from datetime import datetime, timedelta
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
rows = list(csv.DictReader(open(ROOT / 'data/portmis/calls.csv', encoding='utf-8')))
p = lambda s: datetime.strptime(s, '%Y-%m-%d %H:%M') if s else None
calls = [(p(r['arr']), p(r['dep'])) for r in rows]
t1 = max(a for a, _ in calls)
y2 = [(a, d) for a, d in calls if a > t1 - timedelta(days=365)]
h = [(d - a).total_seconds() / 3600 for a, d in y2 if d and a <= d <= t1]
W, TOP = 4, 96
bins = [0] * (TOP // W)
for x in h:
    if x < TOP: bins[int(x // W)] += 1
out = {'n': len(h), 'median': round(statistics.median(h), 1), 'bin_hours': W, 'top': TOP, 'bins': bins,
       'over_top': sum(x >= TOP for x in h), 'within24': round(100 * sum(x <= 24 for x in h) / len(h), 1),
       'within48': round(100 * sum(x <= 48 for x in h) / len(h), 1)}
json.dump(out, open(ROOT / 'deck/data/stay_hist.json', 'w'), ensure_ascii=False)
print(out)
