"""입항 신고 대리점별 집중도. 최근 12개월(2025-12-01 이후 입항).
대리점은 입항을 신고한 회사이지 선용품을 주문하거나 대금을 낸 회사가 아니다.
쓰는 법: python3 agent_concentration.py
"""
import csv, collections, datetime as dt

rows = list(csv.DictReader(open('calls.csv', encoding='utf-8')))
start = dt.datetime(2025, 12, 1)
last = [r for r in rows if dt.datetime.strptime(r['arr'], '%Y-%m-%d %H:%M') >= start]

def conc(rs, label):
    c = collections.Counter(r['agent'] for r in rs)
    n = len(rs)
    top = c.most_common(10)
    print(f"{label}: 입항 {n}건, 대리점 {len(c)}곳")
    print(f"  1위 {top[0][1]/n*100:.1f}%  상위 5곳 {sum(v for _, v in top[:5])/n*100:.1f}%  상위 10곳 {sum(v for _, v in top)/n*100:.1f}%")
    print(f"  2%를 넘는 대리점 {sum(1 for v in c.values() if v/n > 0.02)}곳, 5%를 넘는 대리점 {sum(1 for v in c.values() if v/n > 0.05)}곳")
    print("  " + ", ".join(f"{k} {v/n*100:.1f}%" for k, v in top[:6]))

conc(last, "전체")
conc([r for r in last if r['group'] == 'container'], "컨테이너선")
conc([r for r in last if r['group'] == 'container' and '신항' in r['berth']], "신항 컨테이너선")
conc([r for r in last if r['group'] != 'container'], "컨테이너선 아닌 배")
conc([r for r in last if '감천' in r['berth']], "감천항")
