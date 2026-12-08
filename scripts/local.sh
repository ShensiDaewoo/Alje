#!/usr/bin/env bash
# 로컬 검증기를 새로 띄우고, 프로그램을 배포하고, 전체 흐름을 돌린다.
#   사용: scripts/local.sh        (Solana CLI와 cargo-build-sbf가 PATH에 있어야 한다)
# 이 로컬 검증기는 SBPF v0 배포를 받지 않아 --arch v3로 굽는다. 개발망에 올릴 때는 그 클러스터가
# 받는 버전을 먼저 확인할 것.
set -euo pipefail
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8899
LEDGER="${LEDGER:-/tmp/hangjeok-ledger}"
KEY="${PROGRAM_KEYPAIR:-keys/hangjeok-keypair.json}"

cargo build-sbf --arch v3 --manifest-path programs/hangjeok/Cargo.toml
mkdir -p "$LEDGER"
solana-test-validator --reset --quiet --ledger "$LEDGER/ledger" > "$LEDGER/validator.log" 2>&1 &
VPID=$!
trap 'kill $VPID 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do solana cluster-version -u $RPC >/dev/null 2>&1 && break; sleep 1; done
[ -f "$LEDGER/deployer.json" ] || solana-keygen new --no-bip39-passphrase -s -o "$LEDGER/deployer.json" >/dev/null
solana airdrop 50 -u $RPC -k "$LEDGER/deployer.json" >/dev/null
solana program deploy --program-id "$KEY" target/deploy/hangjeok.so -u $RPC -k "$LEDGER/deployer.json"
# 초기화는 업그레이드 권한자만 한다(G-015). 배포한 키가 업그레이드 권한자이므로 그 키를 흐름의 관리자로 쓴다
(cd scripts && npm ci --no-audit --no-fund >/dev/null 2>&1 || npm install --no-audit --no-fund >/dev/null && ADMIN_KEYPAIR="$LEDGER/deployer.json" node flow.mjs $RPC)
