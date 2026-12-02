/**
 * Server-only deterministic Ed25519 SLIP-0010 HD wallet derivation for the seven
 * Murmur execution agents (`m/44'/501'/{index}'/0'`).
 *
 * Security rules (spec section 7):
 * - Explicit encoding: base64-encoded 64-byte random master seed (`AGENT_MASTER_SEED`).
 * - Immutable index mapping: Atlas=0, Mint=1, Bull=2, Bear=3, Alpha=4, Beta=5, Gamma=6.
 * - NEVER derive treasury, admin, deployment, attester, settlement, or appeal authority keys
 *   from `AGENT_MASTER_SEED`.
 * - NEVER log, serialize to public APIs, or embed master seed / secret keys in cards or errors.
 */

import { randomBytes } from "node:crypto";
import { derivePath } from "ed25519-hd-key";
import { Keypair } from "@solana/web3.js";
import { EXECUTION_AGENTS, type MurmurCitizenDefinition } from "@murmur/core";

export const MASTER_SEED_BYTE_LENGTH = 64 as const;
export const CURRENT_DERIVATION_VERSION = 1 as const;

export interface DerivedAgentWallet {
  readonly agent: MurmurCitizenDefinition;
  readonly agentId: string;
  readonly index: number;
  readonly derivationVersion: number;
  readonly derivationPath: string;
  readonly publicKeyBase58: string;
  readonly keypair: Keypair;
}

export interface DerivedAgentPublicInfo {
  readonly agent: MurmurCitizenDefinition;
  readonly agentId: string;
  readonly index: number;
  readonly derivationVersion: number;
  readonly derivationPath: string;
  readonly publicKeyBase58: string;
}

export function generateAgentMasterSeedBase64(): string {
  return randomBytes(MASTER_SEED_BYTE_LENGTH).toString("base64");
}

export function decodeAndValidateMasterSeed(masterSeedBase64: string): Buffer {
  const trimmed = masterSeedBase64.trim();
  if (!trimmed) {
    throw new Error("AGENT_MASTER_SEED is required and cannot be empty.");
  }
  if (!/^[A-Za-z0-9+/]+=*$/.test(trimmed)) {
    throw new Error(
      "AGENT_MASTER_SEED must be strictly base64-encoded (64 raw bytes).",
    );
  }
  const decoded = Buffer.from(trimmed, "base64");
  if (decoded.length !== MASTER_SEED_BYTE_LENGTH) {
    throw new Error(
      `AGENT_MASTER_SEED must decode to exactly ${MASTER_SEED_BYTE_LENGTH} bytes (got ${decoded.length}).`,
    );
  }
  return decoded;
}

export function validateDerivationVersion(raw: string | number | undefined): number {
  const parsed =
    typeof raw === "number" ? raw : Number.parseInt(String(raw ?? "1").trim(), 10);
  if (!Number.isInteger(parsed) || parsed !== CURRENT_DERIVATION_VERSION) {
    throw new Error(
      `Unsupported AGENT_WALLET_DERIVATION_VERSION "${String(raw)}". Expected ${CURRENT_DERIVATION_VERSION}.`,
    );
  }
  return parsed;
}

export function deriveSolanaKeypairFromMasterSeed(
  masterSeedBase64: string,
  index: number,
  derivationVersion: number = CURRENT_DERIVATION_VERSION,
): { path: string; keypair: Keypair; publicKeyBase58: string } {
  validateDerivationVersion(derivationVersion);
  if (!Number.isInteger(index) || index < 0 || index > 6) {
    throw new RangeError(
      `Agent HD derivation index must be an integer 0..6 (received ${String(index)}).`,
    );
  }

  const seedBuffer = decodeAndValidateMasterSeed(masterSeedBase64);
  const path = `m/44'/501'/${index}'/0'`;
  const derived = derivePath(path, seedBuffer.toString("hex"));
  const keypair = Keypair.fromSeed(Uint8Array.from(derived.key));

  return {
    path,
    keypair,
    publicKeyBase58: keypair.publicKey.toBase58(),
  };
}

export function deriveAllExecutionAgentWallets(
  masterSeedBase64: string,
  derivationVersion: number = CURRENT_DERIVATION_VERSION,
): DerivedAgentWallet[] {
  validateDerivationVersion(derivationVersion);
  decodeAndValidateMasterSeed(masterSeedBase64);

  return EXECUTION_AGENTS.map((agent) => {
    if (agent.derivationIndex === null) {
      throw new Error(`Execution agent ${agent.id} is missing derivationIndex.`);
    }
    const { path, keypair, publicKeyBase58 } = deriveSolanaKeypairFromMasterSeed(
      masterSeedBase64,
      agent.derivationIndex,
      derivationVersion,
    );
    return {
      agent,
      agentId: agent.id,
      index: agent.derivationIndex,
      derivationVersion,
      derivationPath: path,
      publicKeyBase58,
      keypair,
    };
  });
}

export function deriveAllExecutionAgentPublicKeys(
  masterSeedBase64: string,
  derivationVersion: number = CURRENT_DERIVATION_VERSION,
): DerivedAgentPublicInfo[] {
  return deriveAllExecutionAgentWallets(masterSeedBase64, derivationVersion).map(
    ({ keypair: _omit, ...pub }) => pub,
  );
}
