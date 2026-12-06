import type { ComparisonOperator } from "@murmur/core";

export const ORACLE_VOTE_OUTCOMES = ["YES", "NO", "UNKNOWN"] as const;
export type OracleVoteOutcome = (typeof ORACLE_VOTE_OUTCOMES)[number];

export const BINARY_SETTLEMENT_OUTCOMES = ["YES", "NO"] as const;
export type BinarySettlementOutcome = (typeof BINARY_SETTLEMENT_OUTCOMES)[number];

/**
 * Persisted on-chain MarketStatus states (spec section 6.1 & 6.3).
 * UI workflow stages like AWAITING_EVIDENCE and VOTING are derived from
 * chain timestamps + runtime state and kept distinct from persisted status.
 */
export const ONCHAIN_MARKET_STATUSES = [
  "OPEN",
  "PROPOSED",
  "DISPUTED",
  "REVIEWED",
  "ESCALATED",
  "FINALIZED",
  "SETTLED",
] as const;

export type OnchainMarketStatus = (typeof ONCHAIN_MARKET_STATUSES)[number];

export const UI_WORKFLOW_STAGES = [
  "OPEN",
  "AWAITING_EVIDENCE",
  "VOTING",
  "PROPOSED",
  "DISPUTED",
  "REVIEWED",
  "ESCALATED",
  "FINALIZED",
  "SETTLED",
] as const;

export type UiWorkflowStage = (typeof UI_WORKFLOW_STAGES)[number];

export type OracleChainPhase = UiWorkflowStage | "NO_QUORUM_DEADLINE_PASSED";

/**
 * Canonical Part 10 on-chain oracle activity event kinds prepared for
 * Part 11 settlement workflows and Part 12 live village synchronization.
 */
export const ORACLE_ACTIVITY_EVENT_KINDS = Object.freeze([
  "ORACLE_VOTE_SUBMITTED",
  "ORACLE_QUORUM_REACHED",
  "RESOLUTION_PROPOSED",
  "CHALLENGE_SUBMITTED",
  "CHALLENGE_BOND_DEPOSITED",
  "CHALLENGE_REVIEWED",
  "APPEAL_TIMEOUT",
  "RESOLUTION_ESCALATED",
  "RESOLUTION_FINALIZED",
  "MARKET_SETTLED",
  "CHALLENGE_BOND_REFUNDED",
  "CHALLENGE_BOND_FORFEITED",
] as const);

export type OracleActivityEventKind =
  (typeof ORACLE_ACTIVITY_EVENT_KINDS)[number];

export interface OracleActivityEventPayload {
  readonly kind: OracleActivityEventKind;
  readonly marketId: string;
  readonly actorWallet: string | null;
  readonly agentId: string | null;
  readonly occurredAtUtc: string;
  readonly onchainState: string;
  readonly summary: string;
  readonly txSignature: string;
  readonly metadata: Readonly<Record<string, string>>;
}

/** Clock-derived phases stay separate from persisted transitions. Use the Solana Clock account. */
export function deriveOracleChainPhase(status: OnchainMarketStatus, clock: bigint, deadlines: {
  endTs: bigint; observationTs: bigint; initialVoteDeadline: bigint;
}): OracleChainPhase {
  if (status !== "OPEN" || clock < deadlines.endTs) return status;
  if (clock < deadlines.observationTs) return "AWAITING_EVIDENCE";
  return clock < deadlines.initialVoteDeadline ? "VOTING" : "NO_QUORUM_DEADLINE_PASSED";
}

export interface EvidenceRecord {
  readonly id: string;
  readonly marketId: string;
  readonly providerId: string;
  readonly sourceUrl: string;
  readonly observedAtUtc: string;
  readonly rawBytesSha256: string;
  readonly normalizedDecimalValue: string | null;
}

export interface CommittedNumericObservation {
  readonly provider: string;
  readonly sourceIdentifier: string;
  readonly units: string;
  readonly observationTimestamp: number;
  readonly observationRule: "EXACT_CANDLE_CLOSE" | "FIRST_UPDATE_AT_OR_AFTER" | "LATEST_STATION_REPORT_AT_OR_BEFORE";
  readonly maxObservationDelaySeconds: number;
  readonly comparison: ComparisonOperator;
  readonly threshold: string;
}

/** Applies an already verified provider sample to the original rule. Missing or mismatched data remains UNKNOWN. */
export function evaluateCommittedObservation(rule: CommittedNumericObservation, sample: (Pick<EvidenceRecord,
  "providerId" | "observedAtUtc" | "normalizedDecimalValue"> & { readonly sourceIdentifier: string; readonly unit: string }) | null): OracleVoteOutcome {
  if (!sample || sample.normalizedDecimalValue === null || sample.providerId !== rule.provider ||
      sample.sourceIdentifier !== rule.sourceIdentifier || sample.unit !== rule.units || !sample.observedAtUtc.endsWith("Z")) return "UNKNOWN";
  const offset = Date.parse(sample.observedAtUtc) / 1000 - rule.observationTimestamp;
  const inWindow = rule.observationRule === "EXACT_CANDLE_CLOSE" ? offset === 0
    : rule.observationRule === "FIRST_UPDATE_AT_OR_AFTER" ? offset >= 0 && offset <= rule.maxObservationDelaySeconds
    : offset <= 0 && offset >= -rule.maxObservationDelaySeconds;
  if (!inWindow) return "UNKNOWN";
  try { return evaluateNumericThreshold(sample.normalizedDecimalValue, rule.comparison, rule.threshold); }
  catch { return "UNKNOWN"; }
}

/**
 * Exact fixed-point decimal comparison without floating-point rounding.
 * Parses strings matching `-?\d+(\.\d+)?` into scaled BigInts.
 */
function parseDecimalParts(decimal: string): {
  negative: boolean;
  intPart: string;
  fracPart: string;
} {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(decimal.trim());
  if (!match) {
    throw new Error(`Invalid fixed-point decimal string: "${decimal}"`);
  }
  return {
    negative: match[1] === "-",
    intPart: match[2] ?? "0",
    fracPart: match[3] ?? "",
  };
}

export function compareFixedPointDecimals(a: string, b: string): -1 | 0 | 1 {
  const pa = parseDecimalParts(a);
  const pb = parseDecimalParts(b);
  const scale = Math.max(pa.fracPart.length, pb.fracPart.length);

  const toScaledBigInt = (p: ReturnType<typeof parseDecimalParts>): bigint => {
    const combined = `${p.intPart}${p.fracPart.padEnd(scale, "0")}`;
    const magnitude = BigInt(combined);
    if (magnitude === 0n) {
      return 0n;
    }
    return p.negative ? -magnitude : magnitude;
  };

  const va = toScaledBigInt(pa);
  const vb = toScaledBigInt(pb);
  if (va < vb) return -1;
  if (va > vb) return 1;
  return 0;
}

export function evaluateNumericThreshold(
  observedDecimal: string,
  operator: ComparisonOperator,
  thresholdDecimal: string,
): BinarySettlementOutcome {
  const cmp = compareFixedPointDecimals(observedDecimal, thresholdDecimal);
  switch (operator) {
    case "GT":
      return cmp > 0 ? "YES" : "NO";
    case "GTE":
      return cmp >= 0 ? "YES" : "NO";
    case "LT":
      return cmp < 0 ? "YES" : "NO";
    case "LTE":
      return cmp <= 0 ? "YES" : "NO";
  }
}
