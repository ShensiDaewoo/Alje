"""새 매입을 멈추는 사유(G-021)의 기준값 후보와, 그 기준이 선순위 손실 확률을 얼마나 줄이는지.

  python3 sim/stop_triggers.py    →  sim/results/stop_triggers.md, sim/results/stop_triggers.json

pilot_v6.py 2·3절(기획서 6.3절)과 같은 풀과 약속을 달 단위로 돌린다:
  풀: 대형 채무자 5곳×10% + 그 밖 25곳×2%, 후순위 20%(선순위 대비 25%), 첫해 조건(선지급 70%, 모두 B 1.2%, 준비금 0.5%, 운영 몫 30%).
  만기 60일 = 두 달. 채권은 달마다 절반씩 만기가 오고(두 묶음), 만기 온 묶음 자리에 새 매입이 들어간다.
  채무자는 회전(60일)당 확률 p로 부도나고(달로 나누면 1 - (1 - p)^(1/2)), 부도나면 그 채무자의 두 묶음이 함께 사라진다(회수 0).
  부도난 자리에는 다음 달부터 같은 몫의 새 채무자가 들어온다(새 매입을 멈추지 않았을 때).
  손실은 준비금 금고(후순위)가 먼저 지고, 바닥나면 선순위가 진다.
멈춤 규칙: 달마다 연체율 = 그 달 부도로 사라진 원금 ÷ 달 초 나가 있는 원금. 연체는 한 달 늦게 보인다(만기를 넘겨야 보인다).
  보이는 연체율의 3개월 이동평균이 기준을 넘으면 그 달 끝부터 새 매입을 멈추고, 한 해 끝까지 풀지 않는다(풀려면 관리자와 근거가 필요하다).
  멈추면 나가 있는 채권은 만기까지 남고(그동안의 부도는 그대로 진다), 돌아온 돈은 현금으로 둔다(수수료를 벌지 않는다).
기준값 후보는 "정상 경로"(대형 0.25%·그 밖 2%, 6.3절 첫 열)에서 본 이동평균의 95·99분위다.
감액률·평균 회수 일수·신규 채권 발생률은 이 모형에 없다(근거 자료가 없다). 그 기준값은 정하지 않는다.
예측이 아니라 "멈춤 규칙이 꼬리를 얼마나 자르나"를 보는 모의다.
"""
import json
from pathlib import Path
import numpy as np

PATHS, SEED, MONTHS = 200_000, 20261208, 12
ADV, RES, SHARE, FEE = 0.70, 0.005, 0.30, 0.012
JR20 = 0.20 / 0.80
W = np.array([0.10] * 5 + [0.02] * 25)
BIG = 5
OUT = Path(__file__).parent / "results" / "stop_triggers.md"
OUT_JSON = Path(__file__).parent / "results" / "stop_triggers.json"

SCEN = [("대형 0.25%·그 밖 2%", 0.0025, 0.02), ("대형 0.5%·그 밖 2%", 0.005, 0.02), ("모두 2%", 0.02, 0.02)]


def sim(pb, ps, threshold=None):
    """돌려주는 값: dict(hit=선순위가 한 해 안에 손실을 진 경로 비율, stopped=멈춘 경로 비율, ma=달별 보이는 연체율 3개월 이동평균(경로×달))"""
    rng = np.random.default_rng(SEED)
    p = np.array([pb] * BIG + [ps] * (len(W) - BIG))
    q = 1 - (1 - p) ** 0.5
    nav = np.ones(PATHS)
    res = np.full(PATHS, JR20)
    e_old = np.tile(W / 2, (PATHS, 1))   # 이번 달 만기 묶음
    e_new = np.tile(W / 2, (PATHS, 1))   # 다음 달 만기 묶음
    hit = np.zeros(PATHS, dtype=bool)
    stop = np.zeros(PATHS, dtype=bool)
    seen = np.zeros((PATHS, MONTHS))     # 그 달 끝에 보이는 연체율(한 달 늦게)
    ma = np.zeros((PATHS, MONTHS))
    prev_rate = np.zeros(PATHS)
    for t in range(MONTHS):
        out0 = (e_old + e_new).sum(axis=1)
        dead = rng.random((PATHS, len(W))) < q
        lost = ((e_old + e_new) * dead).sum(axis=1)
        rate = np.divide(lost, out0, out=np.zeros(PATHS), where=out0 > 1e-12)
        e_old = np.where(dead, 0.0, e_old)
        e_new = np.where(dead, 0.0, e_new)
        face = e_old.sum(axis=1) / ADV                     # 이번 달 만기로 닫히는 액면
        res += RES * face
        take = np.minimum(lost, res)
        res -= take
        hit |= (lost - take) > 1e-12
        nav += face * FEE * (1 - SHARE) - (lost - take)
        seen[:, t] = prev_rate                              # 지난달 부도가 이번 달에 보인다
        prev_rate = rate
        lo = max(0, t - 2)
        ma[:, t] = seen[:, lo:t + 1].mean(axis=1)
        if threshold is not None:
            stop |= ma[:, t] > threshold
        # 묶음을 한 칸 민다. 멈추지 않았으면 비는 자리에 새 매입(지금 순자산 기준 몫의 절반)
        fresh = np.where(stop[:, None], 0.0, W[None, :] * np.maximum(nav, 0)[:, None] / 2)
        e_old, e_new = e_new, fresh
    return dict(hit=float(hit.mean()), stopped=float(stop.mean()), ma=ma)


def pct(x, d=2):
    return f"{x * 100:.{d}f}%"


def main():
    L = ["# 새 매입을 멈추는 사유: 기준값 후보와 효과(모의)", "",
         "`python3 sim/stop_triggers.py`로 만든다. 풀과 약속은 `pilot_v6.md` 2·3절(기획서 6.3절)과 같고 달 단위로 돌렸다(경로 200,000개, 한 해 12달).",
         "만기 60일이라 채권은 달마다 절반씩 만기가 오고 그 자리에 새 매입이 들어간다. 부도난 채무자의 채권은 함께 사라진다(회수 0).",
         "연체는 한 달 늦게 보인다(만기를 넘겨야 보인다). 보이는 연체율(그 달 부도로 사라진 원금 ÷ 달 초 나가 있는 원금)의 3개월 이동평균이 기준을 넘으면",
         "그 달 끝부터 새 매입을 멈추고 한 해 끝까지 풀지 않는다. 멈춘 뒤에도 나가 있는 채권의 부도는 그대로 진다.", "",
         "## 1. 정상 경로에서 본 3개월 이동평균 연체율", "",
         "| 경로 | 중앙값 | 95분위 | 99분위 | 99.9분위 |", "|---|---|---|---|---|"]
    base = None
    for name, pb, ps in SCEN[:2]:
        r = sim(pb, ps)
        m = r["ma"][:, 3:].ravel()      # 처음 석 달은 이동평균이 덜 찼다
        qs = np.quantile(m, [0.5, 0.95, 0.99, 0.999])
        if base is None:
            base = qs
        L.append(f"| {name} | " + " | ".join(pct(x) for x in qs) + " |")
    cand = [("95분위", float(base[1])), ("99분위", float(base[2]))]
    L += ["", f"기준값 후보는 첫 줄(정상 경로)의 95분위 {pct(cand[0][1])}와 99분위 {pct(cand[1][1])}다. 넷째 달부터의 달 값을 모았다.", "",
          "## 2. 멈춤 규칙이 선순위 손실 확률을 얼마나 줄이나", "",
          "칸: 선순위 원금이 한 해 안에 한 번이라도 손실을 질 확률 · (괄호) 그 기준으로 한 해 안에 멈춘 경로 비율.", "",
          "| 기준(3개월 이동평균 연체율) | " + " | ".join(n for n, _, _ in SCEN) + " |", "|---|---|---|---|"]
    table = {}
    for lab, th in [("멈추지 않음", None)] + [(f"{n} {pct(v)}", v) for n, v in cand]:
        row = []
        for name, pb, ps in SCEN:
            r = sim(pb, ps, th)
            table[(lab.split(' ')[0], name)] = r
            row.append(pct(r["hit"]) + ("" if th is None else f" ({pct(r['stopped'], 1)})"))
        L.append(f"| {lab} | " + " | ".join(row) + " |")
    none_all = table[("멈추지", "모두 2%")]["hit"]
    p99_all = table[("99분위", "모두 2%")]["hit"]
    p99_stop_base = table[("99분위", SCEN[0][0])]["stopped"]
    p95_stop_base = table[("95분위", SCEN[0][0])]["stopped"]
    text = (f"3개월 이동평균 연체율이 {pct(cand[1][1])}(정상 경로의 99분위)를 넘으면 새 매입을 멈추는 규칙은 \"모두 2%\" 경로의 "
            f"선순위 손실 확률을 {pct(none_all)}에서 {pct(p99_all)}로 줄이고, 정상 경로에서는 한 해에 {pct(p99_stop_base, 1)}의 경로에서 멈춘다")
    L += ["", f"읽는 법: {text}. 95분위 {pct(cand[0][1])}로 낮추면 정상 경로의 {pct(p95_stop_base, 1)}에서 멈춘다(잘못 멈춤이 는다).",
          "멈춤은 이미 나가 있는 채권의 부도를 막지 못한다. 대형 채무자 한 곳(10%)의 부도처럼 한 번에 오는 손실은 멈추기 전에 이미 진다.",
          "멈추지 않음 행은 같은 풀을 달 단위로 돌린 값이라 회전 단위로 돌린 6.3절 표와 조금 다르다.", "",
          "## 3. 정하지 않은 것", "",
          "- 감액률(반품·할인·상계)과 평균 회수 일수: 근거 자료가 없어 분포를 만들지 않았다. 기준값은 실증 자료(장부 대조 결과)가 쌓인 뒤 정한다.",
          "- 신규 채권 발생률: 이 모형은 새 매입이 늘 들어온다고 본다. 줄어드는 기준값은 정하지 않는다.",
          "- 선순위 순자산 하한: 한 해 안 손실이 났는지로 본 위 표와 같은 정보라 따로 셈하지 않았다.",
          "- 이 기준값은 모의 분포에서 고른 후보다. 프로그램에는 아직 멈춤 사유가 없다(G-021, 설계). 지금은 관리자 멈춤만 있다."]
    OUT.write_text("\n".join(L) + "\n", encoding="utf-8")
    OUT_JSON.write_text(json.dumps({
        "source": "sim/stop_triggers.py", "plan": "docs/plan.md",
        "candidates": {n: round(v, 6) for n, v in cand},
        "rows": [{"section": "6.3", "what": "새 매입 멈춤 기준(3개월 이동평균 연체율)의 효과(모의)", "text": text}],
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    main()
