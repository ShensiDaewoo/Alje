"""저장소 스크립트의 시험: scripts/check_docs.mjs 의 개발망 문장 검사와 scripts/build_devnet.sh.

    python3 -I tools/test_repo_scripts.py

check_docs.mjs
1. 개발망 배포가 없다는 옛 문장(2026-12-08 프로그램만 올린 뒤)이 다시 나타나면 실패한다.
scripts/build_devnet.sh
2. 저장소 안 폴더에는 굽지 않는다(키 파일이 저장소에 생기지 않게).
"""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# check_docs.mjs 가 읽는 것만 임시 폴더에 옮긴다
CHECK_DOCS_PATHS = ["scripts/check_docs.mjs", "programs/hangjeok/src", "programs/hangjeok/tests", "tools", "runs", "docs", "README.md",
                    "web/template.html", "app/README.md", "app/web/src", "app/server/src", "sim/results"]


def copy_for_check_docs(dst):
    for rel in CHECK_DOCS_PATHS:
        src = ROOT / rel
        if not src.exists():
            continue
        (dst / rel).parent.mkdir(parents=True, exist_ok=True)
        if src.is_dir():
            shutil.copytree(src, dst / rel, ignore=shutil.ignore_patterns("__pycache__", "node_modules"))
        else:
            shutil.copy2(src, dst / rel)


class CheckDocsDevnet(unittest.TestCase):
    def test_old_devnet_sentence_fails(self):
        with tempfile.TemporaryDirectory() as d:
            dst = Path(d)
            copy_for_check_docs(dst)
            ok = subprocess.run(["node", str(dst / "scripts" / "check_docs.mjs")], capture_output=True, text=True)
            self.assertEqual(ok.returncode, 0, ok.stdout[-2000:])
            deck = dst / "docs" / "deck.md"
            deck.write_text(deck.read_text(encoding="utf-8") + "\n- 매입자, 지불 의사, 개발망 배포는 아직 없다\n", encoding="utf-8")  # check:skip
            bad = subprocess.run(["node", str(dst / "scripts" / "check_docs.mjs")], capture_output=True, text=True)
            self.assertEqual(bad.returncode, 1)
            self.assertIn("개발망 배포가 없다는 옛 문장", bad.stdout)


class BuildDevnet(unittest.TestCase):
    def test_refuses_out_dir_inside_repo(self):
        r = subprocess.run(["bash", str(ROOT / "scripts" / "build_devnet.sh"), str(ROOT / "target" / "devnet-x")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 2, r.stdout + r.stderr)
        self.assertIn("저장소 안 폴더에는 굽지 않는다", r.stderr)
        self.assertFalse((ROOT / "target" / "devnet-x" / "hangjeok.so").exists())


if __name__ == "__main__":
    unittest.main()
