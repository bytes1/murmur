import type { ComparisonOperator } from "@murmur/core";

export const ORACLE_VOTE_OUTCOMES = ["YES", "NO", "UNKNOWN"] as const;
export type OracleVoteOutcome = (typeof ORACLE_VOTE_OUTCOMES)[number];

export const BINARY_SETTLEMENT_OUTCOMES = ["YES", "NO"] as const;
export type BinarySettlementOutcome = (typeof BINARY_SETTLEMENT_OUTCOMES)[number];

export const ORACLE_COMPARISON_OPERATORS = ["GT", "GTE", "LT", "LTE", "EQ"] as const;
export type OracleComparisonOperator = (typeof ORACLE_COMPARISON_OPERATORS)[number];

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

export const ORACLE_WORKFLOW_STATES = Object.freeze([
  "DISCOVERED",
  "WAITING_FOR_OBSERVATION",
  "RETRIEVING_EVIDENCE",
  "EVIDENCE_VALIDATED",
  "EVALUATED",
  "AUTHORIZATION_CHECK",
  "VOTE_READY",
  "VOTE_SUBMITTED",
  "VOTE_CONFIRMED",
  "RECONCILED",
  "COMPLETED",
  "RETRY_PENDING",
  "ABSTAINED",
  "BLOCKED",
  "EXPIRED",
  "SUPERSEDED",
  "RECONCILIATION_REQUIRED",
  "FAILED",
] as const);

export type OracleWorkflowState = (typeof ORACLE_WORKFLOW_STATES)[number];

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

/**
 * Full Part 11 autonomous oracle lifecycle activity kinds persisted in ActivityEvent
 * and published over Railway SSE for Part 12 live village synchronization.
 */
export const ORACLE_RUNTIME_EVENT_KINDS = Object.freeze([
  "MARKET_OBSERVATION_PENDING",
  "MARKET_OBSERVATION_AVAILABLE",
  "ORACLE_EVIDENCE_REQUESTED",
  "ORACLE_EVIDENCE_RETRIEVED",
  "ORACLE_EVIDENCE_VALIDATED",
  "ORACLE_EVIDENCE_UNAVAILABLE",
  "ORACLE_DECISION_CREATED",
  "ORACLE_ABSTAINED",
  "ORACLE_VOTE_SUBMITTED",
  "ORACLE_VOTE_CONFIRMED",
  "ORACLE_QUORUM_REACHED",
  "RESOLUTION_PROPOSED",
  "CHALLENGE_WINDOW_OPENED",
  "CHALLENGE_DETECTED",
  "CHALLENGE_EVIDENCE_RECEIVED",
  "APPEAL_REVIEW_REQUIRED",
  "APPEAL_REVIEW_CONFIRMED",
  "APPEAL_TIMEOUT",
  "RESOLUTION_ESCALATED",
  "RESOLUTION_FINALIZED",
  "SETTLEMENT_SUBMITTED",
  "MARKET_SETTLED",
  "SETTLEMENT_MISMATCH",
  "CHALLENGE_BOND_REFUNDED",
  "CHALLENGE_BOND_FORFEITED",
  "REDEMPTION_CONFIRMED",
] as const);

export type OracleRuntimeEventKind =
  (typeof ORACLE_RUNTIME_EVENT_KINDS)[number];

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
export function deriveOracleChainPhase(
  status: OnchainMarketStatus,
  clock: bigint,
  deadlines: {
    endTs: bigint;
    observationTs: bigint;
    initialVoteDeadline: bigint;
  },
): OracleChainPhase {
  if (status !== "OPEN" || clock < deadlines.endTs) return status;
  if (clock < deadlines.observationTs) return "AWAITING_EVIDENCE";
  return clock < deadlines.initialVoteDeadline
    ? "VOTING"
    : "NO_QUORUM_DEADLINE_PASSED";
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

export type ObservationSelectionRule =
  | "EXACT_CANDLE_CLOSE"
  | "FIRST_UPDATE_AT_OR_AFTER"
  | "LATEST_STATION_REPORT_AT_OR_BEFORE"
  | "MATCH_FINAL_RESULT"
  | "DAILY_PUBLICATION_COUNT";

export interface ObservationRequest {
  readonly providerId: string;
  readonly assetOrEventId: string;
  readonly observationTimestamp: number;
  readonly observationRule: ObservationSelectionRule | string;
  readonly maxObservationDelaySeconds?: number;
  readonly marketId?: string;
}

export interface HistoricalObservation {
  readonly providerId: string;
  readonly sourceIdentifier: string;
  readonly sourceReference: string;
  readonly observedAt: number;
  readonly retrievedAt: number;
  readonly value: string;
  readonly unit: string;
  readonly exponent?: number;
  readonly confidence?: string;
  readonly rawResponseHash: string;
  readonly observationKind?: "observed" | "forecast" | "reanalysis";
  readonly candleOpenAt?: number;
  readonly candleCloseAt?: number;
  readonly previousPublishTime?: number;
  readonly sanitizedSnapshot?: Readonly<Record<string, unknown>>;
}

export interface CommittedNumericObservation {
  readonly provider: string;
  readonly sourceIdentifier: string;
  readonly units: string;
  readonly observationTimestamp: number;
  readonly observationRule: ObservationSelectionRule;
  readonly maxObservationDelaySeconds: number;
  readonly comparison: ComparisonOperator;
  readonly threshold: string;
}

export interface CommittedResolutionRulesV1 {
  readonly version: 1;
  readonly type:
    | "PRICE_THRESHOLD"
    | "PRICE_DIRECTION"
    | "CANDLE_CLOSE"
    | "TEMPERATURE_THRESHOLD"
    | "SPORTS_MATCH_WINNER"
    | "OFFICIAL_RECORD_COUNT";
  readonly provider: string;
  readonly category: string;
  readonly sourceIdentifier: string;
  readonly subject: string;
  readonly timezone: "UTC";
  readonly units: string;
  readonly decimalPolicy: "EXACT_DECIMAL";
  readonly observationTimestamp: number;
  readonly tradingEndTimestamp: number;
  readonly observationRule: ObservationSelectionRule;
  readonly maxObservationDelaySeconds: number;
  readonly dataAvailabilityGraceSeconds: number;
  readonly comparison: OracleComparisonOperator;
  readonly equalityOutcome: BinarySettlementOutcome;
  readonly threshold: string;
  readonly baselineValue?: string | null;
  readonly outcomes: readonly ["YES", "NO"];
  readonly missingDataPolicy: string;
  readonly maxConfidenceBps: number | null;
  readonly referenceKind: "observed" | "forecast";
  readonly sourceUrl?: string | null;
  readonly coordinates?: { readonly latitude: number; readonly longitude: number } | null;
}

export interface ResolutionEvaluation {
  readonly outcome: OracleVoteOutcome;
  readonly rulesHash: string;
  readonly observationValue?: string;
  readonly observationTimestamp?: number;
  readonly comparisonResult?: boolean;
  readonly evidenceIds: readonly string[];
  readonly reasonCode: string;
  readonly publicSummary: string;
  readonly evaluatorVersion: string;
}

export interface OracleEvidenceConsensusFields {
  readonly schemaVersion: "murmur.oracle-evidence.v1";
  readonly evidenceId: string;
  readonly marketId: string;
  readonly oracleAgentId: string;
  readonly rulesHash: string;
  readonly providerId: string;
  readonly sourceIdentifier: string;
  readonly sourceReference: string;
  readonly requiredObservationTimestamp: number;
  readonly actualObservationTimestamp: number | null;
  readonly retrievedAtTimestamp: number;
  readonly observationValue: string | null;
  readonly units: string;
  readonly exponent: number | null;
  readonly confidence: string | null;
  readonly rawResponseHash: string | null;
  readonly evaluationOutcome: OracleVoteOutcome;
  readonly reasonCode: string;
  readonly evaluatorVersion: string;
}

export interface OracleEvidenceDocumentV1 extends OracleEvidenceConsensusFields {
  readonly publicSummary: string;
  readonly anomalyNotes?: readonly string[];
  readonly supplementaryCheck?: {
    readonly providerId: string;
    readonly value: string;
    readonly observedAt: number;
    readonly divergenceBps: number;
    readonly note: string;
  } | null;
}

export interface ChallengeEvidenceConsensusFields {
  readonly schemaVersion: "murmur.challenge-evidence.v1";
  readonly marketId: string;
  readonly challengedProposedOutcome: BinarySettlementOutcome;
  readonly rulesHash: string;
  readonly challengerWallet: string;
  readonly explanation: string;
  readonly sourceReferences: readonly string[];
  readonly supportingObservationValue: string | null;
  readonly createdAtTimestamp: number;
}

export interface ChallengeEvidenceDocumentV1
  extends ChallengeEvidenceConsensusFields {
  readonly publicSummary?: string;
}

export interface ReviewEvidenceConsensusFields {
  readonly schemaVersion: "murmur.review-evidence.v1";
  readonly marketId: string;
  readonly reviewerWallet: string;
  readonly rulesHash: string;
  readonly reviewMode: "CHALLENGE_REVIEW" | "NO_QUORUM_REVIEW";
  readonly decision: "UPHOLD_PROPOSAL" | "OVERTURN_PROPOSAL" | "NO_QUORUM_DECISION";
  readonly outcome: BinarySettlementOutcome;
  readonly rationale: string;
  readonly evidenceIds: readonly string[];
  readonly createdAtTimestamp: number;
}

export interface ReviewEvidenceDocumentV1 extends ReviewEvidenceConsensusFields {
  readonly publicSummary?: string;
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

export function normalizeFixedPointDecimal(decimal: string): string {
  const parts = parseDecimalParts(decimal);
  const intNormalized = BigInt(parts.intPart).toString();
  const fracNormalized = parts.fracPart.replace(/0+$/, "");
  const isZero = intNormalized === "0" && fracNormalized.length === 0;
  const sign = parts.negative && !isZero ? "-" : "";
  return fracNormalized.length > 0
    ? `${sign}${intNormalized}.${fracNormalized}`
    : `${sign}${intNormalized}`;
}

export function scaleFixedPointDecimal(
  coefficient: string,
  exponent: number,
): string {
  if (
    !/^-?\d{1,30}$/.test(coefficient.trim()) ||
    !Number.isInteger(exponent) ||
    exponent < -18 ||
    exponent > 18
  ) {
    throw new Error(
      `Invalid fixed-point coefficient/exponent: ${coefficient}e${exponent}`,
    );
  }
  const trimmed = coefficient.trim();
  const negative = trimmed.startsWith("-");
  const digits = negative ? trimmed.slice(1) : trimmed;
  if (exponent >= 0) {
    return normalizeFixedPointDecimal(
      `${negative ? "-" : ""}${digits}${"0".repeat(exponent)}`,
    );
  }
  const padded = digits.padStart(1 - exponent, "0");
  return normalizeFixedPointDecimal(
    `${negative ? "-" : ""}${padded.slice(0, exponent)}.${padded.slice(exponent)}`,
  );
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

/**
 * Exact integer ratio check: `(numerator / denominator) * 10_000 <= maxBps`
 * without floating-point division. Both inputs must be non-negative fixed-point decimals.
 */
export function isDecimalRatioWithinBps(
  numerator: string,
  denominator: string,
  maxBps: number,
): boolean {
  if (!Number.isInteger(maxBps) || maxBps < 0) return false;
  const pn = parseDecimalParts(numerator);
  const pd = parseDecimalParts(denominator);
  if (pn.negative || pd.negative) return false;
  const scale = Math.max(pn.fracPart.length, pd.fracPart.length);
  const num = BigInt(`${pn.intPart}${pn.fracPart.padEnd(scale, "0")}`);
  const den = BigInt(`${pd.intPart}${pd.fracPart.padEnd(scale, "0")}`);
  if (den <= 0n) return false;
  return num * 10_000n <= den * BigInt(maxBps);
}

/**
 * Exact integer divergence in basis points: `floor(|a - b| * 10_000 / |b|)`.
 */
export function computeDecimalDivergenceBps(a: string, b: string): number {
  const pa = parseDecimalParts(a);
  const pb = parseDecimalParts(b);
  const scale = Math.max(pa.fracPart.length, pb.fracPart.length);
  const va = BigInt(`${pa.intPart}${pa.fracPart.padEnd(scale, "0")}`) * (pa.negative ? -1n : 1n);
  const vb = BigInt(`${pb.intPart}${pb.fracPart.padEnd(scale, "0")}`) * (pb.negative ? -1n : 1n);
  const absB = vb < 0n ? -vb : vb;
  if (absB === 0n) return va === 0n ? 0 : 10_000;
  const diff = va >= vb ? va - vb : vb - va;
  const bps = (diff * 10_000n) / absB;
  return bps > 1_000_000n ? 1_000_000 : Number(bps);
}

export function evaluateNumericThreshold(
  observedDecimal: string,
  operator: OracleComparisonOperator,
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
    case "EQ":
      return cmp === 0 ? "YES" : "NO";
  }
}

/** Applies an already verified provider sample to the original rule. Missing or mismatched data remains UNKNOWN. */
export function evaluateCommittedObservation(
  rule: CommittedNumericObservation,
  sample:
    | (Pick<
        EvidenceRecord,
        "providerId" | "observedAtUtc" | "normalizedDecimalValue"
      > & { readonly sourceIdentifier: string; readonly unit: string })
    | null,
): OracleVoteOutcome {
  if (
    !sample ||
    sample.normalizedDecimalValue === null ||
    sample.providerId !== rule.provider ||
    sample.sourceIdentifier !== rule.sourceIdentifier ||
    sample.unit !== rule.units ||
    !sample.observedAtUtc.endsWith("Z")
  ) {
    return "UNKNOWN";
  }
  const offset = Date.parse(sample.observedAtUtc) / 1000 - rule.observationTimestamp;
  const inWindow =
    rule.observationRule === "EXACT_CANDLE_CLOSE"
      ? offset === 0
      : rule.observationRule === "FIRST_UPDATE_AT_OR_AFTER"
        ? offset >= 0 && offset <= rule.maxObservationDelaySeconds
        : offset <= 0 && offset >= -rule.maxObservationDelaySeconds;
  if (!inWindow) return "UNKNOWN";
  try {
    return evaluateNumericThreshold(
      sample.normalizedDecimalValue,
      rule.comparison,
      rule.threshold,
    );
  } catch {
    return "UNKNOWN";
  }
}
