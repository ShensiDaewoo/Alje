"""납품한 기항을 출발점으로, 그 배가 만기(60일) 안과 만기 뒤에 부산에 다시 들어오는지 센다.
출발점: 관측 기간이 120일 이상 남은 입항(2025-12-01 ~ 2026-08-02).
쓰는 법: python3 return_after_delivery.py
"""
import csv, collections, datetime as dt, statistics

rows = list(csv.DictReader(open('calls.csv', encoding='utf-8')))
P = lambda s: dt.datetime.strptime(s, '%Y-%m-%d %H:%M')
by = collections.defaultdict(list)
for r in rows:
    r['_arr'] = P(r['arr'])
    by[r['vessel']].append(r)
for v in by.values():
    v.sort(key=lambda r: r['_arr'])
END = max(r['_arr'] for r in rows)
START = dt.datetime(2025, 12, 1)
CUT = END - dt.timedelta(days=120)
GAP = dt.timedelta(hours=6)          # 같은 정박을 두 번 세지 않는다(프로그램의 min_call_gap)
D = dt.timedelta

def study(label, pick):
    n = 0; c0 = c1 = c2 = 0; after30 = after60 = 0; never = 0; waits = []
    for v in by.values():
        for i, r in enumerate(v):
            if not (START <= r['_arr'] <= CUT) or not pick(r):
                continue
            n += 1
            later = [x['_arr'] for x in v[i + 1:] if x['_arr'] - r['_arr'] >= GAP]
            within = sum(1 for a in later if a <= r['_arr'] + D(days=60))
            c0 += within == 0; c1 += within == 1; c2 += within >= 2
            due = r['_arr'] + D(days=60)
            post = [a for a in later if a > due]
            if post:
                w = (post[0] - due).total_seconds() / 86400
                waits.append(w)
                after30 += w <= 30; after60 += w <= 60
            else:
                never += 1
    pc = lambda x: f"{x / n * 100:.1f}%"
    print(f"{label}: 출발점 {n}건")
    print(f"  만기 60일 안 재입항  0회 {pc(c0)} · 1회 {pc(c1)} · 2회 이상 {pc(c2)}")
    print(f"  만기 뒤 30일 안에 한 번이라도 입항 {pc(after30)} · 60일 안 {pc(after60)} · 관측 끝까지 안 옴 {pc(never)}")
    if waits:
        waits.sort()
        print(f"  만기 뒤 첫 입항까지: 중앙값 {statistics.median(waits):.1f}일, 90%가 {waits[int(len(waits) * 0.9)]:.1f}일 안")

study("신항 컨테이너선", lambda r: r['group'] == 'container' and '신항' in r['berth'])
study("컨테이너선 전체", lambda r: r['group'] == 'container')
study("컨테이너선 아닌 배", lambda r: r['group'] != 'container')
study("감천항", lambda r: '감천' in r['berth'])
study("전체", lambda r: True)

# 같은 신고 대리점(정기선에서는 선사의 한국 법인)의 다른 배까지 치면
import bisect
by_agent = collections.defaultdict(list)
for r in rows:
    by_agent[r['agent']].append(r['_arr'])
for a in by_agent.values():
    a.sort()

def study_agent(label, pick):
    n = 0; d7 = d30 = 0; waits = []
    for r in rows:
        if not (START <= r['_arr'] <= CUT) or not pick(r):
            continue
        n += 1
        due = r['_arr'] + D(days=60)
        arr = by_agent[r['agent']]
        k = bisect.bisect_right(arr, due)
        if k < len(arr):
            w = (arr[k] - due).total_seconds() / 86400
            waits.append(w); d7 += w <= 7; d30 += w <= 30
    waits.sort()
    print(f"{label}: 출발점 {n}건 · 만기 뒤 같은 대리점의 배(어느 배든)가 7일 안에 입항 {d7 / n * 100:.1f}% · 30일 안 {d30 / n * 100:.1f}% · 중앙값 {statistics.median(waits):.1f}일")

print()
study_agent("신항 컨테이너선", lambda r: r['group'] == 'container' and '신항' in r['berth'])
study_agent("컨테이너선 아닌 배", lambda r: r['group'] != 'container')
study_agent("감천항", lambda r: '감천' in r['berth'])
study_agent("전체", lambda r: True)

# 재입항 규칙(이번 입항 전 1년 안에 한 번 이상, 6시간 미만 간격 제외)이 "안 돌아오는 배"를 얼마나 거르나
W = D(days=365)
def by_rule(label, pick):
    a = [0, 0]; b = [0, 0]
    for v in by.values():
        for i, r in enumerate(v):
            if not (START <= r['_arr'] <= CUT) or not pick(r):
                continue
            prior = sum(1 for x in v[:i] if GAP <= r['_arr'] - x['_arr'] <= W)
            never = not any(x['_arr'] > r['_arr'] + D(days=60) for x in v[i + 1:] if x['_arr'] - r['_arr'] >= GAP)
            t = a if prior >= 1 else b
            t[0] += 1; t[1] += never
    print(f"{label}: 규칙을 채운 기항 {a[0]:,}건 중 만기 뒤 관측 끝까지 안 옴 {a[1] / a[0] * 100:.1f}% · 못 채운 기항 {b[0]:,}건 중 {b[1] / b[0] * 100:.1f}%")

print()
by_rule("전체", lambda r: True)
by_rule("신항 컨테이너선", lambda r: r['group'] == 'container' and '신항' in r['berth'])
by_rule("컨테이너선 아닌 배", lambda r: r['group'] != 'container')
