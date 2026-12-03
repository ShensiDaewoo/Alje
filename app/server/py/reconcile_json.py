"""tools/reconcile.py 의 대조 규칙을 그대로 부르고 결과를 JSON 으로 낸다(앱 서버가 부른다).

  python3 -I -B app/server/py/reconcile_json.py < 입력.json > 결과.json

입력: {"permits": [...], "invoices": [...], "bank": [...], "aliases": [...], "asof": "YYYY-MM-DD", "bank_charge": "30"}
각 목록의 칸은 tools/reconcile.py 머리말과 같다. 금액은 문자열(통화 단위)이다.
출력: {"rows": [{"no", "status", "rem", "paid": [{"date", "remitter", "amount", "memo", "by_amount", "by_alias", "charge"}], "reasons"}],
       "unmatched": [{"date", "remitter", "amount", "memo", "why"}], "summary": {...}}
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "tools"))
import reconcile as R  # noqa: E402


def s(d):
    return str(d)


def main():
    inp = json.load(sys.stdin)
    res = R.reconcile(inp["permits"], inp["invoices"], inp["bank"], inp.get("aliases", []), R.day(inp["asof"]), inp.get("bank_charge", "0"))
    rows = []
    for r in res["rows"]:
        rows.append(dict(no=r["no"], debtor=r["debtor"], status=r["status"], kind=r["kind"], rem=s(r["rem"]), charge=s(r["charge"]),
                         reasons=r["reasons"],
                         paid=[dict(date=str(p["date"]), remitter=p["remitter"], amount=s(p["amount"]), memo=p["memo"],
                                    by_amount=p["by_amount"], by_alias=p["by_alias"], charge=s(p.get("charge", 0))) for p in r["paid"]]))
    unmatched = [dict(date=str(p["date"]), remitter=p["remitter"], amount=s(p["amount"]), memo=p["memo"], why=why) for p, why in res["unmatched"]]
    json.dump(dict(rows=rows, unmatched=unmatched, summary=res["summary"]), sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    try:
        main()
    except ValueError as e:
        json.dump(dict(error=str(e)), sys.stdout, ensure_ascii=False)
        sys.exit(2)
