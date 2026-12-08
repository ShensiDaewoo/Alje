"""python3 -m unittest tools/test_sources.py

공개 원천 대역과 경보 도구의 시험: PORT-MIS 가져오기(portmis_import), 자리 0 대조 후보(portcall_match),
업체 자기 채권 경보(own_alerts), 선석 배정 단계 경보(berth_alert), 위치 신호 대역(ais_check).
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
import ais_check as ais  # noqa: E402
import berth_alert as berth  # noqa: E402
import own_alerts as own  # noqa: E402
import portcall_match as pm  # noqa: E402
import portmis_import as imp  # noqa: E402
import reconcile as rc  # noqa: E402

SYNTH = ROOT / "data" / "portmis" / "calls_synth.csv"
REAL = ROOT / "data" / "portmis" / "calls.csv"
BERTH = ROOT / "data" / "portis" / "berth_schedule_synth.csv"
POS = ROOT / "data" / "ais" / "positions_synth.csv"
SAMPLES = HERE / "samples"
HEAD = "vessel,callsign,name,flag,arr,dep,berth,agent"


def synth():
    return imp.convert(imp.read_rows(SYNTH.read_text(encoding="utf-8")))


class PortmisImport(unittest.TestCase):
    def test_origin_column_is_kept_per_row(self):
        res = synth()
        self.assertEqual(res["counts"], {"실제": 0, "합성": 7})
        r = res["rows"][0]
        self.assertEqual((r["callsign"], r["origin"], r["arr"]), ("SYN2X", "합성", "2099-02-01 06:00"))
        self.assertEqual(r["dwell_hours"], 22.5)

    def test_file_without_origin_needs_the_flag(self):
        rows = imp.read_rows(f"{HEAD}\nX1,CS1,A,PA,2099-01-01 00:00,,b,a\n")
        with self.assertRaises(ValueError):
            imp.convert(rows)
        self.assertEqual(imp.convert(rows, "합성")["rows"][0]["origin"], "합성")

    def test_column_and_flag_must_agree(self):
        rows = imp.read_rows(f"{HEAD},origin\nX1,CS1,A,PA,2099-01-01 00:00,,b,a,합성\n")
        res = imp.convert(rows, "실제")
        self.assertEqual(res["rows"], [])
        self.assertIn("다르다", res["rejected"][0]["reason"])

    def test_bad_rows_are_listed_not_imported(self):
        text = (f"{HEAD},origin\n"
                "X1,CS1,A,PA,2099-13-01 00:00,,b,a,합성\n"      # 시각 오류
                "X2,CS2,B,PA,2099-01-02 00:00,2099-01-01 00:00,b,a,합성\n"  # 출항이 앞
                "X3,CS3,C,PA,2099-01-03 00:00,,b,a,합성\n"
                "X3,CS3,C,PA,2099-01-03 00:00,,b,a,합성\n"      # 같은 배·같은 입항
                "X4,CS4,D,PA,2099-01-04 00:00,,b,a,가짜\n")      # origin 값 오류
        res = imp.convert(imp.read_rows(text))
        self.assertEqual([r["vessel"] for r in res["rows"]], ["X3"])
        self.assertEqual([r["line"] for r in res["rejected"]], [2, 3, 5, 6])

    def test_since_filters_by_arrival(self):
        res = imp.convert(imp.read_rows(SYNTH.read_text(encoding="utf-8")), since="2099-04-01")
        self.assertEqual(len(res["rows"]), 3)

    def test_real_file_imports_as_real_and_the_v01_line_is_21_9_hours(self):
        out = subprocess.run([sys.executable, "-I", str(HERE / "portmis_import.py"), "--in", str(REAL), "--origin", "실제", "--since", "2024-12-01"],
                             capture_output=True, text=True, check=True)
        res = json.loads(out.stdout)
        self.assertEqual(res["counts"]["합성"], 0)
        first = next(r for r in res["rows"] if r["vessel"] == "HOJY")
        self.assertEqual(first["origin"], "실제")
        self.assertEqual(first["dwell_hours"], 21.9)


def chain(arrival, name="합성선 S-04", cs="SYN4X"):
    return [{"key": "k4", "label": "S-04", "name": name, "callsign": cs, "calls": [{"arrival": arrival, "confirmed": False}]}]


def row(arr_unix, name="합성선 S-04", cs="SYN4X", origin="합성"):
    return {"callsign": cs, "name": name, "arr": imp.kst(arr_unix), "arr_unix": arr_unix, "origin": origin, "berth": "북항(합성)"}


T0 = imp.parse_time("2099-04-10 07:30")


class PortcallMatch(unittest.TestCase):
    def test_one_candidate_is_a_match_and_nothing_is_signed(self):
        res = pm.match(chain(T0 + 600), {"rows": [row(T0)]})
        r = res["results"][0]
        self.assertEqual(r["result"], "match")
        self.assertEqual(r["candidates"][0]["diff_hours"], -0.17)
        self.assertEqual(res["note"], "대조 스크립트가 후보를 찾았습니다. 서명은 운영자가 합니다.")
        self.assertNotIn("signed", json.dumps(res))

    def test_no_row_for_the_callsign(self):
        r = pm.match(chain(T0), {"rows": [row(T0, cs="OTHER")]})["results"][0]
        self.assertEqual((r["result"], r["reasons"]), ("none", ["공개 줄 없음"]))

    def test_outside_the_window(self):
        r = pm.match(chain(T0), [row(T0 + 7 * 3600)], window_hours=6)["results"][0]
        self.assertEqual(r["result"], "none")
        self.assertIn("시각 창 밖(가장 가까운 줄 7.0시간 차", r["reasons"][0])
        self.assertEqual(pm.match(chain(T0), [row(T0 + 7 * 3600)], window_hours=8)["results"][0]["result"], "match")

    def test_two_candidates_are_many(self):
        r = pm.match(chain(T0), [row(T0 + 3600), row(T0 - 2 * 3600)])["results"][0]
        self.assertEqual(r["result"], "many")
        self.assertEqual([c["diff_hours"] for c in r["candidates"]], [1.0, -2.0])

    def test_name_mismatch_stays_a_candidate_with_a_reason(self):
        r = pm.match(chain(T0), [row(T0, name="SOMETHING ELSE")])["results"][0]
        self.assertEqual(r["result"], "match")
        self.assertIn("선명 불일치", r["reasons"])
        self.assertTrue(r["candidates"][0]["notes"][0].startswith("선명 불일치"))

    def test_rows_of_another_call_of_the_same_vessel_are_not_candidates(self):
        ch = chain(T0)
        ch[0]["calls"].append({"arrival": T0 + 3600, "confirmed": True})
        r = pm.match(ch, [row(T0), row(T0 + 3600)])["results"][0]
        self.assertEqual(r["result"], "match")
        self.assertEqual(r["candidates"][0]["arr_unix"], T0)
        self.assertIn("같은 배의 다른 기항 줄 1건은 뺌", r["reasons"])

    def test_real_rows_are_never_candidates_for_synthetic_calls(self):
        r = pm.match(chain(T0), [row(T0, origin="실제")])["results"][0]
        self.assertEqual(r["result"], "none")
        self.assertIn("RealVesselSynthetic", r["reasons"][0])


def sample_ledger(tmp):
    out = Path(tmp) / "ledger.json"
    res = rc.reconcile(*(rc.read(SAMPLES / f"reconcile_{n}.csv") for n in ("permits", "invoices", "bank", "aliases")), rc.day("2099-04-30"))
    rc.write_json(res, out)
    return json.loads(out.read_text(encoding="utf-8"))


class OwnAlerts(unittest.TestCase):
    def test_reconcile_json_carries_the_vessel(self):
        with tempfile.TemporaryDirectory() as t:
            led = sample_ledger(t)
        r = next(x for x in led["rows"] if x["invoice_no"] == "INV-005")
        self.assertEqual((r["vessel"], r["status"], r["due_on"], r["remaining"]), ("합성선 S-04", "만기 지남", "2099-03-31", "1,800"))

    def test_overdue_invoice_and_a_later_call_give_one_line(self):
        with tempfile.TemporaryDirectory() as t:
            res = own.alerts(sample_ledger(t), synth())
        self.assertEqual([a["invoice"] for a in res["alerts"]], ["INV-005"])
        self.assertEqual(res["alerts"][0]["text"], "송장 INV-005 · 합성관리 D · 남은 1,800 · 만기 2099-03-31 · 합성선 S-04 입항 2099-04-10(합성 기록)")
        self.assertIn("점수에 들어가지 않습니다", res["note"])

    def test_call_before_due_or_paid_invoice_gives_nothing(self):
        led = {"asof": "2099-04-30", "rows": [
            {"invoice_no": "A", "vessel": "합성선 S-04", "due_on": "2099-04-15", "status": "만기 지남", "remaining": "10", "debtor": "x"},
            {"invoice_no": "B", "vessel": "합성선 S-02", "due_on": "2099-03-01", "status": "전액", "remaining": "0", "debtor": "x"}]}
        self.assertEqual(own.alerts(led, synth())["alerts"], [])

    def test_one_line_per_invoice_with_the_latest_call(self):
        led = {"asof": "2099-04-30", "rows": [{"invoice_no": "A", "vessel": "합성선 S-02", "due_on": "2099-01-15", "status": "만기 지남", "remaining": "10", "debtor": "x"}]}
        res = own.alerts(led, synth())
        self.assertEqual([(a["invoice"], a["arrival"]) for a in res["alerts"]], [("A", "2099-04-18")])

    def test_synthetic_ledger_never_alerts_on_a_real_row(self):
        led = {"asof": "2099-04-30", "rows": [{"invoice_no": "A", "vessel": "REALSHIP", "due_on": "2099-03-01", "status": "만기 지남", "remaining": "10", "debtor": "x"}]}
        calls = [dict(row(T0, name="REALSHIP", cs="R1", origin="실제"))]
        res = own.alerts(led, calls)
        self.assertEqual(res["alerts"], [])
        self.assertEqual(res["refused"][0]["code"], "RealVesselSynthetic")


class BerthAlert(unittest.TestCase):
    WATCH = [{"callsign": "SYN3X", "name": "합성선 S-03", "label": "S-03", "overdue_open": 1},
             {"callsign": "SYN1X", "name": "합성선 S-01", "label": "S-01", "overdue_open": 2}]

    def test_synthetic_file_says_what_it_is(self):
        self.assertIn(berth.CAVEAT, BERTH.read_text(encoding="utf-8"))
        self.assertEqual(berth.CAVEAT, "합성 선석 표(포트아이 접근은 확인하지 못했습니다)")

    def test_alert_within_days_only(self):
        sched = berth.read_schedule(BERTH.read_text(encoding="utf-8"))
        res = berth.alerts(sched, self.WATCH, T0, days=3)
        self.assertEqual([a["vessel"] for a in res["alerts"]], ["S-03"])   # S-01 은 96시간 뒤라 3일 밖
        self.assertEqual(res["alerts"][0]["hours"], 30.0)
        self.assertIn(berth.CAVEAT, res["alerts"][0]["text"])
        self.assertEqual([a["vessel"] for a in berth.alerts(sched, self.WATCH, T0, days=5)["alerts"]], ["S-03", "S-01"])

    def test_one_of_callsign_or_name_is_not_enough(self):
        sched = berth.read_schedule(BERTH.read_text(encoding="utf-8"))
        res = berth.alerts(sched, [{"callsign": "SYN8X", "name": "합성선 S-09", "label": "S-09", "overdue_open": 1}], T0)
        self.assertEqual(res["alerts"], [])
        self.assertEqual(res["skipped"][0]["code"], "NameOrCallsignMismatch")

    def test_no_synthetic_alert_on_a_real_vessel(self):
        sched = berth.read_schedule(BERTH.read_text(encoding="utf-8"))
        res = berth.alerts(sched, [dict(self.WATCH[0], origin="실제")], T0)
        self.assertEqual(res["alerts"], [])
        self.assertEqual(res["skipped"][0]["code"], "RealVesselSynthetic")


class AisCheck(unittest.TestCase):
    def test_polygon(self):
        self.assertTrue(ais.inside(35.09, 129.06))    # 북항 쪽
        self.assertTrue(ais.inside(35.07, 128.80))    # 신항 쪽
        self.assertFalse(ais.inside(34.80, 129.40))   # 바다
        self.assertFalse(ais.inside(35.30, 129.00))   # 뭍

    def test_synthetic_positions_against_synthetic_calls(self):
        res = ais.check(ais.read_positions(POS.read_text(encoding="utf-8")), synth())
        by = {c["callsign"]: c for c in res["calls"]}
        self.assertEqual(set(by), {"SYN2X", "SYN3X", "SYN4X"})          # 위치 파일이 덮는 기간의 입항만
        self.assertFalse(by["SYN2X"]["flag"])
        self.assertEqual(by["SYN2X"]["window"], {"start": "2099-04-18 08:30", "end": "2099-04-19 00:00"})
        self.assertTrue(by["SYN3X"]["flag"])
        self.assertIn("-10.0시간 차", by["SYN3X"]["reasons"][0])
        self.assertEqual(by["SYN4X"]["reasons"], ["사람 확인(위치 신호 없음)"])
        self.assertEqual([o["callsign"] for o in res["orphans"]], ["SYN5X"])
        self.assertEqual(res["flags"], 3)

    def test_positions_are_not_linked_across_origins(self):
        pos = ais.read_positions(POS.read_text(encoding="utf-8"))
        real = [dict(r, origin="실제") for r in synth()["rows"] if r["callsign"] == "SYN2X"]
        res = ais.check(pos, real)
        c = next(c for c in res["calls"] if c["arr"] == "2099-04-18 09:00")
        self.assertTrue(c["flag"])
        self.assertIn("RealVesselSynthetic", c["reasons"][0])


if __name__ == "__main__":
    unittest.main()
