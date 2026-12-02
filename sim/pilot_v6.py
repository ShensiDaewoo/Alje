"""첫 실증 조건 하나로 본 손실: 대형 채무자 5곳(곳당 10%) + 그 밖 25곳(곳당 2%), 후순위 20%.

  python3 sim/pilot_v6.py    →  sim/results/pilot_v6.md

threshold.py와 같은 약속을 쓴다: 회수율 0, 상환청구권 없음, 한 채무자의 채권은 함께 부도,
풀이 늘 전부 나가 있음, 만기 60일(연 6회전). 예측이 아니라 "어디까지 버티나"다.
"""
from pathlib import Path
import numpy as np

PATHS, SEED = 200_000, 20261209
ADV, RES, SHARE = 0.85, 0.005, 0.30          # 선지급 85%, 준비금 적립 0.5%(낮춘 조건), 운영 몫 30%
FEE_BIG, FEE_SMALL = 0.008, 0.012            # 대형 채무자는 이력 좋은 배의 조건, 그 밖은 기본 조건
OUT = Path(__file__).parent / "results" / "pilot_v6.md"


def run(weights, fees, p, junior, cycles=6):
    """weights: 채무자별 비중(합 1), p: 채무자별 회전당 부도 확률. 선순위가 한 해에 손실을 볼 확률을 돌려준다."""
    rng = np.random.default_rng(SEED)
    w = np.asarray(weights); f = np.asarray(fees); p = np.asarray(p)
    nav = np.ones(PATHS); res = np.full(PATHS, junior)
    for _ in range(cycles):
        dead = rng.random((PATHS, len(w))) < p
        lost = (dead * w).sum(axis=1) * nav
        live_face = ((~dead) * w / ADV)
        res += RES * live_face.sum(axis=1) * nav
        take = np.minimum(lost, res); res -= take
        nav += ((~dead) * w / ADV * f * (1 - SHARE)).sum(axis=1) * nav - (lost - take)
    return float((nav < 1.0).mean())


BIG, SMALL = 5, 25
W = [0.10] * BIG + [0.02] * SMALL
F = [FEE_BIG] * BIG + [FEE_SMALL] * SMALL
L = ["# 첫 실증 조건의 손실표", "",
     "조건: 풀 30억 원, 후순위 20%(6억 원), 대형 채무자 5곳에 곳당 10%(합계 50%), 그 밖의 채무자 25곳에 곳당 2%(합계 50%).",
     "만기 60일, 선지급 85%, 공급업체 유보는 액면의 2%. 회수율 0, 상환청구권 없음이라는 가장 나쁜 가정이다.", "",
     "## 1. 채무자가 전액 미지급하면 누가 얼마를 잃나 (원)", "",
     "| 일어난 일 | 잃은 선지급 원금 | 공급업체 유보금 | 후순위 | 선순위 | 남는 후순위 |", "|---|---|---|---|---|---|"]
POOL, JR = 30.0, 6.0
def won(x): return f"{x:.2f}억" if x >= 0.995 else f"{x * 10000:,.0f}만"
for label, lost in [("그 밖의 채무자 1곳(2%)", 0.6), ("그 밖의 채무자 5곳(10%)", 3.0), ("대형 채무자 1곳(10%)", 3.0),
                    ("대형 채무자 2곳(20%)", 6.0), ("대형 채무자 3곳(30%)", 9.0), ("대형 채무자 5곳 전부(50%)", 15.0)]:
    hold = lost / ADV * 0.02
    jr = min(JR, lost - hold); sr = lost - hold - jr
    L.append(f"| {label} | {won(lost)} | {won(hold)} | {won(jr)} | {won(sr) if sr > 0 else '0'}"
             f"{f' (선순위 24억의 {sr / 24 * 100:.1f}%)' if sr > 0 else ''} | {won(JR - jr) if JR - jr > 0 else '0'} |")
L += ["", "대형 채무자 두 곳이 한꺼번에 전액 미지급해도 선순위는 잃지 않는다. 세 곳이면 선순위가 잃는다.",
      "그동안 쌓인 준비금 적립분(상환액의 0.5%)은 넣지 않았다.", "",
      "## 2. 선순위가 한 해에 손실을 볼 확률", "",
      "회전(60일)마다 채무자 한 곳이 부도날 확률을 대형과 그 밖으로 나눠 넣었다. 경로 200,000개.", "",
      "| 그 밖의 채무자 부도 확률(회전당) | 대형 0% | 대형 0.1% | 대형 0.25% | 대형 0.5% | 대형 1.0% |", "|---|---|---|---|---|---|"]
grid = {}
for ps in (0.01, 0.02, 0.03, 0.05):
    row = []
    for pb in (0.0, 0.001, 0.0025, 0.005, 0.01):
        v = run(W, F, [pb] * BIG + [ps] * SMALL, 0.20); grid[(ps, pb)] = v
        row.append(f"{v * 100:.2f}%")
    L.append(f"| {ps * 100:.0f}% (연 {(1 - (1 - ps) ** 6) * 100:.1f}%) | " + " | ".join(row) + " |")
L += ["", "읽는 법: 그 밖의 채무자가 회전당 2%(연 11.4%)로 부도나도, 대형 채무자가 회전당 0.5%(연 3.0%) 이하면 선순위 손실 확률은 1% 아래다. 대형이 1.0%(연 5.9%)면 1%를 넘는다.",
      "집중된 풀에서는 대형 채무자의 신용이 결과를 정한다. 그래서 대형 채무자 한도는 신용등급이 있는 곳에만 준다.",
      "이 표는 낮춘 조건(준비금 적립 0.5%)과 균등 비중, 풀이 전부 나가 있다는 가정이라 structure_v5.md의 한계값과 직접 비교되지 않는다.", "",
      "## 3. 같은 부도 확률에서 구조별 비교", "",
      "| 구조 | 대형 0.25%·그 밖 2% | 대형 0.5%·그 밖 2% | 모두 2% |", "|---|---|---|---|"]
def cmp(name, w, f, jr, nb):
    a = run(w, f, [0.0025] * nb + [0.02] * (len(w) - nb), jr)
    b = run(w, f, [0.005] * nb + [0.02] * (len(w) - nb), jr)
    c = run(w, f, [0.02] * len(w), jr)
    L.append(f"| {name} | {a * 100:.2f}% | {b * 100:.2f}% | {c * 100:.2f}% |")
cmp("첫 실증: 대형 5곳×10% + 25곳×2%, 후순위 20%", W, F, 0.20, BIG)
cmp("같은 구성, 후순위 15%", W, F, 0.15, BIG)
cmp("분산된 뒤: 50곳×2%, 후순위 15%", [0.02] * 50, [FEE_SMALL] * 50, 0.15, 0)
cmp("대형 한도 없이: 대형 5곳×16% + 10곳×2%, 후순위 20%", [0.16] * 5 + [0.02] * 10, [FEE_BIG] * 5 + [FEE_SMALL] * 10, 0.20, 5)
L += ["", "\"모두 2%\" 열은 대형 채무자도 그 밖의 채무자와 같은 확률로 부도난다고 본 가장 나쁜 경우다.", ""]
OUT.write_text("\n".join(L), encoding="utf-8")
print("\n".join(L))
