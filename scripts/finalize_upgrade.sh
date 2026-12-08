#!/usr/bin/env bash
# 업그레이드 권한 고정(G-015). 초기화(initialize)를 마친 뒤에 부른다. 고정하면 아무도 프로그램을 바꾸지 못하고
# 되돌릴 수 없다. 초기화도 다시 못 한다(초기화는 업그레이드 권한자만 한다).
#   사용: scripts/finalize_upgrade.sh <RPC URL> <업그레이드 권한 키 파일> [프로그램 ID]
#   예:   scripts/finalize_upgrade.sh http://127.0.0.1:8899 /tmp/hangjeok-ledger/deployer.json
# 로컬 검증기(127.0.0.1·localhost)에서만 돈다. 다른 클러스터는 FINALIZE_REMOTE=yes 를 함께 줘야 한다(시험한 적 없다).
set -euo pipefail
RPC="${1:?RPC URL 이 필요하다}"
AUTH="${2:?업그레이드 권한 키 파일이 필요하다}"
PROGRAM="${3:-BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t}"
if ! [[ "$RPC" =~ ^https?://(127\.0\.0\.1|localhost)(:[0-9]+)?/?$ ]] && [ "${FINALIZE_REMOTE:-}" != "yes" ]; then
  echo "로컬 검증기가 아니다: $RPC (고정은 되돌릴 수 없다. 정말이면 FINALIZE_REMOTE=yes)" >&2
  exit 2
fi
echo "고정 전:"
solana program show "$PROGRAM" -u "$RPC" -k "$AUTH" | grep -i "authority"
solana program set-upgrade-authority "$PROGRAM" --final -u "$RPC" -k "$AUTH"
echo "고정 뒤:"
solana program show "$PROGRAM" -u "$RPC" -k "$AUTH" | grep -i "authority"
