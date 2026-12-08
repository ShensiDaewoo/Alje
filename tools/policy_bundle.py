# 사용: python3 tools/policy_bundle.py --invoices 송장.csv --debtors 채무자.csv [--evidence 증빙.csv] [--asof YYYY-MM-DD] [--md 묶음.md] [--json 묶음.json]
"""국내 법인 채무자 건의 정책 팩토링 신청 서류 묶음(초안). 기획 6.1절(국적선사 줄)·7.1절·실증 한 건(L263).

  python3 tools/policy_bundle.py --invoices tools/samples/policy_invoices.csv --debtors tools/samples/policy_debtors.csv \\
      --evidence tools/samples/policy_evidence.csv --asof 2099-07-01

채무자가 국내 법인(정기선사 한국 법인 포함)으로 확인된 송장은 매입 대상에 넣지 않고, 정책 팩토링 신청에 붙일 서류 목록과
요약표를 만든다(국내 정책 팩토링이 더 싸므로 겨루지 않는다). 외국 법인은 매입 심사 대상으로, 국적을 모르면 사람이 볼 것으로 남긴다.
  송장     invoice_no, debtor, amount, issued_on, due_on (+ permit_no, line_no, vessel 이 있으면 적는다)
  채무자   debtor, country(ISO 두 글자, KR 이면 국내 법인) 또는 domestic(예·아니오), biz_reg_no(선택)
  증빙(선택) invoice_no, kind(허가서·입항 기록·인수 확인·송장·입금 내역), file[, sha256]  — overdue_bundle.py 와 같은 모양
실제 신청 서식은 확인하지 못했다 [미]. 그래서 "초안"이다. 신청은 업체가 정책 기관에 직접 한다.
"""
import argparse, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import overdue_bundle as O  # noqa: E402
import reconcile as R  # noqa: E402

NOTE = "정책 팩토링 신청 서류 초안입니다. 실제 신청 서식은 확인하지 못했습니다 [미]. 신청은 업체가 직접 합니다."
DOCS = ["허가서", "입항 기록", "인수 확인", "송장", "입금 내역"]
YES = {"예", "yes", "y", "true", "1", "국내", "국내 법인"}
NO = {"아니오", "no", "n", "false", "0", "외국", "외국 법인"}


def classify(d):
    """채무자 줄 → 'domestic' | 'foreign' | 'unknown'"""
    if d is None:
        return "unknown"
    dom = (d.get("domestic") or "").strip().lower()
    if dom in YES:
        return "domestic"
    if dom in NO:
        return "foreign"
    c = (d.get("country") or "").strip().upper()
    if c == "KR":
        return "domestic"
    if len(c) == 2 and c.isalpha():
        return "foreign"
    return "unknown"


def build(invoices, debtors, evidence_rows=(), asof=None, base_dir=""):
    dmap = {R.norm(d["debtor"]): d for d in debtors}
    ev = O.evidence_of(list(evidence_rows), base_dir)
    policy, purchase, unknown = [], [], []
    for i in invoices:
        no = i["invoice_no"].strip()
        d = dmap.get(R.norm(i["debtor"]))
        kind = classify(d)
        row = dict(invoice_no=no, debtor=i["debtor"].strip(), amount=R.fmt(R.money(i["amount"])), issued_on=(i.get("issued_on") or "").strip(),
                   due_on=(i.get("due_on") or "").strip(), permit_no=(i.get("permit_no") or "").strip(), line_no=(i.get("line_no") or "").strip(),
                   vessel=(i.get("vessel") or "").strip(), biz_reg_no=((d or {}).get("biz_reg_no") or "").strip())
        if kind == "domestic":
            files = ev.get(no, {})
            row["documents"] = [dict(kind=k, name=files[k][0] if k in files else "없음", sha256=files[k][1] if k in files else None) for k in DOCS]
            row["missing"] = [x["kind"] for x in row["documents"] if not x["sha256"]]
            row["purchase"] = "매입 대상 아님(정책 팩토링 신청 서류 묶음으로)"
            policy.append(row)
        elif kind == "foreign":
            row["purchase"] = "매입 심사 대상(채무자 외국 법인)"
            purchase.append(row)
        else:
            row["purchase"] = "채무자 국적 미확인(사람이 확인)"
            unknown.append(row)
    total = sum((R.money(r["amount"].replace(",", "")) for r in policy), R.ZERO)
    return dict(asof=str(asof) if asof else None, policy=policy, purchase=purchase, unknown=unknown,
                summary=dict(policy=len(policy), purchase=len(purchase), unknown=len(unknown), policy_total=R.fmt(total)), note=NOTE)


def render(b):
    L = [f"# 정책 팩토링 신청 서류 묶음(초안){' · 기준일 ' + b['asof'] if b['asof'] else ''}", "", NOTE, "",
         "채무자가 국내 법인으로 확인된 송장은 매입 대상에 넣지 않는다. 국내 정책 팩토링이 더 싸므로 이 묶음으로 신청한다(기획 7.1절).", "",
         "## 요약표", "", "| 송장 | 채무자 | 사업자번호 | 금액 | 발행 | 만기 | 허가 줄 | 배 |", "|---|---|---|---|---|---|---|---|"]
    L += [f"| {r['invoice_no']} | {R.cell(r['debtor'])} | {r['biz_reg_no'] or '-'} | {r['amount']} | {r['issued_on'] or '-'} | {r['due_on'] or '-'} | "
          f"{(r['permit_no'] + ' 줄 ' + r['line_no']) if r['permit_no'] else '-'} | {r['vessel'] or '-'} |" for r in b["policy"]] or ["| 없음 | | | | | | | |"]
    L += ["", f"합계 {b['summary']['policy']}건, {b['summary']['policy_total']}.", "", "## 붙일 서류", ""]
    for r in b["policy"]:
        L += [f"### 송장 {r['invoice_no']}", "", "| 서류 | 파일 이름 | sha256 |", "|---|---|---|"]
        L += [f"| {x['kind']} | {R.cell(x['name'])} | {x['sha256'] or '없음'} |" for x in r["documents"]]
        if r["missing"]:
            L.append(f"\n빠진 서류: {', '.join(r['missing'])}.")
        L.append("")
    L += ["## 매입 심사 대상(외국 법인)", ""] + ([f"- {r['invoice_no']} · {r['debtor']} · {r['amount']}" for r in b["purchase"]] or ["없음"])
    L += ["", "## 국적 미확인(사람이 확인)", ""] + ([f"- {r['invoice_no']} · {r['debtor']} · {r['amount']}" for r in b["unknown"]] or ["없음"])
    return "\n".join(L) + "\n"


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="국내 법인 채무자 건의 정책 팩토링 신청 서류 묶음(초안)")
    ap.add_argument("--invoices", required=True); ap.add_argument("--debtors", required=True); ap.add_argument("--evidence")
    ap.add_argument("--asof"); ap.add_argument("--md"); ap.add_argument("--json")
    a = ap.parse_args()
    try:
        b = build(R.read(a.invoices), R.read(a.debtors), R.read(a.evidence) if a.evidence else [], R.day(a.asof) if a.asof else None,
                  os.path.dirname(os.path.abspath(a.evidence)) if a.evidence else "")
    except (ValueError, KeyError) as e:
        sys.exit(f"입력 오류: {e}")
    text = render(b)
    if a.md:
        with open(a.md, "w", encoding="utf-8") as f:
            f.write(text)
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(b, f, ensure_ascii=False, indent=2)
    print(text)
