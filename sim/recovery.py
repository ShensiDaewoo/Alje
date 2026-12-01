"""회수율과 선납 후순위가 선순위의 한계를 얼마나 올리는지.

threshold.py와 같은 모형에서 부도난 선지급 원금 중 되찾는 비율(공급자 상환청구, 공급업체 유보금, 재입항 회수)을 넣는다.
재현: python3 sim/recovery.py
"""
import json
from pathlib import Path

import numpy as np

import threshold as T

OUT = Path(__file__).parent / "results"


def simulate(d, tenor, advance, fee, reserve, cap, vessels=100, junior=0.0, recovery=0.0, paths=T.PATHS, seed=T.SEED):
    rng = np.random.default_rng(seed)
    cycles = max(1, round(360 / tenor))
    nav = np.ones(paths)
    res = np.full(paths, junior)
    for _ in range(cycles):
        w = T.weights(rng, paths, vessels, cap)
        dead = rng.random((paths, vessels)) < d
        lost = (w * dead).sum(axis=1) * nav * (1 - recovery)
        live_face = (w * ~dead).sum(axis=1) * nav / advance
        res += reserve * live_face
        covered = np.minimum(lost, res)
        res -= covered
        nav += fee * (1 - T.PROTOCOL_SHARE) * live_face - (lost - covered)
    return nav - 1.0


def threshold(**kw):
    lo, hi = 0.0, 0.9
    for _ in range(22):
        mid = (lo + hi) / 2
        if (simulate(mid, **kw) < 0).mean() <= 0.01:
            lo = mid
        else:
            hi = mid
    return lo


def main():
    base = dict(tenor=60, advance=0.85, fee=0.018, reserve=0.01, cap=0.03)
    rows = [{"junior": j, "recovery": r, "d_max": threshold(**base, junior=j, recovery=r)}
            for j in (0.0, 0.10) for r in (0.0, 0.3, 0.5, 0.7)]
    OUT.mkdir(exist_ok=True)
    (OUT / "recovery.json").write_text(json.dumps({"base": base, "vessels": 100, "paths": T.PATHS, "seed": T.SEED, "rows": rows}, indent=2))
    md = ["# 되찾는 비율별 한계값", "",
          f"경로 {T.PATHS:,}개, 시드 {T.SEED}. 만기 60일, 선지급 85%, 수수료 1.8%, 준비금 적립 1.0%, 선박 100척, 한 선박 한도 3%.",
          "선순위가 연간 손실을 볼 확률을 1% 이하로 지키는 최대 부도 확률(회전당, 선박 기준).", "",
          "| 선납 후순위 | 되찾는 비율 | 견디는 부도 확률 |", "|---|---|---|"]
    md += [f"| {r['junior']:.0%} | {r['recovery']:.0%} | {r['d_max'] * 100:.2f}% |" for r in rows]
    md += ["", "재현: `python3 sim/recovery.py`"]
    (OUT / "recovery.md").write_text("\n".join(md) + "\n")
    print("\n".join(md))


if __name__ == "__main__":
    main()
