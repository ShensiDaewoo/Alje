"""tools/screen.py 의 screen·summary 를 그대로 부르고 결과를 JSON 으로 낸다(앱 서버가 부른다).

  python3 -I -B app/server/py/screen_json.py < 입력.json > 결과.json

입력: {"list": "명단 CSV 경로(maritime.csv 모양)", "imos": [9321483, ...]}
출력: {"summary": {...}, "results": [...], "screened_at": unix 초}
"""
import json, os, sys, time
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "tools"))
import screen as S  # noqa: E402


def main():
    inp = json.load(sys.stdin)
    path = Path(inp["list"])
    if not path.is_file():
        raise ValueError(f"명단 파일이 없다: {path}")
    imos = [int(i) for i in inp.get("imos", [])]
    json.dump(dict(summary=S.summary(path), results=S.screen(path, imos) if imos else [], screened_at=int(time.time())), sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    try:
        main()
    except ValueError as e:
        json.dump(dict(error=str(e)), sys.stdout, ensure_ascii=False)
        sys.exit(2)
