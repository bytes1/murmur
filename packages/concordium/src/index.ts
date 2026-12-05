/**
 * @murmur/concordium — server-side Concordium testnet CIS-8004 Agent Registry
 * and CIS-8 external key-binding verification service contracts.
 *
 * Testnet endpoints and contract indices verified live via Concordium Agent Registry MCP
 * (`contract_info` + `network_status`) in Part 02. Registration & enforcement happen in Part 08.
 */

export const CONCORDIUM_NETWORK = "testnet" as const;

export const CONCORDIUM_TESTNET_CONFIG = Object.freeze({
  network: CONCORDIUM_NETWORK,
  genesisHash: "4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796",
  caip2: "ccd:4221332d34e1694168c2a0c0b3fd0f27",
  grpcEndpoint: "grpc.testnet.concordium.com:20000",
  nodeUrl: "https://grpc.testnet.concordium.com:20000",
  mcpUrl: "https://agent-registry-mcp.concordium.com/mcp",
  explorerBase: "https://testnet.ccdscan.io",
  cis8004Contract: Object.freeze({
    index: 12802,
    subindex: 0,
    formatted: "<12802,0>",
    moduleRef:
      "0e57473715d1c2a364fa626b8783688db32b7fac9d0e2fc97043da91e1a7d3eb",
    supportedStandards: Object.freeze(["CIS-0", "CIS-2", "CIS-8004"] as const),
  }),
  cis8Contract: Object.freeze({
    index: 12801,
    subindex: 0,
    formatted: "<12801,0>",
    moduleRef:
      "3236c12fade1b559935906df2e0e43a372234eac5d40599d6e6cb12cdd6b9afd",
  }),
  solanaBinding: Object.freeze({
    externalKeyType: "ed25519",
    proofScheme: "solana-ed25519",
    /** CAIP-2 namespace for Solana devnet */
    namespace: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1w",
  }),
} as const);

export type ConcordiumVerificationState =
  | "UNREGISTERED"
  | "PENDING_CARD_DEPLOY"
  | "PENDING_OWNER_ACTION"
  | "VERIFIED_ACTIVE"
  | "REGISTERED"
  | "KEY_BINDING_INVALID"
  | "CARD_INVALID"
  | "STALE"
  | "UNAVAILABLE"
  | "OPERATOR_DISABLED"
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

export * from "./registry";
export * from "./cards";
export * from "./grpc-submitter";
