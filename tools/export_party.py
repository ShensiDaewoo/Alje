# 사용: python3 tools/export_party.py --in 내기록.json [--bank 은행내역.csv] [--md 잔액.md]
"""운영자가 멈춰도 당사자가 잔액을 맞추는 종료 절차(G-050, 기획 8절 L398). 서버 없이 내보낸 파일만으로 잔액을 다시 센다.

  python3 tools/export_party.py --in tools/samples/party_export.json --bank tools/samples/party_bank.csv

입력: 앱의 「내 기록 내려받기(종료 절차용)」 파일(GET /api/export/party, 모양은 app/shared/bundles.ts 의 PartyExport).
  1. 파일이 고쳐지지 않았는지: notes 를 JSON.stringify 와 같은 모양(공백 없음, 한글 그대로)으로 다시 써서 sha256 을 맞춘다.
  2. 채권마다 남은 금액 = 액면 − 받은 돈(닫힘·취소는 0)을 다시 세고, 파일의 합계(totals)와 맞춘다.
  3. 채무자별 건수·액면·받은 돈·남은 금액을 센다.
  4. --bank(당사자 자신의 은행 내역 CSV: paid_on, remitter, amount, memo)를 주면 적요에 송장번호가 있는 입금의 합을
     파일의 받은 돈과 맞춘다. 다르면 사람이 볼 것으로 적는다.
서버·체인에 닿지 않는다. 운영 종료 절차 전체(키 넘기기, 체인 읽기 대행)는 시험하지 않았다.
"""
import argparse, hashlib, json, os, sys
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reconcile as R  # noqa: E402

KIND = "항적 당사자 기록 내보내기"
MICRO = Decimal(1_000_000)


def usd(micro):
    return R.fmt(Decimal(int(micro)) / MICRO)


def canonical(notes):
    return json.dumps(notes, ensure_ascii=False, separators=(",", ":"))


def recompute(doc, bank=None):
    if doc.get("kind") != KIND or doc.get("version") != 1:
        raise ValueError("항적 당사자 기록 내보내기(version 1) 파일이 아니다")
    notes = doc["notes"]
    digest = hashlib.sha256(canonical(notes).encode("utf-8")).hexdigest()
    rows, by_debtor = [], {}
    face = repaid = rem = 0
    for n in notes:
        f, p = int(n["face"]), int(n["repaid"])
        r = 0 if n["status"] in ("repaid", "cancelled") else max(f - p, 0)
        if n["status"] != "cancelled":
            face += f; repaid += p; rem += r
        d = by_debtor.setdefault(n["debtor"] or "(발주 회사 칸 비움)", dict(count=0, face=0, repaid=0, remaining=0))
        d["count"] += 1; d["face"] += f if n["status"] != "cancelled" else 0; d["repaid"] += p; d["remaining"] += r
        rows.append(dict(invoice_no=n["invoiceNo"], debtor=n["debtor"], status=n["status"], face=f, repaid=p, remaining=r, txs=len(n.get("txs") or []),
                         files=len(n.get("files") or [])))
    t = doc.get("totals") or {}
    totals = dict(face=face, repaid=repaid, remaining=rem)
    mismatch_totals = [k for k in ("face", "repaid", "remaining") if str(totals[k]) != str(t.get(k))]
    bank_check = []
    if bank is not None:
        for row in rows:
            key = R.ikey(row["invoice_no"])
            got = sum((R.money(b["amount"]) for b in bank if R.names(R.ikey(b.get("memo") or ""), key)), Decimal(0))
            want = Decimal(row["repaid"]) / MICRO
            if got != want:
                bank_check.append(dict(invoice_no=row["invoice_no"], file_repaid=R.fmt(want), bank_sum=R.fmt(got),
                                       why="은행 내역의 합이 파일의 받은 돈과 다르다(다른 계좌 수금, 은행 수수료, 나눠 넣은 입금일 수 있다. 사람이 본다)"))
    return dict(sha256_ok=digest == doc.get("notesSha256"), sha256=digest, rows=rows, totals=totals, totals_ok=not mismatch_totals,
                totals_mismatch=mismatch_totals, by_debtor=by_debtor, bank_check=bank_check, bank_given=bank is not None,
                party=doc.get("party") or {}, exported_at=doc.get("exportedAt"))


def render(res):
    p = res["party"]
    L = [f"# 잔액 다시 세기(서버 없이), {p.get('label') or p.get('role') or '-'}", "",
         f"- 내보낸 때: {res['exported_at']}",
         f"- 파일 무결성(sha256): {'맞음' if res['sha256_ok'] else '다름(파일이 고쳐졌거나 다른 도구가 썼다)'}, {res['sha256']}",
         f"- 합계: {'파일과 같음' if res['totals_ok'] else '파일과 다름: ' + ', '.join(res['totals_mismatch'])}", "",
         "| 송장 | 채무자 | 상태 | 액면 | 받은 돈 | 남은 금액 | 거래 서명 | 파일 해시 |", "|---|---|---|---|---|---|---|---|"]
    L += [f"| {r['invoice_no']} | {R.cell(r['debtor']) or '-'} | {r['status']} | {usd(r['face'])} | {usd(r['repaid'])} | {usd(r['remaining'])} | {r['txs']} | {r['files']} |"
          for r in res["rows"]]
    t = res["totals"]
    L += ["", f"합계: 액면 {usd(t['face'])}, 받은 돈 {usd(t['repaid'])}, 남은 금액 {usd(t['remaining'])}.", "", "## 채무자별", ""]
    L += [f"- {d}: {v['count']}건, 액면 {usd(v['face'])}, 받은 돈 {usd(v['repaid'])}, 남은 금액 {usd(v['remaining'])}" for d, v in res["by_debtor"].items()]
    if res["bank_given"]:
        L += ["", "## 내 은행 내역과 맞추기", ""]
        L += [f"- {x['invoice_no']}: 파일 {x['file_repaid']}, 은행 {x['bank_sum']} — {x['why']}" for x in res["bank_check"]] or ["모두 같음"]
    L += ["", "서버, 체인에 닿지 않고 내보낸 파일로만 셌다. 운영 종료 절차 전체는 시험하지 않았다."]
    return "\n".join(L) + "\n"


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="내보낸 당사자 기록만으로 잔액 다시 세기(서버 없이)")
    ap.add_argument("--in", dest="inp", required=True); ap.add_argument("--bank"); ap.add_argument("--md")
    a = ap.parse_args()
    try:
        with open(a.inp, encoding="utf-8-sig") as f:
            doc = json.load(f)
        res = recompute(doc, R.read(a.bank) if a.bank else None)
    except (ValueError, KeyError, json.JSONDecodeError) as e:
        sys.exit(f"입력 오류: {e}")
    text = render(res)
    if a.md:
        with open(a.md, "w", encoding="utf-8") as f:
            f.write(text)
    print(text)
    sys.exit(0 if res["sha256_ok"] and res["totals_ok"] else 2)
