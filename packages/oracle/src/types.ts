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

export interface EvidenceRecord {
  readonly id: string;
  readonly marketId: string;
  readonly providerId: string;
  readonly sourceUrl: string;
  readonly observedAtUtc: string;
  readonly rawBytesSha256: string;
  readonly normalizedDecimalValue: string | null;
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
