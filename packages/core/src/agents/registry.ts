export const AGENT_CAPABILITY_BITS = {
  CREATE: 1 << 0,
  FUND: 1 << 1,
  TRADE: 1 << 2,
  VOTE: 1 << 3,
} as const;

export type AgentCapabilityName = keyof typeof AGENT_CAPABILITY_BITS;

export type CitizenKind = "execution_agent" | "supporting_service";

export interface MurmurCitizenDefinition {
  readonly id: string;
  readonly name: string;
  readonly kind: CitizenKind;
  readonly roleLabel: string;
  readonly capability: AgentCapabilityName | null;
  readonly capabilityMask: number;
  /** Immutable Ed25519 HD derivation index under m/44'/501'/{index}'/0' for execution agents. */
  readonly derivationIndex: number | null;
  readonly homeHubId: string;
  readonly responsibility: string;
}

export const EXECUTION_AGENTS: readonly MurmurCitizenDefinition[] = Object.freeze([
  {
    id: "atlas",
    name: "Atlas",
    kind: "execution_agent",
    roleLabel: "Market Architect",
    capability: "CREATE",
    capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
    derivationIndex: 0,
    homeHubId: "crypto-district",
    responsibility:
      "Discovers event opportunities with Echo, designs market rules, publishes rationale, and authorizes approved creation.",
  },
  {
    id: "mint",
    name: "Mint",
    kind: "execution_agent",
    roleLabel: "Treasury Steward",
    capability: "FUND",
    capabilityMask: AGENT_CAPABILITY_BITS.FUND,
    derivationIndex: 1,
    homeHubId: "crypto-district",
    responsibility:
      "Executes bounded mUSDC liquidity deposits and bounded SOL funding using its dedicated wallet.",
  },
  {
    id: "bull",
    name: "Bull",
    kind: "execution_agent",
    roleLabel: "Momentum Trader",
    capability: "TRADE",
    capabilityMask: AGENT_CAPABILITY_BITS.TRADE,
    derivationIndex: 2,
    homeHubId: "crypto-district",
    responsibility:
      "Runs an evidence-driven probability and momentum strategy within deterministic exposure caps.",
  },
  {
    id: "bear",
    name: "Bear",
    kind: "execution_agent",
    roleLabel: "Contrarian Trader",
    capability: "TRADE",
    capabilityMask: AGENT_CAPABILITY_BITS.TRADE,
    derivationIndex: 3,
    homeHubId: "observatory",
    responsibility:
      "Runs an independent contrarian and value strategy within deterministic exposure caps.",
  },
  {
    id: "oracle-alpha",
    name: "Oracle Alpha",
    kind: "execution_agent",
    roleLabel: "Oracle Council I",
    capability: "VOTE",
    capabilityMask: AGENT_CAPABILITY_BITS.VOTE,
    derivationIndex: 4,
    homeHubId: "oracle-temple",
    responsibility:
      "Independently retrieves evidence and submits deterministic rule-checked votes.",
  },
  {
    id: "oracle-beta",
    name: "Oracle Beta",
    kind: "execution_agent",
    roleLabel: "Oracle Council II",
    capability: "VOTE",
    capabilityMask: AGENT_CAPABILITY_BITS.VOTE,
    derivationIndex: 5,
    homeHubId: "oracle-temple",
    responsibility:
      "Operates in a separate execution context to corroborate committed market rules and evidence.",
  },
  {
    id: "oracle-gamma",
    name: "Oracle Gamma",
    kind: "execution_agent",
    roleLabel: "Oracle Council III",
    capability: "VOTE",
    capabilityMask: AGENT_CAPABILITY_BITS.VOTE,
    derivationIndex: 6,
    homeHubId: "oracle-temple",
    responsibility:
      "Performs independent evidence checks and abstains as UNKNOWN when data is uncertain.",
  },
]);

export const SUPPORTING_CITIZENS: readonly MurmurCitizenDefinition[] = Object.freeze([
  {
    id: "echo",
    name: "Echo",
    kind: "supporting_service",
    roleLabel: "Event Scout Service",
    capability: null,
    capabilityMask: 0,
    derivationIndex: null,
    homeHubId: "observatory",
    responsibility:
      "Ingests and normalizes upcoming objective events from validated providers.",
  },
  {
    id: "sage",
    name: "Sage",
    kind: "supporting_service",
    roleLabel: "Research Pipeline",
    capability: null,
    capabilityMask: 0,
    derivationIndex: null,
    homeHubId: "observatory",
    responsibility:
      "Compiles structured source reports and evidence links without holding signing authority.",
  },
  {
    id: "sentinel",
    name: "Sentinel",
    kind: "supporting_service",
    roleLabel: "Deterministic Policy Validator",
    capability: null,
    capabilityMask: 0,
    derivationIndex: null,
    homeHubId: "town-hall",
    responsibility:
      "Enforces budgets, deadlines, mechanism caps, slippage bounds, and schema validation in deterministic code.",
  },
  {
    id: "keeper",
    name: "Keeper",
    kind: "supporting_service",
    roleLabel: "Trust Middleware",
    capability: null,
    capabilityMask: 0,
    derivationIndex: null,
    homeHubId: "agent-embassy",
    responsibility:
      "Reads finalized Concordium registry state, verifies Agent Card bytes, and refreshes Solana attestations.",
  },
  {
    id: "vigil",
    name: "Vigil",
    kind: "supporting_service",
    roleLabel: "Audit & Dispute Monitor",
    capability: null,
    capabilityMask: 0,
    derivationIndex: null,
    homeHubId: "oracle-temple",
    responsibility:
      "Audits proposed resolutions and flags rule mismatches or evidence anomalies for review.",
  },
]);

export const ALL_MURMUR_CITIZENS: readonly MurmurCitizenDefinition[] = Object.freeze([
  ...EXECUTION_AGENTS,
  ...SUPPORTING_CITIZENS,
]);
