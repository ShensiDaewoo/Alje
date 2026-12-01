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
    def test_listed_and_clear(self):
        r = screen.screen(SAMPLE, [9321483, 9074729])
        self.assertTrue(r[0]["listed"])
        self.assertFalse(r[1]["listed"])
        self.assertEqual(r[0]["list_hash"], r[1]["list_hash"])
        self.assertEqual(len(r[0]["list_hash"]), 64)


if __name__ == "__main__":
    unittest.main()
