"""업체 자신의 장부(관문 1, 금융 없음)를 tools/reconcile.py 와 tools/form7.py 로 처리하고 결과를 JSON 으로 낸다(앱 서버가 부른다).

  python3 -I -B app/server/py/ledger_json.py < 입력.json > 결과.json

입력: {"mode": "reconcile" | "form7", "permits": CSV 글, "invoices": CSV 글, "bank": CSV 글, "aliases": CSV 글,
       "asof": "YYYY-MM-DD", "bank_charge": "0", "krw_per_usd": 1400}
  reconcile: reconcile.reconcile → 송장별 행, 맞추지 못한 입금, 청구 증빙 묶음, render() 마크다운, write_csv() 모양 CSV
  form7:     허가 줄 CSV 를 허가 번호마다 한 행으로 묶어 form7.build·render 에 넣는다.
             금액은 permit_total(없으면 줄 금액 합), 원화는 krw 칸(없으면 시연 환율), 원본 위치는 source_file·source_page 칸.
도구의 규칙은 바꾸지 않는다. 결과는 업체 자신의 정리본이고 체인에 보내지 않는다.
"""
import csv, io, json, os, sys
from decimal import Decimal

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "tools"))
import datetime as dt  # noqa: E402
import form7 as F  # noqa: E402
import reconcile as R  # noqa: E402


def rows(text):
    text = (text or "").lstrip("﻿")
    if not text.strip():
        return []
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        out.append({(k or "").strip(): (v or "").strip() if isinstance(v, str) else "" for k, v in r.items() if k is not None})
    return out


def need(table, name, cols):
    if not table:
        return
    missing = [c for c in cols if c not in table[0]]
    if missing:
        raise ValueError(f"{name} CSV 에 칸이 없다: {', '.join(missing)}")


def state_of(r):
    if r["status"] == "전액":
        last = max((p["date"] for p in r["paid"]), default=None)
        return ("paidLate" if last and last > r["due"] else "paid"), last
    if r["status"] == "만기 지남":
        return "overdue", None
    if r["status"] == "부분":
        return "partial", None
    return "unpaid", None


def reconcile(inp):
    permits, invoices, bank, aliases = rows(inp.get("permits")), rows(inp.get("invoices")), rows(inp.get("bank")), rows(inp.get("aliases"))
    if not invoices:
        raise ValueError("매출 장부(송장) CSV 가 비었다")
    need(permits, "허가 줄", ["permit_no", "line_no", "vessel", "loaded_on", "amount", "buyer"])
    need(invoices, "매출 장부(송장)", ["invoice_no", "permit_no", "line_no", "debtor", "amount", "issued_on", "due_on"])
    need(bank, "은행 입금", ["paid_on", "remitter", "amount"])
    need(aliases, "별칭", ["debtor", "remitter_alias"])
    try:
        res = R.reconcile(permits, invoices, bank, aliases, R.day(inp["asof"]), inp.get("bank_charge") or "0")
    except KeyError as e:
        raise ValueError(f"칸이 비었다: {e}")
    out_rows, counts = [], {k: 0 for k in ["paid", "paidLate", "partial", "unpaid", "overdue"]}
    for r in res["rows"]:
        st, last = state_of(r)
        counts[st] += 1
        out_rows.append(dict(
            invoiceNo=r["no"], permitNo=r["permit"], lineNo=r["line"], debtor=r["debtor"], amount=R.fmt(r["amount"]),
            issuedOn=str(r["issued"]), dueOn=str(r["due"]), status=r["status"], state=st, kind=r["kind"],
            permitCheck=r["permit_state"], buyerCheck=r["buyer_state"], remaining=R.fmt(r["rem"]), charge=R.fmt(r["charge"]),
            lastPaidOn=str(last) if last else None, reasons=r["reasons"],
            paid=[dict(date=str(p["date"]), remitter=p["remitter"], amount=R.fmt(p["amount"]), memo=p["memo"], byAmount=p["by_amount"],
                       byAlias=p["by_alias"], charge=R.fmt(p.get("charge", 0))) for p in r["paid"]]))
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\r\n")
    w.writerow(["invoice_no", "permit_no", "line_no", "permit_check", "buyer_check", "debtor", "amount", "status", "matched", "remaining", "reason"])
    for r in res["rows"]:
        w.writerow([r["no"], r["permit"], r["line"], r["permit_state"], r["buyer_state"], r["debtor"], R.fmt(r["amount"]), r["status"],
                    R.paid_text(r), R.fmt(r["rem"]), " / ".join(r["reasons"])])
    return dict(asof=str(res["asof"]), rows=out_rows,
                unmatched=[dict(date=str(p["date"]), remitter=p["remitter"], amount=R.fmt(p["amount"]), memo=p["memo"], why=why) for p, why in res["unmatched"]],
                bundle=[r["no"] for r in res["bundle"]], hold=[r["no"] for r in res["hold"]], summary=res["summary"], counts=counts,
                markdown=R.render(res), csv=buf.getvalue())


def form7(inp):
    permits = rows(inp.get("permits"))
    if not permits:
        raise ValueError("허가 줄 CSV 가 비었다")
    need(permits, "허가 줄", ["permit_no", "loaded_on", "amount"])
    rate = Decimal(str(inp.get("krw_per_usd") or 1400))
    by = {}
    for p in permits:
        no = p["permit_no"].strip()
        g = by.setdefault(no, dict(no=no, date=p["loaded_on"].strip(), total=None, sum=Decimal(0), krw=None, src="", page=""))
        g["sum"] += R.money(p["amount"])
        if (p.get("permit_total") or "").strip():
            g["total"] = R.money(p["permit_total"])
        if (p.get("krw") or "").strip():
            g["krw"] = int(R.money(p["krw"]))
        g["src"] = g["src"] or (p.get("source_file") or "").strip()
        g["page"] = g["page"] or (p.get("source_page") or "").strip()
        if p["loaded_on"].strip() and (not g["date"] or p["loaded_on"].strip() < g["date"]):
            g["date"] = p["loaded_on"].strip()
    ledger, used_rate, used_krw = [], False, False
    for g in by.values():
        usd = g["total"] if g["total"] is not None else g["sum"]
        if g["krw"] is None:
            used_rate = True
            krw = int((usd * rate).to_integral_value())
        else:
            used_krw = True
            krw = g["krw"]
        ledger.append(dict(permit_date=g["date"], permit_no=g["no"], krw=str(krw), usd=str(usd), source_file=g["src"], source_page=g["page"]))
    asof = dt.date.fromisoformat(inp["asof"])
    kept, dropped = F.build(ledger, asof)
    return dict(kept=[dict(k, date=str(k["date"])) for k in kept], dropped=dropped, markdown=F.render(kept, dropped, asof),
                min_count=F.MIN_COUNT, min_krw=F.MIN_KRW, krw_from="mixed" if used_rate and used_krw else "demo-rate" if used_rate else "ledger")


def main():
    inp = json.load(sys.stdin)
    out = form7(inp) if inp.get("mode") == "form7" else reconcile(inp)
    json.dump(out, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    try:
        main()
    except ValueError as e:
        json.dump(dict(error=str(e)), sys.stdout, ensure_ascii=False)
        sys.exit(2)
