#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME}/.local/share/solana/install/active_release/bin:${HOME}/.cargo/bin:${PATH}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${REPO_ROOT}/.env.local"
MURMUR_SO="${HOME}/murmur-build/solana/target/deploy/murmur.so"
MUSDC_FIXTURE="${REPO_ROOT}/wallets/localnet-spike/musdc-mint.json"
LEDGER_DIR="${HOME}/murmur-build/test-ledger"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: ${ENV_FILE} not found." >&2
  exit 1
fi

RPC_URL="$(grep -E '^ORBITFLARE_RPC_URL=' "${ENV_FILE}" | head -n 1 | cut -d= -f2- | tr -d '\r\n')"
if [[ -z "${RPC_URL}" ]]; then
  echo "ERROR: ORBITFLARE_RPC_URL is empty in ${ENV_FILE}." >&2
  exit 1
fi

if [[ ! -f "${MURMUR_SO}" ]]; then
  echo "ERROR: Built program binary not found at ${MURMUR_SO}. Run build-contracts.sh first." >&2
  exit 1
fi

if [[ ! -f "${MUSDC_FIXTURE}" ]]; then
  echo "ERROR: Localnet mUSDC fixture not found at ${MUSDC_FIXTURE}." >&2
  exit 1
fi

rm -rf "${LEDGER_DIR}"
mkdir -p "${LEDGER_DIR}"

echo "Starting solana-test-validator cloning devnet PREDICT + Metaplex binaries..."
exec solana-test-validator \
  --reset \
  --quiet \
  --ledger "${LEDGER_DIR}" \
  --url "${RPC_URL}" \
  --clone-upgradeable-program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y \
  --clone-upgradeable-program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s \
  --bpf-program A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f "${MURMUR_SO}" \
  --account 3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ "${MUSDC_FIXTURE}"
