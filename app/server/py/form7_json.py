"""tools/form7.py 의 build·render 를 그대로 부르고 결과를 JSON 으로 낸다(앱 서버가 부른다).

  python3 -I -B app/server/py/form7_json.py < 입력.json > 결과.json

입력: {"rows": [{"permit_date", "permit_no", "krw", "usd", "source_file", "source_page"}], "asof": "YYYY-MM-DD"}
출력: {"kept": [{"date", "no", "krw", "usd", "src", "page"}], "dropped": [[줄, 까닭]], "markdown": "...", "min_count", "min_krw"}
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "tools"))
import datetime as dt  # noqa: E402
import form7 as F  # noqa: E402


def main():
    inp = json.load(sys.stdin)
    asof = dt.date.fromisoformat(inp["asof"])
    kept, dropped = F.build(inp["rows"], asof)
    md = F.render(kept, dropped, asof)
    json.dump(dict(kept=[dict(k, date=str(k["date"])) for k in kept], dropped=dropped, markdown=md,
                   min_count=F.MIN_COUNT, min_krw=F.MIN_KRW), sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
