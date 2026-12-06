import type { MurmurDatabase, Prisma } from "@murmur/database";
import {
  fetchHistoricalObservationWithRetry,
  type HistoricalFetchOptions,
} from "@murmur/data-providers";
import {
  evaluateResolution,
  parseCommittedResolutionRules,
  verifyCommittedRulesHash,
  type HistoricalObservation,
} from "@murmur/oracle";
import type { HttpSolanaRpcClient } from "@murmur/solana/client";
import { readOracleState } from "../api/oracle-state";
import type { RuntimeConfig } from "../config";
import type { OracleRuntimeConfig } from "./config";
import { getPublicEvidenceByHash } from "./evidence-store";
import type { VigilAuditFinding } from "./types";

export function createVigilAuditor(deps: {
  readonly db: MurmurDatabase;
  readonly runtime: RuntimeConfig;
  readonly config: OracleRuntimeConfig;
  readonly rpc: HttpSolanaRpcClient;
  readonly fetchObservation?: (
    req: Parameters<typeof fetchHistoricalObservationWithRetry>[0],
    opts: HistoricalFetchOptions,
  ) => Promise<HistoricalObservation | null>;
}) {
  const { db, runtime, config, rpc } = deps;
  const fetchObs = deps.fetchObservation ?? fetchHistoricalObservationWithRetry;

  /**
   * Audit a governed market's on-chain oracle votes, evidence commitments, deadlines,
   * and upstream settlement consistency. Vigil is a non-signing supporting service:
   * it NEVER spends treasury funds or submits transactions.
   */
  async function auditMarket(marketId: string): Promise<VigilAuditFinding> {
    const market = await db.prisma.market.findUniqueOrThrow({
      where: { id: marketId },
      include: {
        proposal: {
          select: {
            canonicalRulesText: true,
            resolutionRulesJson: true,
            selectedMechanism: true,
          },
        },
      },
    });
    const oracle = await readOracleState(rpc, market);
    const auditedAtUtc = new Date().toISOString();
    const anomalies: string[] = [];

    const rulesCheck = await verifyCommittedRulesHash(
      market.proposal.resolutionRulesJson,
      oracle.rulesHash,
    );
    if (!rulesCheck.verified) {
      anomalies.push("COMMITTED_RULES_HASH_MISMATCH");
    }

    let observation: HistoricalObservation | null = null;
    if (rulesCheck.verified) {
      try {
        const parsedRules = parseCommittedResolutionRules(
          market.proposal.resolutionRulesJson,
        );
        observation = await fetchObs(
          {
            providerId: parsedRules.provider,
            assetOrEventId: parsedRules.sourceIdentifier,
            observationTimestamp: parsedRules.observationTimestamp,
            observationRule: parsedRules.observationRule,
            maxObservationDelaySeconds: parsedRules.maxObservationDelaySeconds,
            marketId: market.id,
          },
          {
            pythApiUrl: config.pythApiUrl,
            pythApiKey: config.pythApiKey,
            maxRetries: 2,
          },
        ).catch(() => null);
      } catch {
        anomalies.push("INVALID_COMMITTED_RULES_SCHEMA");
      }
    }

    const evaluation = evaluateResolution({
      rules: market.proposal.resolutionRulesJson,
      rulesHash: rulesCheck.computedSha256,
      expectedRulesHash: oracle.rulesHash,
      observation,
      evidenceIds: observation ? [observation.rawResponseHash] : [],
    });

    const inconsistentVotes: Array<{
      voterWallet: string;
      submittedOutcome: string;
      evidenceHash: string;
      evidenceHashVerified: boolean;
      issue: string;
    }> = [];

    for (const vote of oracle.votes) {
      const stored = await getPublicEvidenceByHash(db, vote.evidenceHash);
      const evidenceHashVerified = Boolean(stored?.verified);
      if (!stored) {
        inconsistentVotes.push({
          voterWallet: vote.voter,
          submittedOutcome: vote.outcome ?? "UNKNOWN",
          evidenceHash: vote.evidenceHash,
          evidenceHashVerified: false,
          issue: "OFFCHAIN_EVIDENCE_DOCUMENT_MISSING",
        });
        anomalies.push(`MISSING_VOTE_EVIDENCE:${vote.voter}`);
        continue;
      }
      if (!evidenceHashVerified) {
        inconsistentVotes.push({
          voterWallet: vote.voter,
          submittedOutcome: vote.outcome ?? "UNKNOWN",
          evidenceHash: vote.evidenceHash,
          evidenceHashVerified: false,
          issue: "EVIDENCE_HASH_INTEGRITY_FAILED",
        });
        anomalies.push(`CORRUPT_VOTE_EVIDENCE:${vote.voter}`);
      }
      if (
        (evaluation.outcome === "YES" || evaluation.outcome === "NO") &&
        vote.outcome &&
        vote.outcome !== evaluation.outcome
      ) {
        inconsistentVotes.push({
          voterWallet: vote.voter,
          submittedOutcome: vote.outcome,
          evidenceHash: vote.evidenceHash,
          evidenceHashVerified,
          issue: `VOTE_DISAGREES_WITH_DETERMINISTIC_RESULT:${evaluation.outcome}`,
        });
        anomalies.push(`INCONSISTENT_VOTE:${vote.voter}:${vote.outcome}!=${evaluation.outcome}`);
      }
    }

    const settlementMismatch = oracle.settlement === "MISMATCH";
    if (settlementMismatch) {
      anomalies.push("UPSTREAM_SETTLEMENT_MISMATCH");
    }

    if (oracle.status === "NO_QUORUM_DEADLINE_PASSED") {
      anomalies.push("NO_QUORUM_ESCALATION_DUE");
    }
    if (
      oracle.onchainStatus === "DISPUTED" &&
      oracle.appealDeadline &&
      oracle.clockAt &&
      Date.parse(oracle.clockAt) >= Date.parse(oracle.appealDeadline)
    ) {
      anomalies.push("APPEAL_TIMEOUT_DUE");
    }

    const challengeRecommended =
      oracle.onchainStatus === "PROPOSED" &&
      (evaluation.outcome === "YES" || evaluation.outcome === "NO") &&
      oracle.proposedOutcome !== null &&
      oracle.proposedOutcome !== evaluation.outcome;

    const summary = settlementMismatch
      ? `CRITICAL: Settlement mismatch detected between Murmur (${oracle.finalOutcome ?? "none"}) and PREDICT (${oracle.upstreamOutcome ?? "unresolved"}).`
      : challengeRecommended
        ? `Vigil recommends human/authorized challenge: proposed ${oracle.proposedOutcome} disagrees with deterministic re-evaluation ${evaluation.outcome} (${evaluation.reasonCode}).`
        : anomalies.length > 0
          ? `Vigil detected ${anomalies.length} audit anomaly(ies): ${anomalies.slice(0, 3).join(", ")}.`
          : `Vigil audit clean (${oracle.onchainStatus}, deterministic=${evaluation.outcome}).`;

    const finding: VigilAuditFinding = {
      marketId: market.id,
      auditedAtUtc,
      onchainStatus: oracle.onchainStatus,
      rulesHashValid: rulesCheck.verified,
      expectedOutcome: evaluation.outcome,
      evaluationReasonCode: evaluation.reasonCode,
      inconsistentVotes,
      challengeRecommended,
      settlementMismatch,
      anomalies,
      summary,
    };

    const auditBucket = Math.floor(Date.now() / 60_000);
    await db.prisma.$transaction(async (tx) => {
      await tx.agentDecision.create({
        data: {
          agentId: "vigil",
          marketId: market.id,
          decisionType: "VIGIL_AUDIT",
          action: settlementMismatch
            ? "CRITICAL_INCIDENT"
            : challengeRecommended
              ? "RECOMMEND_CHALLENGE"
              : "AUDIT_OK",
          rationale: summary,
          policyApproved: !settlementMismatch && !challengeRecommended,
          policyReason: anomalies[0] ?? "CLEAN",
        },
      });
      await tx.agentMemory.create({
        data: {
          agentId: "vigil",
          topic: `oracle:audit:${market.id}`,
          summary,
          metadataJson: finding as unknown as Prisma.InputJsonValue,
        },
      });
      const eventType = settlementMismatch
        ? "oracle.settlement_mismatch"
        : challengeRecommended
          ? "vigil.challenge_recommended"
          : "vigil.audit_completed";
      const eventId = `vigil:audit:${market.id}:${oracle.onchainStatus}:${eventType}:${auditBucket}`;
      await tx.activityEvent.upsert({
        where: { eventId },
        update: {},
        create: {
          eventId,
          agentId: "vigil",
          marketId: market.id,
          stage: runtime.appStage,
          type: eventType,
          payloadJson: {
            onchainStatus: oracle.onchainStatus,
            expectedOutcome: evaluation.outcome,
            challengeRecommended,
            settlementMismatch,
            anomalyCount: anomalies.length,
            summary,
          },
        },
      });
    });

    return finding;
  }

  return { auditMarket };
}
