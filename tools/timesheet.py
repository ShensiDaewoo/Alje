"""사람이 손으로 적은 시간 측정 기록지(CSV)를 건별·작업별로 더한다(A-165).

  python3 tools/timesheet.py 기록지.csv            # 정리 글(마크다운)
  python3 tools/timesheet.py 기록지.csv --json     # 같은 내용을 JSON 으로
  python3 tools/timesheet.py --template            # 빈 기록지 머리글

기록지 칸: person, case_id, task, started_at, ended_at, tool, rows, note
  started_at·ended_at: 2026-12-07 09:05 또는 2026-12-07T09:05:30 (같은 시간대로 적는다)
  tool: none(도구 없이) 또는 tool(도구로). 비우면 none
  rows: 그 건에서 옮기거나 맞춘 줄 수(선택). 있으면 한 줄당 초를 함께 낸다

이 도구는 잰 값을 더할 뿐이다. 값을 짓거나 채우지 않는다. 읽을 수 없는 줄은 빼고 까닭을 적는다.
도구 없이 잰 값과 도구로 잰 값을 나란히 보일 뿐, 줄어든 시간이라고 쓰지 않는다(조건이 같은지는 사람이 본다).
"""
import argparse, csv, datetime as dt, json, statistics, sys

FIELDS = ["person", "case_id", "task", "started_at", "ended_at", "tool", "rows", "note"]
TOOL_LABEL = {"none": "도구 없이", "tool": "도구로"}


def _when(s):
    s = (s or "").strip().replace("T", " ")
    for f in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return dt.datetime.strptime(s, f)
        except ValueError:
            pass
    raise ValueError(f"시각을 읽을 수 없다: {s!r}")


def load(rows):
    """기록지 줄 → (읽은 기록, 뺀 줄[(줄 번호, 까닭)])"""
    kept, dropped = [], []
    for i, r in enumerate(rows, start=2):                      # 2 = 머리글 다음 줄
        try:
            task = (r.get("task") or "").strip()
            case = (r.get("case_id") or "").strip()
            if not task or not case:
                raise ValueError("task 와 case_id 가 있어야 한다")
            a, b = _when(r.get("started_at")), _when(r.get("ended_at"))
            if b <= a:
                raise ValueError("끝난 시각이 시작보다 앞이거나 같다")
            tool = (r.get("tool") or "none").strip().lower() or "none"
            if tool not in TOOL_LABEL:
                raise ValueError(f"tool 은 none 이나 tool 이다: {tool!r}")
            n = (r.get("rows") or "").strip()
            nrows = int(n) if n else None
            if nrows is not None and nrows <= 0:
                raise ValueError("rows 는 1 이상이다")
        except (ValueError, TypeError) as e:
            dropped.append((i, str(e)))
            continue
        kept.append(dict(person=(r.get("person") or "").strip(), case_id=case, task=task, tool=tool,
                         seconds=(b - a).total_seconds(), rows=nrows, note=(r.get("note") or "").strip()))
    return kept, dropped


def summarize(kept):
    """작업 × 도구 여부마다: 건수, 합계·가운데 값(초), 한 줄당 초(rows 가 적힌 건만)"""
    out = []
    for task in sorted({k["task"] for k in kept}):
        for tool in ("none", "tool"):
            ks = [k for k in kept if k["task"] == task and k["tool"] == tool]
            if not ks:
                continue
            cases = {}
            for k in ks:                                       # 같은 건을 나눠 잰 줄은 더한다
                c = cases.setdefault(k["case_id"], {"seconds": 0.0, "rows": 0, "rows_known": True})
                c["seconds"] += k["seconds"]
                if k["rows"] is None:
                    c["rows_known"] = False
                else:
                    c["rows"] += k["rows"]
            secs = [c["seconds"] for c in cases.values()]
            per_row = [c["seconds"] / c["rows"] for c in cases.values() if c["rows_known"] and c["rows"]]
            out.append(dict(task=task, tool=tool, cases=len(cases), people=len({k["person"] for k in ks if k["person"]}),
                            total_s=round(sum(secs), 1), median_s=round(statistics.median(secs), 1),
                            per_row_s=round(statistics.median(per_row), 1) if per_row else None))
    return out


def render(summary, dropped):
    if not summary:
        lines = ["# 시간 측정 기록", "", "읽은 기록이 없다. 값을 짓지 않는다."]
    else:
        lines = ["# 시간 측정 기록", "", "사람이 잰 값을 더한 것이다. 도구 없이, 도구로 잰 값을 나란히 둘 뿐, 줄인 시간을 뜻하지 않는다.", "",
                 "| 작업 | 방식 | 건 | 사람 | 합계 | 건당 가운데 값 | 한 줄당(가운데 값) |", "|---|---|--:|--:|--:|--:|--:|"]
        for s in summary:
            pr = f"{s['per_row_s']:.1f}초" if s["per_row_s"] is not None else "-"
            lines.append(f"| {s['task']} | {TOOL_LABEL[s['tool']]} | {s['cases']} | {s['people']} | {fmt(s['total_s'])} | {fmt(s['median_s'])} | {pr} |")
    if dropped:
        lines += ["", "## 뺀 줄", ""] + [f"- {i}번째 줄: {why}" for i, why in dropped]
    return "\n".join(lines) + "\n"


def fmt(sec):
    m, s = divmod(int(round(sec)), 60)
    return f"{m}분 {s}초" if m else f"{s}초"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("csv", nargs="?")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--template", action="store_true", help="빈 기록지 머리글을 찍는다")
    a = ap.parse_args(argv)
    if a.template:
        csv.writer(sys.stdout).writerow(FIELDS)
        return 0
    if not a.csv:
        ap.error("기록지 CSV 를 주거나 --template 을 쓴다")
    with open(a.csv, newline="", encoding="utf-8-sig") as f:
        kept, dropped = load(list(csv.DictReader(f)))
    summary = summarize(kept)
    if a.json:
        print(json.dumps({"summary": summary, "dropped": dropped, "records": len(kept)}, ensure_ascii=False, indent=2))
    else:
        sys.stdout.write(render(summary, dropped))
    return 0


if __name__ == "__main__":
    sys.exit(main())
