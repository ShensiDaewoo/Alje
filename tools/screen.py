"""제재 명단 대조.

OpenSanctions 해사 데이터(maritime.csv, IMO 열 포함)를 읽어 선박이 명단에 있는지 보고,
검증자가 체인에 올릴 값(명단 여부, 명단 파일의 SHA-256, 기준 시각)을 출력한다.
명단 파일의 해시를 함께 올리므로 "어느 날짜의 어느 명단으로 심사했는가"를 나중에 대조할 수 있다.

데이터: https://www.opensanctions.org/datasets/maritime/ (비상업 이용 무료, 상업 이용은 라이선스 필요)

사용:  python3 tools/screen.py <maritime.csv> <IMO> [<IMO> ...]
       python3 tools/screen.py <maritime.csv> --summary
"""
import csv
import hashlib
import json
import re
import sys
import time
from pathlib import Path


def load(path: Path):
    """IMO별로 묶는다. 이 데이터에는 제재 말고도 항만국통제 억류, 그림자 선단 표시가 함께 들어 있다."""
    raw = path.read_bytes()
    vessels = {}
    for row in csv.DictReader(raw.decode("utf-8-sig").splitlines()):
        if (row.get("type") or "VESSEL") != "VESSEL":
            continue
        imo = re.sub(r"[^0-9]", "", row.get("imo") or "")
        if len(imo) != 7:
            continue
        v = vessels.setdefault(int(imo), {"names": set(), "risks": set(), "datasets": set(), "flags": set()})
        v["names"].add(row.get("caption") or "")
        v["risks"].update(x for x in (row.get("risk") or "").split(";") if x)
        v["datasets"].update(x for x in (row.get("datasets") or "").split(";") if x)
        v["flags"].update(x for x in (row.get("flag") or "").split(";") if x)
    return hashlib.sha256(raw).hexdigest(), vessels


def screen(path: Path, imos):
    """listed는 제재 명단 등재만 뜻한다(등록 거절 사유). 억류·그림자 선단 표시는 참고 정보로 따로 낸다."""
    list_hash, vessels = load(path)
    as_of = int(path.stat().st_mtime)
    out = []
    for i in imos:
        v = vessels.get(i)
        risks = sorted(v["risks"]) if v else []
        out.append({
            "imo": i,
            "listed": any(r.startswith("sanction") for r in risks),
            "detained": "mare.detained" in risks,
            "shadow_fleet": "mare.shadow" in risks,
            "risks": risks,
            "sources": sorted(v["datasets"]) if v else [],
            "names": sorted(n for n in v["names"] if n)[:3] if v else [],
            "list_hash": list_hash,
            "as_of": as_of,
        })
    return out


def summary(path: Path):
    list_hash, vessels = load(path)
    return {
        "list_hash": list_hash,
        "vessels_with_imo": len(vessels),
        "sanctioned": sum(any(r.startswith("sanction") for r in v["risks"]) for v in vessels.values()),
        "detained": sum("mare.detained" in v["risks"] for v in vessels.values()),
        "shadow_fleet": sum("mare.shadow" in v["risks"] for v in vessels.values()),
    }


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    if sys.argv[2] == "--summary":
        json.dump(summary(Path(sys.argv[1])), sys.stdout, ensure_ascii=False, indent=2)
        print()
        sys.exit(0)
    out = screen(Path(sys.argv[1]), [int(re.sub(r"[^0-9]", "", a)) for a in sys.argv[2:]])
    json.dump({"screened_at": int(time.time()), "results": out}, sys.stdout, ensure_ascii=False, indent=2)
    print()
