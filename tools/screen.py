"""제재 명단 대조.

OpenSanctions 해사 데이터(maritime.csv, IMO 열 포함)를 읽어 선박이 명단에 있는지 보고,
검증자가 체인에 올릴 값(명단 여부, 명단 파일의 SHA-256, 기준 시각)을 출력한다.
명단 파일의 해시를 함께 올리므로 "어느 날짜의 어느 명단으로 심사했는가"를 나중에 대조할 수 있다.

데이터: https://www.opensanctions.org/datasets/maritime/ (비상업 이용 무료, 상업 이용은 라이선스 필요)

사용:  python3 tools/screen.py <maritime.csv> <IMO> [<IMO> ...]
"""
import csv
import hashlib
import json
import re
import sys
import time
from pathlib import Path


def load(path: Path):
    raw = path.read_bytes()
    listed = {}
    for row in csv.DictReader(raw.decode("utf-8-sig").splitlines()):
        imo = re.sub(r"[^0-9]", "", row.get("imo") or "")
        if len(imo) == 7:
            listed.setdefault(int(imo), []).append(
                {k: row.get(k, "") for k in ("caption", "risk", "countries", "flag", "datasets") if k in row}
            )
    return hashlib.sha256(raw).hexdigest(), listed


def screen(path: Path, imos):
    list_hash, listed = load(path)
    as_of = int(path.stat().st_mtime)
    return [
        {"imo": i, "listed": i in listed, "matches": listed.get(i, []), "list_hash": list_hash, "as_of": as_of}
        for i in imos
    ]


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    out = screen(Path(sys.argv[1]), [int(re.sub(r"[^0-9]", "", a)) for a in sys.argv[2:]])
    json.dump({"screened_at": int(time.time()), "results": out}, sys.stdout, ensure_ascii=False, indent=2)
    print()
