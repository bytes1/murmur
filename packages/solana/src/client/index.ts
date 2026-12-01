/**
 * @murmur/solana/client — browser-safe Solana exports ONLY.
 *
 * Contains verified devnet constants, frozen Part 02 authority configuration,
 * HTTP JSON-RPC allowlist definitions, HTTP-only confirmation polling contracts,
 * and (from Part 04+) browser-safe Anchor IDL, PDA helpers, and tx builders.
 *
 * NEVER import Node-only modules, private RPC URLs, master seeds, or signers here.
 */

import {
  DEFAULT_COLLATERAL_MINT,
  DEFAULT_PM_AMM_PROGRAM_ID,
} from "@murmur/core";

export const SOLANA_NETWORK = "devnet" as const;
export const SOLANA_DEVNET_GENESIS_HASH =
  "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" as const;

/**
 * Frozen Part 02 authority decision (verified via WSL Anchor CPI spike against
 * cloned live devnet PREDICT + Metaplex binaries).
 */
export const FROZEN_MARKET_AUTHORITY_MODE = "PDA" as const;
export const MURMUR_PROGRAM_ID =
  "A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f" as const;
export const MARKET_AUTHORITY_SEED = "market_authority" as const;

export const PREDICT_DEVNET_CONFIG = Object.freeze({
  network: SOLANA_NETWORK,
  genesisHash: SOLANA_DEVNET_GENESIS_HASH,
  programId: DEFAULT_PM_AMM_PROGRAM_ID,
  collateralMint: DEFAULT_COLLATERAL_MINT,
  collateralDecimals: 6,
  tokenProgramId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  metaplexMetadataProgramId: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
  protocolDao: "4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph",
  swapFeeBps: 200,
  marketAccountSizeBytes: 443,
  minDurationSeconds: 300,
  maxMarketNameUtf8Bytes: 64,
  faucetUrl: "https://pm-amm-devnet.vercel.app/api/faucet",
  /**
   * Verified upstream MarketAccount.winningSide numeric mapping from @pm-amm/sdk@0.2.0.
   * Note: `resolve_market` Side enum arg is 0=Yes, 1=No; stored `winningSide` is 0=Unresolved, 1=Yes, 2=No.
   */
  winningSide: Object.freeze({
    UNRESOLVED: 0,
    YES: 1,
    NO: 2,
  }),
  /**
   * Measured in Part 02 PDA CPI spike against cloned devnet PREDICT + Metaplex binaries.
   */
  measuredCpi: Object.freeze({
    createMarketPdaCuConsumed: 122_515,
    createMarketPdaTxBytes: 735,
    createMarketPdaRentLamports: 39_167_840,
    recommendedCreateMarketFundLamports: 45_000_000,
    depositLiquidityCuConsumed: 428_074,
    swapWithOffCurveCreatorAtaCuConsumed: 510_382,
    fitsLegacy1232BytePacket: true,
    requiresV0OrAlt: false,
  }),
  cuLimits: Object.freeze({
    createMarketPda: 400_000,
    depositLiquidity: 1_400_000,
    swap: 1_400_000,
    resolveMarketPda: 400_000,
    claimWinnings: 1_400_000,
  }),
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
  /**
   * OrbitFlare devnet nodes return -32011 when `searchTransactionHistory: true`.
   * Keep false during active HTTP polling and reconcile gracefully if history is unavailable.
   */
  readonly searchTransactionHistory: boolean;
}

export const DEFAULT_HTTP_CONFIRMATION_POLICY: Readonly<HttpConfirmationPolicy> =
  Object.freeze({
    commitment: "confirmed",
    pollIntervalMs: 1_500,
    maxTimeoutMs: 45_000,
    searchTransactionHistory: false,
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

export function mapUpstreamWinningSide(
  winningSide: number,
): "UNRESOLVED" | "YES" | "NO" {
  switch (winningSide) {
    case PREDICT_DEVNET_CONFIG.winningSide.UNRESOLVED:
      return "UNRESOLVED";
    case PREDICT_DEVNET_CONFIG.winningSide.YES:
      return "YES";
    case PREDICT_DEVNET_CONFIG.winningSide.NO:
      return "NO";
    default:
      throw new RangeError(`Unexpected PREDICT winningSide value: ${winningSide}`);
  }
}
