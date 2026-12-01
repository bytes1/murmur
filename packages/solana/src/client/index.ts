/**
 * @murmur/solana/client — browser-safe Solana exports ONLY.
 *
 * Contains public devnet constants, HTTP JSON-RPC allowlist definitions,
 * HTTP-only confirmation polling contracts, and (from Part 04+) browser-safe
 * Anchor IDL, PDA helpers, and transaction builders.
 *
 * NEVER import Node-only modules, private RPC URLs, master seeds, or signers here.
 */

import {
  DEFAULT_COLLATERAL_MINT,
  DEFAULT_PM_AMM_PROGRAM_ID,
} from "@murmur/core";

export const SOLANA_NETWORK = "devnet" as const;

export const PREDICT_DEVNET_CONFIG = Object.freeze({
  network: SOLANA_NETWORK,
  programId: DEFAULT_PM_AMM_PROGRAM_ID,
  collateralMint: DEFAULT_COLLATERAL_MINT,
  collateralDecimals: 6,
  faucetUrl: "https://pm-amm-devnet.vercel.app/api/faucet",
} as const);

/**
 * Initial JSON-RPC method allowlist for the browser-facing `/api/rpc` gateway
 * (spec section 3.2). No WebSocket or admin RPC methods permitted.
 */
export const PUBLIC_RPC_METHOD_ALLOWLIST = Object.freeze([
  "getGenesisHash",
  "getLatestBlockhash",
  "getBlockHeight",
  "isBlockhashValid",
  "getAccountInfo",
  "getMultipleAccounts",
  "getTokenAccountsByOwner",
  "getTokenAccountBalance",
  "getBalance",
  "getMinimumBalanceForRentExemption",
  "getSlot",
  "getEpochInfo",
  "simulateTransaction",
  "sendTransaction",
  "getSignatureStatuses",
  "getTransaction",
  "getFeeForMessage",
] as const);

export type AllowedPublicRpcMethod = (typeof PUBLIC_RPC_METHOD_ALLOWLIST)[number];

export type SolanaCommitment = "processed" | "confirmed" | "finalized";

export interface HttpConfirmationPolicy {
  readonly commitment: SolanaCommitment;
  readonly pollIntervalMs: number;
  readonly maxTimeoutMs: number;
}

export const DEFAULT_HTTP_CONFIRMATION_POLICY: Readonly<HttpConfirmationPolicy> =
  Object.freeze({
    commitment: "confirmed",
    pollIntervalMs: 1_500,
    maxTimeoutMs: 45_000,
  });

export type TransactionPollResult =
  | { status: "confirmed"; signature: string; slot: number }
  | { status: "failed"; signature: string; error: string }
  | {
      status: "expired_unknown";
      signature: string;
      lastValidBlockHeight: number;
      observedBlockHeight: number;
    }
  | { status: "timeout_unknown"; signature: string };

export function buildSolanaExplorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`;
}

export function buildSolanaExplorerAddressUrl(address: string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}?cluster=devnet`;
}
