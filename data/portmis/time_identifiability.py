"""공개 입항 기록에서 기항 시각만으로 배가 하나로 정해지는 비율.

  python3 time_identifiability.py

체인의 기항 계정에는 입항·출항 시각이 평문으로 남는다. 지문 키를 누가 쥐든 이 시각을 PORT-MIS 공개 기록과 맞추면
어느 배인지 드러나는지 본다. 24개월 전체 입항 기록(calls.csv)으로 센다.
"""
import csv, collections

rows = list(csv.DictReader(open('calls.csv', encoding='utf-8')))
n = len(rows)
arr = collections.Counter(r['arr'] for r in rows)
pair = collections.Counter((r['arr'], r['dep']) for r in rows)
print(f"입항 기록 {n:,}건")
print(f"입항 시각(분 단위) 하나로 한 건이 정해지는 비율: {sum(1 for r in rows if arr[r['arr']] == 1) / n * 100:.1f}%")
print(f"입항·출항 시각 쌍으로 한 건이 정해지는 비율: {sum(1 for r in rows if pair[(r['arr'], r['dep'])] == 1) / n * 100:.1f}%")
by = collections.defaultdict(list)
for r in rows:
    by[r['vessel']].append(r['arr'])
seq = collections.Counter()
for v in by.values():
    v.sort()
    for a, b in zip(v, v[1:]):
        seq[(a, b)] += 1
tot = sum(seq.values())
print(f"같은 배의 연속 두 입항 시각으로 한 배가 정해지는 비율: {sum(c for k, c in seq.items() if c == 1) / tot * 100:.2f}% ({tot:,}쌍)")
