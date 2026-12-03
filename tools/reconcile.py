# 사용: python3 tools/reconcile.py --permits 허가.csv --invoices 송장.csv --bank 입금.csv [--aliases 별칭.csv] --asof YYYY-MM-DD [--csv 결과.csv]
"""공급업체의 수금 대조(관문 1, 금융 없음). 적재허가서의 줄, 송장, 은행 입금 내역을 서로 맞춰 본다.

  python3 tools/reconcile.py --permits tools/samples/reconcile_permits.csv --invoices tools/samples/reconcile_invoices.csv \\
      --bank tools/samples/reconcile_bank.csv --aliases tools/samples/reconcile_aliases.csv --asof 2099-04-30

입력(CSV, UTF-8, 첫 줄은 칸 이름):
  허가 줄   permit_no, line_no, vessel, loaded_on, amount, buyer(발주 회사)
  송장      invoice_no, permit_no, line_no, debtor, amount, issued_on, due_on
  은행 입금 paid_on, remitter, amount, memo
  별칭(선택) debtor, remitter_alias   채무자가 다른 이름(대리점 등)으로 보내는 경우

입금 맞추기 규칙(입금일 순서로 한 줄씩):
  1. 적요에 송장번호가 하나 있고, 송금인(별칭을 풀어서)이 그 송장의 채무자이며, 금액이 남은 금액 이하면 그 송장에 맞춘다.
  2. 적요에 송장번호가 없으면, 같은 채무자의 열린 송장 가운데 남은 금액이 입금액과 똑같은 것이 하나뿐일 때만 맞추고
     "송장번호 없이 금액으로 맞춤"이라고 적는다.
  3. 채무자가 다르면 어떤 경우에도 맞추지 않는다. 나머지는 맞추지 않고 그럴듯한 이유를 적어 사람에게 넘긴다.
업체가 자기 장부를 정리하는 도구다. 은행·세관·매입 금융회사의 확인이 아니고, 다른 계좌 수금이나 상계는 조사하지 않는다.
"""
import argparse, csv, datetime as dt, re, sys
from decimal import Decimal, InvalidOperation

NOTE = "입금 미확인(다른 계좌 수금·상계는 조사하지 않음)"


def norm(name):
    """이름 비교용: 공백·마침표·쉼표·괄호를 빼고 대소문자를 가리지 않는다."""
    return re.sub(r"[\s.,()]", "", name or "").casefold()


def ikey(text):
    """송장번호 비교용: 공백과 하이픈을 빼고 대문자로."""
    return re.sub(r"[\s\-]", "", text or "").upper()


def money(s):
    try:
        return Decimal((s or "0").replace(",", "").strip() or "0")
    except InvalidOperation:
        raise ValueError(f"금액을 읽을 수 없다: {s!r}")


def fmt(d):
    q = d.quantize(Decimal("0.01"))
    return f"{int(q):,}" if q == q.to_integral() else f"{q:,.2f}"


def day(s):
    return dt.date.fromisoformat(s.strip())


def read(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def reconcile(permits, invoices, bank, aliases, asof):
    lines = {(p["permit_no"].strip(), p["line_no"].strip()): p for p in permits}
    debtors = {norm(i["debtor"]): i["debtor"].strip() for i in invoices}
    alias = {norm(a["remitter_alias"]): norm(a["debtor"]) for a in aliases}

    def debtor_of(remitter):
        n = norm(remitter)
        return n if n in debtors else alias.get(n)

    inv = []
    for i in invoices:
        amt = money(i["amount"])
        inv.append(dict(no=i["invoice_no"].strip(), key=ikey(i["invoice_no"]), permit=i["permit_no"].strip(), line=i["line_no"].strip(),
                        debtor=i["debtor"].strip(), d=norm(i["debtor"]), amount=amt, issued=day(i["issued_on"]), due=day(i["due_on"]),
                        rem=amt, paid=[], hints=[], p=None))
    # 허가 줄: 같은 줄에 붙은 송장 액면의 합이 그 줄의 금액을 넘으면 초과
    used = {}
    for x in inv:
        used[(x["permit"], x["line"])] = used.get((x["permit"], x["line"]), Decimal(0)) + x["amount"]
    for x in inv:
        p = lines.get((x["permit"], x["line"]))
        x["p"] = p
        if p is None:
            x["permit_state"], x["buyer_state"] = "없음", "-"
            continue
        x["permit_state"] = "금액합계 초과" if used[(x["permit"], x["line"])] > money(p["amount"]) else "맞음"
        x["buyer_state"] = "일치" if norm(p["buyer"]) == x["d"] else f"불일치(허가서의 발주 회사 {p['buyer'].strip()})"

    def take(x, pay, by_amount):
        x["rem"] -= pay["amount"]
        x["paid"].append(dict(pay, by_amount=by_amount, by_alias=norm(pay["remitter"]) != x["d"]))

    unmatched = []
    for b in sorted(bank, key=lambda r: day(r["paid_on"])):
        pay = dict(date=day(b["paid_on"]), remitter=b["remitter"].strip(), amount=money(b["amount"]), memo=(b.get("memo") or "").strip())
        d, memo = debtor_of(pay["remitter"]), ikey(pay["memo"])
        hits = [x for x in inv if re.search(r"(?<![0-9A-Z])" + re.escape(x["key"]) + r"(?![0-9A-Z])", memo)]
        if pay["amount"] <= 0:
            unmatched.append((pay, "입금이 아니다(금액 0 이하)"))
        elif len(hits) > 1:
            unmatched.append((pay, "송장번호가 여럿(나눠 맞추지 않는다)"))
        elif hits:
            x = hits[0]
            if d != x["d"]:
                who = "채무자 목록과 별칭에 없는 이름" if d is None else debtors[d]
                why = f"이름 불일치(송장 {x['no']}의 채무자는 {x['debtor']}, 송금인은 {who})"
            elif pay["amount"] > x["rem"]:
                why = f"금액 불일치(송장 {x['no']}의 남은 금액 {fmt(x['rem'])}보다 많다)"
            else:
                take(x, pay, False)
                continue
            unmatched.append((pay, why))
            x["hints"].append(f"송장번호가 적힌 {pay['date']} 입금 {fmt(pay['amount'])}을 맞추지 않았다: {why}")
        elif d is None:
            unmatched.append((pay, "송장번호 없음 · 이름 불일치(채무자 목록과 별칭에 없는 송금인)"))
        else:
            same = [x for x in inv if x["d"] == d and x["rem"] > 0 and x["rem"] == pay["amount"]]
            if len(same) == 1:
                take(same[0], pay, True)
                continue
            why = "같은 금액의 열린 송장이 여럿" if same else f"금액 불일치({debtors[d]}의 열린 송장 중 남은 금액이 같은 것이 없다)"
            unmatched.append((pay, "송장번호 없음 · " + why))

    rows, bundle = [], []
    for x in inv:
        if x["rem"] == 0:
            status = "전액"
        elif asof > x["due"]:
            status = "만기 지남"
        elif x["paid"]:
            status = "부분"
        else:
            status = "없음"
        reasons = []
        if x["permit_state"] != "맞음":
            reasons.append(f"허가 줄 {x['permit_state']}")
        if x["buyer_state"].startswith("불일치"):
            reasons.append("발주 회사와 채무자가 다르다")
        if status == "만기 지남":
            reasons.append(f"남은 {fmt(x['rem'])}, {NOTE}")
        elif status == "부분":
            reasons.append(f"남은 {fmt(x['rem'])}")
        reasons += x["hints"]
        ok = x["permit_state"] == "맞음" and x["buyer_state"] == "일치"
        kind = "자동" if ok and status == "전액" else "대기" if ok and status == "없음" else "사람"
        rows.append(dict(x, status=status, reasons=reasons, kind=kind))
        if status == "만기 지남":
            bundle.append(rows[-1])
    n = len(rows)
    summary = dict(invoices=n, auto=sum(r["kind"] == "자동" for r in rows), review=sum(r["kind"] == "사람" for r in rows),
                   waiting=sum(r["kind"] == "대기" for r in rows), unmatched=len(unmatched))
    return dict(asof=asof, rows=rows, unmatched=unmatched, bundle=bundle, summary=summary)


def paid_text(r):
    return "; ".join(f"{p['date']} · {p['remitter']} · {fmt(p['amount'])}" + (" (송장번호 없이 금액으로 맞춤)" if p["by_amount"] else "")
                     + (f" (별칭: {r['debtor']}의 송금)" if p["by_alias"] else "") for p in r["paid"]) or "-"


def cell(s):
    return str(s).replace("|", "\\|")


def render(res):
    L = [f"# 수금 대조 · 기준일 {res['asof']}", "",
         "업체가 자기 장부를 맞춰 본 정리본이다. 은행·세관·매입 금융회사의 확인이 아니다.", "", "## 송장별", "",
         "| 송장 | 허가 줄 | 허가 줄 대조 | 발주 회사와 채무자 | 채무자 | 액면 | 입금 상태 | 맞춘 입금(날짜 · 송금인 · 금액) | 남은 금액 | 맞지 않은 이유 |",
         "|---|---|---|---|---|---|---|---|---|---|"]
    for r in res["rows"]:
        L.append("| " + " | ".join(cell(v) for v in [r["no"], f"{r['permit']} 줄 {r['line']}", r["permit_state"], r["buyer_state"], r["debtor"],
                                                       fmt(r["amount"]), r["status"], paid_text(r), fmt(r["rem"]), " / ".join(r["reasons"]) or "-"]) + " |")
    L += ["", "## 맞추지 못한 입금", ""]
    if res["unmatched"]:
        L += ["| 입금일 | 송금인 | 금액 | 적요 | 그럴듯한 이유 |", "|---|---|---|---|---|"]
        L += ["| " + " | ".join(cell(v) for v in [p["date"], p["remitter"], fmt(p["amount"]), p["memo"] or "-", why]) + " |" for p, why in res["unmatched"]]
    else:
        L.append("없음")
    L += ["", "## 청구 증빙 묶음(만기 지난 송장)", ""]
    for r in res["bundle"]:
        p = r["p"]
        line = (f"허가 {r['permit']} 줄 {r['line']} · {p['vessel'].strip()} · 적재 {p['loaded_on'].strip()} · 금액 {fmt(money(p['amount']))} · 발주 회사 {p['buyer'].strip()}"
                if p else f"허가 {r['permit']} 줄 {r['line']} · 허가 줄 파일에 없음")
        L += [f"- 송장 {r['no']} · 채무자 {r['debtor']} · 액면 {fmt(r['amount'])} · 발행 {r['issued']} · 만기 {r['due']}",
              f"  - 허가 줄: {line}", f"  - 맞춘 입금: {paid_text(r)} · 남은 금액 {fmt(r['rem'])}", f"  - {NOTE}"]
    if not res["bundle"]:
        L.append("없음")
    s = res["summary"]
    L += ["", "## 요약", "",
          f"송장 {s['invoices']}건 중 자동으로 맞춘 것 {s['auto']}건, 사람이 볼 것 {s['review']}건, 만기 전이라 입금을 기다리는 것 {s['waiting']}건. "
          f"맞추지 못한 입금 {s['unmatched']}건."]
    return "\n".join(L)


def write_csv(res, path):
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["invoice_no", "permit_no", "line_no", "permit_check", "buyer_check", "debtor", "amount", "status", "matched", "remaining", "reason"])
        for r in res["rows"]:
            w.writerow([r["no"], r["permit"], r["line"], r["permit_state"], r["buyer_state"], r["debtor"], fmt(r["amount"]), r["status"],
                        paid_text(r), fmt(r["rem"]), " / ".join(r["reasons"])])


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="허가 줄·송장·은행 입금 대조(관문 1)")
    ap.add_argument("--permits", required=True); ap.add_argument("--invoices", required=True); ap.add_argument("--bank", required=True)
    ap.add_argument("--aliases"); ap.add_argument("--asof", required=True, help="기준일(YYYY-MM-DD)"); ap.add_argument("--csv", help="송장별 결과를 CSV로도 쓴다")
    a = ap.parse_args()
    res = reconcile(read(a.permits), read(a.invoices), read(a.bank), read(a.aliases) if a.aliases else [], day(a.asof))
    print(render(res))
    if a.csv:
        write_csv(res, a.csv)
    sys.exit(0)
