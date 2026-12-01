"""Fetch Busan (PORT-MIS 청코드 020) foreign-going arrivals (외항입항, ibobprtSe=1)
from the public, no-login PORT-MIS page "선박입출항현황" (UI-PM-SP-104-02).

Endpoint: POST https://new.portmis.go.kr/portmis/sp/vssl/vsch/selectSpVsslAllPagingList.do
Body:     {"dmaParam": {...}}  (JSON)

Usage: python3 -I fetch_portmis.py OUTDIR START(YYYYMMDD) END(YYYYMMDD) [week]
Writes one JSON file per calendar month (OUTDIR/busan_arr_YYYYMM.json) or, with "week",
per 7-day chunk (OUTDIR/busan_arr_YYYYMMDD.json). Calls are de-duplicated in analyze.py.
Requires curl (uses the proxy configured in the environment).
"""
import datetime as dt
import json
import os
import subprocess
import sys
import time

URL = "https://new.portmis.go.kr/portmis/sp/vssl/vsch/selectSpVsslAllPagingList.do"
INIT = "https://new.portmis.go.kr/portmis/websquare/websquare.jsp?w2xPath=/portmis/w2/main/index.xml"


def curl(args):
    return subprocess.run(["curl", "-s", "--max-time", "180"] + args,
                          capture_output=True, check=False).stdout


def week_ranges(start, end):
    cur = start
    while cur <= end:
        yield cur, min(end, cur + dt.timedelta(days=6))
        cur = cur + dt.timedelta(days=7)


def month_ranges(start, end):
    cur = start
    while cur <= end:
        nxt = (cur.replace(day=1) + dt.timedelta(days=32)).replace(day=1)
        yield cur, min(end, nxt - dt.timedelta(days=1))
        cur = nxt


def main():
    out, s, e = sys.argv[1], sys.argv[2], sys.argv[3]
    os.makedirs(out, exist_ok=True)
    jar = os.path.join(out, "cookies.txt")
    curl(["-c", jar, "-b", jar, "-o", os.devnull, INIT])
    start = dt.datetime.strptime(s, "%Y%m%d").date()
    end = dt.datetime.strptime(e, "%Y%m%d").date()
    weekly = len(sys.argv) > 4 and sys.argv[4] == "week"
    for a, b in (week_ranges if weekly else month_ranges)(start, end):
        fn = os.path.join(out, f"busan_arr_{a:%Y%m%d}.json" if weekly else f"busan_arr_{a:%Y%m}.json")
        if os.path.exists(fn):
            continue
        rows, page = [], 1
        while True:
            body = {"dmaParam": {"prtAgCd": "020", "ibobprtSe": "1",
                                 "srchBeginEtryndDt": f"{a:%Y%m%d}",
                                 "srchEndEtryndDt": f"{b:%Y%m%d}",
                                 "reqstSe": "all", "loginAt": "N",
                                 "currentPageNo": str(page), "recordCount": "5000"}}
            lst = None
            for attempt in range(10):
                raw = curl(["-c", jar, "-b", jar, "-X", "POST",
                            "-H", "Content-Type: application/json; charset=UTF-8",
                            "--data-binary", json.dumps(body), URL])
                try:
                    lst = json.loads(raw)["dltInOutList"]
                    break
                except Exception:
                    print("retry", a, page, attempt, raw[:120], file=sys.stderr, flush=True)
                    time.sleep(10 + 10 * attempt)
                    curl(["-c", jar, "-b", jar, "-o", os.devnull, INIT])
            if lst is None:
                print("ERROR giving up", a, page, file=sys.stderr)
                sys.exit(1)
            rows.extend(lst)
            total = lst[0]["totalCount"] if lst else 0
            print(a, b, "page", page, "got", len(lst), "total", total, flush=True)
            if len(rows) >= total or not lst:
                break
            page += 1
            time.sleep(2)
        with open(fn, "w", encoding="utf-8") as f:
            json.dump({"source": URL, "params": body["dmaParam"],
                       "retrieved_utc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                       "rows": rows}, f, ensure_ascii=False)
        time.sleep(3)


if __name__ == "__main__":
    main()
