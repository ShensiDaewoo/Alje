#!/usr/bin/env bash
# 개발망(devnet)에 올린 항적 프로그램과 같은 방식으로 .so 를 굽는다(저장소 밖 폴더에). 배포는 하지 않는다.
#
#   scripts/build_devnet.sh                 → ${TMPDIR:-/tmp}/hangjeok-devnet-build/hangjeok.so
#   scripts/build_devnet.sh <out-dir>       → <out-dir>/hangjeok.so (저장소 안 폴더는 거절한다)
#
# 왜 v3 인가: 개발망에는 SIMD-0500이 켜져 있어 SBPF v0·v1·v2 프로그램의 배포가 막혀 있다. 그래서 개발망 배포본은
#   `cargo build-sbf --arch v3` 로 굽는다. 2026-12-09 배포본은 CARGO_PROFILE_RELEASE_OPT_LEVEL=s 를 더해 구웠다(869,296바이트,
#   runs/devnet-deploy-2026-12-09.txt). 2026-12-08 배포본은 master 5fdba16, 755,448바이트였다. 저장소의 바이트코드 시험 기록
#   (runs/bytecode-tests-2026-12-03.txt)은 --arch 없이 구운 v0 빌드로 돌렸다. 이 스크립트로 구운 v3 .so 로 돌린 기록은
#   runs/bytecode-tests-v3-2026-12-08.txt 다. 앱의 로컬 검증기도 v3 로 굽는다.
# 지키는 것: 키 파일을 만들거나 옮기지 않는다. cargo build-sbf 가 출력 폴더에 프로그램 키(hangjeok-keypair.json)를 새로
#   만들 수 있는데, 저장소 밖 폴더라 커밋되지 않는다. 개발망 프로그램 주소의 키는 이 스크립트가 다루지 않는다.
#   배포·거래 전송은 하지 않는다(개발망에 거래를 보낼지는 따로 정한다).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
OUT="${1:-${TMPDIR:-/tmp}/hangjeok-devnet-build}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
case "$OUT/" in
  "$ROOT"/*) echo "저장소 안 폴더에는 굽지 않는다: $OUT" >&2; exit 2 ;;
esac

# Solana 도구 찾기(앱 서버와 같은 순서)
for d in "${SOLANA_BIN:-}" /root/solana-dl/solana-release/bin "$HOME/.local/share/solana/install/active_release/bin"; do
  if ! command -v cargo-build-sbf >/dev/null 2>&1 && [ -n "$d" ] && [ -x "$d/cargo-build-sbf" ]; then export PATH="$d:$PATH"; fi
done
command -v cargo-build-sbf >/dev/null 2>&1 || { echo "cargo-build-sbf 를 찾지 못했다(Solana CLI)" >&2; exit 1; }

COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo '?')"
DIRTY="$(git status --porcelain -- programs/ 2>/dev/null | wc -l | tr -d ' ')"
echo "소스: 커밋 $COMMIT 위의 programs/ (커밋 안 된 변경 ${DIRTY}개)"
echo "도구: $(solana --version 2>/dev/null || echo 'solana 없음') / $(cargo-build-sbf --version 2>/dev/null | head -1)"
echo "굽기: cargo build-sbf --arch v3 --manifest-path programs/hangjeok/Cargo.toml --sbf-out-dir $OUT"
rm -f "$OUT/hangjeok.so"
cargo build-sbf --arch v3 --manifest-path programs/hangjeok/Cargo.toml --sbf-out-dir "$OUT"
SIZE="$(stat -c %s "$OUT/hangjeok.so")"
SHA="$(sha256sum "$OUT/hangjeok.so" | cut -d' ' -f1)"
echo "결과: $OUT/hangjeok.so ${SIZE}바이트, sha256 $SHA"
echo "개발망 배포본(2026-12-09, CARGO_PROFILE_RELEASE_OPT_LEVEL=s)의 프로그램 데이터 길이는 869296바이트, sha256 600142f4393e8d3c36e5039b3cb95f862c06acf9dcfe5df19a1732f8f8338468 이다. 크기가 같아도 같은 파일이라는 뜻은 아니다(개발망 바이트와 대조하려면 solana program dump 로 받아 sha256 을 견준다)."
echo "이 .so 로 바이트코드 시험: HANGJEOK_SBF=1 SBF_OUT_DIR=$OUT cargo test -p hangjeok --tests"
