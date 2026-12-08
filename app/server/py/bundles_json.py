"""체인 밖 묶음(S2) 도구를 앱 서버가 부를 때 쓰는 얇은 껍데기. 표준 입력 JSON → 표준 출력 JSON.

  python3 -I -B app/server/py/bundles_json.py < 입력.json > 결과.json

입력: {"mode": "overdue", "permits": CSV 글, "invoices": CSV 글, "bank": CSV 글, "aliases": CSV 글,
       "evidence": [{"invoice_no", "kind", "file", "sha256"}], "disputes": [{"invoice_no", "kind"}],
       "asof": "YYYY-MM-DD", "bank_charge": "0", "min_days": 90, "objection_days": 14, "supplier": "업체 이름"}
  overdue: tools/overdue_bundle.py 의 build·render 그대로(연체 등록 신청 묶음). 증빙 파일은 읽지 않고 적힌 sha256 만 쓴다.
도구의 규칙은 바꾸지 않는다.
"""
import csv, io, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "tools"))
import overdue_bundle as O  # noqa: E402
import reconcile as R  # noqa: E402


def rows(text):
    text = (text or "").lstrip("﻿")
    if not text.strip():
        return []
    return [{(k or "").strip(): (v or "").strip() for k, v in r.items() if k is not None} for r in csv.DictReader(io.StringIO(text))]


def main():
    inp = json.load(sys.stdin)
    if inp.get("mode") != "overdue":
        raise ValueError(f"모르는 mode: {inp.get('mode')}")
    b = O.build(rows(inp.get("permits")), rows(inp.get("invoices")), rows(inp.get("bank")), rows(inp.get("aliases")),
                inp.get("evidence") or [], inp.get("disputes") or [], R.day(inp["asof"]), str(inp.get("bank_charge") or "0"),
                int(inp.get("min_days") or 90), int(inp.get("objection_days") or 14), base_dir="")
    b["markdown"] = O.render(b, inp.get("supplier") or "공급업체")
    return b


if __name__ == "__main__":
    try:
        out = main()
    except (ValueError, KeyError) as e:
        out = {"error": str(e)}
    json.dump(out, sys.stdout, ensure_ascii=False, default=str)
