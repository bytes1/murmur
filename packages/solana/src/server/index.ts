/**
 * @murmur/solana/server — server-only Solana runtime exports.
 *
 * Owns private OrbitFlare RPC configuration, devnet genesis validation,
 * Ed25519 HD derivation specification, key loading, signers, and indexer helpers.
 * MUST NEVER be imported by `apps/web` client modules.
 */

import { createHash } from "node:crypto";
import { EXECUTION_AGENTS } from "@murmur/core";

export const SOLANA_SERVER_BOUNDARY_MARKER = "MURMUR_SOLANA_SERVER_ONLY" as const;

export const AGENT_DERIVATION_PATH_TEMPLATE = "m/44'/501'/{index}'/0'" as const;
export const EXPECTED_DERIVATION_VERSION = 1 as const;

export type MarketAuthorityMode = "PDA" | "TRUSTED_SIGNER";

export interface PrivateRpcConfig {
  readonly rpcUrl: string;
  readonly wsUrl: string | null;
  readonly expectedDevnetGenesisHash: string;
}

export function deriveAgentHdPath(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new RangeError(`Invalid HD derivation index: ${String(index)}`);
  }
  return `m/44'/501'/${index}'/0'`;
}

export function listExecutionAgentDerivationPaths(): Array<{
  agentId: string;
  index: number;
  path: string;
}> {
  return EXECUTION_AGENTS.map((agent) => {
    if (agent.derivationIndex === null) {
      throw new Error(`Execution agent ${agent.id} is missing derivationIndex`);
    }
    return {
      agentId: agent.id,
      index: agent.derivationIndex,
      path: deriveAgentHdPath(agent.derivationIndex),
    };
  });
}

/**
 * Redacts query parameters (such as OrbitFlare `api_key`) before logging any RPC URL.
 */
export function redactRpcUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.search) {
      parsed.search = "?redacted=true";
    }
    return parsed.toString();
  } catch {
    return "[invalid-rpc-url]";
  }
}

export function assertDevnetGenesisHash(
  observedGenesisHash: string,
  expectedGenesisHash: string,
): void {
  if (!expectedGenesisHash || expectedGenesisHash.trim().length < 32) {
    throw new Error(
      "SOLANA_DEVNET_GENESIS_HASH must be configured independently of RPC responses.",
    );
  }
  if (observedGenesisHash !== expectedGenesisHash) {
    throw new Error(
      `Solana cluster mismatch: observed genesis "${observedGenesisHash}" does not match configured devnet genesis "${expectedGenesisHash}". Refusing to operate.`,
    );
  }
}

export function sha256BufferHex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export * from "./hd";
