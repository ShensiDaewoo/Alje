# 사용: python3 tools/own_alerts.py --ledger 장부대조.json --calls 가져온줄.json [--asof YYYY-MM-DD] [--ledger-origin 합성] [--out 결과.json]
"""증빙 도구의 자기 채권 경보(G-029, 체인 밖). 업체 자신의 장부에서 만기가 지나고 아직 입금이 다 안 된 송장의 배가
만기 뒤에 다시 들어왔으면 한 줄을 낸다.

  python3 tools/reconcile.py ... --asof 2099-04-30 --json /tmp/ledger.json
  python3 tools/portmis_import.py --in data/portmis/calls_synth.csv --out /tmp/calls.json
  python3 tools/own_alerts.py --ledger /tmp/ledger.json --calls /tmp/calls.json

입력
  --ledger  reconcile.py --json 결과({asof, rows: [{invoice_no, debtor, vessel, due_on, status, remaining}]}).
            앱 장부 행 모양(invoiceNo, dueOn, ...)도 받는다.
  --calls   portmis_import.py 결과({rows: [...]}) 또는 줄 목록. 배는 선명, 호출부호, 선박고유번호 가운데 하나가 장부의 배 칸과 같으면 같은 배로 본다.
규칙
  경보: 상태가 만기 지남·부분·없음이고 남은 금액이 있고 만기가 기준일 앞인 송장 + 그 배의 입항이 만기 뒤 ~ 기준일 사이에 있다.
        송장마다 한 줄이고, 만기 뒤 입항이 여럿이면 가장 최근 입항을 적는다.
  장부가 합성이면(--ledger-origin 합성, 기본) 실제 줄의 배에는 경보를 붙이지 않는다(RealVesselSynthetic). 반대도 같다.
  대리점이 같다는 것만으로는 걸지 않는다(이 도구는 대리점 칸을 보지 않는다).
업체 자신의 장부에서 만든 경보다. 체인에 보내지 않고 점수에 들어가지 않는다.
"""
import argparse, datetime as dt, json, re, sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from portmis_import import KST, parse_time  # noqa: E402

NOTE = "업체 자신의 장부에서 만든 경보입니다. 체인에 보내지 않고 점수에 들어가지 않습니다."
OPEN = ("만기 지남", "부분", "없음")


def norm(s):
    return re.sub(r"[\s.,()·\-]", "", s or "").casefold()


def amount(s):
    try:
        return Decimal(str(s or "0").replace(",", "").strip() or "0")
    except InvalidOperation:
        raise ValueError(f"금액을 읽을 수 없다: {s!r}")


def pick(r, *names):
    for n in names:
        if r.get(n) not in (None, ""):
            return r[n]
    return ""


def alerts(ledger, calls, asof=None, ledger_origin="합성"):
    rows = ledger.get("rows", []) if isinstance(ledger, dict) else ledger
    asof = asof or (ledger.get("asof") if isinstance(ledger, dict) else None)
    if not asof:
        raise ValueError("기준일(asof)이 없다")
    asof_end = parse_time(str(asof) + " 23:59")
    crows = calls.get("rows", []) if isinstance(calls, dict) else calls
    other = "실제" if ledger_origin == "합성" else "합성"
    out, refused = [], []
    for r in rows:
        status, due, vessel = pick(r, "status"), pick(r, "due_on", "dueOn", "due"), pick(r, "vessel")
        rem = amount(pick(r, "remaining", "rem"))
        if status not in OPEN or rem <= 0 or not due or not vessel or str(due) >= str(asof):
            continue
        due_end = parse_time(str(due) + " 23:59")
        mine = [c for c in crows if norm(vessel) in (norm(c.get("name")), norm(c.get("callsign")), norm(c.get("vessel")))]
        inv = pick(r, "invoice_no", "invoiceNo", "no")
        after = sorted(((int(c.get("arr_unix") or parse_time(c.get("arr"))), c) for c in mine), key=lambda x: x[0])
        after = [(t, c) for t, c in after if due_end < t <= asof_end]
        if any(c.get("origin") == other for _, c in after):
            refused.append(dict(invoice=inv, vessel=vessel, code="RealVesselSynthetic",
                                reason=f"{other} 줄의 배에는 {ledger_origin} 장부의 경보를 붙이지 않습니다"))
        after = [(t, c) for t, c in after if c.get("origin") != other]
        if after:  # 송장마다 한 줄: 만기 뒤 가장 최근 입항
            t, c = after[-1]
            day = dt.datetime.fromtimestamp(int(t), KST).strftime("%Y-%m-%d")
            text = (f"송장 {inv} · {pick(r, 'debtor')} · 남은 {pick(r, 'remaining', 'rem')} · 만기 {due} · "
                    f"{vessel} 입항 {day}({c.get('origin') or '출처 미상'} 기록)")
            out.append(dict(invoice=inv, debtor=pick(r, "debtor"), remaining=str(pick(r, "remaining", "rem")), due=str(due), vessel=vessel,
                            arrival=day, arrival_unix=int(t), origin=c.get("origin", ""), source=c.get("source", ""), text=text))
    out.sort(key=lambda a: (a["arrival_unix"], a["invoice"]))
    return dict(asof=str(asof), alerts=out, refused=refused, note=NOTE)


def main(argv=None):
    ap = argparse.ArgumentParser(description="업체 자기 채권 경보: 만기 지난 송장의 배가 다시 들어왔나")
    ap.add_argument("--ledger", required=True); ap.add_argument("--calls", required=True)
    ap.add_argument("--asof", help="기준일 YYYY-MM-DD(없으면 장부의 asof)")
    ap.add_argument("--ledger-origin", choices=("합성", "실제"), default="합성")
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    try:
        if a.asof:
            dt.date.fromisoformat(a.asof)
        res = alerts(json.loads(Path(a.ledger).read_text(encoding="utf-8")), json.loads(Path(a.calls).read_text(encoding="utf-8")), a.asof, a.ledger_origin)
    except (ValueError, OSError) as e:
        sys.exit(f"입력 오류: {e}")
    print(f"# 내 채권 입항 경보 · 기준일 {res['asof']}\n\n{NOTE}\n")
    print("\n".join("- " + x["text"] for x in res["alerts"]) or "경보 없음")
    for x in res["refused"]:
        print(f"- 붙이지 않음: 송장 {x['invoice']} · {x['vessel']}: {x['reason']}({x['code']})")
    if a.out:
        Path(a.out).write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
