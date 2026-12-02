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


if __name__ == "__main__":
    unittest.main()
