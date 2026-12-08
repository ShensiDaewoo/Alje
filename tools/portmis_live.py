# 사용: PORTMIS_SERVICE_KEY=... python3 -I tools/portmis_live.py [--since YYYY-MM-DD] [--out 결과.json]
#       python3 -I tools/portmis_live.py --fixture tools/samples/portmis_live_response_synth.json     (응답 모양 시험, 합성 견본)
"""PORT-MIS 입출항 실시간 조회(공공데이터포털 해양수산부 OpenAPI)를 앱이 받는 공개 입항 줄로 바꾼다(G-030 실시간 연결).

키는 환경 변수 PORTMIS_SERVICE_KEY 로만 받는다(명령줄·파일·저장소에 두지 않는다). 키가 없거나 부르기가 실패하면
앱 서버는 파일 갱신(tools/portmis_import.py, 내려받은 CSV)으로 돌아간다. 이 도구는 체인에 아무것도 보내지 않는다.

확인한 것과 확인하지 못한 것(docs/portmis-live.md):
  - 필드 이름(vsslInnb, clsgn, vsslNm, vsslNltyCd, etryptDt, tkoffDt, laidupFcltyNm, satmntEntrpsNm)과 부산 청코드 020은
    PORT-MIS 공개 화면(선박입출항현황)의 JSON 응답에서 확인했다(data/portmis/README.txt, 2026-12-01 받음).
  - 공공데이터포털 OpenAPI 의 요청 주소(작업 이름), 요청 변수 이름, 응답 필드 이름이 위와 같은지는 확인하지 못했다 [미].
    실제 응답을 한 번도 받아 보지 못했다(키가 없고, 이 작업 환경에서는 apis.data.go.kr 에 닿지 않는다).
    그래서 응답 필드 이름은 FIELD_MAP 한 곳에만 두었다. 실제 응답이 다르면 여기만 고친다.
  - 시험용 응답 파일(tools/samples/portmis_live_response_synth.json)은 응답 모양을 가정해 만든 합성 견본이다. 실제 응답이 아니다.
규칙: 부산(청코드 020)만 묻는다. 줄은 모두 origin "실제"다. 앱은 실제 줄에 체류 시간만 보이고 합성 채권·연체·경보를 붙이지 않는다.
      출항 시각이 지금보다 뒤면(정박 중인 배의 출항 예정 신고) 출항을 비워 둔다(체류 시간을 셈하지 않는다).
"""
import argparse, datetime as dt, json, os, sys, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from portmis_import import KST, convert, kst  # noqa: E402

# ── 바꿀 수 있는 곳은 여기뿐이다(실제 응답을 처음 받으면 맞춰 본다) ──
API_URL = os.environ.get("PORTMIS_API_URL", "https://apis.data.go.kr/1192000/VsslEtrynd5/Info5")   # [미] 작업 이름은 포털의 요청주소로 바꾼다
BUSAN = "020"                     # PORT-MIS 청코드: 부산(북항·감천·신항·남외항). 공개 화면에서 확인
PAGE_ROWS = 50                    # 포털 안내의 한 쪽 최대 줄 수
MAX_PAGES = 40
REQUEST = {                       # 앱 쪽 이름 → 요청 변수 이름 [미: 포털 안내 요약에서 본 이름]
    "key": "serviceKey", "page": "pageNo", "rows": "numOfRows", "port": "prtAgCd", "since": "sde", "format": "_type",
}
FIELD_MAP = {                     # CSV 칸(tools/portmis_import.py) → 응답 필드 후보(앞에서부터 처음 있는 것)
    "vessel": ["vsslInnb"], "callsign": ["clsgn"], "name": ["vsslNm"], "flag": ["vsslNltyCd"],
    "arr": ["etryptDt"], "dep": ["tkoffDt"], "berth": ["laidupFcltyNm"], "agent": ["satmntEntrpsNm"],
    "port": ["prtAgCd"],
}
SOURCE_LABEL = "PORT-MIS 실시간(공공데이터포털)"


class LiveError(Exception):
    """부르기 실패(키 없음·연결 실패·결과 코드 오류·필드 이름 불일치). 서버는 파일 갱신으로 돌아간다"""


def pick(item, names):
    for n in names:
        v = item.get(n)
        if v not in (None, ""):
            return str(v).strip()
    return ""


def norm_time(s):
    """'YYYYMMDDhhmm'·'YYYYMMDDhhmmss'·'YYYY-MM-DD HH:MM(:SS)' → 'YYYY-MM-DD HH:MM'(한국 시각). 읽을 수 없으면 원래 값"""
    t = (s or "").strip()
    digits = "".join(ch for ch in t if ch.isdigit())
    if t.isdigit() and len(t) >= 12:
        return f"{digits[0:4]}-{digits[4:6]}-{digits[6:8]} {digits[8:10]}:{digits[10:12]}"
    if len(t) >= 16 and t[4] == "-":
        return t[:16]
    return t


def parse_body(raw):
    """JSON 또는 XML 응답 → (항목 목록, 전체 건수). 결과 코드가 정상이 아니면 LiveError"""
    text = raw.decode("utf-8", "replace") if isinstance(raw, (bytes, bytearray)) else raw
    s = text.lstrip()
    if s.startswith("{"):
        j = json.loads(s)
        resp = j.get("response", j)
        head = resp.get("header", {}) or {}
        body = resp.get("body", {}) or {}
        code = str(head.get("resultCode", "00"))
        if code not in ("00", "0", "INFO-000"):
            raise LiveError(f"결과 코드 {code}: {head.get('resultMsg', '')}")
        items = (body.get("items") or {})
        items = items.get("item", []) if isinstance(items, dict) else items
        if isinstance(items, dict):
            items = [items]
        return list(items or []), int(body.get("totalCount") or len(items or []))
    if s.startswith("<"):
        root = ET.fromstring(s)
        code = (root.findtext(".//resultCode") or root.findtext(".//returnReasonCode") or "00").strip()
        if code not in ("00", "0", "INFO-000"):
            raise LiveError(f"결과 코드 {code}: {(root.findtext('.//resultMsg') or root.findtext('.//returnAuthMsg') or '').strip()}")
        items = [{c.tag: (c.text or "") for c in it} for it in root.iter("item")]
        return items, int((root.findtext(".//totalCount") or len(items)))
    raise LiveError("응답이 JSON도 XML도 아니다: " + s[:80])


def to_rows(items, now=None):
    """응답 항목 → portmis_import.convert 가 받는 CSV 줄(origin 실제). 돌려주는 값: (줄, 읽지 못한 항목 수, 받은 키 이름)"""
    now = now if now is not None else dt.datetime.now(KST)
    rows, bad, keys = [], 0, set()
    for it in items:
        keys.update(it.keys())
        r = {k: pick(it, v) for k, v in FIELD_MAP.items()}
        if r["port"] and r["port"] != BUSAN:
            continue  # 부산만
        if not (r["vessel"] and r["callsign"] and r["arr"]):
            bad += 1
            continue
        r["arr"], r["dep"] = norm_time(r["arr"]), norm_time(r["dep"])
        if r["dep"]:
            try:
                if dt.datetime.strptime(r["dep"], "%Y-%m-%d %H:%M").replace(tzinfo=KST) > now:
                    r["dep"] = ""  # 아직 정박 중: 출항 예정 신고 시각은 체류 시간에 쓰지 않는다
            except ValueError:
                pass
        r.pop("port")
        r["origin"] = "실제"
        rows.append(r)
    return rows, bad, sorted(keys)


def request_url(key, since, page):
    q = {REQUEST["key"]: key, REQUEST["page"]: page, REQUEST["rows"]: PAGE_ROWS, REQUEST["port"]: BUSAN,
         REQUEST["since"]: since.replace("-", ""), REQUEST["format"]: "json"}
    # 포털이 내준 키는 이미 URL 인코딩된 값일 때가 있다. 두 번 인코딩하지 않는다
    enc = urllib.parse.urlencode({k: v for k, v in q.items() if k != REQUEST["key"]})
    k = key if "%" in key else urllib.parse.quote(key, safe="")
    return f"{API_URL}?{REQUEST['key']}={k}&{enc}"


def fetch(key, since, opener=urllib.request.urlopen, timeout=20):
    if not key:
        raise LiveError("PORTMIS_SERVICE_KEY 가 없다")
    items, page, total = [], 1, None
    while page <= MAX_PAGES:
        try:
            with opener(request_url(key, since, page), timeout=timeout) as r:
                got, total = parse_body(r.read())
        except LiveError:
            raise
        except Exception as e:  # 연결 실패·시간 초과·HTTP 오류. 키가 든 주소는 오류 글에 넣지 않는다
            raise LiveError(f"부르기 실패({type(e).__name__}: {str(e).replace(key, '***')[:160]})") from None
        items += got
        if not got or len(items) >= (total or 0):
            break
        page += 1
    return items


def run(since, fixture=None, key=None, now=None):
    """한 번 묻고 결과를 돌려준다: dict(mode, rows(convert 결과의 줄), rejected, unread, keys, fetched_at, source)"""
    if fixture:
        items, _ = parse_body(Path(fixture).read_bytes())
    else:
        items = fetch(key if key is not None else os.environ.get("PORTMIS_SERVICE_KEY", ""), since)
    rows, bad, keys = to_rows(items, now)
    if items and not rows and bad:
        raise LiveError(f"응답 {len(items)}건을 하나도 읽지 못했다. 필드 이름(FIELD_MAP)을 확인한다. 받은 키: {', '.join(keys)[:300]}")
    conv = convert(rows, "실제", since)
    return dict(mode="실시간", source=SOURCE_LABEL, fixture=bool(fixture), rows=conv["rows"], rejected=conv["rejected"],
                unread=bad, keys=keys, fetched_at=int(dt.datetime.now(KST).timestamp()), port="부산(020)")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--since", default=(dt.datetime.now(KST) - dt.timedelta(days=2)).strftime("%Y-%m-%d"), help="이 날부터 입항한 줄(한국 날짜)")
    ap.add_argument("--fixture", help="응답 대신 읽을 파일(시험용 합성 견본)")
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    try:
        res = run(a.since, a.fixture)
    except LiveError as e:
        res = dict(mode="파일 갱신", error=str(e))
    text = json.dumps(res, ensure_ascii=False, indent=1)
    if a.out:
        Path(a.out).write_text(text + "\n", encoding="utf-8")
    else:
        print(text)
    return 0 if "error" not in res else 3


if __name__ == "__main__":
    sys.exit(main())
