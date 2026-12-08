# 사용: python3 tools/portcall_match.py --chain 체인기항.json --public 가져온줄.json [--window-hours 6] [--out 결과.json]
"""자리 0(운영자)의 공개 입항 기록 대조 스크립트(G-032). 후보만 찾는다. 서명은 하지 않는다.

  python3 tools/portcall_match.py --chain /tmp/chain.json --public /tmp/calls.json --window-hours 6

입력
  --chain   체인 기항. 앱 GET /api/public-calls/chain 의 모양: [{key, label, name, callsign, calls: [{arrival(unix 초), confirmed}]}]
            (GET /api/vessels 의 배 목록도 받는다. 호출부호는 callsign, callSign, 공개 기록의 callSign 순서로 찾는다)
  --public  tools/portmis_import.py 결과({rows: [...]}) 또는 줄 목록. 줄마다 callsign, name, arr(한국 시각) 또는 arr_unix, origin
규칙
  후보 = 같은 호출부호이고 입항 시각 차가 창(--window-hours, 기본 6시간) 안인 공개 줄.
  결과 = match(후보 1건) · none(0건) · many(2건 이상). 이유: 공개 기록 없음(그 호출부호의 기록이 없다), 시각 창 밖(가장 가까운 기록의 차),
         선명 불일치(후보의 선명이 체인 쪽 배 이름과 다르다. 후보로 두되 사람이 본다).
  같은 배의 다른 기항과 입항 시각이 꼭 같은 줄은 그 기항의 줄이므로 이 기항의 후보에서 뺀다(창 안의 것은 이유에 적는다).
  실제 줄은 합성 기항(앱의 배는 모두 합성)의 후보로 두지 않는다(RealVesselSynthetic). --chain-origin 실제 이면 반대로 합성 줄을 뺀다.
이 스크립트는 후보와 이유만 낸다. "공개 기록과 맞습니다, 서명" 단추는 운영자가 누른다.
"""
import argparse, json, re, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from portmis_import import parse_time, kst  # noqa: E402

NOTE = "대조 스크립트가 후보를 찾았습니다. 서명은 운영자가 합니다."


def norm(s):
    return re.sub(r"[\s.,(), \-]", "", s or "").casefold()


def cs_of(v):
    c = v.get("callsign") or v.get("callSign")
    if not c:
        for call in v.get("calls") or []:
            c = ((call or {}).get("publicRecord") or {}).get("callSign")
            if c:
                break
    return (c or "").strip().upper()


def rows_of(public):
    rows = public.get("rows", []) if isinstance(public, dict) else public
    out = []
    for r in rows:
        t = r.get("arr_unix")
        if t is None:
            t = parse_time(r.get("arr"))
        out.append(dict(r, arr_unix=int(t), callsign=(r.get("callsign") or "").strip().upper()))
    return out


def match(chain, public, window_hours=6.0, chain_origin="합성", pending_only=False):
    vessels = chain.get("vessels", []) if isinstance(chain, dict) else chain
    rows = rows_of(public)
    win = window_hours * 3600
    other = "실제" if chain_origin == "합성" else "합성"
    results = []
    for v in vessels:
        cs, name = cs_of(v), v.get("name") or v.get("label") or ""
        arrivals = {int(c["arrival"]) for c in v.get("calls") or []}
        for call in v.get("calls") or []:
            if pending_only and call.get("confirmed"):
                continue
            arr = int(call["arrival"])
            same = [r for r in rows if cs and r["callsign"] == cs]
            excluded = [r for r in same if r.get("origin") == other]
            same = [r for r in same if r.get("origin") != other]
            taken = [r for r in same if r["arr_unix"] != arr and r["arr_unix"] in arrivals and abs(r["arr_unix"] - arr) <= win]
            same = [r for r in same if not (r["arr_unix"] != arr and r["arr_unix"] in arrivals)]
            near = [r for r in same if abs(r["arr_unix"] - arr) <= win]
            reasons = []
            if excluded:
                reasons.append(f"{other} 기록 {len(excluded)}건은 {chain_origin} 기항과 맞추지 않음(RealVesselSynthetic)")
            if taken:
                reasons.append(f"같은 배의 다른 기항 기록 {len(taken)}건은 뺌")
            if not same:
                reasons.append("공개 기록 없음")
            elif not near:
                d = min(abs(r["arr_unix"] - arr) for r in same) / 3600
                reasons.append(f"시각 창 밖(가장 가까운 기록 {d:.1f}시간 차, 창 {window_hours:g}시간)")
            cands = []
            for r in sorted(near, key=lambda r: abs(r["arr_unix"] - arr)):
                notes = []
                if norm(r.get("name")) != norm(name):
                    notes.append(f"선명 불일치(공개 기록 {r.get('name') or '-'}, 체인 쪽 {name or '-'})")
                cands.append(dict(arr=kst(r["arr_unix"]), arr_unix=r["arr_unix"], dep=r.get("dep") or "", name=r.get("name", ""),
                                  callsign=r["callsign"], berth=r.get("berth", ""), entry_no=r.get("entry_no", ""), origin=r.get("origin", ""),
                                  source=r.get("source", ""), diff_hours=round((r["arr_unix"] - arr) / 3600, 2), notes=notes))
            if any(c["notes"] for c in cands):
                reasons.append("선명 불일치")
            if len(cands) > 1:
                reasons.append(f"후보 {len(cands)}건: 사람이 고릅니다")
            result = "match" if len(cands) == 1 else "none" if not cands else "many"
            results.append(dict(vessel=v.get("key", ""), label=v.get("label", ""), name=name, callsign=cs, arrival=arr,
                                confirmed=bool(call.get("confirmed")), result=result, candidates=cands, reasons=reasons))
    summary = {k: sum(1 for r in results if r["result"] == k) for k in ("match", "none", "many")}
    return dict(window_hours=window_hours, results=results, summary=summary, note=NOTE)


def render(res):
    L = [f"# 공개 입항 기록 대조 후보(창 {res['window_hours']:g}시간)", "", NOTE, ""]
    for r in res["results"]:
        L.append(f"- {r['name'] or r['label']} ({r['callsign'] or '호출부호 없음'}) 입항 {kst(r['arrival'])}: {r['result']}"
                 + (f", {' / '.join(r['reasons'])}" if r["reasons"] else ""))
        for c in r["candidates"]:
            L.append(f"  - 후보 {c['arr']}, {c['name']}, {c['berth'] or '-'}, {c['diff_hours']:+.1f}시간" + (f", {' / '.join(c['notes'])}" if c["notes"] else ""))
    s = res["summary"]
    L += ["", f"요약: match {s['match']}, none {s['none']}, many {s['many']}. 서명은 하지 않았다."]
    return "\n".join(L)


def main(argv=None):
    ap = argparse.ArgumentParser(description="체인 기항과 공개 입항 기록의 후보 찾기(서명하지 않음)")
    ap.add_argument("--chain", required=True); ap.add_argument("--public", required=True)
    ap.add_argument("--window-hours", type=float, default=6.0)
    ap.add_argument("--chain-origin", choices=("합성", "실제"), default="합성")
    ap.add_argument("--pending-only", action="store_true", help="확정되지 않은 기항만")
    ap.add_argument("--out", help="결과 JSON 파일")
    a = ap.parse_args(argv)
    try:
        chain = json.loads(Path(a.chain).read_text(encoding="utf-8"))
        public = json.loads(Path(a.public).read_text(encoding="utf-8"))
        res = match(chain, public, a.window_hours, a.chain_origin, a.pending_only)
    except (ValueError, OSError, KeyError) as e:
        sys.exit(f"입력 오류: {e}")
    print(render(res))
    if a.out:
        Path(a.out).write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
