/**
 * @murmur/concordium — server-side Concordium testnet CIS-8004 Agent Registry
 * and CIS-8 external key-binding verification service skeleton.
 * Live contract inspection occurs in Part 02; registration & enforcement in Part 08.
 */

export const CONCORDIUM_NETWORK = "testnet" as const;

export type ConcordiumVerificationState =
  | "UNREGISTERED"
  | "PENDING_CARD_DEPLOY"
  | "PENDING_OWNER_ACTION"
  | "VERIFIED_ACTIVE"
  | "REVOKED"
  | "EXPIRED";

export interface AgentCardReference {
  readonly agentId: string;
  readonly version: `v${number}`;
  readonly publicUrl: string;
  readonly sha256Hex: string;
}

export interface ConcordiumIdentitySnapshot {
  readonly agentId: string;
  readonly network: typeof CONCORDIUM_NETWORK;
  readonly status: ConcordiumVerificationState;
  readonly registryContract: string | null;
  readonly tokenId: string | null;
  readonly solanaWallet: string | null;
  readonly card: AgentCardReference | null;
  readonly verifiedAtUtc: string | null;
}
