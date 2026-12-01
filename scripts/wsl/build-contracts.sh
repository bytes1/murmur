#!/usr/bin/env bash
set -euo pipefail

export PATH="${HOME}/.local/share/solana/install/active_release/bin:${HOME}/.cargo/bin:${PATH}"

# Murmur WSL-native Solana/Anchor build script.
# Resolves repository root dynamically from script path (never hardcodes Windows drive letters).
# Syncs contracts/solana into ~/murmur-build/solana while preserving WSL-only keys and caches.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
SRC_DIR="${REPO_ROOT}/contracts/solana"
DEST_DIR="${MURMUR_WSL_BUILD_DIR:-${HOME}/murmur-build/solana}"
KEY_BACKUP_DIR="${MURMUR_WSL_KEY_BACKUP_DIR:-${HOME}/.murmur-keys}"
KEYPAIR_PATH="${DEST_DIR}/target/deploy/murmur-keypair.json"
DRY_RUN="${DRY_RUN:-0}"

if [[ ! -d "${SRC_DIR}" ]]; then
  echo "ERROR: Contract source directory not found: ${SRC_DIR}" >&2
  exit 1
fi

if [[ ! -f "${SRC_DIR}/Anchor.toml" ]]; then
  echo "INFO: Anchor workspace not initialized in ${SRC_DIR} yet (scheduled for Parts 02/04)." >&2
  exit 2
fi

if [[ -z "${HOME:-}" || "${DEST_DIR}" == "/" || "${DEST_DIR}" == "${HOME}" ]]; then
  echo "ERROR: Refusing unsafe destination path: ${DEST_DIR}" >&2
  exit 1
fi

mkdir -p "${DEST_DIR}"
mkdir -p "${KEY_BACKUP_DIR}"
chmod 700 "${KEY_BACKUP_DIR}"

PRE_PUBKEY=""
if [[ -f "${KEYPAIR_PATH}" ]]; then
  chmod 600 "${KEYPAIR_PATH}"
  PRE_PUBKEY="$(solana-keygen pubkey "${KEYPAIR_PATH}")"
  echo "Existing program keypair public key before sync: ${PRE_PUBKEY}"
fi

RSYNC_ARGS=(
  -a
  --delete
  --exclude=target/
  --exclude=.anchor/
  --exclude=node_modules/
  --exclude=*-keypair.json
  --exclude=.env*
)

if [[ "${DRY_RUN}" == "1" ]]; then
  echo "Running rsync dry-run: ${SRC_DIR}/ -> ${DEST_DIR}/"
  rsync --dry-run -i "${RSYNC_ARGS[@]}" "${SRC_DIR}/" "${DEST_DIR}/"
  exit 0
fi

echo "Syncing ${SRC_DIR}/ -> ${DEST_DIR}/ (preserving target/, .anchor/, node_modules/, *-keypair.json, .env*)"
rsync "${RSYNC_ARGS[@]}" "${SRC_DIR}/" "${DEST_DIR}/"

if [[ -n "${PRE_PUBKEY}" ]]; then
  if [[ ! -f "${KEYPAIR_PATH}" ]]; then
    echo "ERROR: Program keypair vanished after sync!" >&2
    exit 1
  fi
  POST_PUBKEY="$(solana-keygen pubkey "${KEYPAIR_PATH}")"
  if [[ "${POST_PUBKEY}" != "${PRE_PUBKEY}" ]]; then
    echo "ERROR: Program keypair public key changed across sync (${PRE_PUBKEY} -> ${POST_PUBKEY})!" >&2
    exit 1
  fi
  echo "Verified preserved program keypair public key: ${POST_PUBKEY}"
fi

cd "${DEST_DIR}"
echo "Building Anchor program in native WSL workspace: ${DEST_DIR}"
anchor build

if [[ -f "${KEYPAIR_PATH}" ]]; then
  chmod 600 "${KEYPAIR_PATH}"
  BUILT_PUBKEY="$(solana-keygen pubkey "${KEYPAIR_PATH}")"
  echo "Post-build program keypair public key: ${BUILT_PUBKEY}"
  if [[ -n "${EXPECTED_MURMUR_PROGRAM_ID:-}" && "${BUILT_PUBKEY}" != "${EXPECTED_MURMUR_PROGRAM_ID}" ]]; then
    echo "ERROR: Built program keypair (${BUILT_PUBKEY}) differs from EXPECTED_MURMUR_PROGRAM_ID (${EXPECTED_MURMUR_PROGRAM_ID})." >&2
    exit 1
  fi
  if [[ ! -f "${KEY_BACKUP_DIR}/murmur-keypair.json" ]]; then
    cp -p "${KEYPAIR_PATH}" "${KEY_BACKUP_DIR}/murmur-keypair.json"
    chmod 600 "${KEY_BACKUP_DIR}/murmur-keypair.json"
    echo "Backed up initial program keypair to ${KEY_BACKUP_DIR}/murmur-keypair.json"
  fi
fi

# Copy only public generated IDL/types back into repo (never *-keypair.json).
GENERATED_IDL_DIR="${REPO_ROOT}/packages/solana/src/client/generated"
mkdir -p "${GENERATED_IDL_DIR}"
if [[ -f "${DEST_DIR}/target/idl/murmur.json" ]]; then
  cp "${DEST_DIR}/target/idl/murmur.json" "${GENERATED_IDL_DIR}/murmur.json"
fi
if [[ -f "${DEST_DIR}/target/types/murmur.ts" ]]; then
  cp "${DEST_DIR}/target/types/murmur.ts" "${GENERATED_IDL_DIR}/murmur.ts"
fi

echo "WSL contract build complete."
