import type { ReleaseReadinessGates } from "@murmur/core";
import type {
  BinarySettlementOutcome,
  OracleVoteOutcome,
  OracleWorkflowState,
  ResolutionEvaluation,
} from "@murmur/oracle";

export const ORACLE_COUNCIL_IDS = [
  "oracle-alpha",
  "oracle-beta",
  "oracle-gamma",
] as const;

export type OracleAgentId = (typeof ORACLE_COUNCIL_IDS)[number];

export const ORACLE_AGENT_INDEX: Readonly<Record<OracleAgentId, number>> =
  Object.freeze({
    "oracle-alpha": 4,
    "oracle-beta": 5,
    "oracle-gamma": 6,
  });

export interface OracleVoteExecutionResult {
  readonly agentId: OracleAgentId;
  readonly marketId: string;
  readonly state: OracleWorkflowState;
  readonly outcome: OracleVoteOutcome | null;
  readonly evidenceHash: string | null;
  readonly txSignature: string | null;
  readonly reasonCode: string;
  readonly publicSummary: string;
}

export interface VigilAuditFinding {
  readonly marketId: string;
  readonly auditedAtUtc: string;
  readonly onchainStatus: string;
  readonly rulesHashValid: boolean;
  readonly expectedOutcome: OracleVoteOutcome;
  readonly evaluationReasonCode: string;
  readonly inconsistentVotes: readonly {
    readonly voterWallet: string;
    readonly submittedOutcome: string;
    readonly evidenceHash: string;
    readonly evidenceHashVerified: boolean;
    readonly issue: string;
  }[];
  readonly challengeRecommended: boolean;
  readonly settlementMismatch: boolean;
  readonly anomalies: readonly string[];
  readonly summary: string;
}

export interface AppealReviewPackage {
  readonly marketId: string;
  readonly title: string;
  readonly marketRecordPda: string;
  readonly upstreamMarket: string;
  readonly stage: string;
  readonly onchainStatus: string;
  readonly status: string;
  readonly reviewMode: "CHALLENGE_REVIEW" | "NO_QUORUM_REVIEW";
  readonly appealAuthority: string;
  readonly council: readonly string[];
  readonly rulesHash: string;
  readonly rulesHashVerified: boolean;
  readonly canonicalRulesText: string;
  readonly resolutionRules: unknown;
  readonly proposedOutcome: OracleVoteOutcome | null;
  readonly appealDeadline: string | null;
  readonly bondPolicy: {
    readonly amountMicro: string;
    readonly dispositionIfUpheldTimely: "FORFEIT_TREASURY";
    readonly dispositionIfOverturned: "REFUND_CHALLENGER";
    readonly dispositionAfterAppealDeadline: "REFUND_CHALLENGER";
    readonly currentDisposition: string | null;
    readonly currentEligible: boolean;
    readonly claimed: boolean;
  };
  readonly oracleVotes: readonly {
    readonly voter: string;
    readonly outcome: string | null;
    readonly evidenceHash: string;
    readonly submittedAt: string | null;
    readonly evidenceVerified: boolean;
    readonly evidenceSummary: string | null;
  }[];
  readonly challenge: {
    readonly address: string;
    readonly challenger: string;
    readonly evidenceHash: string;
    readonly submittedAt: string | null;
    readonly evidenceDocument: unknown | null;
    readonly evidenceVerified: boolean;
    readonly offchainEvidenceMissing: boolean;
  } | null;
  readonly deterministicReevaluation: ResolutionEvaluation | null;
  readonly vigilAudit: VigilAuditFinding | null;
}

export interface ReleaseGateCheckItem {
  readonly id: string;
  readonly title: string;
  readonly status: "PASS" | "BLOCKED" | "FAIL" | "DEFERRED";
  readonly detail: string;
}

export interface ReleaseReadinessReport {
  readonly evaluatedAtUtc: string;
  readonly runtimeStage: "qa" | "public";
  readonly autonomousExecutionEnabled: boolean;
  readonly releaseReady: boolean;
  readonly gates: ReleaseReadinessGates;
  readonly items: readonly ReleaseGateCheckItem[];
  readonly recommendation: "STAY_IN_QA" | "ELIGIBLE_FOR_OPERATOR_APPROVAL";
}

export type AppealDecision =
  | "UPHOLD_PROPOSAL"
  | "OVERTURN_PROPOSAL"
  | "NO_QUORUM_DECISION";

export function deriveReviewOutcomeFromDecision(params: {
  readonly reviewMode: "CHALLENGE_REVIEW" | "NO_QUORUM_REVIEW";
  readonly proposedOutcome: OracleVoteOutcome | null;
  readonly decision: AppealDecision;
  readonly explicitOutcome?: BinarySettlementOutcome;
}): BinarySettlementOutcome {
  if (params.reviewMode === "NO_QUORUM_REVIEW") {
    if (!params.explicitOutcome) {
      throw new Error("NO_QUORUM_REVIEW_REQUIRES_EXPLICIT_BINARY_OUTCOME");
    }
    return params.explicitOutcome;
  }
  if (params.proposedOutcome !== "YES" && params.proposedOutcome !== "NO") {
    throw new Error("PROPOSED_OUTCOME_NOT_BINARY");
  }
  if (params.decision === "UPHOLD_PROPOSAL") {
    return params.proposedOutcome;
  }
  if (params.decision === "OVERTURN_PROPOSAL") {
    return params.proposedOutcome === "YES" ? "NO" : "YES";
  }
  throw new Error("INVALID_CHALLENGE_REVIEW_DECISION");
}
