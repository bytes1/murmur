import type { MurmurDatabase } from "@murmur/database";
import {
  fetchHistoricalObservationWithRetry,
  type HistoricalFetchOptions,
} from "@murmur/data-providers";
import {
  evaluateResolution,
  parseCommittedResolutionRules,
  verifyCommittedRulesHash,
  type BinarySettlementOutcome,
  type HistoricalObservation,
  type ReviewEvidenceDocumentV1,
} from "@murmur/oracle";
import {
  buildResolveChallengeInstruction,
  encodeBytesToBase64,
  hexToFixedBytes32,
  PublicKey,
  SOLANA_MAX_LEGACY_TX_BYTES,
  Transaction,
  type HttpSolanaRpcClient,
} from "@murmur/solana/client";
import type { ExecutionPlan } from "@murmur/market-engine";
import { readOracleState } from "../api/oracle-state";
import type { RuntimeConfig } from "../config";
import type { OracleRuntimeConfig } from "./config";
import {
  getPublicEvidenceByHash,
  listMarketEvidence,
  persistReviewEvidence,
} from "./evidence-store";
import {
  deriveReviewOutcomeFromDecision,
  type AppealDecision,
  type AppealReviewPackage,
  type VigilAuditFinding,
} from "./types";

export function createAppealReviewService(deps: {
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

  async function listMarketsAwaitingReview(reviewerWallet?: string) {
    const markets = await db.prisma.market.findMany({
      where: {
        isSmokeTest: false,
        publishedAt: { not: null },
        marketRecordPda: { not: null },
        onchainStatus: { in: ["DISPUTED", "ESCALATED"] },
      },
      orderBy: { updatedAt: "asc" },
      take: 30,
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
    const items = [];
    for (const market of markets) {
      const oracle = await readOracleState(rpc, market).catch(() => null);
      if (!oracle) continue;
      if (
        oracle.onchainStatus !== "DISPUTED" &&
        oracle.onchainStatus !== "ESCALATED"
      ) {
        continue;
      }
      if (reviewerWallet && oracle.appealAuthority !== reviewerWallet) {
        continue;
      }
      items.push({
        marketId: market.id,
        title: market.title,
        stage: market.stage,
        onchainStatus: oracle.onchainStatus,
        reviewMode: oracle.challenge ? "CHALLENGE_REVIEW" : "NO_QUORUM_REVIEW",
        proposedOutcome: oracle.proposedOutcome,
        appealAuthority: oracle.appealAuthority,
        appealDeadline: oracle.appealDeadline,
        challengeBondMicro: oracle.challengeBondMicro,
      });
    }
    return items;
  }

  async function buildReviewPackage(marketId: string): Promise<AppealReviewPackage> {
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
    const rulesCheck = await verifyCommittedRulesHash(
      market.proposal.resolutionRulesJson,
      oracle.rulesHash,
    );

    const oracleVotes = await Promise.all(
      oracle.votes.map(async (vote) => {
        const stored = await getPublicEvidenceByHash(db, vote.evidenceHash);
        const doc = stored?.document as { publicSummary?: string } | null | undefined;
        return {
          voter: vote.voter,
          outcome: vote.outcome ?? null,
          evidenceHash: vote.evidenceHash,
          submittedAt: vote.submittedAt,
          evidenceVerified: Boolean(stored?.verified),
          evidenceSummary: doc?.publicSummary ?? null,
        };
      }),
    );

    let challengeBlock: AppealReviewPackage["challenge"] = null;
    if (oracle.challenge) {
      const stored = await getPublicEvidenceByHash(db, oracle.challenge.evidenceHash);
      challengeBlock = {
        address: oracle.challenge.address,
        challenger: oracle.challenge.challenger,
        evidenceHash: oracle.challenge.evidenceHash,
        submittedAt: oracle.challenge.submittedAt,
        evidenceDocument: stored?.document ?? null,
        evidenceVerified: Boolean(stored?.verified),
        offchainEvidenceMissing: !stored,
      };
    }

    let deterministicReevaluation = null;
    if (rulesCheck.verified) {
      try {
        const parsed = parseCommittedResolutionRules(
          market.proposal.resolutionRulesJson,
        );
        const obs = await fetchObs(
          {
            providerId: parsed.provider,
            assetOrEventId: parsed.sourceIdentifier,
            observationTimestamp: parsed.observationTimestamp,
            observationRule: parsed.observationRule,
            maxObservationDelaySeconds: parsed.maxObservationDelaySeconds,
            marketId: market.id,
          },
          {
            pythApiUrl: config.pythApiUrl,
            pythApiKey: config.pythApiKey,
            maxRetries: 1,
          },
        ).catch(() => null);
        deterministicReevaluation = evaluateResolution({
          rules: market.proposal.resolutionRulesJson,
          rulesHash: rulesCheck.computedSha256,
          expectedRulesHash: oracle.rulesHash,
          observation: obs,
          evidenceIds: obs ? [obs.rawResponseHash] : [],
        });
      } catch {
        deterministicReevaluation = null;
      }
    }

    const latestVigil = await db.prisma.agentMemory.findFirst({
      where: { agentId: "vigil", topic: `oracle:audit:${market.id}` },
      orderBy: { createdAt: "desc" },
      select: { metadataJson: true },
    });

    return {
      marketId: market.id,
      title: market.title,
      marketRecordPda: oracle.marketRecord,
      upstreamMarket: oracle.upstreamMarket,
      stage: market.stage,
      onchainStatus: oracle.onchainStatus,
      status: oracle.status,
      reviewMode: oracle.challenge ? "CHALLENGE_REVIEW" : "NO_QUORUM_REVIEW",
      appealAuthority: oracle.appealAuthority,
      council: oracle.council,
      rulesHash: oracle.rulesHash,
      rulesHashVerified: rulesCheck.verified,
      canonicalRulesText: market.proposal.canonicalRulesText,
      resolutionRules: market.proposal.resolutionRulesJson,
      proposedOutcome: oracle.proposedOutcome,
      appealDeadline: oracle.appealDeadline,
      bondPolicy: {
        amountMicro: oracle.challengeBondMicro,
        dispositionIfUpheldTimely: "FORFEIT_TREASURY",
        dispositionIfOverturned: "REFUND_CHALLENGER",
        dispositionAfterAppealDeadline: "REFUND_CHALLENGER",
        currentDisposition: oracle.challenge?.bond.disposition ?? null,
        currentEligible: oracle.challenge?.bond.eligible ?? false,
        claimed: oracle.challenge?.bond.claimed ?? false,
      },
      oracleVotes,
      challenge: challengeBlock,
      deterministicReevaluation,
      vigilAudit: (latestVigil?.metadataJson as unknown as VigilAuditFinding | null) ?? null,
    };
  }

  /**
   * Prepare & simulate an unsigned `resolve_challenge` transaction for the snapshotted
   * independent appeal authority wallet. Never signs on the reviewer's behalf.
   */
  async function prepareReviewTransaction(params: {
    readonly marketId: string;
    readonly reviewerWallet: string;
    readonly decision: AppealDecision;
    readonly explicitOutcome?: BinarySettlementOutcome;
    readonly rationale: string;
  }): Promise<{
    readonly plan: ExecutionPlan;
    readonly reviewEvidenceHash: string;
    readonly resolvedOutcome: BinarySettlementOutcome;
    readonly reviewMode: "CHALLENGE_REVIEW" | "NO_QUORUM_REVIEW";
  }> {
    const market = await db.prisma.market.findUniqueOrThrow({
      where: { id: params.marketId },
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
    if (
      oracle.onchainStatus !== "DISPUTED" &&
      oracle.onchainStatus !== "ESCALATED"
    ) {
      throw new Error("MARKET_NOT_IN_REVIEWABLE_STATE");
    }
    if (oracle.appealAuthority !== params.reviewerWallet) {
      throw new Error("UNAUTHORIZED_APPEAL_REVIEWER");
    }
    if (oracle.council.includes(params.reviewerWallet)) {
      throw new Error("REVIEWER_COUNCIL_CONFLICT");
    }

    const reviewMode: "CHALLENGE_REVIEW" | "NO_QUORUM_REVIEW" = oracle.challenge
      ? "CHALLENGE_REVIEW"
      : "NO_QUORUM_REVIEW";
    const resolvedOutcome = deriveReviewOutcomeFromDecision({
      reviewMode,
      proposedOutcome: oracle.proposedOutcome,
      decision: params.decision,
      explicitOutcome: params.explicitOutcome,
    });

    const marketEvidences = await listMarketEvidence(db, market.id, 25);
    const reviewDoc: ReviewEvidenceDocumentV1 = {
      schemaVersion: "murmur.review-evidence.v1",
      marketId: market.id,
      reviewerWallet: params.reviewerWallet,
      rulesHash: oracle.rulesHash,
      reviewMode,
      decision: params.decision,
      outcome: resolvedOutcome,
      rationale: params.rationale.trim(),
      evidenceIds: marketEvidences.map((e) => e.evidenceHash).slice(0, 12),
      createdAtTimestamp: Math.floor(Date.now() / 1000),
      publicSummary: `${params.decision} -> ${resolvedOutcome}: ${params.rationale.trim().slice(0, 180)}`,
    };
    const persisted = await persistReviewEvidence({ db, document: reviewDoc });

    const reviewerKey = new PublicKey(params.reviewerWallet);
    const ix = buildResolveChallengeInstruction({
      marketRecord: new PublicKey(oracle.marketRecord),
      reviewer: reviewerKey,
      outcome: resolvedOutcome,
      evidenceHash: hexToFixedBytes32(persisted.evidenceHash, "reviewEvidenceHash"),
    });
    const bh = await rpc.getLatestBlockhash("confirmed");
    const tx = new Transaction({
      feePayer: reviewerKey,
      recentBlockhash: bh.blockhash,
    }).add(ix);
    const wire = tx.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });
    const message = tx.serializeMessage();
    if (wire.length > SOLANA_MAX_LEGACY_TX_BYTES) {
      throw new Error("REVIEW_TX_EXCEEDS_LEGACY_LIMIT");
    }

    const plan: ExecutionPlan = {
      idempotencyKey: `oracle-review:${market.id}:${params.reviewerWallet}:${Date.now()}`,
      mechanism: "AMM",
      description: `Resolve challenge (${params.decision} -> ${resolvedOutcome})`,
      serializedTransactionBase64: encodeBytesToBase64(wire),
      serializedMessageBase64: encodeBytesToBase64(message),
      serializedByteLength: wire.length,
      fitsLegacyPacketLimit: wire.length <= SOLANA_MAX_LEGACY_TX_BYTES,
      requiredSigners: [params.reviewerWallet],
      estimatedComputeUnits: 40_000,
      recentBlockhash: bh.blockhash,
      lastValidBlockHeight: bh.lastValidBlockHeight,
    };

    // Audit record for every review preparation attempt
    await db.prisma.activityEvent.create({
      data: {
        type: "oracle.appeal_review_prepared",
        agentId: "keeper",
        marketId: market.id,
        stage: runtime.appStage,
        payloadJson: {
          reviewerWallet: params.reviewerWallet,
          reviewMode,
          decision: params.decision,
          outcome: resolvedOutcome,
          reviewEvidenceHash: persisted.evidenceHash,
        },
      },
    });

    return {
      plan,
      reviewEvidenceHash: persisted.evidenceHash,
      resolvedOutcome,
      reviewMode,
    };
  }

  return {
    listMarketsAwaitingReview,
    buildReviewPackage,
    prepareReviewTransaction,
  };
}
