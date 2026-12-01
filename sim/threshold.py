"""항적 손실 한계값 모의실험.

예측이 아니라 한계를 낸다. 업종 고유의 부도율과 회수 기간은 공개 근거가 없으므로,
"건당 부도 확률이 얼마까지 올라도 선순위가 손실을 보지 않는가"를 구한다.

모형(1년):
  - 풀 순자산 1에서 시작. 만기 T일이면 1년에 360/T번 회전한다.
  - 회전마다 선박 V척에 선지급한다. 선박별 비중은 치우친 분포에서 뽑고 한도(cap)로 자른다.
  - 선박 한 척이 부도나면 그 회전의 그 선박 채권 전부가 부도난다(최악의 상관).
  - 부도 시 선지급 원금을 전액 잃는다고 본다(회수 0, 공급자 상환청구권 0).
  - 정상 상환분에서 수수료의 (1 - 운영 몫)이 선순위 수익, 액면의 r이 준비금으로 쌓인다.
  - 손실은 준비금 → 선순위 순으로 반영한다. 온체인 워터폴(logic.rs)과 같은 순서다.
  - junior는 준비금 금고에 미리 넣어 두는 후순위 자금(선순위 순자산 대비 비율)이다.

보수적으로 잡은 것: 회수율 0, 상환청구권 없음, 같은 선박 채권의 완전 상관, 준비금 0에서 시작.
"""
import json
import sys
from pathlib import Path

import numpy as np

PATHS = 20_000
SEED = 20261209
PROTOCOL_SHARE = 0.30
OUT = Path(__file__).parent / "results"


def weights(rng, paths, vessels, cap):
    """선박별 비중. 로그정규(치우침)로 뽑아 합 1로 맞춘 뒤 cap으로 자르고, 넘친 몫은 미집행으로 둔다."""
    w = rng.lognormal(0.0, 1.0, size=(paths, vessels))
    w /= w.sum(axis=1, keepdims=True)
    return np.minimum(w, cap)


def simulate(d, tenor, advance, fee, reserve, cap, vessels=40, junior=0.0, paths=PATHS, seed=SEED):
    """d: 한 회전에서 선박 한 척이 부도날 확률. 선순위 연 수익률 배열을 돌려준다."""
    rng = np.random.default_rng(seed)
    cycles = max(1, round(360 / tenor))
    nav = np.ones(paths)
    res = np.full(paths, junior)                        # 선납 후순위(준비금 금고에 미리 넣은 first-loss)
    for _ in range(cycles):
        w = weights(rng, paths, vessels, cap)          # 순자산 대비 선지급 비중
        dead = rng.random((paths, vessels)) < d
        lost = (w * dead).sum(axis=1) * nav             # 잃은 선지급 원금
        live_adv = (w * ~dead).sum(axis=1) * nav        # 정상 상환된 선지급 원금
        live_face = live_adv / advance
        res += reserve * live_face
        from_res = np.minimum(lost, res)
        res -= from_res
        nav += fee * (1 - PROTOCOL_SHARE) * live_face - (lost - from_res)
    return nav - 1.0


def p_loss(d, **kw):
    return float((simulate(d, **kw) < 0).mean())


def threshold(target=0.01, **kw):
    """선순위가 연간 손실을 볼 확률이 target 이하인 최대 d(이분법)."""
    lo, hi = 0.0, 0.5
    if p_loss(hi, **kw) <= target:
        return hi
    for _ in range(22):
        mid = (lo + hi) / 2
        if p_loss(mid, **kw) <= target:
            lo = mid
        else:
            hi = mid
    return lo


def breakeven_fee(d, tenor, advance, reserve, cap):
    """선순위 기대 수익률이 0이 되는 수수료(이분법)."""
    lo, hi = 0.0, 0.20
    for _ in range(22):
        mid = (lo + hi) / 2
        if simulate(d, tenor=tenor, advance=advance, fee=mid, reserve=reserve, cap=cap).mean() >= 0:
            hi = mid
        else:
            lo = mid
    return hi


def main():
    OUT.mkdir(exist_ok=True)
    base = dict(tenor=60, advance=0.85, fee=0.018, reserve=0.01, cap=0.10)
    out = {"paths": PATHS, "seed": SEED, "protocol_share": PROTOCOL_SHARE, "base": base}

    # 1) 선지급 비율 × 준비금: 선순위 손실 확률 1% 이하를 지키는 최대 부도 확률
    grid = []
    for adv in (0.80, 0.85, 0.90):
        for r in (0.005, 0.010, 0.020):
            kw = dict(base, advance=adv, reserve=r)
            grid.append({"advance": adv, "reserve": r, "d_max": threshold(**kw)})
    out["threshold_by_advance_reserve"] = grid

    # 2) 만기별 (회수 기간을 모르므로 네 경우 모두)
    out["threshold_by_tenor"] = [
        {"tenor": t, "d_max": threshold(**dict(base, tenor=t)),
         "mean_return_at_d0": float(simulate(0.0, **dict(base, tenor=t)).mean())}
        for t in (30, 60, 90, 180)
    ]

    # 3) 선박 한도: 한 척에 몰릴수록 얼마나 약해지는가 (ConsolFreight식 집중)
    out["threshold_by_cap"] = [
        {"cap": c, "d_max": threshold(**dict(base, cap=c)),
         "worst_single_default_loss": c}
        for c in (0.05, 0.10, 0.20, 0.40, 1.00)
    ]

    # 4) 수수료 구간별: 손익분기와 한계
    out["threshold_by_fee"] = [
        {"fee": f, "d_max": threshold(**dict(base, fee=f)),
         "mean_return_at_d0": float(simulate(0.0, **dict(base, fee=f)).mean())}
        for f in (0.010, 0.018, 0.025, 0.035, 0.050)
    ]

    # 5) 부도 확률별 손익분기 수수료와 수익률 분포
    rows = []
    for d in (0.0, 0.0024, 0.0076, 0.02, 0.05):
        r = simulate(d, **base)
        rows.append({
            "d": d,
            "breakeven_fee": breakeven_fee(d, base["tenor"], base["advance"], base["reserve"], base["cap"]),
            "mean_return": float(r.mean()),
            "p1_return": float(np.quantile(r, 0.01)),
            "p_loss": float((r < 0).mean()),
        })
    out["by_default_prob"] = rows

    # 6) 선납 후순위 × 선박 한도 (선박 100척으로 분산)
    jc = []
    for j in (0.0, 0.05, 0.10, 0.15):
        for c in (0.03, 0.05, 0.10):
            kw = dict(base, cap=c, vessels=100, junior=j)
            jc.append({"junior": j, "cap": c, "d_max": threshold(**kw),
                       "p_loss_at_0.76%": p_loss(0.0076, **kw), "p_loss_at_2%": p_loss(0.02, **kw)})
    out["threshold_by_junior_cap"] = jc

    (OUT / "threshold.json").write_text(json.dumps(out, indent=2, ensure_ascii=False))

    pct = lambda x, n=2: f"{x * 100:.{n}f}%"
    md = ["# 손실 한계값 모의실험 결과", "",
          f"경로 {PATHS:,}개, 시드 {SEED}. 기준 조건: 만기 60일, 선지급 85%, 수수료 1.8%, 준비금 적립 1.0%, 선박 한도 10%.",
          "d는 한 회전에서 선박 한 척이 부도날 확률이다. 부도 시 선지급 원금을 전액 잃는다고 가정했다.", "",
          "## 1. 선순위 손실 확률을 1% 이하로 지키는 최대 부도 확률", "",
          "| 선지급 비율 | 준비금 적립 | 견디는 부도 확률(회전당) |", "|---|---|---|"]
    md += [f"| {pct(g['advance'], 0)} | {pct(g['reserve'], 1)} | {pct(g['d_max'])} |" for g in grid]
    md += ["", "## 2. 만기별", "", "| 만기 | 견디는 부도 확률 | 부도 0일 때 선순위 연 수익률 |", "|---|---|---|"]
    md += [f"| {t['tenor']}일 | {pct(t['d_max'])} | {pct(t['mean_return_at_d0'])} |" for t in out["threshold_by_tenor"]]
    md += ["", "## 3. 선박 한도별", "", "| 한 선박 한도 | 견디는 부도 확률 | 한 척 부도 시 최대 손실(순자산 대비) |", "|---|---|---|"]
    md += [f"| {pct(c['cap'], 0)} | {pct(c['d_max'])} | {pct(c['worst_single_default_loss'], 0)} |" for c in out["threshold_by_cap"]]
    md += ["", "## 4. 수수료별", "", "| 수수료(액면 기준) | 견디는 부도 확률 | 부도 0일 때 선순위 연 수익률 |", "|---|---|---|"]
    md += [f"| {pct(f['fee'], 1)} | {pct(f['d_max'])} | {pct(f['mean_return_at_d0'])} |" for f in out["threshold_by_fee"]]
    md += ["", "## 5. 부도 확률별", "", "| 부도 확률(회전당) | 손익분기 수수료 | 선순위 평균 수익률 | 하위 1% 수익률 | 손실 확률 |", "|---|---|---|---|---|"]
    md += [f"| {pct(r['d'])} | {pct(r['breakeven_fee'])} | {pct(r['mean_return'])} | {pct(r['p1_return'])} | {pct(r['p_loss'])} |" for r in rows]
    md += ["", "## 6. 선납 후순위 × 선박 한도 (선박 100척)", "",
           "| 선납 후순위 | 한 선박 한도 | 견디는 부도 확률 | 부도 0.76%일 때 선순위 손실 확률 | 부도 2%일 때 |", "|---|---|---|---|---|"]
    md += [f"| {pct(x['junior'], 0)} | {pct(x['cap'], 0)} | {pct(x['d_max'])} | {pct(x['p_loss_at_0.76%'])} | {pct(x['p_loss_at_2%'])} |" for x in jc]
    md += ["", "재현: `python3 sim/threshold.py` (같은 시드면 같은 결과)."]
    (OUT / "threshold.md").write_text("\n".join(md) + "\n")
    print("\n".join(md))


if __name__ == "__main__":
    sys.exit(main())
