import type { LanguageModel } from "ai";
import type { MurmurDatabase } from "@murmur/database";
import { HttpSolanaRpcClient } from "@murmur/solana/client";
import type { BootAssertionResult } from "../agents/boot-assertions";
import type { Keeper } from "../agents/keeper";
import { readOracleState } from "../api/oracle-state";
import type { RuntimeConfig } from "../config";
import { MURMUR_QUEUES, type MurmurDurableScheduler } from "../scheduler/boss";
import { createAppealReviewService } from "./appeal-review";
import type { OracleRuntimeConfig } from "./config";
import { createOracleCouncilRuntime } from "./council-workflows";
import { createAgentRedemptionService } from "./redemption";
import { evaluateReleaseReadiness } from "./release-readiness";
import { createSettlementKeeper } from "./settlement-keeper";
import { ORACLE_COUNCIL_IDS, type OracleAgentId } from "./types";
import { createVigilAuditor } from "./vigil";

export interface OracleRuntimeService {
  readonly config: OracleRuntimeConfig;
  readonly council: ReturnType<typeof createOracleCouncilRuntime>;
  readonly vigil: ReturnType<typeof createVigilAuditor>;
  readonly settlementKeeper: ReturnType<typeof createSettlementKeeper>;
  readonly appealReview: ReturnType<typeof createAppealReviewService>;
  readonly redemption: ReturnType<typeof createAgentRedemptionService>;
  discoverAndSchedule(
    scheduler: MurmurDurableScheduler,
  ): Promise<{ scanned: number; scheduledJobs: number }>;
  getHealth(): Promise<Record<string, unknown>>;
}

export function createOracleRuntimeService(deps: {
  readonly db: MurmurDatabase;
  readonly runtime: RuntimeConfig;
  readonly config: OracleRuntimeConfig;
  readonly boot: BootAssertionResult;
  readonly keeper: Keeper;
  readonly rpc?: HttpSolanaRpcClient;
  readonly summaryModel?: LanguageModel | null;
}): OracleRuntimeService {
  const rpc =
    deps.rpc ?? new HttpSolanaRpcClient({ endpoint: deps.runtime.orbitflareRpcUrl });

  const council = createOracleCouncilRuntime({
    db: deps.db,
    runtime: deps.runtime,
    config: deps.config,
    boot: deps.boot,
    keeper: deps.keeper,
    rpc,
    summaryModel: deps.summaryModel ?? null,
  });

  const vigil = createVigilAuditor({
    db: deps.db,
    runtime: deps.runtime,
    config: deps.config,
    rpc,
  });

  const settlementKeeper = createSettlementKeeper({
    db: deps.db,
    runtime: deps.runtime,
    config: deps.config,
    rpc,
  });

  const appealReview = createAppealReviewService({
    db: deps.db,
    runtime: deps.runtime,
    config: deps.config,
    rpc,
  });

  const redemption = createAgentRedemptionService({
    db: deps.db,
    runtime: deps.runtime,
    boot: deps.boot,
    rpc,
  });

  async function discoverAndSchedule(
    scheduler: MurmurDurableScheduler,
  ): Promise<{ scanned: number; scheduledJobs: number }> {
    const markets = await deps.db.prisma.market.findMany({
      where: {
        isSmokeTest: false,
        publishedAt: { not: null },
        marketRecordPda: { not: null },
        OR: [
          { onchainStatus: { not: "SETTLED" } },
          { challenge: { bondClaimed: false } },
        ],
      },
      orderBy: [{ tradingEndAtUtc: "asc" }, { id: "asc" }],
      take: 40,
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

    let scheduledJobs = 0;
    const nowMs = Date.now();
    const bucket = Math.floor(nowMs / 60_000);

    for (const market of markets) {
      const oracle = await readOracleState(rpc, market).catch(() => null);
      if (!oracle) continue;
      await settlementKeeper.syncOnchainToDb(market, oracle).catch(() => undefined);

      // Stop automated scheduling for critical mismatch incidents
      if (oracle.settlement === "MISMATCH") {
        await scheduler.enqueueDeduplicated(
          MURMUR_QUEUES.ORACLE_AUDIT,
          `audit:mismatch:${market.id}:${bucket}`,
          { marketId: market.id },
        );
        scheduledJobs++;
        continue;
      }

      const obsMs = oracle.observationAt
        ? Date.parse(oracle.observationAt)
        : market.observationAtUtc.getTime();
      const voteDeadlineMs = oracle.initialVoteDeadline
        ? Date.parse(oracle.initialVoteDeadline)
        : obsMs + 600_000;

      // 1. OPEN markets: schedule independent Alpha, Beta, Gamma votes at observation timestamp
      //    and deadline-aware no-quorum escalation check at initialVoteDeadline.
      if (oracle.onchainStatus === "OPEN") {
        if (deps.config.evaluationEnabled) {
          const startAfter =
            obsMs > nowMs ? new Date(obsMs + 2_000) : undefined;
          for (const agentId of ORACLE_COUNCIL_IDS) {
            await scheduler.enqueueDeduplicated(
              MURMUR_QUEUES.ORACLE_VOTE,
              `vote:${market.id}:${agentId}:${Math.floor(nowMs / 30_000)}`,
              { marketId: market.id, agentId },
              startAfter ? { startAfter } : {},
            );
            scheduledJobs++;
          }
        }
        const escalateStart =
          voteDeadlineMs > nowMs ? new Date(voteDeadlineMs + 2_000) : undefined;
        await scheduler.enqueueDeduplicated(
          MURMUR_QUEUES.ORACLE_TIMEOUT,
          `timeout:no-quorum:${market.id}:${Math.floor(voteDeadlineMs / 1000)}`,
          { marketId: market.id, reason: "no_quorum" },
          escalateStart ? { startAfter: escalateStart } : {},
        );
        scheduledJobs++;
      }

      // 2. PROPOSED markets: audit with Vigil & schedule unchallenged settlement right at challengeDeadline.
      if (oracle.onchainStatus === "PROPOSED") {
        await scheduler.enqueueDeduplicated(
          MURMUR_QUEUES.ORACLE_AUDIT,
          `audit:proposed:${market.id}:${bucket}`,
          { marketId: market.id },
        );
        scheduledJobs++;
        if (oracle.challengeDeadline) {
          const deadlineMs = Date.parse(oracle.challengeDeadline);
          const settleStart =
            deadlineMs > nowMs ? new Date(deadlineMs + 2_000) : undefined;
          await scheduler.enqueueDeduplicated(
            MURMUR_QUEUES.ORACLE_SETTLE,
            `settle:unchallenged:${market.id}:${Math.floor(deadlineMs / 1000)}`,
            { marketId: market.id },
            settleStart ? { startAfter: settleStart } : {},
          );
          scheduledJobs++;
        }
      }

      // 3. DISPUTED markets: audit & schedule appeal-timeout check at exact appealDeadline.
      if (oracle.onchainStatus === "DISPUTED") {
        await scheduler.enqueueDeduplicated(
          MURMUR_QUEUES.ORACLE_AUDIT,
          `audit:disputed:${market.id}:${bucket}`,
          { marketId: market.id },
        );
        scheduledJobs++;
        if (oracle.appealDeadline) {
          const appealMs = Date.parse(oracle.appealDeadline);
          const timeoutStart =
            appealMs > nowMs ? new Date(appealMs + 2_000) : undefined;
          await scheduler.enqueueDeduplicated(
            MURMUR_QUEUES.ORACLE_TIMEOUT,
            `timeout:appeal:${market.id}:${Math.floor(appealMs / 1000)}`,
            { marketId: market.id, reason: "appeal_timeout" },
            timeoutStart ? { startAfter: timeoutStart } : {},
          );
          scheduledJobs++;
        }
      }

      // 4. REVIEWED markets: immediately eligible for atomic PDA finalization + settlement.
      if (oracle.onchainStatus === "REVIEWED") {
        await scheduler.enqueueDeduplicated(
          MURMUR_QUEUES.ORACLE_SETTLE,
          `settle:reviewed:${market.id}`,
          { marketId: market.id },
        );
        scheduledJobs++;
      }

      // 5. SETTLED markets: schedule Bull/Bear winning redemption check & unclaimed bond reconciliation.
      if (oracle.settlement === "VERIFIED") {
        await scheduler.enqueueDeduplicated(
          MURMUR_QUEUES.ORACLE_REDEEM,
          `redeem:agents:${market.id}:${Math.floor(nowMs / 300_000)}`,
          { marketId: market.id },
        );
        scheduledJobs++;
        if (oracle.challenge?.bond.eligible && !oracle.challenge.bond.claimed) {
          await scheduler.enqueueDeduplicated(
            MURMUR_QUEUES.ORACLE_SETTLE,
            `bond:claim:${market.id}:${bucket}`,
            { marketId: market.id, claimEligibleBond: true },
          );
          scheduledJobs++;
        }
      }
    }

    return { scanned: markets.length, scheduledJobs };
  }

  async function getHealth() {
    const [readiness, unresolvedMarkets, disputedMarkets, mismatchMarkets, recentTasks] =
      await Promise.all([
        evaluateReleaseReadiness({
          db: deps.db,
          runtime: deps.runtime,
          boot: deps.boot,
          rpc,
          keeper: deps.keeper,
        }),
        deps.db.prisma.market.count({
          where: {
            isSmokeTest: false,
            publishedAt: { not: null },
            marketRecordPda: { not: null },
            onchainStatus: { not: "SETTLED" },
          },
        }),
        deps.db.prisma.market.count({
          where: {
            isSmokeTest: false,
            publishedAt: { not: null },
            onchainStatus: { in: ["DISPUTED", "ESCALATED"] },
          },
        }),
        deps.db.prisma.market.count({
          where: { onchainStatus: "SETTLEMENT_MISMATCH" },
        }),
        deps.db.prisma.agentTask.groupBy({
          where: { jobName: MURMUR_QUEUES.ORACLE_VOTE },
          by: ["status"],
          _count: { _all: true },
        }),
      ]);

    return {
      status: mismatchMarkets > 0 ? "incident" : "ok",
      discoveryEnabled: deps.config.discoveryEnabled,
      evaluationEnabled: deps.config.evaluationEnabled,
      autonomousExecutionEnabled: deps.runtime.autonomousExecutionEnabled,
      keeperFeePayerConfigured: Boolean(deps.config.keeperFeePayer),
      appealAuthorityConfigured: Boolean(deps.config.appealAuthorityPubkey),
      unresolvedMarkets,
      disputedOrEscalatedMarkets: disputedMarkets,
      criticalMismatchIncidents: mismatchMarkets,
      voteWorkflowCounts: recentTasks,
      releaseReadiness: readiness,
    };
  }

  return {
    config: deps.config,
    council,
    vigil,
    settlementKeeper,
    appealReview,
    redemption,
    discoverAndSchedule,
    getHealth,
  };
}

export async function registerOracleRuntime(params: {
  readonly service: OracleRuntimeService;
  readonly scheduler: MurmurDurableScheduler;
  readonly bootLocked: boolean;
}) {
  const { service, scheduler, bootLocked } = params;
  const discoverQueue = MURMUR_QUEUES.ORACLE_DISCOVER;
  if (bootLocked) {
    await scheduler.boss.unschedule(discoverQueue).catch(() => undefined);
    return;
  }

  await scheduler.registerWorker<{ marketId: string; agentId: OracleAgentId }>(
    MURMUR_QUEUES.ORACLE_VOTE,
    async (jobs) => {
      for (const job of jobs) {
        await service.council.evaluateAndVote({
          agentId: job.data.agentId,
          marketId: job.data.marketId,
        });
      }
    },
    { batchSize: service.config.maxConcurrentJobs },
  );

  await scheduler.registerWorker<{ marketId: string }>(
    MURMUR_QUEUES.ORACLE_AUDIT,
    async (jobs) => {
      for (const job of jobs) {
        await service.vigil.auditMarket(job.data.marketId).catch(() => undefined);
      }
    },
  );

  await scheduler.registerWorker<{ marketId: string }>(
    MURMUR_QUEUES.ORACLE_TIMEOUT,
    async (jobs) => {
      for (const job of jobs) {
        await service.settlementKeeper.processMarket(job.data.marketId, {
          executeWrites: Boolean(service.config.keeperFeePayer),
        });
      }
    },
  );

  await scheduler.registerWorker<{
    marketId: string;
    claimEligibleBond?: boolean;
  }>(MURMUR_QUEUES.ORACLE_SETTLE, async (jobs) => {
    for (const job of jobs) {
      await service.settlementKeeper.processMarket(job.data.marketId, {
        executeWrites: Boolean(service.config.keeperFeePayer),
        claimEligibleBond: Boolean(job.data.claimEligibleBond),
      });
    }
  });

  await scheduler.registerWorker<{ marketId: string }>(
    MURMUR_QUEUES.ORACLE_REDEEM,
    async (jobs) => {
      for (const job of jobs) {
        for (const trader of ["bull", "bear"] as const) {
          await service.redemption
            .redeemAgentForMarket(trader, job.data.marketId)
            .catch(() => undefined);
        }
      }
    },
  );

  if (!service.config.discoveryEnabled) {
    await scheduler.boss.unschedule(discoverQueue).catch(() => undefined);
    return;
  }

  await scheduler.registerWorker(discoverQueue, async () => {
    await service.discoverAndSchedule(scheduler);
  });
  const mins = Math.max(1, Math.round(service.config.discoveryIntervalSeconds / 60));
  await scheduler.boss.schedule(discoverQueue, `*/${mins} * * * *`);
  await scheduler.enqueueDeduplicated(discoverQueue, "oracle:discover:startup", {});
}
