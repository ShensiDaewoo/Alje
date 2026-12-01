"""V5 구조 조건(채무자 한도 2%, 후순위 15%)의 한계값과 건당 손익, 부산 기항 수로 본 풀 크기.

  python3 sim/structure_v5.py    →  sim/results/structure_v5.md

한계값은 threshold.py의 모형을 그대로 쓴다(회수율 0, 상환청구권 없음, 한 채무자의 채권은 함께 부도).
손익과 크기는 산수다. 가정은 표 위에 적는다.
"""
import json
from pathlib import Path

import threshold as T

OUT = Path(__file__).parent / "results" / "structure_v5.md"
BASE = dict(tenor=60, advance=0.85, fee=0.018, reserve=0.01)
L = ["# V5 구조 조건: 한계값, 건당 손익, 풀 크기", "",
     f"경로 {T.PATHS:,}개, 시드 {T.SEED}. 한계값의 기준 조건: 만기 60일, 선지급 85%, 수수료 1.8%, 준비금 적립 1.0%.", ""]

L += ["## 1. 선순위 손실 확률을 1% 이하로 지키는 최대 부도 확률", "",
      "회전(60일)마다 채무자 한 곳이 부도날 확률의 한계다. 부도 시 선지급 원금을 전액 잃는다고 본다.", "",
      "| 채무자 한도 | 후순위 | 채무자 수 | 견디는 부도 확률(회전당) | 연 환산 |", "|---|---|---|---|---|"]
rows = {}
for cap, jr, v in [(0.03, 0.10, 100), (0.02, 0.10, 100), (0.02, 0.12, 100), (0.02, 0.15, 100), (0.02, 0.15, 150), (0.05, 0.20, 100)]:
    d = T.threshold(cap=cap, junior=jr, vessels=v, **BASE)
    rows[(cap, jr, v)] = d
    L.append(f"| {cap:.0%} | {jr:.0%} | {v} | {d*100:.2f}% | {(1-(1-d)**6)*100:.1f}% |")

L += ["", "## 2. 건당 손익", "",
      "액면 100, 만기 60일(연 6회전), 선지급 85. 수수료의 70%가 자금 제공자, 30%가 운영자 몫이다.",
      "선순위는 풀의 85%를 대고 연 6%를 받는다고 가정한다. 준비금 적립분은 손실을 메우고 남으면 후순위 몫으로 본다.",
      "풀이 늘 전부 나가 있다고 가정한다(쉬는 돈이 있으면 수익률은 그만큼 내려간다).", "",
      "| 조건 | 수수료 | 준비금 적립 | 공급업체가 내는 값(연 환산) | 연 손실률 | 자금 제공자 순수입(건당) | 후순위 수익률(연) | 운영 몫(풀 100억 원당 연) |",
      "|---|---|---|---|---|---|---|---|"]
econ = {}
for name, f, r in [("처음 조건", 1.8, 1.0), ("낮춘 조건", 1.2, 0.5)]:
    apr = (f + r) / 85 * 6
    op = 100 / 85 * 0.3 * f * 6          # 풀 100억 원당 억 원
    senior_cost = 0.85 * 85 * 0.06 / 6
    be = (0.7 * f + r - senior_cost) * 6 / 85      # 후순위 수익이 0이 되는 연 손실률
    econ[name] = dict(apr=apr, operator_per_100=op, breakeven_loss=be, operator_breakeven_pool=5 / op * 100)
    for el in (0.0, 0.01, 0.03):
        income = 0.7 * f + r - 85 * el / 6
        jr_yield = (income - senior_cost) / (0.15 * 85) * 6
        L.append(f"| {name} | {f} | {r} | {apr:.1%} | {el:.0%} | {income:.2f} | {jr_yield:.1%} | {op:.2f}억 원 |")
L += ["", "| 조건 | 후순위 수익이 0이 되는 연 손실률 | 운영비 연 5억 원을 대는 데 필요한 풀 |", "|---|---|---|"]
for name, e in econ.items():
    L.append(f"| {name} | {e['breakeven_loss']:.1%} | {e['operator_breakeven_pool']:.0f}억 원 |")

pw = json.load(open(Path(__file__).parent.parent / "data" / "busan_portcalls_portwatch.json"))
last = [r for r in pw["rows"] if r["year"] == 2025][0]
calls = last["calls"]
ticket = 0.7e12 / calls                     # 유류를 뺀 선용품 약 0.7조 원을 화물선 기항 수로 나눈 값
adv = ticket * 0.85
L += ["", "## 3. 부산 기항 수로 본 풀 크기", "",
      f"부산항 화물선 기항 {calls:,}회(2025, IMF PortWatch), 그중 컨테이너선 {last['container']/calls:.0%}.",
      f"유류를 뺀 선용품 공급 약 0.7조 원(단일 출처)을 기항 수로 나누면 기항 한 번에 평균 약 {ticket/1e4:,.0f}만 원이다.",
      "어선·여객선 기항이 분모에 없으므로 실제 건당 금액은 이보다 작다. 크기를 가늠하는 값으로만 쓴다.", "",
      "| 풀 | 동시에 나가 있는 건수 | 한 해 건수 | 부산 화물선 기항 중 비율 | 채무자 한도 2%의 금액 | 그 한도에 들어가는 평균 건수 |", "|---|---|---|---|---|---|"]
for pool in (10e8, 30e8, 100e8, 200e8):
    n = pool / adv
    L.append(f"| {pool/1e8:.0f}억 원 | {n:,.0f} | {n*6:,.0f} | {n*6/calls:.1%} | {pool*0.02/1e8:.1f}억 원 | {pool*0.02/adv:.1f} |")
L += ["", f"평균 한 건({adv/1e4:,.0f}만 원 선지급)이 2% 한도에 들어가려면 풀이 {adv/0.02/1e8:.1f}억 원 이상이어야 한다.",
      "그보다 작은 시범 풀은 2% 한도를 지킬 수 없으므로, 한도를 5%로 풀고 후순위를 20%로 올리는 식으로 시작해야 한다(1절 마지막 행)."]
OUT.write_text("\n".join(L) + "\n")
print(OUT.read_text())
