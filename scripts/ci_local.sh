#!/usr/bin/env bash
# CI(.github/workflows/test.yml)의 네 묶음과 바이트코드 시험(CI 설정에는 없다)을 이 기계에서 돈다. 원격 저장소가 없어 CI가 한 번도
# 돌지 않았으므로, 이 스크립트의 기록이 "로컬에서 돌았다"는 근거다(CI가 돌았다는 뜻은 아니다).
#   사용: scripts/ci_local.sh [program|bytecode|checks|app|app-chain ...]   (인자가 없으면 다섯 다)
#   포트: HJ_PORT_BASE(기본 41000). 검증기·서버는 시험 도구가 띄우고 끈다.
#   기록: runs/ci-local-<날짜>.txt 에 단계마다 통과/실패와 걸린 초를 남긴다. 실패해도 다음 단계로 간다.
#   app-chain은 solana CLI·cargo-build-sbf·Playwright(NODE_PATH)가 있어야 한다. 없으면 "건너뜀"으로 적는다.
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
export HJ_PORT_BASE="${HJ_PORT_BASE:-41000}"
mkdir -p runs
LOG="runs/ci-local-$(date +%Y-%m-%d).txt"
JOBS=("$@")
[ ${#JOBS[@]} -eq 0 ] && JOBS=(program bytecode checks app app-chain)
FAIL=0

{
  echo "# ci_local $(date '+%Y-%m-%d %H:%M:%S %z')  HJ_PORT_BASE=$HJ_PORT_BASE  묶음: ${JOBS[*]}"
  echo "# git $(git rev-parse --short HEAD 2>/dev/null || echo '?')$(git diff --quiet 2>/dev/null || echo ' (고친 파일 있음)')"
} >> "$LOG"

step() {  # step <이름> <명령...>
  local name="$1"; shift
  local t0=$SECONDS out
  out=$(mktemp)
  if (cd "$ROOT" && "$@") > "$out" 2>&1; then
    echo "통과  $(( SECONDS - t0 ))초  $name" | tee -a "$LOG"
  else
    echo "실패  $(( SECONDS - t0 ))초  $name" | tee -a "$LOG"
    tail -n 20 "$out" | cut -c1-300 | sed "s/^/      /" | tee -a "$LOG"
    FAIL=1
  fi
  rm -f "$out"
}
skip() { echo "건너뜀       $1" | tee -a "$LOG"; }
have() { command -v "$1" > /dev/null 2>&1; }
# 앱 서버(config.ts findSolanaBin)와 같은 곳에서 Solana CLI를 찾는다
for d in "${SOLANA_BIN:-}" /root/solana-dl/solana-release/bin "$HOME/.local/share/solana/install/active_release/bin"; do
  if [ -n "$d" ] && [ -x "$d/solana-test-validator" ]; then export PATH="$d:$PATH"; break; fi
done

sims() {
  python3 sim/threshold.py > /dev/null && python3 sim/recovery.py > /dev/null \
    && python3 sim/structure_v5.py > /dev/null && python3 sim/pilot_v6.py > /dev/null \
    && python3 sim/stop_triggers.py > /dev/null && git diff --exit-code sim/results/
}
econ() { python3 sim/unit_economics.py > /dev/null && git diff --exit-code sim/results/unit_economics.md sim/results/unit_economics.json; }
replay() { node scripts/build_web.mjs && git diff --exit-code web/index.html; }
sbf() { mkdir -p app/.data/sbf && cargo build-sbf --arch v3 --manifest-path programs/hangjeok/Cargo.toml --sbf-out-dir app/.data/sbf; }
mock() { (cd app && npm -w web run build:mock && npm -w web run smoke); }

for job in "${JOBS[@]}"; do
  case "$job" in
    program)
      step "프로그램 시험(네이티브)" cargo test -p hangjeok
      step "공용 등록부 시험" cargo test -p registry ;;
    bytecode)  # README의 바이트코드 명령과 같다. 통합 시험이 실제 .so를 부른다
      if ! have cargo-build-sbf; then skip "bytecode(cargo-build-sbf 없음)"; continue; fi
      step "프로그램 굽기(바이트코드 시험용, target/deploy)" cargo build-sbf --manifest-path programs/hangjeok/Cargo.toml --sbf-out-dir target/deploy
      step "바이트코드 시험" env HANGJEOK_SBF=1 "SBF_OUT_DIR=$ROOT/target/deploy" cargo test -p hangjeok --tests ;;
    checks)
      step "도구 시험" python3 -m unittest tools/test_tools.py tools/test_bundles.py
      step "공개 원천 도구 시험" python3 -m unittest tools/test_sources.py
      step "저장소 스크립트 시험(CI 설정에는 아직 없다)" python3 -I tools/test_repo_scripts.py
      step "모의실험 재현(결과 파일이 그대로)" sims
      step "사업성 숫자" econ
      step "문서와 코드 대조" node scripts/check_docs.mjs
      step "재생 화면 다시 굽기" replay ;;
    app)
      step "오류 표 생성" bash -c 'cd app && npm run gen'
      step "형 검사(lib·server)" bash -c 'cd app && npm run typecheck'
      step "형 검사(화면)" bash -c 'cd app && npm -w web run typecheck'
      step "lib 단위 시험" bash -c 'cd app && npm run test:lib' ;;
    app-chain)
      if ! have solana-test-validator || ! have cargo-build-sbf; then skip "app-chain(solana CLI 없음)"; continue; fi
      export HJ_SKIP_BUILD=1
      step "프로그램 굽기(SBPF v3)" sbf
      step "API 시험(로컬 검증기)" bash -c 'cd app && npm test'
      if [ -z "${NODE_PATH:-}" ]; then export NODE_PATH; NODE_PATH=$(npm root -g); fi
      step "화면 e2e" bash -c 'cd app && npm run e2e'
      step "모의 모드 빌드와 둘러보기" mock
      step "재생 화면 열어 보기" bash -c 'node scripts/build_web.mjs && node scripts/check_replay.mjs' ;;
    *) echo "모르는 묶음: $job" | tee -a "$LOG"; FAIL=1 ;;
  esac
done

[ $FAIL -eq 0 ] && echo "# 모두 통과" >> "$LOG" || echo "# 실패한 단계가 있다" >> "$LOG"
echo "기록: $LOG"
exit $FAIL
