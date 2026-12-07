"""python3 -m unittest tools/test_tools.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import datetime as dt  # noqa: E402
import fingerprint as fp  # noqa: E402
import form7  # noqa: E402
import reconcile as rc  # noqa: E402
import screen  # noqa: E402

KEY = bytes(range(32))
SAMPLE = Path(__file__).parent / "sample" / "maritime_sample.csv"


class Fingerprint(unittest.TestCase):
    def test_same_delivery_same_fingerprint_despite_formatting(self):
        a = fp.permit_key(KEY, "030-26-1234567", "IMO 9074729", "123-45-67890")
        b = fp.permit_key(KEY, " 030261234567 ", "9074729", "1234567890")
        self.assertEqual(a, b)
        self.assertEqual(len(a), 32)

    def test_any_field_change_changes_fingerprint(self):
        base = fp.permit_key(KEY, "030261234567", "9074729", "1234567890")
        self.assertNotEqual(base, fp.permit_key(KEY, "030261234568", "9074729", "1234567890"))
        self.assertNotEqual(base, fp.permit_key(KEY, "030261234567", "9321483", "1234567890"))
        # 같은 허가 건을 다른 회원(사업자번호)이 올려도 허가 지문이 같다 → 같은 줄은 두 번 등록되지 않는다
        self.assertEqual(base, fp.permit_key(KEY, "030261234567", "9074729", "1234567891"))

    def test_key_matters(self):
        self.assertNotEqual(
            fp.permit_key(KEY, "A1", "9074729", "1234567890"),
            fp.permit_key(bytes(32), "A1", "9074729", "1234567890"),
        )

    def test_bad_inputs_are_refused(self):
        with self.assertRaises(ValueError):
            fp.permit_key(KEY, "A1", "9074728", "1234567890")  # IMO 체크섬 오류
        with self.assertRaises(ValueError):
            fp.permit_key(KEY, "A1", "9074729", "12345")
        with self.assertRaises(ValueError):
            fp.permit_key(KEY, "--", "9074729", "1234567890")

    def test_note_fingerprint_depends_on_permit_and_line(self):
        # programs/hangjeok/src/logic.rs의 같은 이름 시험과 같은 값이어야 한다(프로그램이 체인에서 다시 계산해 대조한다)
        pk = bytes(range(32))
        self.assertEqual(fp.note_fingerprint(pk, 1).hex(), "f111dba7ff399b0ec0f076b0859a035b8286d233517602d41a2dab7c7d1bbbca")
        self.assertEqual(fp.note_fingerprint(pk, 258).hex(), "6f8f8aa9199ab9d6304d9eccef549d5cbb3a4dcbc129331879bb8f8739097457")
        self.assertNotEqual(fp.note_fingerprint(pk, 1), fp.note_fingerprint(pk, 2))
        self.assertNotEqual(fp.note_fingerprint(pk, 1), fp.note_fingerprint(bytes([9]) * 32, 1))
        # 허가 한 건의 두 줄: 허가 지문은 같고 채권 지문은 다르다
        k = fp.permit_key(KEY, "030261234567", "9074729", "1234567890")
        self.assertEqual(len({k, fp.note_fingerprint(k, 1), fp.note_fingerprint(k, 2)}), 3)

    def test_bad_line_or_permit_key_is_refused(self):
        pk = bytes(range(32))
        for bad in (-1, 65536):
            with self.assertRaises(ValueError):
                fp.note_fingerprint(pk, bad)
        with self.assertRaises(ValueError):
            fp.note_fingerprint(pk[:31], 1)

    def test_imo_rule_matches_program(self):
        self.assertTrue(fp.imo_valid(9074729))
        self.assertTrue(fp.imo_valid(9321483))
        self.assertFalse(fp.imo_valid(9074728))


class VesselKey(unittest.TestCase):
    def test_same_ship_same_key_regardless_of_format(self):
        self.assertEqual(fp.vessel_key(KEY, "IMO 9074729"), fp.vessel_key(KEY, "9074729"))

    def test_different_ships_and_keys_differ(self):
        self.assertNotEqual(fp.vessel_key(KEY, "9074729"), fp.vessel_key(KEY, "9321483"))
        self.assertNotEqual(fp.vessel_key(KEY, "9074729"), fp.vessel_key(bytes(32), "9074729"))

    def test_plain_hash_would_be_reversible_but_hmac_is_not(self):
        import hashlib
        # 일반 해시는 IMO 후보 전체(약 100만 개 중 체크섬이 맞는 10%)를 대입하면 바로 풀린다
        target = hashlib.sha256(b"VESSEL|9074729").digest()
        found = [i for i in range(9000000, 9100000) if fp.imo_valid(i) and hashlib.sha256(f"VESSEL|{i}".encode()).digest() == target]
        self.assertEqual(found, [9074729])
        # 같은 후보를 전부 대입해도 키 없이는 HMAC 값과 맞는 것이 없다
        h = fp.vessel_key(KEY, "9074729")
        self.assertEqual([i for i in range(9000000, 9100000) if fp.imo_valid(i) and hashlib.sha256(f"VESSEL|{i}".encode()).digest() == h], [])

    def test_bad_imo_is_refused(self):
        with self.assertRaises(ValueError):
            fp.vessel_key(KEY, "9074728")


class DebtorKey(unittest.TestCase):
    def test_same_value_as_app_lib_group_key(self):
        # app/lib groupKey("1234567890", 0x11×32)와 같은 값
        self.assertEqual(fp.debtor_key(bytes([0x11]) * 32, "1234567890").hex(),
                         "576894124aa737ed358e377d85197df82b250415f662cda9d9a4fd5cdaf56000")
        self.assertNotEqual(fp.debtor_key(bytes(32), "1234567890"), fp.debtor_key(bytes([0x11]) * 32, "1234567890"))

    def test_cli_needs_the_financier_role(self):
        import subprocess
        tool = str(Path(__file__).parent / "fingerprint.py")
        bad = subprocess.run([sys.executable, "-I", tool, "--debtor", "11" * 32, "1234567890"], capture_output=True, text=True)
        self.assertNotEqual(bad.returncode, 0)
        self.assertIn("매입 금융회사", bad.stderr)
        ok = subprocess.run([sys.executable, "-I", tool, "--debtor", "--role", "financier", "11" * 32, "1234567890"], capture_output=True, text=True)
        self.assertEqual(ok.stdout.strip(), "576894124aa737ed358e377d85197df82b250415f662cda9d9a4fd5cdaf56000")


class Screen(unittest.TestCase):
    def test_sanctioned_detained_and_clear(self):
        r = {x["imo"]: x for x in screen.screen(SAMPLE, [9321483, 9000015, 9074729])}
        # 제재 등재: 거절 사유
        self.assertTrue(r[9321483]["listed"])
        self.assertTrue(r[9321483]["shadow_fleet"])
        self.assertEqual(r[9321483]["sources"], ["eu_sanctions_map", "ua_war_sanctions", "us_ofac_sdn"])
        # 억류 이력만 있는 배는 제재 등재가 아니다(참고 정보)
        self.assertFalse(r[9000015]["listed"])
        self.assertTrue(r[9000015]["detained"])
        # 명단에 없는 배
        self.assertFalse(r[9074729]["listed"])
        self.assertEqual(r[9074729]["risks"], [])
        self.assertEqual(len({x["list_hash"] for x in r.values()}), 1)

    def test_summary_counts_vessels_only(self):
        s = screen.summary(SAMPLE)
        self.assertEqual((s["vessels_with_imo"], s["sanctioned"], s["detained"], s["shadow_fleet"]), (2, 1, 1, 1))



ASOF = dt.date(2026, 6, 24)


def row(date, no, krw="1,000,000", usd="750.00", src="허가서/0001.pdf", page="1"):
    return dict(permit_date=date, permit_no=no, krw=krw, usd=usd, source_file=src, source_page=page)


class Form7(unittest.TestCase):
    def test_valid_rows_are_kept_in_date_order(self):
        kept, dropped = form7.build([row("2026-05-02", "B-2"), row("2026-01-15", "A-1", krw="2,500,000", usd="1,875.50", page="")], ASOF)
        self.assertEqual(dropped, [])
        self.assertEqual([k["no"] for k in kept], ["A-1", "B-2"])
        self.assertEqual((kept[0]["date"], kept[0]["krw"], kept[0]["usd"], kept[0]["page"]), (dt.date(2026, 1, 15), 2_500_000, 1875.5, ""))
        self.assertIn("| 1 | 2026-01-15 | A-1 | 2,500,000 | 1,875.50 | 허가서/0001.pdf |", form7.render(kept, dropped, ASOF))

    def test_duplicate_permit_number_is_dropped(self):
        kept, dropped = form7.build([row("2026-03-01", "A-1"), row("2026-03-02", " A-1 "), row("2026-03-03", "A-2")], ASOF)
        self.assertEqual([k["no"] for k in kept], ["A-1", "A-2"])
        self.assertEqual(dropped, [(3, "신청번호 A-1가 두 번 나온다")])

    def test_rows_outside_the_one_year_window_are_dropped(self):
        # 기준일 앞 1년: 365일 전 그날은 빠지고, 기준일 당일은 들어간다. 기준일 뒤도 빠진다
        rows = [row("2025-06-24", "OLD"), row("2025-06-25", "FIRST"), row("2026-06-24", "LAST"), row("2026-06-25", "LATER")]
        kept, dropped = form7.build(rows, ASOF)
        self.assertEqual([k["no"] for k in kept], ["FIRST", "LAST"])
        self.assertEqual([i for i, _ in dropped], [2, 5])
        self.assertTrue(all("1년 밖" in why for _, why in dropped))

    def test_row_without_source_path_is_dropped(self):
        kept, dropped = form7.build([row("2026-03-01", "A-1", src="  "), row("2026-03-01", "A-2")], ASOF)
        self.assertEqual([k["no"] for k in kept], ["A-2"])
        self.assertEqual(dropped, [(2, "원본 파일 위치가 없다")])

    def test_qualification_thresholds(self):
        def verdict(n, krw_each):
            kept, dropped = form7.build([row("2026-03-01", f"P-{i:03d}", krw=str(krw_each)) for i in range(n)], ASOF)
            return form7.render(kept, dropped, ASOF).splitlines()[-1]
        # 30건, 2,500만 원이면 둘 다 충족(경계 포함)
        self.assertIn("건수 충족, 금액 충족", verdict(30, 25_000_000 // 30 + 1))
        self.assertIn("건수 미달, 금액 충족", verdict(29, 1_000_000))
        self.assertIn("건수 충족, 금액 미달", verdict(30, 833_333))  # 합계 24,999,990원
        self.assertIn("건수 충족, 금액 충족", verdict(40, 625_000))  # 합계 정확히 2,500만 원



SAMPLES = Path(__file__).parent / "samples"


def sample_csv(name):
    return rc.read(SAMPLES / f"reconcile_{name}.csv")


def sample_reconcile(bank=None, bank_charge=0):
    return rc.reconcile(sample_csv("permits"), sample_csv("invoices"), sample_csv("bank") if bank is None else bank, sample_csv("aliases"),
                        dt.date(2099, 4, 30), bank_charge=bank_charge)


def prow(no, line, amount, buyer, total=""):
    return dict(permit_no=no, line_no=line, vessel="합성선 T-01", loaded_on="2099-01-01", amount=amount, buyer=buyer, permit_total=total)


def irow(no, permit, line, debtor, amount, due="2099-02-28"):
    return dict(invoice_no=no, permit_no=permit, line_no=line, debtor=debtor, amount=amount, issued_on="2099-01-02", due_on=due)


def brow(date, remitter, amount, memo=""):
    return dict(paid_on=date, remitter=remitter, amount=amount, memo=memo)


class Reconcile(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.res = sample_reconcile()
        cls.row = {x["no"]: x for x in cls.res["rows"]}
        cls.unmatched = {(p["remitter"], str(p["amount"])): why for p, why in cls.res["unmatched"]}

    def test_full_payment_with_invoice_number(self):
        r = self.row["INV-001"]
        self.assertEqual((r["permit_state"], r["buyer_state"], r["status"], r["kind"], r["rem"]), ("맞음", "일치", "전액", "자동", 0))
        self.assertEqual([(str(p["date"]), p["remitter"], p["by_amount"]) for p in r["paid"]], [("2099-03-10", "합성상사 A", False)])

    def test_agent_payment_under_alias(self):
        r = self.row["INV-002"]
        self.assertEqual((r["status"], r["kind"]), ("전액", "자동"))
        self.assertIn("합성대리점 K · 3,200 (별칭: 합성해운 B의 송금)", rc.paid_text(r))
        # 별칭 파일이 없으면 같은 입금은 이름이 달라 맞추지 않는다(그 송장은 만기가 지난 것으로 남는다)
        res = rc.reconcile(sample_csv("permits"), sample_csv("invoices"), sample_csv("bank"), [], dt.date(2099, 4, 30))
        self.assertEqual({x["no"]: x["status"] for x in res["rows"]}["INV-002"], "만기 지남")
        self.assertTrue(any(p["remitter"] == "합성대리점 K" and why.startswith("이름 불일치") for p, why in res["unmatched"]))

    def test_partial_payment(self):
        # 2,000을 받은 뒤 잔금 3,000에 2,990이 들어왔다. 수수료 허용폭이 0(기본)이면 일부 입금으로 남는다
        r = self.row["INV-003"]
        self.assertEqual((r["status"], r["kind"], str(r["rem"]), r["charge"]), ("부분", "사람", "10", 0))
        self.assertEqual([str(p["amount"]) for p in r["paid"]], ["2000", "2990"])
        self.assertEqual(r["reasons"], ["남은 10"])

    def test_amount_only_match_is_marked(self):
        r = self.row["INV-004"]
        self.assertEqual((r["status"], [p["by_amount"] for p in r["paid"]]), ("전액", [True]))
        self.assertIn("(송장번호 없이 금액으로 맞춤)", rc.paid_text(r))

    def test_unmatched_remittances_get_a_likely_reason(self):
        self.assertEqual(self.unmatched[("합성무역 Z", "700")], "송장번호 없음 · 이름 불일치(채무자 목록과 별칭에 없는 송금인)")
        self.assertTrue(self.unmatched[("합성선사 C", "999")].startswith("송장번호 없음 · 금액 불일치"))
        self.assertEqual(self.res["summary"]["unmatched"], 3)

    def test_never_match_across_debtors(self):
        # 다른 채무자(B)가 D의 송장번호를 적어 보낸 돈은 D의 송장에 맞추지 않는다
        why = self.unmatched[("합성해운 B", "1800")]
        self.assertTrue(why.startswith("이름 불일치(송장 INV-005의 채무자는 합성관리 D"))
        self.assertEqual(self.row["INV-005"]["paid"], [])
        self.assertTrue(any("이름 불일치" in h for h in self.row["INV-005"]["reasons"]))

    def test_overdue_invoice_named_by_an_unmatched_remittance_is_held_out_of_the_bundle(self):
        # 적요가 INV-005인 1,800 입금이 들어와 있다(송금인이 달라 맞추지는 않았다). 그 송장을 "입금 미확인" 묶음으로 만들지 않는다
        r = self.row["INV-005"]
        self.assertEqual((r["status"], r["kind"]), ("만기 지남", "사람"))
        self.assertEqual(self.res["bundle"], [])
        self.assertEqual([x["no"] for x in self.res["hold"]], ["INV-005"])
        out = rc.render(self.res)
        hold = out.split("## 묶기 전에 볼 송장")[1].split("## 청구 증빙 묶음")[0]
        self.assertIn("- 송장 INV-005 · 채무자 합성관리 D", hold)
        self.assertIn("입금 2099-03-25 · 합성해운 B · 1,800 · 적요 INV-005: 적요에 이 송장번호가 있다. 맞추지 않은 이유: 이름 불일치", hold)
        bundle = out.split("## 청구 증빙 묶음")[1].split("## 요약")[0]
        self.assertNotIn("INV-005", bundle)
        self.assertNotIn(rc.NOTE, " / ".join(r["reasons"]))

    def test_overdue_invoice_goes_to_the_claim_bundle(self):
        # 그 1,800 입금이 없으면 INV-005는 청구 증빙 묶음에 들어간다
        bank = [b for b in sample_csv("bank") if not (b["remitter"] == "합성해운 B" and b["amount"] == "1800")]
        res = sample_reconcile(bank=bank)
        self.assertEqual(([x["no"] for x in res["bundle"]], res["hold"]), (["INV-005"], []))
        bundle = rc.render(res).split("## 청구 증빙 묶음")[1].split("## 요약")[0]
        self.assertIn("허가 2099-999Z9999-01-00004 줄 1 · 합성선 S-04", bundle)
        self.assertIn("발주 회사(발주서) 합성관리 D", bundle)
        self.assertIn("입금 미확인(다른 계좌 수금·상계는 조사하지 않음)", bundle)

    def test_same_debtor_amount_holds_overdue_invoices_out_of_the_bundle(self):
        # 같은 채무자의 같은 금액 송장이 둘이라 별칭 송금을 맞추지 못했다. 둘 다 만기가 지났어도 묶음에 넣지 않는다
        permits = [prow("P-1", "1", "1000", "합성해운 B"), prow("P-1", "2", "1000", "합성해운 B"), prow("P-2", "1", "700", "합성해운 B")]
        invoices = [irow("T-1", "P-1", "1", "합성해운 B", "1000"), irow("T-2", "P-1", "2", "합성해운 B", "1000"),
                    irow("T-3", "P-2", "1", "합성해운 B", "700")]
        aliases = [dict(debtor="합성해운 B", remitter_alias="합성대리점 K")]
        res = rc.reconcile(permits, invoices, [brow("2099-02-10", "합성대리점 K", "1000", "선용품")], aliases, dt.date(2099, 3, 31))
        self.assertEqual(res["unmatched"][0][1], "송장번호 없음 · 같은 금액의 열린 송장이 여럿")
        self.assertEqual(([x["no"] for x in res["hold"]], [x["no"] for x in res["bundle"]]), (["T-1", "T-2"], ["T-3"]))
        self.assertIn("합성대리점 K · 1,000 · 적요 선용품: 채무자의 별칭이 남은 금액과 같은 금액을 보냈다", rc.render(res))
        # 수수료 허용폭(5 = 1,000의 0.5%)을 주면 3 모자란 997도 그 송장들의 것일 수 있다
        res = rc.reconcile(permits, invoices, [brow("2099-02-10", "합성대리점 K", "997")], aliases, dt.date(2099, 3, 31), bank_charge=5)
        self.assertEqual(res["unmatched"][0][1], "송장번호 없음 · 같은 금액이거나 은행 수수료만큼 모자란 열린 송장이 여럿")
        self.assertEqual([x["no"] for x in res["hold"]], ["T-1", "T-2"])
        self.assertIn("남은 금액보다 3 적게 보냈다(은행 수수료 차감 추정)", rc.render(res))

    def test_permit_line_amount_exceeded_or_missing(self):
        # INV-006: 줄 금액 2,000에 송장 2,500. 그 허가의 금액합계(2,000)도 넘는다
        r = self.row["INV-006"]
        self.assertEqual((r["permit_state"], r["kind"]), ("줄 금액 초과 · 금액합계 초과", "사람"))
        self.assertIn("줄 금액 초과(허가 줄 금액 2,000, 이 줄의 송장 합계 2,500)", r["reasons"])
        self.assertEqual((self.row["INV-008"]["permit_state"], self.row["INV-008"]["buyer_state"]), ("없음", "-"))

    def test_permit_total_is_checked_per_permit_number(self):
        # 줄 1은 줄 금액 안이지만, 허가 줄 파일에 없는 줄 2의 송장까지 더하면 허가서 금액합계를 넘는다
        permits = [prow("P-1", "1", "3000", "합성상사 A", total="5000")]
        invoices = [irow("T-1", "P-1", "1", "합성상사 A", "3000"), irow("T-2", "P-1", "2", "합성상사 A", "2500")]
        res = rc.reconcile(permits, invoices, [], [], dt.date(2099, 1, 31))
        rows = {x["no"]: x for x in res["rows"]}
        self.assertEqual({k: x["permit_state"] for k, x in rows.items()}, {"T-1": "금액합계 초과", "T-2": "없음 · 금액합계 초과"})
        self.assertIn("금액합계 초과(허가서 금액합계 5,000, 이 허가의 송장 합계 5,500)", rows["T-1"]["reasons"])
        # 금액합계 칸은 선택이다. 없으면 줄 검사만 한다
        bare = [{k: v for k, v in p.items() if k != "permit_total"} for p in permits]
        res = rc.reconcile(bare, invoices, [], [], dt.date(2099, 1, 31))
        self.assertEqual([x["permit_state"] for x in res["rows"]], ["맞음", "없음"])
        # 같은 허가의 줄마다 금액합계가 다르면 대조하지 않는다
        with self.assertRaises(ValueError):
            rc.reconcile(permits + [prow("P-1", "2", "2000", "합성상사 A", total="5001")], invoices, [], [], dt.date(2099, 1, 31))

    def test_debtor_differs_from_purchase_order_buyer(self):
        r = self.row["INV-007"]
        self.assertEqual((r["status"], r["buyer_state"], r["kind"]), ("전액", "불일치(발주서의 발주 회사 합성상사 A)", "사람"))
        self.assertNotIn("허가서의 발주 회사", rc.render(self.res))

    def test_bank_charge_shortfall_is_matched_but_sent_to_a_person(self):
        # 표본: INV-003 잔금 3,000에 2,990(적요에 송장번호). 허용폭 = min(--bank-charge, 3,000의 0.5% = 15)
        res = sample_reconcile(bank_charge=20)
        r = {x["no"]: x for x in res["rows"]}["INV-003"]
        self.assertEqual((r["status"], r["kind"], r["rem"], r["charge"]), ("전액", "사람", 0, 10))
        self.assertIn("은행 수수료 차감 추정 10(사람 확인)", r["reasons"])
        self.assertIn("2099-04-20 · 합성선사 C · 2,990 (은행 수수료 차감 추정 10)", rc.paid_text(r))
        self.assertEqual(res["summary"], dict(invoices=8, auto=3, review=5, waiting=0, unmatched=3, bank_charge=1, bundle=0, hold=1))
        self.assertIn("사람이 볼 것 5건(은행 수수료 차감 추정 1건 포함)", rc.render(res))
        # 허용폭이 부족분(10)보다 작으면 수수료로 보지 않고 일부 입금으로 남긴다
        r = {x["no"]: x for x in sample_reconcile(bank_charge=5)["rows"]}["INV-003"]
        self.assertEqual((r["status"], str(r["rem"]), r["charge"]), ("부분", "10", 0))

    def test_bank_charge_by_remitter_and_the_half_percent_cap(self):
        permits = [prow("P-1", "1", "1000", "합성상사 A")]
        invoices = [irow("T-1", "P-1", "1", "합성상사 A", "1000")]

        def run(amount, bank_charge, memo=""):
            res = rc.reconcile(permits, invoices, [brow("2099-01-20", "합성상사 A", amount, memo)], [], dt.date(2099, 1, 31), bank_charge=bank_charge)
            return res["rows"][0], [why for _, why in res["unmatched"]]
        # 송장번호 없이 5 모자란 입금: 허용폭 min(100, 1,000의 0.5% = 5) 안이라 맞추고 사람에게 넘긴다
        r, um = run("995", 100)
        self.assertEqual((r["status"], r["kind"], r["charge"], [p["by_amount"] for p in r["paid"]], um), ("전액", "사람", 5, [True], []))
        # 6 모자라면 0.5% 상한을 넘어 맞추지 않는다
        r, um = run("994", 100)
        self.assertEqual(r["paid"], [])
        self.assertTrue(um[0].startswith("송장번호 없음 · 금액 불일치"))
        # 적요에 송장번호가 있으면 6 모자란 입금은 일부 입금이다(수수료로 보지 않는다)
        r, um = run("994", 100, "T-1 대금")
        self.assertEqual((r["status"], str(r["rem"]), r["charge"]), ("부분", "6", 0))
        # 허용폭 0(기본)이면 송장번호 없는 995는 맞추지 않는다
        r, um = run("995", 0)
        self.assertEqual((r["paid"], len(um)), ([], 1))

    def test_summary_line(self):
        self.assertEqual(self.res["summary"], dict(invoices=8, auto=3, review=5, waiting=0, unmatched=3, bank_charge=0, bundle=0, hold=1))
        out = rc.render(self.res)
        self.assertIn("송장 8건 중 자동으로 맞춘 것 3건, 사람이 볼 것 5건, 만기 전이라 입금을 기다리는 것 0건. 맞추지 못한 입금 3건. "
                      "청구 증빙 묶음 0건, 묶기 전에 볼 송장 1건.", out)
        # 도구는 시간 절감을 말하지 않는다(재지 않았다)
        for word in ("시간", "절감", "아껴", "아낀"):
            self.assertNotIn(word, rc.render(sample_reconcile(bank_charge=20)))
            self.assertNotIn(word, out)


class Timesheet(unittest.TestCase):
    """A-165: 사람이 적은 기록지를 더할 뿐, 값을 짓지 않는다"""

    ROWS = [
        dict(person="갑", case_id="P1", task="양식 7 행", started_at="2026-12-07 09:00", ended_at="2026-12-07 09:02", tool="none", rows="4"),
        dict(person="갑", case_id="P1", task="양식 7 행", started_at="2026-12-07 09:10", ended_at="2026-12-07T09:11:00", tool="", rows="2"),
        dict(person="을", case_id="P2", task="양식 7 행", started_at="2026-12-07 10:00", ended_at="2026-12-07 10:01", tool="tool", rows="3"),
        dict(person="을", case_id="P3", task="입금 맞추기", started_at="2026-12-07 11:00", ended_at="2026-12-07 10:59", tool="none"),
        dict(person="을", case_id="", task="입금 맞추기", started_at="2026-12-07 11:00", ended_at="2026-12-07 11:05"),
        dict(person="을", case_id="P4", task="입금 맞추기", started_at="어제", ended_at="2026-12-07 11:05"),
    ]

    def test_sums_cases_and_drops_bad_rows(self):
        import timesheet as ts
        kept, dropped = ts.load(self.ROWS)
        self.assertEqual(len(kept), 3)
        self.assertEqual([i for i, _ in dropped], [5, 6, 7])
        s = {(x["task"], x["tool"]): x for x in ts.summarize(kept)}
        self.assertEqual(set(s), {("양식 7 행", "none"), ("양식 7 행", "tool")})
        none = s[("양식 7 행", "none")]
        self.assertEqual((none["cases"], none["total_s"], none["median_s"]), (1, 180.0, 180.0))  # 같은 건의 두 줄을 더한다
        self.assertEqual(none["per_row_s"], 30.0)                                              # 180초 ÷ 6줄
        self.assertEqual(s[("양식 7 행", "tool")]["per_row_s"], 20.0)

    def test_no_records_means_no_numbers(self):
        import timesheet as ts
        out = ts.render(ts.summarize([]), [])
        self.assertIn("값을 짓지 않는다", out)
        self.assertNotIn("|", out)
        kept, dropped = ts.load(self.ROWS)
        text = ts.render(ts.summarize(kept), dropped)
        for word in ("절감", "줄였", "아껴", "아낀"):
            self.assertNotIn(word, text)


if __name__ == "__main__":
    unittest.main()
