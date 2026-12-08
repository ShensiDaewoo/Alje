# 사용: python3 tools/precheck.py --po 발주서.csv --invoices 송장.csv [--csv 불일치.csv]
"""구매자용 사전 대조표(B-035). 업체가 송장을 구매자 포털에 올리기 전에 발주서(PO)와 맞지 않는 칸을 찾는다.

  python3 tools/precheck.py --po tools/samples/precheck_po.csv --invoices tools/samples/precheck_invoices.csv

입력(CSV, 첫 줄은 칸 이름, 품목마다 한 줄):
  발주서  po_no, buyer_entity(매수 법인), bill_to(청구 받을 법인, 비면 매수 법인), currency, item, qty, deliver_to(납품처)
  송장    invoice_no, po_no, bill_to(송장 받는 회사), currency, item, qty, deliver_to
보는 것: PO 번호, 청구 법인, 통화, 품목, 수량(같은 PO·품목의 송장 수량 합이 발주 수량을 넘는가), 납품처.
이름은 공백·마침표·쉼표·괄호를 빼고 대소문자를 가리지 않고 맞춘다(tools/reconcile.py 와 같다).
결과는 불일치 줄 CSV(invoice_no, po_no, field, po_value, invoice_value, note)다.
구매자 포털에 올리기 전에 업체가 보는 표다. 구매자의 확인이 아니고, 체인에 보내지 않는다.
"""
import argparse, csv, sys, os
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconcile as R  # noqa: E402

NOTE = "구매자 포털에 올리기 전에 업체가 보는 사전 대조표입니다. 구매자의 확인이 아닙니다."
FIELDS = {"po_no": "PO 번호", "bill_to": "청구 법인", "currency": "통화", "item": "품목", "qty": "수량", "deliver_to": "납품처"}


def qty(s):
    try:
        return Decimal((s or "0").replace(",", "").strip() or "0")
    except Exception:
        raise ValueError(f"수량을 읽을 수 없다: {s!r}")


def check(po_rows, inv_rows):
    pos = {}
    for p in po_rows:
        no = p["po_no"].strip()
        head = pos.setdefault(no, dict(buyer=p.get("buyer_entity", "").strip(), bill_to=(p.get("bill_to") or "").strip() or p.get("buyer_entity", "").strip(),
                                       currency=(p.get("currency") or "").strip().upper(), deliver_to=(p.get("deliver_to") or "").strip(), items={}))
        item = R.norm(p.get("item"))
        head["items"][item] = head["items"].get(item, Decimal(0)) + qty(p.get("qty"))
    out, used, seen = [], {}, set()

    def bad(inv, po_no, field, pv, iv, note=""):
        key = (inv, po_no, field, pv, iv)
        if key not in seen:
            seen.add(key)
            out.append(dict(invoice_no=inv, po_no=po_no, field=FIELDS[field], po_value=pv, invoice_value=iv, note=note))

    for r in inv_rows:
        inv, po_no = r["invoice_no"].strip(), (r.get("po_no") or "").strip()
        p = pos.get(po_no)
        if p is None:
            bad(inv, po_no, "po_no", "-", po_no or "(비어 있음)", "발주서에 없는 PO 번호")
            continue
        if R.norm(r.get("bill_to")) != R.norm(p["bill_to"]):
            bad(inv, po_no, "bill_to", p["bill_to"], (r.get("bill_to") or "").strip(), "송장은 돈 낼 회사(발주서의 청구 법인) 앞으로 낸다")
        if (r.get("currency") or "").strip().upper() != p["currency"]:
            bad(inv, po_no, "currency", p["currency"], (r.get("currency") or "").strip().upper())
        if R.norm(r.get("deliver_to")) != R.norm(p["deliver_to"]):
            bad(inv, po_no, "deliver_to", p["deliver_to"], (r.get("deliver_to") or "").strip())
        item = R.norm(r.get("item"))
        if item not in p["items"]:
            bad(inv, po_no, "item", "-", (r.get("item") or "").strip(), "발주서에 없는 품목")
            continue
        k = (po_no, item)
        used[k] = used.get(k, Decimal(0)) + qty(r.get("qty"))
        if used[k] > p["items"][item]:
            bad(inv, po_no, "qty", str(p["items"][item]), str(used[k]), f"같은 PO, 품목의 송장 수량 합이 발주 수량을 넘는다({(r.get('item') or '').strip()})")
    invoices = sorted({r["invoice_no"].strip() for r in inv_rows})
    bad_inv = sorted({x["invoice_no"] for x in out})
    return dict(rows=out, invoices=len(invoices), clean=[i for i in invoices if i not in bad_inv], flagged=bad_inv, note=NOTE)


def render(res):
    L = ["# 사전 대조표(구매자 포털에 올리기 전)", "", NOTE, "",
         f"송장 {res['invoices']}건 중 맞지 않는 칸이 있는 송장 {len(res['flagged'])}건, 없는 송장 {len(res['clean'])}건.", ""]
    if res["rows"]:
        L += ["| 송장 | PO | 칸 | 발주서 값 | 송장 값 | 메모 |", "|---|---|---|---|---|---|"]
        L += [f"| {x['invoice_no']} | {x['po_no'] or '-'} | {x['field']} | {R.cell(x['po_value'])} | {R.cell(x['invoice_value'])} | {R.cell(x['note']) or '-'} |" for x in res["rows"]]
    else:
        L.append("맞지 않는 칸 없음")
    return "\n".join(L) + "\n"


def write_csv(res, path):
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["invoice_no", "po_no", "field", "po_value", "invoice_value", "note"])
        for x in res["rows"]:
            w.writerow([x["invoice_no"], x["po_no"], x["field"], x["po_value"], x["invoice_value"], x["note"]])


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="구매자용 사전 대조표(PO 번호, 청구 법인, 통화, 수량, 납품처)")
    ap.add_argument("--po", required=True); ap.add_argument("--invoices", required=True); ap.add_argument("--csv")
    a = ap.parse_args()
    try:
        res = check(R.read(a.po), R.read(a.invoices))
    except (ValueError, KeyError) as e:
        sys.exit(f"입력 오류: {e}")
    print(render(res))
    if a.csv:
        write_csv(res, a.csv)
