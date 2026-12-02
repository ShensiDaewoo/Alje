"""업체가 쓰는 납품 장부(CSV) 한 줄 한 줄에서 부산항만공사 "선용품 선적 실적 확인서"(양식 7)의 행과 원본 색인을 만든다.

  python3 tools/form7.py tools/samples/ledger_demo.csv --asof 2026-06-24

양식 7의 칸은 순번, 적재 허가 일자, 적재허가서 신청번호, 금액(KRW, USD)이다(공고 제2026-142호 낙찰자 제출서류).
입찰 자격은 공고일 기준 최근 1년간 외항선 공급 30건 이상, 공급 총액 2,500만 원 이상이다(같은 공고 3항 아목).
이 도구는 업체가 자기 서류를 정리하는 데 쓰는 것이고, 부산항만공사의 확인이나 인증이 아니다. 적재허가서 원본은 그대로 붙여야 한다.

장부 CSV의 칸: permit_date, permit_no, krw, usd, source_file, source_page
"""
import argparse, csv, datetime as dt, sys

MIN_COUNT, MIN_KRW = 30, 25_000_000


def build(rows, asof):
    start = asof - dt.timedelta(days=365)
    kept, dropped, seen = [], [], set()
    for i, r in enumerate(rows, start=2):                      # 2 = 머리글 다음 줄
        try:
            d = dt.date.fromisoformat(r["permit_date"].strip())
            krw = int(r["krw"].replace(",", "") or 0)
            usd = float(r["usd"].replace(",", "") or 0)
        except (ValueError, KeyError) as e:
            dropped.append((i, f"읽을 수 없는 값: {e}")); continue
        no = r["permit_no"].strip()
        if not no:
            dropped.append((i, "신청번호가 비었다")); continue
        if no in seen:
            dropped.append((i, f"신청번호 {no}가 두 번 나온다")); continue
        if not (start < d <= asof):
            dropped.append((i, f"기준일 {asof} 앞 1년 밖이다({d})")); continue
        if not r.get("source_file", "").strip():
            dropped.append((i, "원본 파일 위치가 없다")); continue
        seen.add(no)
        kept.append(dict(date=d, no=no, krw=krw, usd=usd, src=r["source_file"].strip(), page=r.get("source_page", "").strip()))
    kept.sort(key=lambda x: (x["date"], x["no"]))
    return kept, dropped


def render(kept, dropped, asof):
    L = [f"선용품 선적 실적 확인서(양식 7) 초안 · 기준일 {asof} · 업체가 스스로 만든 정리본이며 원본 적재허가서를 붙여야 한다", "",
         "| 순번 | 적재 허가 일자 | 적재허가서 신청번호 | KRW(원) | USD($) | 원본 위치 |", "|---|---|---|---|---|---|"]
    for n, k in enumerate(kept, 1):
        L.append(f"| {n} | {k['date']} | {k['no']} | {k['krw']:,} | {k['usd']:,.2f} | {k['src']}{' ' + k['page'] + '쪽' if k['page'] else ''} |")
    total = sum(k["krw"] for k in kept)
    L += ["", f"합계 {len(kept)}건, {total:,}원, {sum(k['usd'] for k in kept):,.2f}달러",
          f"자격 기준(최근 1년 30건 이상, 2,500만 원 이상): 건수 {'충족' if len(kept) >= MIN_COUNT else '미달'}, 금액 {'충족' if total >= MIN_KRW else '미달'}"]
    if dropped:
        L += ["", "빠진 줄(사람이 봐야 한다)"] + [f"- 장부 {i}번째 줄: {why}" for i, why in dropped]
    return "\n".join(L)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("ledger"); ap.add_argument("--asof", required=True, help="공고일(YYYY-MM-DD)")
    a = ap.parse_args()
    asof = dt.date.fromisoformat(a.asof)
    with open(a.ledger, encoding="utf-8-sig", newline="") as f:
        kept, dropped = build(list(csv.DictReader(f)), asof)
    print(render(kept, dropped, asof))
    sys.exit(0)
