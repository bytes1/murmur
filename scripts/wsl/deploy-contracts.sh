#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME}/.local/share/solana/install/active_release/bin:${HOME}/.cargo/bin:${PATH}"

# Murmur WSL-native Solana devnet deployment script.
# Never echoes ORBITFLARE_RPC_URL or secrets. Verifies devnet genesis hash and
# preserved program keypair before deploying.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="${MURMUR_WSL_BUILD_DIR:-${HOME}/murmur-build/solana}"
KEYPAIR_PATH="${DEST_DIR}/target/deploy/murmur-keypair.json"

if [[ -z "${ORBITFLARE_RPC_URL:-}" ]]; then
  echo "ERROR: ORBITFLARE_RPC_URL must be set in WSL environment before deployment." >&2
  exit 1
fi

if [[ -z "${SOLANA_DEVNET_GENESIS_HASH:-}" ]]; then
  echo "ERROR: SOLANA_DEVNET_GENESIS_HASH must be set independently before deployment." >&2
  exit 1
fi

if [[ ! -f "${DEST_DIR}/Anchor.toml" ]]; then
  echo "ERROR: Native WSL build workspace not ready at ${DEST_DIR}. Run build-contracts.sh first." >&2
  exit 1
fi

if [[ ! -f "${KEYPAIR_PATH}" ]]; then
  echo "ERROR: Program keypair missing at ${KEYPAIR_PATH}. Refusing to regenerate silently." >&2
  exit 1
fi

chmod 600 "${KEYPAIR_PATH}"
PROGRAM_PUBKEY="$(solana-keygen pubkey "${KEYPAIR_PATH}")"
echo "Deploying preserved program ID: ${PROGRAM_PUBKEY}"

if [[ -n "${EXPECTED_MURMUR_PROGRAM_ID:-}" && "${PROGRAM_PUBKEY}" != "${EXPECTED_MURMUR_PROGRAM_ID}" ]]; then
  echo "ERROR: Program keypair (${PROGRAM_PUBKEY}) does not match EXPECTED_MURMUR_PROGRAM_ID (${EXPECTED_MURMUR_PROGRAM_ID})." >&2
  exit 1
fi

OBSERVED_GENESIS="$(solana genesis-hash --url "${ORBITFLARE_RPC_URL}")"
if [[ "${OBSERVED_GENESIS}" != "${SOLANA_DEVNET_GENESIS_HASH}" ]]; then
  echo "ERROR: Cluster genesis mismatch! Observed=${OBSERVED_GENESIS}, Expected=${SOLANA_DEVNET_GENESIS_HASH}. Aborting." >&2
  exit 1
fi

echo "Verified devnet genesis hash: ${OBSERVED_GENESIS}"

cd "${DEST_DIR}"
anchor deploy --provider.cluster "${ORBITFLARE_RPC_URL}"
echo "Deployment command finished for program ID: ${PROGRAM_PUBKEY}"
