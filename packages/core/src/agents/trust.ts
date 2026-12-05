import {
  AGENT_CAPABILITY_BITS,
  type AgentCapabilityName,
  type CitizenKind,
} from "./registry";

/**
 * Priority execution-agent registration order (Part 08 Section 13).
 * Oracles precede Bull/Bear so market governance/resolution readiness is prioritized.
 */
export const AGENT_REGISTRATION_PRIORITY = Object.freeze([
  "atlas",
  "mint",
  "oracle-alpha",
  "oracle-beta",
  "oracle-gamma",
  "bull",
  "bear",
] as const);

export type ExecutionAgentId = (typeof AGENT_REGISTRATION_PRIORITY)[number];

/**
 * Explicit server/database trust lifecycle states (Part 08 Sections 12 & 16).
 */
export const AGENT_TRUST_LIFECYCLE_STATES = Object.freeze([
  "UNREGISTERED",
  "REGISTRATION_PENDING",
  "REGISTERED",
  "CARD_INVALID",
  "KEY_BINDING_PENDING",
  "KEY_BINDING_INVALID",
  "VERIFICATION_PENDING",
  "VERIFIED_ACTIVE",
  "STALE",
  "EXPIRED",
  "REVOKED",
  "OPERATOR_DISABLED",
  "UNAVAILABLE",
  "NOT_APPLICABLE_SERVICE",
] as const);

export type AgentTrustLifecycleState =
  (typeof AGENT_TRUST_LIFECYCLE_STATES)[number];

/**
 * Distinct user-facing identity badge categories (Part 08 Section 28).
 */
export type AgentBadgeStatus =
  | "verified"
  | "pending"
  | "unregistered"
  | "expired"
  | "revoked"
  | "unavailable"
  | "service";

export interface AgentTrustDimensions {
  readonly registryStatus:
    | "ACTIVE"
    | "REVOKED"
    | "UNREGISTERED"
    | "PENDING"
    | "UNAVAILABLE"
    | "NOT_APPLICABLE";
  readonly ownerStatus:
    | "MATCHED"
    | "MISMATCH"
    | "UNCONFIGURED"
    | "NOT_APPLICABLE";
  readonly cardStatus:
    | "VERIFIED_DEPLOYED"
    | "LOCAL_ONLY"
    | "HASH_MISMATCH"
    | "UNREACHABLE"
    | "INVALID"
    | "NOT_APPLICABLE";
  readonly keyBindingStatus:
    | "BOUND_VERIFIED"
    | "UNBOUND"
    | "MISMATCH"
    | "UNAVAILABLE"
    | "NOT_APPLICABLE";
  readonly capabilityStatus: "ASSIGNED" | "DISABLED" | "NOT_APPLICABLE";
  readonly attestationStatus:
    | "ACTIVE"
    | "MISSING"
    | "EXPIRED"
    | "REVOKED_ONCHAIN"
    | "MISMATCH"
    | "UNAVAILABLE"
    | "NOT_APPLICABLE";
  readonly revocationSource:
    | "NONE"
    | "CONCORDIUM_REGISTRY"
    | "LOCAL_OPERATOR"
    | "BOTH";
  readonly revocationPropagation:
    | "NONE"
    | "PROPAGATION_PENDING"
    | "PROPAGATED";
  readonly executionEligible: boolean;
  readonly blockingReason: string | null;
}

export interface AgentExplorerLinks {
  readonly solanaWalletUrl: string | null;
  readonly solanaAttestationUrl: string | null;
  readonly solanaAttestationTxUrl: string | null;
  readonly concordiumContractUrl: string | null;
  readonly concordiumRegistrationTxUrl: string | null;
  readonly concordiumBindingTxUrl: string | null;
}

export interface PublicAgentTrustSummary {
  readonly lifecycleState: AgentTrustLifecycleState;
  readonly badgeStatus: AgentBadgeStatus;
  readonly concordiumNetwork: "testnet";
  readonly registryContract: string;
  readonly cis8Contract: string;
  readonly tokenId: string | null;
  readonly tokenAddress: string | null;
  readonly concordiumRegTxHash: string | null;
  readonly cis8BindingTxHash: string | null;
  readonly externalKeyType: string | null;
  readonly cardUrl: string | null;
  readonly cardSha256: string | null;
  readonly cardVersion: string | null;
  readonly attestationPda: string | null;
  readonly attestationRevision: number | null;
  readonly attestationExpiresAtUtc: string | null;
  readonly attestationTxSignature: string | null;
  readonly lastVerifiedAtUtc: string | null;
  readonly checkedAtUtc: string | null;
  readonly revokedAtUtc: string | null;
  readonly revocationReason: string | null;
  readonly capabilities: readonly AgentCapabilityName[];
  readonly dimensions: AgentTrustDimensions;
  readonly explorer: AgentExplorerLinks;
}

export function decodeCapabilityNames(mask: number): AgentCapabilityName[] {
  const out: AgentCapabilityName[] = [];
  if ((mask & AGENT_CAPABILITY_BITS.CREATE) === AGENT_CAPABILITY_BITS.CREATE) {
    out.push("CREATE");
  }
  if ((mask & AGENT_CAPABILITY_BITS.FUND) === AGENT_CAPABILITY_BITS.FUND) {
    out.push("FUND");
  }
  if ((mask & AGENT_CAPABILITY_BITS.TRADE) === AGENT_CAPABILITY_BITS.TRADE) {
    out.push("TRADE");
  }
  if ((mask & AGENT_CAPABILITY_BITS.VOTE) === AGENT_CAPABILITY_BITS.VOTE) {
    out.push("VOTE");
  }
  return out;
}

export function hasCapabilityBit(mask: number, bit: number): boolean {
  return bit > 0 && (mask & bit) === bit;
}

export function normalizeTrustLifecycleState(
  rawState: string | null | undefined,
  kind: CitizenKind,
): AgentTrustLifecycleState {
  if (kind === "supporting_service") {
    return "NOT_APPLICABLE_SERVICE";
  }
  if (
    rawState &&
    (AGENT_TRUST_LIFECYCLE_STATES as readonly string[]).includes(rawState)
  ) {
    return rawState as AgentTrustLifecycleState;
  }
  if (rawState === "VERIFIED") {
    return "VERIFIED_ACTIVE";
  }
  if (rawState === "ERROR") {
    return "UNAVAILABLE";
  }
  return "UNREGISTERED";
}

export function deriveAgentBadgeStatus(input: {
  readonly state: string | null | undefined;
  readonly kind: CitizenKind;
  readonly active?: boolean;
  readonly attestationExpiresAtUtc?: string | null;
  readonly nowMs?: number;
}): AgentBadgeStatus {
  if (input.kind === "supporting_service") {
    return "service";
  }
  const normalized = normalizeTrustLifecycleState(input.state, input.kind);
  if (normalized === "REVOKED" || normalized === "OPERATOR_DISABLED") {
    return "revoked";
  }
  if (input.active === false) {
    return "revoked";
  }
  if (normalized === "EXPIRED" || normalized === "STALE") {
    return "expired";
  }
  const now = input.nowMs ?? Date.now();
  if (normalized === "VERIFIED_ACTIVE") {
    if (input.attestationExpiresAtUtc) {
      const exp = Date.parse(input.attestationExpiresAtUtc);
      if (Number.isFinite(exp) && exp <= now) {
        return "expired";
      }
    }
    return "verified";
  }
  if (normalized === "UNAVAILABLE") {
    return "unavailable";
  }
  if (
    normalized === "REGISTRATION_PENDING" ||
    normalized === "REGISTERED" ||
    normalized === "KEY_BINDING_PENDING" ||
    normalized === "VERIFICATION_PENDING" ||
    normalized === "CARD_INVALID" ||
    normalized === "KEY_BINDING_INVALID"
  ) {
    return "pending";
  }
  return "unregistered";
}

export function badgeStatusLabel(status: AgentBadgeStatus): string {
  switch (status) {
    case "verified":
      return "Verified";
    case "pending":
      return "Pending verification";
    case "unregistered":
      return "Unregistered";
    case "expired":
      return "Expired";
    case "revoked":
      return "Revoked";
    case "unavailable":
      return "Verification unavailable";
    case "service":
      return "Supporting service";
  }
}

export function buildSolanaExplorerAddressUrl(address: string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}?cluster=devnet`;
}

export function buildSolanaExplorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`;
}

export function buildConcordiumContractExplorerUrl(
  index: number,
  subindex = 0,
): string {
  return `https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=${index}&dcontractAddressSubIndex=${subindex}`;
}

export function buildConcordiumTxExplorerUrl(txHash: string): string {
  return `https://testnet.ccdscan.io/?dcount=1&dentity=transaction&dhash=${encodeURIComponent(txHash)}`;
}
