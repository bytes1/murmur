import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { MurmurDatabase } from "@murmur/database";
import type { ExecutionPlan, MarketEngine } from "@murmur/market-engine";
import {
  buildChallengeResolutionInstruction,
  buildClaimChallengeBondInstruction,
  decodeSplTokenAccountAmount,
  derivePredictAta,
  encodeBytesToBase64,
  hexToFixedBytes32,
  PREDICT_DEVNET_CONFIG,
  PublicKey,
  SOLANA_DEVNET_GENESIS_HASH,
  SOLANA_MAX_LEGACY_TX_BYTES,
  Transaction,
  type HttpSolanaRpcClient,
} from "@murmur/solana/client";
import type { ChallengeEvidenceDocumentV1 } from "@murmur/oracle";
import type { RuntimeConfig } from "../config";
import { emitOracleAppealReviewed } from "../inngest/client";
import {
  acceptsWalletProof,
  marketReference,
  publicMarketWhere,
  validateExternalTransaction,
} from "../api/human-trading";
import { readOracleState } from "../api/oracle-state";
import {
  getPublicEvidenceByHash,
  listMarketEvidence,
  persistChallengeEvidence,
  validatePublicEvidenceUrl,
} from "./evidence-store";
import type { OracleRuntimeService } from "./scheduler";
import { ORACLE_COUNCIL_IDS } from "./types";

const publicKeyText = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const signatureText = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
const idText = z.string().regex(/^[a-zA-Z0-9_-]{1,88}$/);
const packet = z.string().max(1644).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const proofSchema = z.object({
  id: z.string().uuid(),
  signature: z.string().length(88).regex(/^[A-Za-z0-9+/]{86}==$/),
});
const submitSchema = z.object({
  id: z.string().uuid(),
  signedTransaction: packet,
});

const governanceActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("submit_challenge"),
    wallet: publicKeyText,
    marketId: idText,
    explanation: z.string().trim().min(12).max(600),
    sourceReferences: z.array(z.string().trim().max(400)).max(3).default([]),
    supportingObservationValue: z
      .string()
      .trim()
      .regex(/^-?\d{1,30}(\.\d{1,18})?$/)
      .nullable()
      .optional(),
  }),
  z.object({
    kind: z.literal("claim_bond"),
    wallet: publicKeyText,
    marketId: idText,
  }),
  z.object({
    kind: z.literal("resolve_challenge"),
    wallet: publicKeyText,
    marketId: idText,
    decision: z.enum([
      "UPHOLD_PROPOSAL",
      "OVERTURN_PROPOSAL",
      "NO_QUORUM_DECISION",
    ]),
    explicitOutcome: z.enum(["YES", "NO"]).optional(),
    rationale: z.string().trim().min(12).max(600),
  }),
]);

type GovernanceAction = z.infer<typeof governanceActionSchema>;
const ORACLE_ACTION_PREFIX = "oracle-human:";
const PENDING_STATES = ["SUBMITTED", "TIMEOUT_UNKNOWN", "EXPIRED_UNKNOWN"];
const VALID_ORACLE_ACTIVITY_AGENTS = new Set<string>([
  ...ORACLE_COUNCIL_IDS,
  "vigil",
]);

function verifyAdminSecret(
  expectedSecret: string | null,
  providedHeader: string | undefined,
): "ok" | "unconfigured" | "unauthorized" {
  if (!expectedSecret || expectedSecret.length < 16) return "unconfigured";
  if (!providedHeader) return "unauthorized";
  const token = providedHeader.startsWith("Bearer ")
    ? providedHeader.slice(7).trim()
    : providedHeader.trim();
  if (!token) return "unauthorized";
  const a = createHash("sha256").update(expectedSecret, "utf8").digest();
  const b = createHash("sha256").update(token, "utf8").digest();
  return timingSafeEqual(a, b) ? "ok" : "unauthorized";
}

function buildGovernanceChallengeMessage(
  origin: string,
  id: string,
  expires: number,
  action: GovernanceAction,
): string {
  const details =
    action.kind === "submit_challenge"
      ? `Submit bonded challenge on ${action.marketId}\nWarning: challenge bond is forfeited to treasury if original proposal is upheld by a timely review.`
      : action.kind === "claim_bond"
        ? `Claim eligible challenge bond for ${action.marketId} to fixed contract beneficiary`
        : `Submit independent appeal review (${action.decision}${action.explicitOutcome ? ` -> ${action.explicitOutcome}` : ""}) on ${action.marketId}`;
  return [
    "Murmur requests authorization for a Solana devnet governance action.",
    `Origin: ${origin}`,
    `Wallet: ${action.wallet}`,
    details,
    `Nonce: ${id}`,
    `Expires: ${new Date(expires).toISOString()}`,
  ].join("\n");
}

function createRateLimiter(limitPerMinute: number) {
  const buckets = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    if (buckets.size > 1024) buckets.clear();
    const fresh = (buckets.get(key) ?? []).filter((ts) => now - ts < 60_000);
    if (fresh.length >= limitPerMinute) {
      buckets.set(key, fresh);
      return false;
    }
    fresh.push(now);
    buckets.set(key, fresh);
    return true;
  };
}

export function createOracleApiRoutes(deps: {
  readonly config: RuntimeConfig;
  readonly db: MurmurDatabase;
  readonly rpc: HttpSolanaRpcClient;
  readonly engine: MarketEngine;
  readonly service: OracleRuntimeService;
  readonly allowLocalnetGenesis?: boolean;
}) {
  const { config, db, rpc, engine, service } = deps;
  const app = new Hono();
  const readLimiter = createRateLimiter(120);
  const actionLimiter = createRateLimiter(24);
  const challenges = new Map<
    string,
    { action: GovernanceAction; message: string; expires: number }
  >();
  const plans = new Map<
    string,
    {
      action: GovernanceAction;
      plan: ExecutionPlan;
      evidenceHash?: string;
      expires: number;
    }
  >();

  async function findGovernedMarket(idOrAddress: string, allowCrossStage = false) {
    if (!idText.safeParse(idOrAddress).success) return null;
    return db.prisma.market.findFirst({
      where: {
        ...publicMarketWhere(allowCrossStage ? undefined : config.appStage),
        marketRecordPda: { not: null },
        OR: [
          { id: idOrAddress },
          { chainAddress: idOrAddress },
          { upstreamMarketId: idOrAddress },
        ],
      },
      include: {
        proposal: {
          select: {
            canonicalRulesText: true,
            resolutionRulesJson: true,
            selectedMechanism: true,
          },
        },
        resolution: true,
        challenge: true,
      },
    });
  }

  async function assertCluster() {
    if (deps.allowLocalnetGenesis) return;
    if ((await rpc.getGenesisHash()) !== SOLANA_DEVNET_GENESIS_HASH) {
      throw new Error("DEVNET_REQUIRED");
    }
  }

  app.use("/api/markets/:id/*", async (c, next) => {
    const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    if (!readLimiter(ip)) return c.json({ error: "Rate limit reached." }, 429);
    await next();
  });

  // 1. Public lifecycle & evidence read endpoints (Section 43)
  app.get("/api/markets/:id/resolution", async (c) => {
    const market = await findGovernedMarket(c.req.param("id"), true);
    if (!market) return c.json({ error: "Governed market not found." }, 404);
    try {
      const [oracle, evidences, latestAudit] = await Promise.all([
        readOracleState(rpc, market),
        listMarketEvidence(db, market.id, 30),
        db.prisma.agentMemory.findFirst({
          where: { agentId: "vigil", topic: `oracle:audit:${market.id}` },
          orderBy: { createdAt: "desc" },
          select: { metadataJson: true, createdAt: true },
        }),
      ]);
      const lifecycleLabel =
        oracle.settlement === "MISMATCH"
          ? "SETTLEMENT_MISMATCH"
          : oracle.settlement === "VERIFIED"
            ? "REDEMPTION_AVAILABLE"
            : oracle.status;
      return c.json(
        {
          marketId: market.id,
          stage: market.stage,
          lifecycleLabel,
          redemptionAvailable: oracle.settlement === "VERIFIED",
          oracle,
          persistedResolution: market.resolution
            ? {
                status: market.resolution.status,
                finalizeTxSignature: market.resolution.finalizeTxSignature,
                settleTxSignature: market.resolution.settleTxSignature,
              }
            : null,
          evidences,
          vigilAudit: latestAudit?.metadataJson ?? null,
          freshness: { slot: oracle.slot, clockAt: oracle.clockAt },
        },
        200,
        { "Cache-Control": "public, max-age=8" },
      );
    } catch {
      return c.json({ error: "On-chain resolution state unavailable." }, 503);
    }
  });

  app.get("/api/markets/:id/oracle-votes", async (c) => {
    const market = await findGovernedMarket(c.req.param("id"), true);
    if (!market) return c.json({ error: "Governed market not found." }, 404);
    try {
      const [oracle, dbVotes] = await Promise.all([
        readOracleState(rpc, market),
        db.prisma.oracleVote.findMany({
          where: { marketId: market.id },
          orderBy: { submittedAtUtc: "asc" },
          select: {
            voterAgentId: true,
            voterWallet: true,
            outcome: true,
            evidenceHash: true,
            txSignature: true,
            submittedAtUtc: true,
          },
        }),
      ]);
      const byWallet = new Map(dbVotes.map((v) => [v.voterWallet, v]));
      return c.json(
        {
          marketId: market.id,
          quorum: oracle.quorum,
          tallies: oracle.tallies,
          council: oracle.council,
          votes: oracle.votes.map((vote) => ({
            ...vote,
            agentId: byWallet.get(vote.voter)?.voterAgentId ?? null,
            txSignature: byWallet.get(vote.voter)?.txSignature ?? null,
          })),
        },
        200,
        { "Cache-Control": "public, max-age=8" },
      );
    } catch {
      return c.json({ error: "Oracle votes unavailable." }, 503);
    }
  });

  app.get("/api/markets/:id/evidence", async (c) => {
    const market = await findGovernedMarket(c.req.param("id"), true);
    if (!market) return c.json({ error: "Governed market not found." }, 404);
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? 25) || 25));
    const evidences = await listMarketEvidence(db, market.id, limit);
    return c.json({ marketId: market.id, rulesHash: market.rulesHash, evidences });
  });

  app.get("/api/evidence/:hash", async (c) => {
    const hash = c.req.param("hash").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      return c.json({ error: "Invalid SHA-256 evidence hash." }, 400);
    }
    const evidence = await getPublicEvidenceByHash(db, hash, config.appStage);
    if (!evidence) return c.json({ error: "Evidence document not found." }, 404);
    return c.json(
      { evidence },
      200,
      { "Cache-Control": "public, max-age=60" },
    );
  });

  app.get("/api/markets/:id/challenge", async (c) => {
    const market = await findGovernedMarket(c.req.param("id"), true);
    if (!market) return c.json({ error: "Governed market not found." }, 404);
    try {
      const oracle = await readOracleState(rpc, market);
      const evidence = oracle.challenge
        ? await getPublicEvidenceByHash(db, oracle.challenge.evidenceHash)
        : null;
      return c.json({
        marketId: market.id,
        onchainStatus: oracle.onchainStatus,
        proposedOutcome: oracle.proposedOutcome,
        challengeDeadline: oracle.challengeDeadline,
        challengeBondMicro: oracle.challengeBondMicro,
        appealAuthority: oracle.appealAuthority,
        challenge: oracle.challenge,
        persistedChallenge: market.challenge
          ? {
              challengeTxSignature: market.challenge.challengeTxSignature,
              reviewTxSignature: market.challenge.reviewTxSignature,
              bondClaimTxSignature: market.challenge.bondClaimTxSignature,
            }
          : null,
        evidence,
      });
    } catch {
      return c.json({ error: "Challenge state unavailable." }, 503);
    }
  });

  app.get("/api/markets/:id/settlement", async (c) => {
    const market = await findGovernedMarket(c.req.param("id"), true);
    if (!market) return c.json({ error: "Governed market not found." }, 404);
    try {
      const oracle = await readOracleState(rpc, market);
      return c.json({
        marketId: market.id,
        authorityMode: market.authorityMode,
        onchainStatus: oracle.onchainStatus,
        settlement: oracle.settlement,
        finalOutcome: oracle.finalOutcome,
        upstreamOutcome: oracle.upstreamOutcome,
        settledAt: oracle.settledAt,
        finalizeTxSignature: market.resolution?.finalizeTxSignature ?? null,
        settleTxSignature: market.resolution?.settleTxSignature ?? null,
        bond: oracle.challenge?.bond ?? null,
      });
    } catch {
      return c.json({ error: "Settlement state unavailable." }, 503);
    }
  });

  app.get("/api/markets/:id/redemption", async (c) => {
    const market = await findGovernedMarket(c.req.param("id"), true);
    if (!market) return c.json({ error: "Governed market not found." }, 404);
    const walletParam = c.req.query("wallet")?.trim();
    if (walletParam && !publicKeyText.safeParse(walletParam).success) {
      return c.json({ error: "Invalid wallet query parameter." }, 400);
    }
    try {
      const oracle = await readOracleState(rpc, market);
      const redeemable = oracle.settlement === "VERIFIED";
      let walletPosition: {
        wallet: string;
        yesSharesMicro: string;
        noSharesMicro: string;
        claimableMicro: string;
      } | null = null;
      if (walletParam) {
        const [pos] = await engine.getPositions(walletParam, [
          marketReference(engine, market),
        ]);
        walletPosition = {
          wallet: walletParam,
          yesSharesMicro: (pos?.yesSharesMicro ?? 0n).toString(),
          noSharesMicro: (pos?.noSharesMicro ?? 0n).toString(),
          claimableMicro: redeemable
            ? (pos?.claimableMicro ?? 0n).toString()
            : "0",
        };
      }
      return c.json({
        marketId: market.id,
        settlement: oracle.settlement,
        winningOutcome: redeemable ? oracle.finalOutcome : null,
        redemptionAvailable: redeemable,
        walletPosition,
      });
    } catch {
      return c.json({ error: "Redemption eligibility unavailable." }, 503);
    }
  });

  app.get("/api/oracles/:id/activity", async (c) => {
    const agentId = c.req.param("id").trim().toLowerCase();
    if (!VALID_ORACLE_ACTIVITY_AGENTS.has(agentId)) {
      return c.json({ error: "Oracle agent not found." }, 404);
    }
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? 20) || 20));
    const [decisions, tasks, activity] = await Promise.all([
      db.prisma.agentDecision.findMany({
        where: { agentId },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      db.prisma.agentTask.findMany({
        where: { agentId },
        orderBy: { updatedAt: "desc" },
        take: limit,
        select: {
          id: true,
          jobName: true,
          status: true,
          lastError: true,
          attempts: true,
          payloadJson: true,
          resultJson: true,
          updatedAt: true,
        },
      }),
      db.prisma.activityEvent.findMany({
        where: { agentId, stage: config.appStage },
        orderBy: { sequence: "desc" },
        take: limit,
      }),
    ]);
    return c.json({
      agentId,
      decisions,
      tasks,
      activity: activity.map((e) => ({
        ...e,
        sequence: e.sequence.toString(),
        createdAt: e.createdAt.toISOString(),
      })),
    });
  });

  app.get("/api/oracle/health", async (c) => {
    try {
      return c.json(await service.getHealth(), 200, {
        "Cache-Control": "no-store",
      });
    } catch {
      return c.json({ error: "Oracle health check unavailable." }, 503);
    }
  });

  // 2. External wallet governance actions: challenge_resolution, claim_challenge_bond, resolve_challenge
  //    Always preserves lawful existing-market challenge, review, and bond recovery!
  app.use("/api/oracle/actions/*", bodyLimit({ maxSize: 8192 }));
  app.use("/api/oracle/actions/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (c.req.method === "POST" && c.req.header("Origin") !== config.allowedOrigin) {
      return c.json({ error: "Unrecognized governance action origin." }, 403);
    }
    const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    if (!actionLimiter(ip)) return c.json({ error: "Too many governance requests." }, 429);
    await next();
  });

  app.post("/api/oracle/actions/challenge", async (c) => {
    const parsed = governanceActionSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Invalid governance action request." }, 400);
    }
    const action = parsed.data;
    try {
      const pk = new PublicKey(action.wallet);
      if (!PublicKey.isOnCurve(pk.toBytes())) throw new Error("OFF_CURVE");
      if (action.kind === "submit_challenge") {
        action.sourceReferences.forEach(validatePublicEvidenceUrl);
      }
    } catch {
      return c.json({ error: "Invalid wallet address or public evidence URL." }, 400);
    }
    const now = Date.now();
    for (const [k, v] of challenges) if (v.expires <= now) challenges.delete(k);
    for (const [k, v] of plans) if (v.expires <= now) plans.delete(k);
    const id = randomUUID();
    const expires = now + 120_000;
    const message = buildGovernanceChallengeMessage(
      config.allowedOrigin,
      id,
      expires,
      action,
    );
    challenges.set(id, { action, message, expires });
    return c.json({ id, message, expires });
  });

  app.post("/api/oracle/actions/prepare", async (c) => {
    const parsed = proofSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid authorization proof." }, 400);
    const entry = challenges.get(parsed.data.id);
    if (!entry || entry.expires <= Date.now()) {
      return c.json({ error: "Governance authorization expired." }, 403);
    }
    const walletKey = new PublicKey(entry.action.wallet);
    if (
      !acceptsWalletProof(
        walletKey,
        entry.message,
        Buffer.from(parsed.data.signature, "base64"),
      )
    ) {
      return c.json({ error: "Wallet signature verification failed." }, 403);
    }
    challenges.delete(parsed.data.id);

    try {
      await assertCluster();
      const market = await findGovernedMarket(entry.action.marketId, true);
      if (!market) return c.json({ error: "Governed market not found." }, 404);
      const oracle = await readOracleState(rpc, market);
      const recordKey = new PublicKey(oracle.marketRecord);

      let plan: ExecutionPlan;
      let evidenceHash: string | undefined;

      if (entry.action.kind === "submit_challenge") {
        if (
          oracle.onchainStatus !== "PROPOSED" ||
          (oracle.proposedOutcome !== "YES" && oracle.proposedOutcome !== "NO") ||
          !oracle.challengeDeadline
        ) {
          return c.json({ error: "Market is not open for challenge." }, 409);
        }
        const clockMs = oracle.clockAt ? Date.parse(oracle.clockAt) : Date.now();
        if (clockMs >= Date.parse(oracle.challengeDeadline)) {
          return c.json({ error: "Challenge window has already expired." }, 409);
        }
        if (oracle.challenge) {
          return c.json({ error: "A challenge already exists on-chain for this market." }, 409);
        }
        const collateralAta = derivePredictAta(
          new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint),
          walletKey,
          false,
        );
        const [sol, ataAcc] = await Promise.all([
          rpc.getBalance(entry.action.wallet),
          rpc.getAccountInfoBase64(collateralAta.toBase58(), "confirmed"),
        ]);
        if (sol <= 0) {
          return c.json({ error: "Fund this wallet with devnet SOL for rent and fees." }, 409);
        }
        const balanceMicro = ataAcc.value
          ? decodeSplTokenAccountAmount(Buffer.from(ataAcc.value.data[0], "base64"))
          : 0n;
        if (balanceMicro < BigInt(oracle.challengeBondMicro)) {
          return c.json(
            { error: `Insufficient mUSDC collateral. Required bond: ${oracle.challengeBondMicro} micro-mUSDC.` },
            409,
          );
        }

        const doc: ChallengeEvidenceDocumentV1 = {
          schemaVersion: "murmur.challenge-evidence.v1",
          marketId: market.id,
          challengedProposedOutcome: oracle.proposedOutcome,
          rulesHash: oracle.rulesHash,
          challengerWallet: entry.action.wallet,
          explanation: entry.action.explanation,
          sourceReferences: entry.action.sourceReferences,
          supportingObservationValue: entry.action.supportingObservationValue ?? null,
          createdAtTimestamp: Math.floor(Date.now() / 1000),
          publicSummary: entry.action.explanation.slice(0, 200),
        };
        const persisted = await persistChallengeEvidence({ db, document: doc });
        evidenceHash = persisted.evidenceHash;

        const ix = buildChallengeResolutionInstruction({
          marketRecord: recordKey,
          challenger: walletKey,
          evidenceHash: hexToFixedBytes32(evidenceHash, "challengeEvidenceHash"),
        });
        const bh = await rpc.getLatestBlockhash("confirmed");
        const tx = new Transaction({
          feePayer: walletKey,
          recentBlockhash: bh.blockhash,
        }).add(ix);
        const wire = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
        if (wire.length > SOLANA_MAX_LEGACY_TX_BYTES) {
          return c.json({ error: "Challenge transaction exceeds legacy limit." }, 500);
        }
        const sim = await rpc.simulateTransactionBase64(encodeBytesToBase64(wire), {
          replaceRecentBlockhash: false,
          sigVerify: false,
        });
        if (sim.err) {
          return c.json({ error: "Challenge simulation failed on Solana devnet." }, 409);
        }
        plan = {
          idempotencyKey: `oracle-challenge:${market.id}:${entry.action.wallet}:${parsed.data.id}`,
          mechanism: "AMM",
          description: `Submit bonded challenge (${oracle.challengeBondMicro} micro-mUSDC)`,
          serializedTransactionBase64: encodeBytesToBase64(wire),
          serializedMessageBase64: encodeBytesToBase64(tx.serializeMessage()),
          serializedByteLength: wire.length,
          fitsLegacyPacketLimit: true,
          requiredSigners: [entry.action.wallet],
          estimatedComputeUnits: sim.unitsConsumed ?? 60_000,
          recentBlockhash: bh.blockhash,
          lastValidBlockHeight: bh.lastValidBlockHeight,
        };
      } else if (entry.action.kind === "claim_bond") {
        if (!oracle.challenge) {
          return c.json({ error: "No challenge record exists for this market." }, 404);
        }
        if (oracle.challenge.bond.claimed) {
          return c.json({ error: "Challenge bond has already been claimed." }, 409);
        }
        if (!oracle.challenge.bond.eligible || !oracle.challenge.bond.beneficiary) {
          return c.json({ error: "Challenge bond is not yet eligible for withdrawal." }, 409);
        }
        const ix = buildClaimChallengeBondInstruction({
          payer: walletKey,
          marketRecord: recordKey,
          beneficiary: new PublicKey(oracle.challenge.bond.beneficiary),
        });
        const bh = await rpc.getLatestBlockhash("confirmed");
        const tx = new Transaction({
          feePayer: walletKey,
          recentBlockhash: bh.blockhash,
        }).add(ix);
        const wire = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
        const sim = await rpc.simulateTransactionBase64(encodeBytesToBase64(wire), {
          replaceRecentBlockhash: false,
          sigVerify: false,
        });
        if (sim.err) {
          return c.json({ error: "Bond claim simulation failed on Solana devnet." }, 409);
        }
        plan = {
          idempotencyKey: `oracle-bond:${market.id}:${entry.action.wallet}:${parsed.data.id}`,
          mechanism: "AMM",
          description: `Claim challenge bond to ${oracle.challenge.bond.beneficiary}`,
          serializedTransactionBase64: encodeBytesToBase64(wire),
          serializedMessageBase64: encodeBytesToBase64(tx.serializeMessage()),
          serializedByteLength: wire.length,
          fitsLegacyPacketLimit: wire.length <= SOLANA_MAX_LEGACY_TX_BYTES,
          requiredSigners: [entry.action.wallet],
          estimatedComputeUnits: sim.unitsConsumed ?? 60_000,
          recentBlockhash: bh.blockhash,
          lastValidBlockHeight: bh.lastValidBlockHeight,
        };
      } else {
        const prepared = await service.appealReview.prepareReviewTransaction({
          marketId: market.id,
          reviewerWallet: entry.action.wallet,
          decision: entry.action.decision,
          explicitOutcome: entry.action.explicitOutcome,
          rationale: entry.action.rationale,
        });
        const sim = await rpc.simulateTransactionBase64(
          prepared.plan.serializedTransactionBase64!,
          { replaceRecentBlockhash: false, sigVerify: false },
        );
        if (sim.err) {
          return c.json({ error: "Appeal review simulation failed on Solana devnet." }, 409);
        }
        plan = prepared.plan;
        evidenceHash = prepared.reviewEvidenceHash;
      }

      const expires = Date.now() + 60_000;
      plans.set(parsed.data.id, { action: entry.action, plan, evidenceHash, expires });
      return c.json({
        kind: "transaction" as const,
        id: parsed.data.id,
        transaction: plan.serializedTransactionBase64,
        lastValidBlockHeight: plan.lastValidBlockHeight,
        evidenceHash: evidenceHash ?? null,
        expires,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Governance action preparation failed.";
      const status =
        msg === "UNAUTHORIZED_APPEAL_REVIEWER" || msg === "REVIEWER_COUNCIL_CONFLICT"
          ? 403
          : msg === "MARKET_NOT_IN_REVIEWABLE_STATE"
            ? 409
            : 400;
      return c.json({ error: msg }, status);
    }
  });

  app.post("/api/oracle/actions/submit", async (c) => {
    const parsed = submitSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid signed transaction." }, 400);
    const prepared = plans.get(parsed.data.id);
    if (!prepared || prepared.expires <= Date.now()) {
      return c.json({ error: "Governance transaction approval expired." }, 409);
    }
    let signed: ReturnType<typeof validateExternalTransaction>;
    try {
      signed = validateExternalTransaction(
        prepared.plan,
        parsed.data.signedTransaction,
        prepared.action.wallet,
      );
    } catch {
      return c.json({ error: "Signed transaction does not match approved governance plan." }, 403);
    }
    plans.delete(parsed.data.id);
    try {
      await assertCluster();
      if ((await rpc.getBlockHeight()) > prepared.plan.lastValidBlockHeight) {
        return c.json({ error: "Blockhash expired before broadcast." }, 409);
      }
      await db.prisma.transactionIntent.create({
        data: {
          idempotencyKey: ORACLE_ACTION_PREFIX + parsed.data.id,
          actorWallet: prepared.action.wallet,
          actionType: `ORACLE_${prepared.action.kind.toUpperCase()}`,
          marketId: prepared.action.marketId,
          signature: signed.signature,
          status: "SUBMITTED",
          lastValidBlockHeight: BigInt(prepared.plan.lastValidBlockHeight),
          metadataJson: {
            kind: prepared.action.kind,
            evidenceHash: prepared.evidenceHash ?? null,
          },
        },
      });
      const sent = await rpc.sendTransactionBase64(signed.bytes).catch(() => null);
      return c.json({
        signature: signed.signature,
        lastValidBlockHeight: prepared.plan.lastValidBlockHeight,
        status: sent === signed.signature ? "submitted" : "unknown",
      });
    } catch {
      return c.json({ error: "Failed to broadcast governance transaction." }, 503);
    }
  });

  app.get("/api/oracle/actions/status/:signature", async (c) => {
    const parsed = signatureText.safeParse(c.req.param("signature"));
    if (!parsed.success) return c.json({ error: "Invalid signature." }, 400);
    const signature = parsed.data;
    const intent = await db.prisma.transactionIntent.findUnique({ where: { signature } });
    if (!intent?.idempotencyKey.startsWith(ORACLE_ACTION_PREFIX)) {
      return c.json({ error: "Governance intent not found." }, 404);
    }
    if (intent.status === "CONFIRMED" || intent.status === "FAILED") {
      return c.json({ status: intent.status });
    }
    await assertCluster();
    const [observed] = await rpc.getSignatureStatuses([signature]);
    const expired = (await rpc.getBlockHeight()) > Number(intent.lastValidBlockHeight);
    const tx = !observed && expired ? await rpc.getTransactionSafe(signature) : null;
    const error = observed?.err || tx?.meta?.err;
    const status = error
      ? "FAILED"
      : observed?.confirmationStatus === "confirmed" ||
          observed?.confirmationStatus === "finalized" ||
          tx?.meta
        ? "CONFIRMED"
        : expired
          ? "EXPIRED_UNKNOWN"
          : "SUBMITTED";
    if (status !== intent.status) {
      await db.prisma.transactionIntent.updateMany({
        where: { id: intent.id, status: { in: PENDING_STATES } },
        data: { status, errorMessage: error ? "Solana rejected governance transaction." : null },
      });
      if (status === "CONFIRMED" && intent.marketId) {
        await service.settlementKeeper
          .processMarket(intent.marketId, { executeWrites: false })
          .catch(() => undefined);
        if (intent.actionType === "ORACLE_RESOLVE_CHALLENGE") {
          await emitOracleAppealReviewed({
            marketId: intent.marketId,
            reviewTxSignature: signature,
          });
        }
      }
    }
    return c.json({ status });
  });

  // 3. Protected operator & independent reviewer read/trigger routes (Section 28)
  app.use("/api/admin/oracle/*", async (c, next) => {
    const provided =
      c.req.header("Authorization") ?? c.req.header("x-admin-secret");
    const auth = verifyAdminSecret(service.config.adminSecret, provided);
    if (auth === "unconfigured") {
      return c.json({ error: "ADMIN_AUTH_NOT_CONFIGURED" }, 503);
    }
    if (auth !== "ok") return c.json({ error: "UNAUTHORIZED" }, 401);
    await next();
  });
  app.use("/api/admin/release-readiness", async (c, next) => {
    const provided =
      c.req.header("Authorization") ?? c.req.header("x-admin-secret");
    const auth = verifyAdminSecret(service.config.adminSecret, provided);
    if (auth === "unconfigured") {
      return c.json({ error: "ADMIN_AUTH_NOT_CONFIGURED" }, 503);
    }
    if (auth !== "ok") return c.json({ error: "UNAUTHORIZED" }, 401);
    await next();
  });

  app.get("/api/admin/oracle/reviews", async (c) => {
    const wallet = c.req.query("wallet")?.trim() || undefined;
    const reviews = await service.appealReview.listMarketsAwaitingReview(wallet);
    return c.json({ reviews });
  });

  app.get("/api/admin/oracle/reviews/:marketId", async (c) => {
    try {
      const reviewPackage = await service.appealReview.buildReviewPackage(
        c.req.param("marketId"),
      );
      return c.json({ reviewPackage });
    } catch {
      return c.json({ error: "Review package unavailable." }, 404);
    }
  });

  app.post("/api/admin/oracle/audit/:marketId", async (c) => {
    try {
      const finding = await service.vigil.auditMarket(c.req.param("marketId"));
      return c.json({ finding });
    } catch {
      return c.json({ error: "Vigil audit failed." }, 400);
    }
  });

  app.post("/api/admin/oracle/reconcile/:marketId", async (c) => {
    try {
      const result = await service.settlementKeeper.processMarket(
        c.req.param("marketId"),
        { executeWrites: false },
      );
      return c.json({ result });
    } catch {
      return c.json({ error: "Settlement reconciliation failed." }, 400);
    }
  });

  app.get("/api/admin/release-readiness", async (c) => {
    const health = await service.getHealth();
    return c.json({ releaseReadiness: health.releaseReadiness });
  });

  return app;
}
