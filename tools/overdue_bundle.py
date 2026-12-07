# 사용: python3 tools/overdue_bundle.py --invoices 송장.csv --bank 입금.csv --evidence 증빙.csv --asof YYYY-MM-DD
#        [--permits 허가.csv] [--aliases 별칭.csv] [--disputes 분쟁.csv] [--bank-charge 0] [--min-days 90] [--objection-days 14]
#        [--md 묶음.md] [--json 묶음.json]
"""연체 등록 신청 묶음(업체가 기존 기업신용조회회사에 90일 연체를 직접 등록할 때 낼 묶음, 기획 5.2절·7.3절).

  python3 tools/overdue_bundle.py --invoices tools/samples/overdue_invoices.csv --bank tools/samples/overdue_bank.csv \\
      --evidence tools/samples/overdue_evidence.csv --disputes tools/samples/overdue_disputes.csv --asof 2099-07-01

규칙:
  - 입금 상태는 tools/reconcile.py 의 규칙 그대로 센다(적요의 송장번호, 같은 채무자·같은 금액).
  - 만기 다음 날부터 센 날수(기준일 − 만기)가 --min-days(기본 90) 이상이고 남은 금액이 있는 송장만 넣는다. 89일 건은 뺀다.
  - 분쟁·소송 중인 송장(분쟁 파일 또는 송장 파일의 dispute 칸)은 뺀다.
  - 맞추지 못한 입금이 그 송장의 것일 수 있으면(reconcile.py 의 "묶기 전에 볼 송장") 뺀다.
  - 증빙 다섯: 허가서, 입항 기록, 인수 확인, 송장, 입금 내역. 증빙 파일(invoice_no, kind, file[, sha256])의 파일이 있으면
    sha256 을 다시 계산하고, 적힌 sha256 과 다르면 멈춘다. 파일도 해시도 없으면 "없음"으로 적는다.
  - 사전 통지 초안과 이의 기간 날짜(통지일 다음 날부터 --objection-days 일, 기본 14일)를 적는다. 조회회사마다 기간이 다르다
    (예: 14일, 1개월). 약관 원문은 보관하지 않았다.
"등록 연체정보"는 조회회사가 증빙 검토·사전 통지·이의 기간을 거쳐 만든다. 이 묶음은 신청 서류 초안이다.
등록 신청은 업체가 조회회사에 직접 한다. 외국 법인 등록 가능 여부는 확인하지 않았다.
"""
import argparse, csv, datetime as dt, hashlib, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconcile as R  # noqa: E402

NOTE = "등록 신청은 업체가 조회회사에 직접 합니다. 외국 법인 등록 가능 여부는 확인하지 않았습니다."
KINDS = ["허가서", "입항 기록", "인수 확인", "송장", "입금 내역"]
KIND_ALIAS = {"permit": "허가서", "portcall": "입항 기록", "port_call": "입항 기록", "receipt": "인수 확인", "invoice": "송장", "bank": "입금 내역",
              "허가서": "허가서", "입항 기록": "입항 기록", "입항기록": "입항 기록", "인수 확인": "인수 확인", "인수증": "인수 확인",
              "송장": "송장", "입금 내역": "입금 내역", "입금내역": "입금 내역"}
DISPUTE_WORDS = ("분쟁", "소송", "dispute", "litigation")


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def evidence_of(rows, base_dir):
    """증빙 줄 → {송장번호: {종류: (파일 이름, sha256 또는 None)}}"""
    out = {}
    for r in rows:
        no = (r.get("invoice_no") or "").strip()
        kind = KIND_ALIAS.get((r.get("kind") or "").strip().lower(), KIND_ALIAS.get((r.get("kind") or "").strip()))
        if not no or not kind:
            raise ValueError(f"증빙 줄을 읽을 수 없다(송장번호·종류): {r}")
        name = (r.get("file") or "").strip()
        given = (r.get("sha256") or "").strip().lower() or None
        if given and (len(given) != 64 or any(c not in "0123456789abcdef" for c in given)):
            raise ValueError(f"sha256 이 64자 16진수가 아니다: {no} {kind}")
        path = os.path.join(base_dir, name) if name and base_dir else name
        digest = given
        if name and os.path.isfile(path):
            digest = sha256_file(path)
            if given and given != digest:
                raise ValueError(f"해시 불일치: {no} {kind} {name}(적힌 값 {given[:12]}…, 파일 {digest[:12]}…)")
        out.setdefault(no, {})[kind] = (name or "-", digest)
    return out


def disputed_set(invoices, disputes):
    s = {}
    for i in invoices:
        v = (i.get("dispute") or "").strip()
        if v and any(w in v.lower() for w in DISPUTE_WORDS):
            s[i["invoice_no"].strip()] = v
    for d in disputes:
        s[(d.get("invoice_no") or "").strip()] = (d.get("kind") or "분쟁").strip() or "분쟁"
    return s


def build(permits, invoices, bank, aliases, evidence_rows, disputes, asof, bank_charge="0", min_days=90, objection_days=14, base_dir=""):
    res = R.reconcile(permits, invoices, bank, aliases, asof, bank_charge)
    ev = evidence_of(evidence_rows, base_dir)
    dis = disputed_set(invoices, disputes)
    hold = {r["no"] for r in res["hold"]}
    items, excluded = [], []
    for r in res["rows"]:
        if r["rem"] <= 0:
            continue
        past = (asof - r["due"]).days
        if past < 0:
            continue
        if r["no"] in dis:
            excluded.append(dict(invoice_no=r["no"], why=f"{dis[r['no']]} 중(분쟁·소송 중인 채권은 등록하지 않는다)"))
            continue
        if past < min_days:
            excluded.append(dict(invoice_no=r["no"], why=f"만기 뒤 {past}일({min_days}일 전)"))
            continue
        if r["no"] in hold:
            excluded.append(dict(invoice_no=r["no"], why="맞추지 못한 입금이 이 송장의 것일 수 있다(묶기 전에 볼 송장)"))
            continue
        files = ev.get(r["no"], {})
        evid = [dict(kind=k, name=files[k][0] if k in files else "없음", sha256=files[k][1] if k in files else None) for k in KINDS]
        p = r["p"]
        start = asof + dt.timedelta(days=1)
        end = asof + dt.timedelta(days=objection_days)
        items.append(dict(
            invoice_no=r["no"], debtor=r["debtor"], vessel=(p["vessel"].strip() if p else "-"), amount=R.fmt(r["amount"]), remaining=R.fmt(r["rem"]),
            due_on=str(r["due"]), days_past_due=past, evidence=evid, missing=[e["kind"] for e in evid if not e["sha256"]],
            notice_date=str(asof), objection_start=str(start), objection_end=str(end), earliest_filing=str(end + dt.timedelta(days=1)),
        ))
    return dict(asof=str(asof), min_days=min_days, objection_days=objection_days, items=items, excluded=excluded, note=NOTE)


def notice_draft(it, supplier):
    return (f"{it['debtor']} 귀하. {supplier}는 송장 {it['invoice_no']}(배 {it['vessel']}, 금액 {it['amount']}, 만기 {it['due_on']})의 "
            f"남은 대금 {it['remaining']}을 만기 뒤 {it['days_past_due']}일이 지나도록 받지 못하였습니다. "
            f"{it['objection_start']}부터 {it['objection_end']}까지 이의를 내지 않거나 그 안에 지급하지 않으면, "
            f"기업신용조회회사에 상거래 연체 정보 등록을 신청할 수 있습니다. 이미 지급하였거나 다툼이 있으면 그 기간 안에 알려 주십시오.")


def render(b, supplier="공급업체"):
    L = [f"# 연체 등록 신청 묶음(초안) · 기준일 {b['asof']}", "", NOTE, "",
         f"만기 뒤 {b['min_days']}일 이상 남은 금액이 있고 분쟁·소송 중이 아닌 송장만 담았다. "
         "\"등록 연체정보\"는 조회회사가 증빙 검토·사전 통지·이의 기간을 거쳐 만든다. 이 파일은 신청 서류 초안이다.", ""]
    if not b["items"]:
        L += ["담은 송장 없음", ""]
    for it in b["items"]:
        L += [f"## 송장 {it['invoice_no']} · {it['debtor']}", "",
              f"- 배 {it['vessel']} · 금액 {it['amount']} · 남은 금액 {it['remaining']} · 만기 {it['due_on']} · 만기 뒤 {it['days_past_due']}일", "",
              "| 증빙 | 파일 이름 | sha256 |", "|---|---|---|"]
        L += [f"| {e['kind']} | {R.cell(e['name'])} | {e['sha256'] or '없음'} |" for e in it["evidence"]]
        if it["missing"]:
            L.append(f"\n빠진 증빙: {', '.join(it['missing'])}. 채운 뒤 신청한다.")
        L += ["", f"- 사전 통지일(초안): {it['notice_date']}",
              f"- 이의 기간: {it['objection_start']} ~ {it['objection_end']}({b['objection_days']}일. 조회회사마다 다르다)",
              f"- 등록 신청이 가장 이른 날: {it['earliest_filing']}", "",
              "사전 통지 초안:", "", "> " + notice_draft(it, supplier), ""]
    L += ["## 뺀 송장", ""]
    L += [f"- {x['invoice_no']}: {x['why']}" for x in b["excluded"]] or ["없음"]
    return "\n".join(L) + "\n"


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="연체 등록 신청 묶음(만기 뒤 90일, 업체가 조회회사에 직접 신청)")
    ap.add_argument("--invoices", required=True); ap.add_argument("--bank", required=True); ap.add_argument("--evidence", required=True)
    ap.add_argument("--permits"); ap.add_argument("--aliases"); ap.add_argument("--disputes")
    ap.add_argument("--asof", required=True); ap.add_argument("--bank-charge", default="0")
    ap.add_argument("--min-days", type=int, default=90); ap.add_argument("--objection-days", type=int, default=14)
    ap.add_argument("--supplier", default="공급업체"); ap.add_argument("--md"); ap.add_argument("--json")
    a = ap.parse_args()
    try:
        b = build(R.read(a.permits) if a.permits else [], R.read(a.invoices), R.read(a.bank), R.read(a.aliases) if a.aliases else [],
                  R.read(a.evidence), R.read(a.disputes) if a.disputes else [], R.day(a.asof), a.bank_charge, a.min_days, a.objection_days,
                  os.path.dirname(os.path.abspath(a.evidence)))
    except (ValueError, KeyError) as e:
        sys.exit(f"입력 오류: {e}")
    text = render(b, a.supplier)
    if a.md:
        with open(a.md, "w", encoding="utf-8") as f:
            f.write(text)
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(b, f, ensure_ascii=False, indent=2)
    print(text)
