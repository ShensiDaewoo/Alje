"""python3 -m unittest tools/test_tools.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import fingerprint as fp  # noqa: E402
import screen  # noqa: E402

KEY = bytes(range(32))
SAMPLE = Path(__file__).parent / "sample" / "maritime_sample.csv"


class Fingerprint(unittest.TestCase):
    def test_same_delivery_same_fingerprint_despite_formatting(self):
        a = fp.fingerprint(KEY, "030-26-1234567", "IMO 9074729", "123-45-67890")
        b = fp.fingerprint(KEY, " 030261234567 ", "9074729", "1234567890")
        self.assertEqual(a, b)
        self.assertEqual(len(a), 32)

    def test_any_field_change_changes_fingerprint(self):
        base = fp.fingerprint(KEY, "030261234567", "9074729", "1234567890")
        self.assertNotEqual(base, fp.fingerprint(KEY, "030261234568", "9074729", "1234567890"))
        self.assertNotEqual(base, fp.fingerprint(KEY, "030261234567", "9321483", "1234567890"))
        self.assertNotEqual(base, fp.fingerprint(KEY, "030261234567", "9074729", "1234567891"))

    def test_key_matters(self):
        self.assertNotEqual(
            fp.fingerprint(KEY, "A1", "9074729", "1234567890"),
            fp.fingerprint(bytes(32), "A1", "9074729", "1234567890"),
        )

    def test_bad_inputs_are_refused(self):
        with self.assertRaises(ValueError):
            fp.fingerprint(KEY, "A1", "9074728", "1234567890")  # IMO 체크섬 오류
        with self.assertRaises(ValueError):
            fp.fingerprint(KEY, "A1", "9074729", "12345")
        with self.assertRaises(ValueError):
            fp.fingerprint(KEY, "--", "9074729", "1234567890")

    def test_imo_rule_matches_program(self):
        self.assertTrue(fp.imo_valid(9074729))
        self.assertTrue(fp.imo_valid(9321483))
        self.assertFalse(fp.imo_valid(9074728))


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


if __name__ == "__main__":
    unittest.main()
