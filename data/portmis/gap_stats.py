"""제재 심사 유효 기간과 더 엄격한 재입항 기준을 정하는 데 쓴 두 숫자.

  python3 gap_stats.py

1. 같은 배의 연속 입항 간격(24개월 전체) 가운데 30일 이하·7일 이하의 비율.
2. 최근 12개월(2025-12-01 이후) 컨테이너선 입항 가운데, 이번 입항 전 365일 안에 확정 입항이 2회 이상 있었던 비율
   (같은 정박을 두 번 세지 않도록 6시간 미만 간격은 뺀다. 프로그램의 min_call_gap과 같다).
"""
import csv, collections, datetime as dt

rows = list(csv.DictReader(open('calls.csv', encoding='utf-8')))
P = lambda s: dt.datetime.strptime(s, '%Y-%m-%d %H:%M')
by = collections.defaultdict(list)
for r in rows:
    r['_a'] = P(r['arr']); by[r['vessel']].append(r)
gaps = []
for v in by.values():
    v.sort(key=lambda r: r['_a'])
    gaps += [(b['_a'] - a['_a']).total_seconds() / 86400 for a, b in zip(v, v[1:])]
print(f"연속 입항 간격 {len(gaps):,}개: 30일 이하 {sum(g <= 30 for g in gaps) / len(gaps) * 100:.1f}%, 7일 이하 {sum(g <= 7 for g in gaps) / len(gaps) * 100:.1f}%")
start, W, GAP = dt.datetime(2025, 12, 1), dt.timedelta(days=365), dt.timedelta(hours=6)
n = k = 0
for v in by.values():
    for i, r in enumerate(v):
        if r['_a'] < start or r['group'] != 'container':
            continue
        n += 1
        k += sum(1 for x in v[:i] if GAP <= r['_a'] - x['_a'] <= W) >= 2
print(f"컨테이너선 입항 {n:,}건 중 이번 입항 전 1년 안에 2회 이상 왔던 입항 {k:,}건 ({k / n * 100:.1f}%)")
