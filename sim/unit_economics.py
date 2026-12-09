"""사업성 숫자를 한곳에서 다시 셈한다: 기획서 6.4~6.7절, 7.1~7.5절의 손 계산.

  python3 sim/unit_economics.py          →  sim/results/unit_economics.md, sim/results/unit_economics.json
                                            기획서 사본(docs/plan.md)의 문장과 다르면 목록을 찍고 1로 끝난다

넣는 값(가정과 출처)은 INPUTS 한곳에 모았다. 공개 요금은 data/sources/fees/공개요금_2026-12.md에서 읽는다.
나머지는 모두 이 값들에서 셈한다. 셈한 값마다 기획서 문장에 그대로 들어갈 글(text)을 만들고,
그 글이 기획서의 그 절 안에 있는지 본다. scripts/check_docs.mjs도 같은 JSON으로 같은 대조를 한다.

반올림은 사람이 쓰는 방식(5에서 올림)이다. 기획서가 반올림한 중간값으로 다음 값을 셈한 곳은
그 중간값을 쓰고, 반올림 전 값으로 셈한 결과를 함께 적는다(7.4절 송장 액면).
숫자는 모두 모의·가정이다. 예측이 아니다.
"""
import json
import re
import sys
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLAN = ROOT / "docs" / "plan.md"
FEES = ROOT / "data" / "sources" / "fees" / "공개요금_2026-12.md"
OUT_MD = ROOT / "sim" / "results" / "unit_economics.md"
OUT_JSON = ROOT / "sim" / "results" / "unit_economics.json"

EOK, MAN = 1e8, 1e4  # 억 원, 만 원


# ---------- 넣는 값 ----------
def read_fees():
    """공개 요금표에서 쓰는 값만 뽑는다. 표가 바뀌어 못 읽으면 멈춘다(손으로 적은 값으로 대신하지 않는다)."""
    t = FEES.read_text(encoding="utf-8")

    def won(pattern):
        m = re.search(pattern, t)
        if not m:
            raise SystemExit(f"{FEES.relative_to(ROOT)}에서 '{pattern}'를 찾지 못했다")
        return int(m.group(1).replace(",", ""))

    return {
        "kyc": won(r"중소·중견기업: 요약 [\d,]+원, Full Report ([\d,]+)원"),
        "notary": won(r"확정일자, 공증인[^|]*\| 1건 ([\d,]+)원"),
        "ems_hk": won(r"EMS 서류 0\.3kg까지, 홍콩 \| ([\d,]+)원"),
        "ems_sg": won(r"EMS 서류 0\.3kg까지, 싱가포르 \| ([\d,]+)원"),
        "air_z3": won(r"항공서신 1지역 [\d,]+원, 2지역 [\d,]+원, 3지역 ([\d,]+)원"),
        "intl_reg": won(r"국제 등기료 ([\d,]+)원"),
    }


FEE = read_fees()
INPUTS = [
    # (키, 값, 뜻, 출처)
    ("pool", 30 * EOK, "시범 풀(모의, 약정 자금 0원)", "6.1절 [가정]"),
    ("junior_share", 0.20, "후순위 비율(풀 대비)", "6.1절"),
    ("adv", 0.70, "첫해 선지급 비율(서류 대조 75% − 수신인 5%p)", "6.1·7.1절"),
    ("adv_other", 0.65, "그 밖의 선적국 선지급 비율", "7.1절"),
    ("adv_owner", 0.75, "수신인이 \"선장 및 선주\"일 때의 상한", "6.4·7.1절"),
    ("fee_b", 0.012, "B등급 수수료(낮춘 조건, 60일, 액면 기준)", "7.1절 설정값"),
    ("res_low", 0.005, "준비금 적립(낮춘 조건, 액면 기준)", "7.1절 설정값"),
    ("fee_b_first", 0.018, "B등급 수수료(처음 조건)", "7.1절 설정값"),
    ("res_first", 0.010, "준비금 적립(처음 조건)", "7.1절 설정값"),
    ("fee_a", 0.008, "A등급 수수료(낮춘 조건)", "7.1절 설정값"),
    ("cycles", 6, "만기 60일 = 연 6회전", "6.1절"),
    ("share", 0.30, "운영 몫(여전사 매입·관리 비용 + 알제 운영비)", "6.1절 [가정]"),
    ("retain", 0.02, "공급업체 유보(상환 때 액면의 2%)", "6.1·7.2절"),
    ("cap_small", 0.02, "그 밖의 채무자 그룹 한도(선순위 순자산 대비)", "6.1절"),
    ("cap_supplier", 0.05, "공급업체 한 곳 한도", "6.1절"),
    ("cap_big", 0.10, "신용등급이 확인된 대형 채무자 한도", "6.1절"),
    ("issuance", 6000 * MAN, "30억 원 발행 수수료", "6.7절 [단: CEO스코어데일리 2026-10-21]"),
    ("risk_retention", 0.05, "자산보유자 의무 보유", "6.7절 [원문]"),
    ("supply", 7000 * EOK, "부산항 선용품 공급액(유류 제외) 약 0.7조 원", "2절 [단]. 4,658억 원(1~8월) × 12/8 = 6,987억 원을 0.7조 원으로 둔 값"),
    ("calls", 19478, "부산항 화물선 기항(2025)", "2절 [직: IMF PortWatch]"),
    ("recur", 0.876, "재입항 규칙을 채우는 입항 비율", "4.5절 [직: recall_rule.py]"),
    ("deliv_rate", 0.70, "납품이 일어나는 기항 비율", "7.4절 [가정]"),
    ("inv_per_call", 3, "기항당 송장 수", "7.4절 [가정]"),
    ("org_cost", 5 * EOK, "금융 단계 조직 운영비(연)", "7.4절 [가정]"),
    ("per_doc", 2000, "증빙 도구 건당 사용료(가정을 버릴 기준선)", "7.3절"),
    ("server", 1000 * MAN, "서버·노드 접속(연)", "7.3절 [가정]"),
    ("staff", 6000 * MAN, "운영 인력 1명(연)", "7.3절 [가정]"),
    ("hours", 2080, "연 근무 시간(주 40시간 × 52주)", "7.5절"),
    ("notices", 12, "양도 통지(매입 묶음 월 1회)", "7.5절"),
    ("late_days", 150, "늦게 낸 예의 입금일", "7.2절"),
    ("loss_annual", 0.02, "연 손실률 예(나가 있는 원금 대비)", "7.5절"),
    ("pd_cycle", 0.02, "회전당 부도 확률 예(그 밖의 채무자)", "6.3절"),
    ("kyc", FEE["kyc"], "고객확인: K-SURE 국외기업 신용조사 Full Report(중소·중견)", "공개요금_2026-12.md"),
    ("notary", FEE["notary"], "공증인 확정일자 1건", "공개요금_2026-12.md"),
    ("ems_hk", FEE["ems_hk"], "EMS 서류 0.3kg, 홍콩", "공개요금_2026-12.md"),
    ("ems_sg", FEE["ems_sg"], "EMS 서류 0.3kg, 싱가포르", "공개요금_2026-12.md"),
    ("air_z3", FEE["air_z3"], "국제 항공서신 20g, 3지역(그리스)", "공개요금_2026-12.md"),
    ("intl_reg", FEE["intl_reg"], "국제 등기료", "공개요금_2026-12.md"),
]
I = {k: v for k, v, _, _ in INPUTS}


# ---------- 반올림과 표기 ----------
def r(x, nd=0):
    """5에서 올림. 천 단위 쉼표. nd가 음수면 10·100 단위로 반올림한다(17,063 → 17,060)."""
    if nd < 0:
        d = (Decimal(repr(float(x))).scaleb(nd).quantize(Decimal(1), rounding=ROUND_HALF_UP)).scaleb(-nd)
        return f"{int(d):,}"
    q = Decimal(1).scaleb(-nd)
    d = Decimal(repr(float(x))).quantize(q, rounding=ROUND_HALF_UP)
    return f"{d:,.{nd}f}"


def pct(x, nd=1):
    return r(x * 100, nd)


KOR_COUNT = {1: "한", 2: "두", 3: "세", 4: "네", 5: "다섯"}


# ---------- 셈 ----------
def model(p):
    """p(넣는 값 사전)에서 기획서의 셈을 모두 한다. 민감도 표도 이 함수를 다시 부른다."""
    o = {}
    senior = p["pool"] * (1 - p["junior_share"])
    o["senior"] = senior
    o["junior"] = p["pool"] * p["junior_share"]
    o["junior_vs_senior"] = o["junior"] / senior
    # 6.5 가동률: 선순위가 늘 전부 선지급으로 나가 있을 때의 한 해 처리 액면
    o["face_max"] = senior / p["adv"] * p["cycles"]
    o["senior_yield"] = o["face_max"] * p["fee_b"] * (1 - p["share"]) / senior
    for u in (0.75, 0.50):
        o[f"face_u{int(u * 100)}"] = o["face_max"] * u
        o[f"yield_u{int(u * 100)}"] = o["senior_yield"] * u
    o["face_owner"] = senior / p["adv_owner"] * p["cycles"]
    o["yield_owner"] = o["face_owner"] * p["fee_b"] * (1 - p["share"]) / senior
    o["jr_breakeven"] = o["face_max"] * p["res_low"] / senior
    # 6.4 발행 비용
    o["issuance_pct_pool"] = p["issuance"] / p["pool"]
    o["issuance_drag"] = p["issuance"] / senior
    o["yield_after_issuance"] = o["senior_yield"] - o["issuance_drag"]
    o["yield_u75_after_issuance"] = o["yield_u75"] - o["issuance_drag"]
    # 6.1 한도(선순위 순자산 대비)
    o["cap_small_won"] = senior * p["cap_small"]
    o["cap_supplier_won"] = senior * p["cap_supplier"]
    o["cap_big_won"] = senior * p["cap_big"]
    # 6.3 회전당 → 연
    o["annual_pd"] = {q: 1 - (1 - q) ** p["cycles"] for q in (0.005, 0.01, 0.02, 0.03)}
    # 6.7 의무 보유
    o["retention_won"] = p["pool"] * p["risk_retention"]
    # 7.1 업체가 내는 값(연 환산) = (수수료 + 준비금) ÷ 선지급 × 6
    ann = lambda fee, res, adv: (fee + res) / adv * p["cycles"]
    o["apr"] = {
        "low_70": ann(p["fee_b"], p["res_low"], p["adv"]),
        "low_65": ann(p["fee_b"], p["res_low"], p["adv_other"]),
        "first_70": ann(p["fee_b_first"], p["res_first"], p["adv"]),
        "first_65": ann(p["fee_b_first"], p["res_first"], p["adv_other"]),
        "a_75": ann(p["fee_a"], p["res_low"], p["adv_owner"]),
        "a_70": ann(p["fee_a"], p["res_low"], p["adv"]),
        "low_75": ann(p["fee_b"], p["res_low"], p["adv_owner"]),
        "first_75": ann(p["fee_b_first"], p["res_first"], p["adv_owner"]),
    }
    # 7.1·7.2 유보금: 상환 때마다 액면의 2%가 쌓이고 열린 채권이 0이 될 때까지 돌려받지 않는다.
    # 회전 k(1..6) 동안 묶인 유보금은 2% × (k−1). 연말(6회 상환 뒤)은 2% × 6
    held = [p["retain"] * k for k in range(p["cycles"])]
    o["retain_avg"] = sum(held) / len(held)
    o["retain_end"] = p["retain"] * p["cycles"]
    o["retain_cost"] = o["retain_avg"] / p["adv"] * o["apr"]["low_70"]  # 묶인 액면을 같은 값(선지급 대비 연 환산)으로 본 기회비용
    # 7.2 늦게 낸 예(액면 100, 선지급 70)
    periods = -(-p["late_days"] // 60)
    o["late_periods"] = periods
    o["late_cost_low"] = (p["fee_b"] * periods + p["res_low"]) * 100
    o["late_cost_first"] = (p["fee_b_first"] * periods + p["res_first"]) * 100
    o["supplier_part"] = (1 - p["adv"]) * 100
    # 7.3 건당 사용료로 대는 건수
    o["docs_server"] = p["server"] / p["per_doc"]
    o["docs_staff"] = p["staff"] / p["per_doc"]
    o["hourly"] = p["staff"] / p["hours"]
    # 7.4 시장 크기와 건수
    o["supply_per_call"] = p["supply"] / p["calls"]
    o["recur_calls"] = p["calls"] * p["recur"]
    o["recur_supply"] = p["supply"] * p["recur"]
    # 기획서는 반올림한 17,060회와 6,132억 원으로 다음 값을 셈했다. 그 사슬을 따른 값과 반올림 전 값을 둘 다 둔다
    calls_r = float(r(o["recur_calls"], -1).replace(",", ""))
    supply_r = float(r(o["recur_supply"] / EOK, 0).replace(",", "")) * EOK
    o["invoices"] = calls_r * p["deliv_rate"] * p["inv_per_call"]
    o["inv_face"] = supply_r / o["invoices"]
    o["inv_face_exact"] = o["recur_supply"] / (o["recur_calls"] * p["deliv_rate"] * p["inv_per_call"])
    o["inv_adv"] = o["inv_face"] * p["adv"]
    o["pool_share_market"] = o["face_max"] / o["recur_supply"]
    o["org_face"] = p["org_cost"] / (p["fee_b"] * p["share"])
    o["org_senior"] = o["org_face"] * p["adv"] / p["cycles"]
    o["org_pool"] = o["org_senior"] / (1 - p["junior_share"])
    # 기획서는 반올림한 1,389억 원과 6,132억 원으로 비중을 셈했다(반올림 전 값은 org_share_market_exact)
    o["org_share_market"] = float(r(o["org_face"] / EOK, 0).replace(",", "")) * EOK / supply_r
    o["org_share_market_exact"] = o["org_face"] / o["recur_supply"]
    # 7.5 건당 수입
    o["fee_total"] = o["face_max"] * p["fee_b"]
    o["op_total"] = o["fee_total"] * p["share"]
    o["inv_count"] = o["face_max"] / o["inv_face"]
    o["fee_per_inv"] = o["inv_face"] * p["fee_b"]
    o["op_per_inv"] = o["fee_per_inv"] * p["share"]
    o["debtor_face"] = o["cap_small_won"] / p["adv"] * p["cycles"]
    o["debtor_fee"] = o["debtor_face"] * p["fee_b"]
    o["debtor_op"] = o["debtor_fee"] * p["share"]
    o["debtor_fund"] = o["debtor_fee"] * (1 - p["share"])
    o["debtor_fund_check"] = o["cap_small_won"] * o["senior_yield"]
    o["per_event"] = o["debtor_op"] / (1 + p["notices"])  # 고객확인 1회 + 통지 12회
    notice = {"gr": p["air_z3"] + p["intl_reg"] + p["notary"], "sg": p["ems_sg"] + p["notary"], "hk": p["ems_hk"] + p["notary"]}
    o["notice"] = notice
    o["public"] = {k: p["kyc"] + p["notices"] * v for k, v in notice.items()}
    o["human"] = {k: o["debtor_op"] - v for k, v in o["public"].items()}
    o["human_hours"] = {k: v / o["hourly"] for k, v in o["human"].items()}
    o["public_face"] = {k: v / (p["fee_b"] * p["share"]) for k, v in o["public"].items()}
    o["debtor_reserve"] = o["debtor_face"] * p["res_low"]
    o["debtor_loss"] = o["cap_small_won"] * p["loss_annual"]
    o["debtor_loss_pd"] = o["cap_small_won"] * o["annual_pd"][p["pd_cycle"]]
    return o


O = model(I)


def with_(**kw):
    q = dict(I)
    q.update(kw)
    return model(q)


# ---------- 기획서 문장 ----------
# (절, 무엇, 기획서 안의 글, 셈). 글은 셈한 값으로 만든다. 그 글이 기획서의 그 절 안에 있어야 한다.
e, m = (lambda x, nd=0: r(x / EOK, nd)), (lambda x, nd=0: r(x / MAN, nd))
pd = O["annual_pd"]
ROWS = [
    ("6.1", "선순위와 후순위", f"선순위 {e(O['senior'])}억 원 + 후순위 {pct(I['junior_share'], 0)}%({e(O['junior'])}억 원)", "30억 × 80% / 20%"),
    ("6.1", "그 밖의 채무자 그룹·공급업체 한도", f"곳당 {pct(I['cap_small'], 0)}%({m(O['cap_small_won'])}만 원), 공급업체 한 곳 {pct(I['cap_supplier'], 0)}%({e(O['cap_supplier_won'], 1)}억 원)", "24억 × 2% / 5%"),
    ("6.1", "대형 채무자 한도", f"곳당 {pct(I['cap_big'], 0)}%({e(O['cap_big_won'], 1)}억 원)", "24억 × 10%"),
    ("6.3", "후순위를 선순위 대비로", f"풀의 {pct(I['junior_share'], 0)}%(선순위 {e(O['senior'])}억 원 대비 {pct(O['junior_vs_senior'], 0)}%)", "6억 ÷ 24억"),
    ("6.3", "회전당 2% → 연", f"회전당 2%는 연 {pct(pd[0.02])}%", "1 − 0.98^6"),
    ("6.3", "대형 회전당 0.5%·1.0% → 연", f"0.5%(연 {pct(pd[0.005])}%)면 0.28%지만 1.0%(연 {pct(pd[0.01])}%)", "1 − (1 − p)^6"),
    ("6.3", "그 밖 회전당 3% → 연", f"3%(연 {pct(pd[0.03])}%)", "1 − 0.97^6"),
    ("6.4", "수신인 \"선장 및 선주\" 75%일 때", f"처리 액면 {e(O['face_owner'])}억 원, 첫해 선순위 {pct(O['yield_owner'])}%", "24억 ÷ 0.75 × 6, × 1.2% × 70% ÷ 24억"),
    ("6.4", "발행 비용(풀 대비)", f"발행 비용 {m(I['issuance'])}만 원(풀의 {pct(O['issuance_pct_pool'], 0)}%)", "0.6억 ÷ 30억"),
    ("6.4", "발행 비용(선순위 수익률에서)", f"선순위 수익률은 {pct(O['issuance_drag'])}%p 내려간다", "0.6억 ÷ 24억"),
    ("6.4", "발행 비용을 치른 첫해 선순위", f"가동률 100%에서 {pct(O['yield_after_issuance'])}%, 75%에서 {pct(O['yield_u75_after_issuance'])}%다({pct(O['senior_yield'])}·{pct(O['yield_u75'])}에서 각 {pct(O['issuance_drag'])}%p", "7.2 − 2.5, 5.4 − 2.5"),
    ("6.5", "처리 액면 상한", f"{e(O['senior'])}억 원 ÷ {I['adv']:.2f} × {I['cycles']} ≈ {e(O['face_max'], 1)}억 원", "24억 ÷ 0.70 × 6"),
    ("6.5", "가동률 100%", f"가동률 100%면 연 처리 액면 약 {e(O['face_max'])}억 원·선순위 {pct(O['senior_yield'])}%", "× 1.2% × 70% ÷ 24억"),
    ("6.5", "가동률 75%", f"75%면 약 {e(O['face_u75'])}억 원·{pct(O['yield_u75'])}%", "가동률에 비례"),
    ("6.5", "가동률 50%", f"50%면 약 {e(O['face_u50'])}억 원·{pct(O['yield_u50'])}%", "가동률에 비례"),
    ("6.7", "시나리오 송장의 첫해 선지급", f"액면 약 {m(O['inv_face'])}만 원)의 첫해 선지급은 약 {m(O['inv_adv'])}만 원({pct(I['adv'], 0)}%)", "7.4절 송장 액면 × 70%"),
    ("6.7", "첫해 운영 몫", f"첫해 운영 몫은 연 약 {e(O['op_total'], 2)}억 원", "206억 × 1.2% × 30%"),
    ("6.7", "의무 보유", f"30억 원 풀이면 {e(O['retention_won'], 1)}억 원", "30억 × 5%"),
    ("7.1", "낮춘 조건 B 70%", f"70%: 연 {pct(O['apr']['low_70'])}%", "(1.2 + 0.5) ÷ 70 × 6"),
    ("7.1", "낮춘 조건 B 65%", f"65%: 연 {pct(O['apr']['low_65'])}%", "(1.2 + 0.5) ÷ 65 × 6"),
    ("7.1", "처음 조건 B 70%", f"70%: 연 {pct(O['apr']['first_70'])}%", "(1.8 + 1.0) ÷ 70 × 6"),
    ("7.1", "처음 조건 B 65%", f"65%: 연 {pct(O['apr']['first_65'])}%", "(1.8 + 1.0) ÷ 65 × 6"),
    ("7.1", "낮춘 조건 A 75%", f"75%: 연 {pct(O['apr']['a_75'])}%", "(0.8 + 0.5) ÷ 75 × 6"),
    ("7.1", "낮춘 조건 A 70%", f"70%: 연 {pct(O['apr']['a_70'])}%", "(0.8 + 0.5) ÷ 70 × 6"),
    ("7.1", "산식의 예", f"1.7 ÷ 70 × 6 = {pct(O['apr']['low_70'])}%", "(1.2 + 0.5) ÷ 70 × 6"),
    ("7.1", "수신인 \"선장 및 선주\" 75%", f"75%(낮춘 조건 연 {pct(O['apr']['low_75'])}%, 처음 조건 {pct(O['apr']['first_75'])}%)", "1.7 ÷ 75 × 6, 2.8 ÷ 75 × 6"),
    ("7.1", "유보금 평균·연말", f"평균 액면의 약 {pct(O['retain_avg'], 0)}%만큼 묶이고(연말에는 약 {pct(O['retain_end'], 0)}%", "2% × (0..5) 평균, 2% × 6"),
    ("7.1", "유보금 기회비용", f"업체가 내는 값은 약 {pct(O['retain_cost'], 0)}%p 높다", "5% ÷ 70% × 14.6%"),
    ("7.2", "유보금 연말·평균", f"연말에는 잔액 액면의 약 {pct(O['retain_end'], 0)}%, 한 해 평균으로는 약 {pct(O['retain_avg'], 0)}%가 묶인다", "2% × 6, 평균"),
    ("7.2", "150일에 낸 송장의 수수료 기간", f"{I['late_days']}일에 내면 수수료 기간이 {KOR_COUNT[O['late_periods']]} 번", "⌈150 ÷ 60⌉"),
    ("7.2", "150일에 낸 송장의 업체 비용", f"낮춘 조건이면 1.2×{O['late_periods']}+0.5 = {r(O['late_cost_low'], 1)}, 처음 조건이면 1.8×{O['late_periods']}+1.0 = {r(O['late_cost_first'], 1)}가 업체 몫 {r(O['supplier_part'])}에서", "1.2 × 3 + 0.5, 1.8 × 3 + 1.0"),
    ("7.3", "서버비를 대는 건수", f"완성 건수 연 {r(O['docs_server'])}건", "1,000만 ÷ 2,000원"),
    ("7.4", "기항당 공급액", f"기항당 약 {m(O['supply_per_call'])}만 원", "0.7조 ÷ 19,478"),
    ("7.4", "재입항 규칙을 채우는 기항", f"연 약 {r(O['recur_calls'], -1)}회({r(I['calls'])} × {pct(I['recur'])}%)", "19,478 × 87.6%"),
    ("7.4", "그 기항의 공급액", f"공급액 약 {e(O['recur_supply'])}억 원", "0.7조 × 87.6%"),
    ("7.4", "송장 시나리오", f"연 약 {r(O['invoices'], -2)}장, 한 장 액면 약 {m(O['inv_face'])}만 원(첫해 선지급 {pct(I['adv'], 0)}%면 약 {m(O['inv_adv'])}만 원)", "17,060 × 70% × 3, 6,132억 ÷ 35,826"),
    ("7.4", "30억 원 풀의 시장 비중", f"{e(O['recur_supply'])}억 원의 약 {pct(O['pool_share_market'])}%", "206억 ÷ 6,132억"),
    ("7.4", "조직 운영비를 대는 연 액면", f"5억 원 ÷ (1.2% × 30%) ≈ {e(O['org_face'])}억 원", "5억 ÷ 0.36%"),
    ("7.4", "그 선순위 현금", f"선순위 현금 = {e(O['org_face'])}억 원 × {I['adv']:.2f} ÷ {I['cycles']} ≈ {e(O['org_senior'])}억 원", "× 0.70 ÷ 6"),
    ("7.4", "그 풀", f"풀 = {e(O['org_senior'])}억 원 ÷ {1 - I['junior_share']:.1f} ≈ {e(O['org_pool'])}억 원", "÷ 0.8"),
    ("7.4", "그 연 액면의 시장 비중", f"{e(O['recur_supply'])}억 원의 약 {pct(O['org_share_market'])}%", "1,389억 ÷ 6,132억"),
    ("7.5", "연 처리 액면 상한", f"| 약 {e(O['face_max'])}억 원 |", "6.5절"),
    ("7.5", "수수료 합계", f"| 약 {e(O['fee_total'], 2)}억 원 |", "206억 × 1.2%"),
    ("7.5", "운영 몫", f"| 약 {m(O['op_total'], -2)}만 원 |", "× 30%"),
    ("7.5", "시나리오 송장 건수", f"연 약 {r(O['inv_count'], -2)}건", "206억 ÷ 1,712만"),
    ("7.5", "건당 수수료 / 운영 몫", f"약 {m(O['fee_per_inv'], 1)}만 원 / 약 {m(O['op_per_inv'], 1)}만 원", "1,712만 × 1.2%, × 30%"),
    ("7.5", "채무자 한 곳의 연 처리 액면", f"약 {e(O['debtor_face'], 2)}억 원({e(O['cap_small_won'], 2)}억 원 ÷ {I['adv']:.2f} × {I['cycles']})", "0.48억 ÷ 0.70 × 6"),
    ("7.5", "그 채무자의 수수료 / 운영 몫", f"약 {m(O['debtor_fee'])}만 원 / 약 {m(O['debtor_op'])}만 원", "4.11억 × 1.2%, × 30%"),
    ("7.5", "한 번에 쓸 수 있는 돈", f"한 번에 약 {m(O['per_event'], 1)}만 원 아래", "148만 ÷ (1 + 12)"),
    ("7.5", "자금 몫", f"약 {m(O['debtor_fund'])}만 원(선순위 {m(O['cap_small_won'])}만 원에 연 {pct(O['senior_yield'])}%", "494만 × 70% = 4,800만 × 7.2%"),
    ("7.5", "공개 요금(나라별 한 해)", f"그리스(등기 항공서신) 약 {m(O['public']['gr'], 1)}만 원, 싱가포르(EMS) 약 {m(O['public']['sg'], 1)}만 원, 홍콩(EMS) 약 {m(O['public']['hk'], 1)}만 원. 통지 1회 약 {m(O['notice']['gr'], 1)}만~{m(O['notice']['hk'], 1)}만 원", "49,500 + 12 × 통지 1회"),
    ("7.5", "사람 시간 몫", f"약 {m(O['human']['hk'])}만~{m(O['human']['gr'])}만 원", "148만 − 공개 요금"),
    ("7.5", "시간당 인건비", f"시간당 약 {m(O['hourly'], 1)}만 원", "6,000만 ÷ 2,080"),
    ("7.5", "사람 시간", f"연 약 {r(O['human_hours']['hk'])}~{r(O['human_hours']['gr'])}시간, 달마다 약 {r(O['human_hours']['hk'] / 12, 1)}~{r(O['human_hours']['gr'] / 12, 1)}시간", "사람 시간 몫 ÷ 시간당"),
    ("7.5", "공개 요금만 대는 연 처리 액면", f"약 {e(O['public_face']['gr'], 2)}억 원(그리스) ~ {e(O['public_face']['hk'], 2)}억 원(홍콩)", "공개 요금 ÷ (1.2% × 30%)"),
    ("7.5", "준비금 적립", f"적립 약 {m(O['debtor_reserve'])}만 원", "4.11억 × 0.5%"),
    ("7.5", "연 손실률 2%의 손실", f"{pct(I['loss_annual'], 0)}%(나가 있는 원금 대비)면 {m(O['debtor_loss'])}만 원", "4,800만 × 2%"),
    ("7.5", "회전당 2%(연 11.4%)의 손실", f"회전당 2%(연 {pct(pd[0.02])}%)가 회수 0으로 오면 약 {m(O['debtor_loss_pd'])}만 원", "4,800만 × 11.4%"),
]

# 네 가정의 ±50%(7.5절 끝 문단). 기획서가 적은 범위를 그대로 다시 셈한다
lo, hi = 0.5, 1.5
S_SERVER = [with_(server=I["server"] * k)["docs_server"] for k in (lo, hi)]
S_STAFF = [with_(staff=I["staff"] * k)["docs_staff"] for k in (lo, hi)]
S_ORG = [with_(org_cost=I["org_cost"] * k)["org_pool"] for k in (lo, hi)]
S_SHARE = [with_(share=I["share"] * k) for k in (lo, hi)]
ROWS += [
    ("7.5", "±50%: 서버·노드", f"완성 건수 연 {r(S_SERVER[0])}~{r(S_SERVER[1])}건이 필요하다(기준 {r(O['docs_server'])}건)", "500만~1,500만 ÷ 2,000원"),
    ("7.5", "±50%: 운영 인력", f"연 {r(S_STAFF[0])}~{r(S_STAFF[1])}건이다(기준 {r(O['docs_staff'])}건)", "3,000만~9,000만 ÷ 2,000원"),
    ("7.5", "±50%: 조직 운영비", f"약 {e(S_ORG[0])}억~{e(S_ORG[1])}억 원이다(기준 약 {e(O['org_pool'])}억 원", "2.5억~7.5억 ÷ 0.36% × 0.70 ÷ 6 ÷ 0.8"),
    ("7.5", "±50%: 운영 몫(채무자 한 곳)", f"약 {m(S_SHARE[0]['debtor_op'])}만~{m(S_SHARE[1]['debtor_op'])}만 원", "4.11억 × 1.2% × 15%~45%"),
    ("7.5", "±50%: 운영 몫(조직 운영비를 대는 풀)", f"약 {e(S_SHARE[0]['org_pool'])}억~{e(S_SHARE[1]['org_pool'])}억 원", "5억 ÷ (1.2% × 15%~45%) × 0.70 ÷ 6 ÷ 0.8"),
]

# 더 넓은 민감도(기획서 문장과 대조하지 않는다): 주요 가정 하나씩 ±50%
SENS = [
    ("수수료(B등급) 1.2%", "fee_b", [("연 처리 액면 상한의 수수료 합계", "fee_total", "e2"), ("첫해 선순위 수익률", "senior_yield", "p"),
                                   ("채무자 한 곳의 운영 몫", "debtor_op", "m"), ("조직 운영비를 대는 풀", "org_pool", "e"),
                                   ("업체가 내는 값(70%, 연 환산)", ("apr", "low_70"), "p")]),
    ("운영 몫 30%", "share", [("첫해 운영 몫", "op_total", "e2"), ("첫해 선순위 수익률", "senior_yield", "p"),
                             ("채무자 한 곳의 운영 몫", "debtor_op", "m"), ("조직 운영비를 대는 풀", "org_pool", "e")]),
    ("조직 운영비 5억 원", "org_cost", [("그것을 대는 풀", "org_pool", "e")]),
    ("서버·노드 1,000만 원", "server", [("건당 2,000원으로 대는 완성 건수", "docs_server", "n")]),
    ("운영 인력 6,000만 원", "staff", [("건당 2,000원으로 대는 완성 건수", "docs_staff", "n"), ("시간당 인건비", "hourly", "m1")]),
    ("발행 비용 6,000만 원", "issuance", [("발행비를 치른 첫해 선순위(가동률 100%)", "yield_after_issuance", "p"),
                                       ("같은 값(가동률 75%)", "yield_u75_after_issuance", "p")]),
    ("준비금 적립 0.5%", "res_low", [("후순위 손익분기 연 손실률", "jr_breakeven", "p"), ("채무자 한 곳의 적립", "debtor_reserve", "m"),
                                   ("업체가 내는 값(70%, 연 환산)", ("apr", "low_70"), "p")]),
    ("유보 2%", "retain", [("한 해 평균 묶이는 유보금(액면 대비)", "retain_avg", "p"), ("그 기회비용(%p)", "retain_cost", "p")]),
    ("기항당 송장 3장", "inv_per_call", [("시나리오 송장 액면", "inv_face_exact", "m"), ("건당 운영 몫", "op_per_inv", "m1")]),
    ("고객확인 49,500원", "kyc", [("사람 시간 몫(홍콩)", ("human", "hk"), "m"), ("사람 시간 몫(그리스)", ("human", "gr"), "m")]),
    ("통지 12회", "notices", [("한 번에 쓸 수 있는 돈", "per_event", "m1"), ("사람 시간 몫(홍콩)", ("human", "hk"), "m")]),
]


def fmt(v, kind):
    return {"e": lambda: e(v) + "억 원", "e2": lambda: e(v, 2) + "억 원", "p": lambda: pct(v) + "%", "m": lambda: m(v) + "만 원",
            "m1": lambda: m(v, 1) + "만 원", "n": lambda: r(v) + "건"}[kind]()


def get(o, key):
    return o[key[0]][key[1]] if isinstance(key, tuple) else o[key]


# ---------- 기획서와 대조 ----------
def sections(lines):
    """'### 6.5 ...' 같은 머리의 절 번호 → (시작 줄, 끝 줄)"""
    heads = [(i, re.match(r"#{2,3}\s+(\d+(?:\.\d+)?)\s", l)) for i, l in enumerate(lines)]
    heads = [(i, h.group(1)) for i, h in heads if h]
    out = {}
    for k, (i, n) in enumerate(heads):
        end = heads[k + 1][0] if k + 1 < len(heads) else len(lines)
        out.setdefault(n, (i, end))
    return out


def match_plan():
    lines = PLAN.read_text(encoding="utf-8").split("\n")
    sec = sections(lines)
    res = []
    for s, what, text, how in ROWS:
        a, b = sec.get(s, (0, 0))
        hit = next((i + 1 for i in range(a, b) if text in lines[i]), None)
        res.append({"section": s, "what": what, "text": text, "how": how, "line": hit})
    return res


def main():
    res = match_plan()
    miss = [x for x in res if x["line"] is None]
    L = ["# 사업성 숫자 다시 셈(모의·가정)", "",
         "`python3 sim/unit_economics.py`가 만든다. 기획서 6.4~6.7절과 7.1~7.5절의 손 계산을 넣는 값 한곳에서 다시 셈하고,",
         "셈한 값으로 만든 글이 기획서 사본(`docs/plan.md`)의 그 절에 그대로 있는지 본다. `node scripts/check_docs.mjs`도 같은 대조를 한다.",
         "모든 값은 가정·모의다. 반올림은 5에서 올림이다.", "",
         "## 1. 넣는 값", "", "| 값 | 뜻 | 출처 |", "|---|---|---|"]
    for k, v, what, src in INPUTS:
        shown = (f"{e(v, 1)}억 원" if v >= EOK else f"{m(v)}만 원" if v >= 10 * MAN else f"{r(v)}원" if k in FEE or k == "per_doc" else
                 f"{pct(v, 1).rstrip('0').rstrip('.')}%" if isinstance(v, float) and v < 1 else f"{r(v)}")
        L.append(f"| {shown} | {what} | {src} |")
    L += ["", "## 2. 셈한 값과 기획서 줄", "",
          f"{len(res)}개 중 {len(res) - len(miss)}개가 기획서 문장과 같다." + (f" 다른 것 {len(miss)}개는 '없음'으로 적었다." if miss else ""), "",
          "| 절 | 무엇 | 기획서에 있어야 할 글(셈한 값) | 셈 | 기획서 줄 |", "|---|---|---|---|---|"]
    for x in res:
        t = x["text"].replace("|", "\\|")
        L.append(f"| {x['section']} | {x['what']} | {t} | {x['how']} | {'L' + str(x['line']) if x['line'] else '**없음**'} |")
    L += ["", "읽을 때 주의할 점.",
          f"- 7.4절 송장 한 장 액면은 기획서가 반올림한 17,060회와 6,132억 원으로 셈한 값({m(O['inv_face'], 1)}만 원)이다. "
          f"반올림 전 값으로 셈하면 {m(O['inv_face_exact'], 1)}만 원이다(차이 {abs(O['inv_face'] / O['inv_face_exact'] - 1) * 100:.2f}%). 선지급 약 1,198만 원은 둘 다 같다.",
          f"- 7.4절 조직 운영비를 대는 연 액면의 시장 비중도 반올림한 1,389억 원과 6,132억 원으로 셈한 값({pct(O['org_share_market'], 4)}%)이다. "
          f"반올림 전 값은 {pct(O['org_share_market_exact'], 4)}%라 소수 첫째 자리로 줄이면 22.6%다. 기획서의 22.7%는 반올림한 중간값을 따른 것이다.",
          f"- 공급액 0.7조 원은 2019년 1~8월 4,658억 원을 한 해로 늘린 6,987억 원을 반올림한 값이다. 6,987억 원으로 셈하면 기항당 "
          f"{m(with_(supply=4658 * EOK * 12 / 8)['supply_per_call'])}만 원, 재입항 기항의 공급액 {e(with_(supply=4658 * EOK * 12 / 8)['recur_supply'])}억 원이다.",
          "- 유보금 평균 5%는 회전 k(1~6) 동안 2% × (k − 1)이 묶인다고 본 평균이고, 연말 12%는 여섯 번 상환한 뒤다. 기회비용 1%p는 묶인 액면 5%를 선지급 70% 대비로 바꿔 같은 연 14.6%를 곱한 값이다.",
          "- 6.3절의 연 환산은 1 − (1 − 회전당 확률)^6이다. 7.5절 \"회전당 2%(연 11.4%)\"의 548만 원은 한도 4,800만 원에 이 연 확률을 곱한 기대손실이다.",
          "", "## 3. 주요 가정 하나씩 ±50%(기획서 문장과 대조하지 않는다)", "",
          "한 가정만 바꾸고 나머지는 그대로 둔다. 7.5절 끝의 \"네 가정의 ±50%\"는 2절 표 마지막 다섯 줄에서 기획서와 대조한다.", "",
          "| 가정 | 움직이는 값 | −50% | 기준 | +50% |", "|---|---|---|---|---|"]
    for name, key, outs in SENS:
        base = I[key]
        lo_o, hi_o = with_(**{key: base * lo}), with_(**{key: base * hi})
        for what, okey, kind in outs:
            L.append(f"| {name} | {what} | {fmt(get(lo_o, okey), kind)} | {fmt(get(O, okey), kind)} | {fmt(get(hi_o, okey), kind)} |")
    L += ["", "가동률은 ±50% 대신 기획서 6.5절의 100%·75%·50%를 쓴다(2절 표). 선지급 비율은 7.1절 표의 65%·70%·75%를 쓴다."]
    OUT_MD.write_text("\n".join(L) + "\n", encoding="utf-8")
    OUT_JSON.write_text(json.dumps({"source": "sim/unit_economics.py", "plan": "docs/plan.md",
                                    "rows": [{k: x[k] for k in ("section", "what", "text")} for x in res]},
                                   ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print("\n".join(L))
    if miss:
        print(f"\n기획서와 다른 값 {len(miss)}개:", file=sys.stderr)
        for x in miss:
            print(f"  {x['section']}절 {x['what']}: 셈한 글 「{x['text']}」이 그 절에 없다", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
