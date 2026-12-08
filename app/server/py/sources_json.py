"""공개 원천 대역과 경보 도구를 부르고 결과를 JSON 으로 낸다(앱 서버 app/server/src/sources.ts 가 부른다).

  python3 -I -B app/server/py/sources_json.py < 입력.json > 결과.json

입력: {"mode": ...}
  import: {"csv": CSV 글, "origin": "실제"|"합성"|null, "since": "YYYY-MM-DD"|null}       → tools/portmis_import.convert
  match:  {"chain": [...], "public": [...], "window_hours": 6}                            → tools/portcall_match.match
  own:    {"ledger": LedgerInput(permits·invoices·bank·aliases·asof·bank_charge), "calls": [...]} → tools/reconcile + tools/own_alerts
  berth:  {"schedule": 선석 표 CSV 글, "watch": [...], "asof": unix 초, "days": 3}            → tools/berth_alert.alerts
  live:   {"since": "YYYY-MM-DD", "fixture": 경로|null}  → tools/portmis_live.run (키는 환경 변수 PORTMIS_SERVICE_KEY 로만)
          실패하면 {"live_error": 까닭} (서버가 파일 갱신으로 돌아간다)
도구의 규칙은 바꾸지 않는다. 결과는 체인에 보내지 않는다.
"""
import csv, io, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "tools"))
import berth_alert as B  # noqa: E402
import own_alerts as O  # noqa: E402
import portcall_match as M  # noqa: E402
import portmis_import as I  # noqa: E402
import portmis_live as L  # noqa: E402
import reconcile as R  # noqa: E402


def rows(text):
    text = (text or "").lstrip("﻿")
    if not text.strip():
        return []
    return [{(k or "").strip(): (v or "").strip() if isinstance(v, str) else "" for k, v in r.items() if k is not None}
            for r in csv.DictReader(io.StringIO(text))]


def do_match(inp):
    res = M.match(inp.get("chain") or [], inp.get("public") or [], float(inp.get("window_hours") or 6))
    cand = lambda c: dict(arr=c["arr"], arrUnix=c["arr_unix"], dep=c["dep"], name=c["name"], callsign=c["callsign"], berth=c["berth"],
                          entryNo=c.get("entry_no") or "", origin=c["origin"], source=c.get("source") or "", diffHours=c["diff_hours"], notes=c["notes"])
    return dict(windowHours=res["window_hours"], summary=res["summary"], note=res["note"],
                results=[dict(r, candidates=[cand(c) for c in r["candidates"]]) for r in res["results"]])


def do_own(inp):
    led = inp.get("ledger") or {}
    permits, invoices, bank, aliases = rows(led.get("permits")), rows(led.get("invoices")), rows(led.get("bank")), rows(led.get("aliases"))
    if not invoices:
        raise ValueError("매출 장부(송장) CSV 가 비었다")
    res = R.reconcile(permits, invoices, bank, aliases, R.day(led["asof"]), led.get("bank_charge") or "0")
    ledger = dict(asof=str(res["asof"]), rows=[dict(invoice_no=r["no"], debtor=r["debtor"], vessel=((r.get("p") or {}).get("vessel") or "").strip(),
                                                    due_on=str(r["due"]), status=r["status"], remaining=R.fmt(r["rem"])) for r in res["rows"]])
    return O.alerts(ledger, inp.get("calls") or [], None, "합성")


def main():
    inp = json.loads(sys.stdin.read() or "{}")
    mode = inp.get("mode")
    try:
        if mode == "import":
            out = I.convert(rows(inp.get("csv")), inp.get("origin") or None, inp.get("since") or None)
        elif mode == "match":
            out = do_match(inp)
        elif mode == "own":
            out = do_own(inp)
        elif mode == "live":
            try:
                out = L.run(inp.get("since"), inp.get("fixture") or None)
            except Exception as e:  # LiveError, 견본 파일 없음 등. 서버는 파일 갱신으로 돌아간다
                out = dict(live_error=str(e))
        elif mode == "berth":
            out = B.alerts(B.read_schedule(inp.get("schedule") or ""), inp.get("watch") or [], int(inp["asof"]), float(inp.get("days") or 3))
        else:
            raise ValueError(f"모르는 mode: {mode!r}")
    except (ValueError, KeyError) as e:
        out = dict(error=str(e))
    sys.stdout.write(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
