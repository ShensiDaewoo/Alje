"""python3 -m unittest tools/test_tools.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import datetime as dt  # noqa: E402
import fingerprint as fp  # noqa: E402
import form7  # noqa: E402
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


if __name__ == "__main__":
    unittest.main()
