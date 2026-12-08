"""python3 -m unittest tools/test_bundles.py — 체인 밖 묶음 도구(연체 등록 신청 묶음, 정책 팩토링 신청 묶음, 사전 대조표, 당사자 기록 잔액 다시 세기)"""
import copy
import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import export_party as X  # noqa: E402
import overdue_bundle as O  # noqa: E402
import policy_bundle as PB  # noqa: E402
import precheck as PC  # noqa: E402
import reconcile as R  # noqa: E402

S = Path(__file__).parent / "samples"


def overdue(**kw):
    return O.build([], R.read(S / "overdue_invoices.csv"), R.read(S / "overdue_bank.csv"), [], R.read(S / "overdue_evidence.csv"),
                   R.read(S / "overdue_disputes.csv"), R.day(kw.pop("asof", "2099-07-01")), base_dir=str(S), **kw)


class OverdueBundle(unittest.TestCase):
    def test_89_days_out_90_days_in(self):
        b = overdue()
        nos = [i["invoice_no"] for i in b["items"]]
        self.assertIn("OD-1", nos)
        self.assertEqual(next(i for i in b["items"] if i["invoice_no"] == "OD-1")["days_past_due"], 90)
        self.assertNotIn("OD-2", nos)
        self.assertIn(dict(invoice_no="OD-2", why="만기 뒤 89일(90일 전)"), b["excluded"])
        # 하루 지나면 OD-2 도 들어간다
        self.assertIn("OD-2", [i["invoice_no"] for i in overdue(asof="2099-07-02")["items"]])

    def test_dispute_paid_and_unmatched_payment_are_left_out(self):
        b = overdue()
        nos = [i["invoice_no"] for i in b["items"]]
        why = {x["invoice_no"]: x["why"] for x in b["excluded"]}
        self.assertNotIn("OD-3", nos)
        self.assertIn("소송", why["OD-3"])
        self.assertNotIn("OD-4", nos)          # 전액 입금
        self.assertNotIn("OD-4", why)
        self.assertNotIn("OD-5", nos)          # 적요가 그 송장을 가리키는 맞추지 못한 입금
        self.assertIn("묶기 전에 볼 송장", why["OD-5"])
        od6 = next(i for i in b["items"] if i["invoice_no"] == "OD-6")
        self.assertEqual(od6["remaining"], "2,000")  # 일부 입금 뒤 남은 금액

    def test_dispute_column_in_invoice_file_also_excludes(self):
        inv = R.read(S / "overdue_invoices.csv")
        next(i for i in inv if i["invoice_no"] == "OD-1")["dispute"] = "분쟁(수량)"
        b = O.build([], inv, R.read(S / "overdue_bank.csv"), [], R.read(S / "overdue_evidence.csv"), [], R.day("2099-07-01"), base_dir=str(S))
        self.assertNotIn("OD-1", [i["invoice_no"] for i in b["items"]])

    def test_five_evidence_with_file_names_and_hashes(self):
        od1 = next(i for i in overdue()["items"] if i["invoice_no"] == "OD-1")
        self.assertEqual([e["kind"] for e in od1["evidence"]], ["허가서", "입항 기록", "인수 확인", "송장", "입금 내역"])
        self.assertEqual(od1["missing"], [])
        permit = od1["evidence"][0]
        self.assertEqual(permit["name"], "evidence/OD-1_permit.txt")
        self.assertEqual(permit["sha256"], hashlib.sha256((S / "evidence" / "OD-1_permit.txt").read_bytes()).hexdigest())
        od6 = next(i for i in overdue()["items"] if i["invoice_no"] == "OD-6")
        self.assertEqual(od6["missing"], ["허가서", "입항 기록", "인수 확인", "입금 내역"])

    def test_written_hash_that_does_not_match_the_file_stops(self):
        with tempfile.TemporaryDirectory() as d:
            Path(d, "p.txt").write_text("합성", encoding="utf-8")
            rows = [dict(invoice_no="OD-1", kind="허가서", file="p.txt", sha256="0" * 64)]
            with self.assertRaises(ValueError):
                O.evidence_of(rows, d)

    def test_notice_draft_objection_dates_and_wording(self):
        b = overdue()
        od1 = next(i for i in b["items"] if i["invoice_no"] == "OD-1")
        self.assertEqual((od1["notice_date"], od1["objection_start"], od1["objection_end"], od1["earliest_filing"]),
                         ("2099-07-01", "2099-07-02", "2099-07-15", "2099-07-16"))
        text = O.render(b, "영도 선용품 A(합성)")
        self.assertIn("등록 신청은 업체가 조회회사에 직접 합니다. 외국 법인 등록 가능 여부는 확인하지 않았습니다.", text)
        self.assertIn("사전 통지 초안", text)
        self.assertIn("2099-07-02 ~ 2099-07-15", text)
        for banned in ("검증 완료", "절감", "자동 대조", "등록되었습니다"):
            self.assertNotIn(banned, text)


class PolicyBundle(unittest.TestCase):
    def build(self):
        return PB.build(R.read(S / "policy_invoices.csv"), R.read(S / "policy_debtors.csv"), R.read(S / "policy_evidence.csv"), R.day("2099-07-01"), str(S))

    def test_domestic_debtor_goes_to_policy_bundle_not_purchase(self):
        b = self.build()
        self.assertEqual([r["invoice_no"] for r in b["policy"]], ["PF-1", "PF-3"])     # KR, 국내 표시
        self.assertEqual([r["invoice_no"] for r in b["purchase"]], ["PF-2"])          # 외국 법인
        self.assertEqual([r["invoice_no"] for r in b["unknown"]], ["PF-4"])           # 채무자 목록에 없음
        self.assertTrue(all(r["purchase"].startswith("매입 대상 아님") for r in b["policy"]))
        self.assertEqual(b["summary"]["policy_total"], "7,600")

    def test_documents_and_wording(self):
        b = self.build()
        pf1 = b["policy"][0]
        self.assertEqual([x["kind"] for x in pf1["documents"]], ["허가서", "입항 기록", "인수 확인", "송장", "입금 내역"])
        self.assertEqual(pf1["missing"], ["입항 기록", "인수 확인", "입금 내역"])
        text = PB.render(b)
        self.assertIn("초안", text)
        self.assertIn("[미]", text)
        self.assertIn("000-00-00101(합성)", text)


class Precheck(unittest.TestCase):
    def test_flags_bill_to_currency_qty_and_unknown_po(self):
        res = PC.check(R.read(S / "precheck_po.csv"), R.read(S / "precheck_invoices.csv"))
        got = {(x["invoice_no"], x["field"]) for x in res["rows"]}
        self.assertEqual(got, {("INV-7002-1", "청구 법인"), ("INV-7002-1", "통화"), ("INV-7002-1", "수량"), ("INV-7003-1", "PO 번호")})
        self.assertEqual(res["clean"], ["INV-7001-1"])
        self.assertIn("구매자의 확인이 아닙니다", PC.render(res))

    def test_quantity_is_summed_across_invoices_of_one_po(self):
        po = [dict(po_no="P1", buyer_entity="A(합성)", bill_to="", currency="USD", item="쌀", qty="10", deliver_to="본선")]
        inv = [dict(invoice_no="I1", po_no="P1", bill_to="A (합성)", currency="usd", item="쌀", qty="6", deliver_to="본선"),
               dict(invoice_no="I2", po_no="P1", bill_to="a(합성)", currency="USD", item="쌀", qty="5", deliver_to="본선")]
        res = PC.check(po, inv)
        self.assertEqual([(x["invoice_no"], x["field"]) for x in res["rows"]], [("I2", "수량")])  # 이름은 공백·대소문자 무시, 빈 청구 법인은 매수 법인

    def test_csv_of_mismatch_rows(self):
        res = PC.check(R.read(S / "precheck_po.csv"), R.read(S / "precheck_invoices.csv"))
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "out.csv")
            PC.write_csv(res, p)
            rows = R.read(p)
        self.assertEqual(len(rows), 4)
        self.assertEqual(list(rows[0].keys()), ["invoice_no", "po_no", "field", "po_value", "invoice_value", "note"])


class PartyExport(unittest.TestCase):
    def doc(self):
        return json.loads((S / "party_export.json").read_text(encoding="utf-8"))

    def test_balances_from_the_exported_file_only(self):
        res = X.recompute(self.doc())
        self.assertTrue(res["sha256_ok"])
        self.assertTrue(res["totals_ok"])
        self.assertEqual(res["totals"], dict(face=9_600_000_000, repaid=7_400_000_000, remaining=2_200_000_000))
        self.assertEqual(res["by_debtor"]["외국 법인 B(합성)"]["remaining"], 2_200_000_000)
        self.assertIn("남은 금액 2,200", X.render(res))

    def test_edited_file_is_caught(self):
        d = self.doc()
        d2 = copy.deepcopy(d)
        d2["notes"][1]["repaid"] = "3200000000"      # 받은 돈을 고쳐 잔액을 0으로 만들기
        res = X.recompute(d2)
        self.assertFalse(res["sha256_ok"])
        self.assertFalse(res["totals_ok"])
        with self.assertRaises(ValueError):
            X.recompute(dict(d, version=2))

    def test_own_bank_statement_is_compared(self):
        res = X.recompute(self.doc(), R.read(S / "party_bank.csv"))
        self.assertEqual([(x["invoice_no"], x["file_repaid"], x["bank_sum"]) for x in res["bank_check"]], [("INV-9001-2", "1,000", "1,500")])

    def test_canonical_form_is_json_stringify(self):
        # 앱(JavaScript JSON.stringify)과 같은 모양: 공백 없음, 한글 그대로, 키 순서 그대로
        self.assertEqual(X.canonical([{"b": "한글 \"따옴표\"", "a": 1, "c": None}]), '[{"b":"한글 \\"따옴표\\"","a":1,"c":null}]')


if __name__ == "__main__":
    unittest.main()
