import { cron } from "inngest";
import type { AppStage } from "@murmur/core";
import { readOracleState } from "../api/oracle-state";
import { ORACLE_COUNCIL_IDS } from "../oracle/types";
import {
  murmurInngest,
  ORACLE_SWEEP_CRON,
  oracleAppealReviewedEvent,
  oracleMarketScheduledEvent,
  oracleSweepRequestedEvent,
  type OracleMarketScheduledData,
} from "./client";
import { withInngestContext, type InngestRuntimeContext } from "./context";

export interface OracleLifecycleStepTools {
  run<T>(id: string, fn: () => Promise<T> | T): Promise<T>;
  sleepUntil(id: string, time: Date | string): Promise<void>;
  waitForEvent(
    id: string,
    opts: {
      readonly event: string | typeof oracleAppealReviewedEvent;
      readonly timeout: Date | string | number;
      readonly match?: string;
    },
  ): Promise<unknown>;
  sendEvent(id: string, payload: unknown): Promise<unknown>;
}

export interface OracleSnapshot {
  readonly exists: boolean;
  readonly marketId: string;
  readonly stage: AppStage;
  readonly onchainStatus: string;
  readonly settlement: "PENDING" | "VERIFIED" | "MISMATCH";
  readonly observationAtIso: string | null;
  readonly initialVoteDeadlineIso: string | null;
  readonly challengeDeadlineIso: string | null;
  readonly appealDeadlineIso: string | null;
  readonly bondClaimPending: boolean;
}

const DEADLINE_BUFFER_MS = 3_000;

async function readMarketOracleSnapshot(
  ctx: InngestRuntimeContext,
  marketId: string,
): Promise<OracleSnapshot> {
  const market = await ctx.db.prisma.market.findUnique({
    where: { id: marketId },
    include: {
      proposal: {
        select: {
          canonicalRulesText: true,
          resolutionRulesJson: true,
          selectedMechanism: true,
        },
      },
      challenge: { select: { bondClaimed: true } },
    },
  });
  if (!market || !market.marketRecordPda) {
    return {
      exists: false,
      marketId,
      stage: ctx.runtime.appStage,
      onchainStatus: "MISSING",
      settlement: "PENDING",
      observationAtIso: null,
      initialVoteDeadlineIso: null,
      challengeDeadlineIso: null,
      appealDeadlineIso: null,
      bondClaimPending: false,
    };
  }
  const oracle = await readOracleState(ctx.rpc, market);
  await ctx.oracleService.settlementKeeper.syncOnchainToDb(market, oracle).catch(() => undefined);
  const bondClaimPending = Boolean(
    oracle.challenge && !oracle.challenge.bond.claimed,
  );
  return {
    exists: true,
    marketId: market.id,
    stage: market.stage as AppStage,
    onchainStatus: oracle.onchainStatus,
    settlement: oracle.settlement,
    observationAtIso: oracle.observationAt ?? market.observationAtUtc.toISOString(),
    initialVoteDeadlineIso: oracle.initialVoteDeadline ?? null,
    challengeDeadlineIso: oracle.challengeDeadline ?? null,
    appealDeadlineIso: oracle.appealDeadline ?? null,
    bondClaimPending,
  };
}

export interface OracleLifecycleResult {
  readonly marketId: string;
  readonly stage: AppStage;
  readonly finalStatus: string;
  readonly settlement: string;
  readonly votesAttempted: number;
  readonly redemptionsAttempted: number;
  readonly reason?: string;
}

export async function executeOracleLifecycle(params: {
  readonly eventData: OracleMarketScheduledData;
  readonly step: OracleLifecycleStepTools;
  readonly withContext?: typeof withInngestContext;
  readonly readSnapshot?: (ctx: InngestRuntimeContext, marketId: string) => Promise<OracleSnapshot>;
  readonly now?: () => Date;
}): Promise<OracleLifecycleResult> {
  const runWithCtx = params.withContext ?? withInngestContext;
  const loadSnapshot = params.readSnapshot ?? readMarketOracleSnapshot;
  const now = params.now ?? (() => new Date());
  const { marketId, stage } = params.eventData;
  let votesAttempted = 0;
  let redemptionsAttempted = 0;

  // Step 1: Load authoritative on-chain deadlines and status.
  let snapshot = await params.step.run("load-market-deadlines", async () =>
    runWithCtx({}, (ctx) => loadSnapshot(ctx, marketId)),
  );

  if (!snapshot.exists) {
    return {
      marketId,
      stage,
      finalStatus: "MISSING",
      settlement: "PENDING",
      votesAttempted,
      redemptionsAttempted,
      reason: "MARKET_NOT_FOUND",
    };
  }

  if (snapshot.settlement === "MISMATCH") {
    await params.step.run("audit-settlement-mismatch", async () =>
      runWithCtx({}, (ctx) => ctx.oracleService.vigil.auditMarket(marketId)),
    );
    return {
      marketId,
      stage: snapshot.stage,
      finalStatus: "SETTLEMENT_MISMATCH",
      settlement: "MISMATCH",
      votesAttempted,
      redemptionsAttempted,
      reason: "SETTLEMENT_MISMATCH",
    };
  }

  // Step 2: Sleep durably until committed UTC observation timestamp (even minutes after creation).
  const observationIso = snapshot.observationAtIso ?? params.eventData.observationAtUtc ?? null;
  if (snapshot.onchainStatus === "OPEN" && observationIso) {
    const obsMs = Date.parse(observationIso);
    if (Number.isFinite(obsMs) && obsMs > now().getTime()) {
      await params.step.sleepUntil(
        "wait-for-observation",
        new Date(obsMs + DEADLINE_BUFFER_MS),
      );
    }
  }

  // Step 3: Run each Oracle Council member in its own independent durable step.
  if (snapshot.onchainStatus === "OPEN") {
    for (const agentId of ORACLE_COUNCIL_IDS) {
      await params.step.run(`oracle-vote-${agentId}`, async () =>
        runWithCtx({}, (ctx) =>
          ctx.oracleService.council.evaluateAndVote({ agentId, marketId }),
        ),
      );
      votesAttempted += 1;
    }

    await params.step.run("vigil-audit-post-vote", async () =>
      runWithCtx({}, (ctx) => ctx.oracleService.vigil.auditMarket(marketId)),
    );

    snapshot = await params.step.run("inspect-post-vote-state", async () =>
      runWithCtx({}, (ctx) => loadSnapshot(ctx, marketId)),
    );
  }

  // Step 4A: No quorum reached before initial vote deadline -> sleep until deadline & escalate.
  if (snapshot.onchainStatus === "OPEN" && snapshot.initialVoteDeadlineIso) {
    const voteDeadlineMs = Date.parse(snapshot.initialVoteDeadlineIso);
    if (Number.isFinite(voteDeadlineMs) && voteDeadlineMs > now().getTime()) {
      await params.step.sleepUntil(
        "wait-initial-vote-deadline",
        new Date(voteDeadlineMs + DEADLINE_BUFFER_MS),
      );
    }
    await params.step.run("escalate-no-quorum", async () =>
      runWithCtx({}, (ctx) =>
        ctx.oracleService.settlementKeeper.processMarket(marketId, {
          executeWrites: Boolean(ctx.oracleConfig.keeperFeePayer),
        }),
      ),
    );
    snapshot = await params.step.run("inspect-post-no-quorum", async () =>
      runWithCtx({}, (ctx) => loadSnapshot(ctx, marketId)),
    );
  }

  // Step 4B: Proposed quorum -> sleep until challenge deadline, then settle or branch to dispute.
  if (snapshot.onchainStatus === "PROPOSED" && snapshot.challengeDeadlineIso) {
    const challengeMs = Date.parse(snapshot.challengeDeadlineIso);
    if (Number.isFinite(challengeMs) && challengeMs > now().getTime()) {
      await params.step.sleepUntil(
        "wait-challenge-deadline",
        new Date(challengeMs + DEADLINE_BUFFER_MS),
      );
    }
    snapshot = await params.step.run("recheck-after-challenge-window", async () =>
      runWithCtx({}, (ctx) => loadSnapshot(ctx, marketId)),
    );

    if (snapshot.onchainStatus === "PROPOSED") {
      await params.step.run("finalize-unchallenged-settlement", async () =>
        runWithCtx({}, (ctx) =>
          ctx.oracleService.settlementKeeper.processMarket(marketId, {
            executeWrites: Boolean(ctx.oracleConfig.keeperFeePayer),
          }),
        ),
      );
      snapshot = await params.step.run("inspect-post-unchallenged-settle", async () =>
        runWithCtx({}, (ctx) => loadSnapshot(ctx, marketId)),
      );
    }
  }

  // Step 4C: Disputed market -> wait for independent appeal review event OR appeal timeout deadline.
  if (snapshot.onchainStatus === "DISPUTED") {
    await params.step.run("vigil-audit-dispute", async () =>
      runWithCtx({}, (ctx) => ctx.oracleService.vigil.auditMarket(marketId)),
    );
    if (snapshot.appealDeadlineIso) {
      const appealMs = Date.parse(snapshot.appealDeadlineIso);
      if (Number.isFinite(appealMs) && appealMs > now().getTime()) {
        await params.step.waitForEvent("wait-appeal-review", {
          event: oracleAppealReviewedEvent,
          match: "data.marketId",
          timeout: new Date(appealMs + DEADLINE_BUFFER_MS),
        });
      }
    }
    await params.step.run("process-dispute-or-timeout", async () =>
      runWithCtx({}, (ctx) =>
        ctx.oracleService.settlementKeeper.processMarket(marketId, {
          executeWrites: Boolean(ctx.oracleConfig.keeperFeePayer),
          claimEligibleBond: true,
        }),
      ),
    );
    snapshot = await params.step.run("inspect-post-dispute", async () =>
      runWithCtx({}, (ctx) => loadSnapshot(ctx, marketId)),
    );
  }

  // Step 4D: Reviewed or finalized market ready for settlement.
  if (snapshot.onchainStatus === "REVIEWED" || snapshot.onchainStatus === "FINALIZED") {
    await params.step.run("finalize-reviewed-settlement", async () =>
      runWithCtx({}, (ctx) =>
        ctx.oracleService.settlementKeeper.processMarket(marketId, {
          executeWrites: Boolean(ctx.oracleConfig.keeperFeePayer),
        }),
      ),
    );
    snapshot = await params.step.run("inspect-post-reviewed-settle", async () =>
      runWithCtx({}, (ctx) => loadSnapshot(ctx, marketId)),
    );
  }

  // Step 5: Post-settlement winning share redemption (Bull & Bear) + post-settlement bond claim.
  if (snapshot.onchainStatus === "SETTLED" && snapshot.settlement === "VERIFIED") {
    for (const trader of ["bull", "bear"] as const) {
      await params.step.run(`redeem-${trader}`, async () =>
        runWithCtx({}, (ctx) =>
          ctx.oracleService.redemption.redeemAgentForMarket(trader, marketId),
        ),
      );
      redemptionsAttempted += 1;
    }
    if (snapshot.bondClaimPending) {
      await params.step.run("claim-post-settlement-bond", async () =>
        runWithCtx({}, (ctx) =>
          ctx.oracleService.settlementKeeper.processMarket(marketId, {
            executeWrites: Boolean(ctx.oracleConfig.keeperFeePayer),
            claimEligibleBond: true,
          }),
        ),
      );
    }
  }

  return {
    marketId,
    stage: snapshot.stage,
    finalStatus: snapshot.onchainStatus,
    settlement: snapshot.settlement,
    votesAttempted,
    redemptionsAttempted,
  };
}

export function createOracleLifecycleFunction(
  deps: { readonly withContext?: typeof withInngestContext } = {},
) {
  return murmurInngest.createFunction(
    {
      id: "murmur-oracle-market-lifecycle",
      name: "Murmur Per-Market Oracle & Settlement Lifecycle",
      triggers: [oracleMarketScheduledEvent],
      idempotency: 'event.data.marketId + ":" + event.data.stage',
      concurrency: [{ limit: 1, key: "event.data.marketId" }],
      retries: 3,
    },
    async ({ event, step }) => {
      const adaptedStep: OracleLifecycleStepTools = {
        run: <T>(id: string, fn: () => Promise<T> | T) =>
          step.run(id, fn) as unknown as Promise<T>,
        sleepUntil: (id: string, time: Date | string) =>
          step.sleepUntil(id, time),
        waitForEvent: (id, opts) => step.waitForEvent(id, opts as never),
        sendEvent: (id: string, payload: unknown) =>
          step.sendEvent(id, payload as never),
      };
      return executeOracleLifecycle({
        eventData: event.data as OracleMarketScheduledData,
        step: adaptedStep,
        withContext: deps.withContext,
      });
    },
  );
}

export function createOracleSweepFunction(
  deps: { readonly withContext?: typeof withInngestContext } = {},
) {
  return murmurInngest.createFunction(
    {
      id: "murmur-oracle-reconcile-sweep",
      name: "Murmur Oracle Safety-Net Reconciliation Sweep",
      triggers: [cron(ORACLE_SWEEP_CRON), oracleSweepRequestedEvent],
      concurrency: [{ limit: 1 }],
      retries: 2,
    },
    async ({ step }) => {
      const candidates = await step.run("scan-pending-markets", async () =>
        (deps.withContext ?? withInngestContext)({}, async (ctx) => {
          const markets = await ctx.db.prisma.market.findMany({
            where: {
              stage: ctx.runtime.appStage,
              isSmokeTest: false,
              publishedAt: { not: null },
              marketRecordPda: { not: null },
              OR: [
                { onchainStatus: { not: "SETTLED" } },
                { challenge: { bondClaimed: false } },
              ],
            },
            orderBy: [{ tradingEndAtUtc: "asc" }],
            take: 20,
            select: {
              id: true,
              stage: true,
              observationAtUtc: true,
              tradingEndAtUtc: true,
            },
          });
          return markets.map((m) => ({
            marketId: m.id,
            stage: m.stage as AppStage,
            observationAtUtc: m.observationAtUtc.toISOString(),
            tradingEndAtUtc: m.tradingEndAtUtc.toISOString(),
          }));
        }),
      );

      if (candidates.length > 0) {
        await step.sendEvent(
          "dispatch-oracle-workflows",
          candidates.map((item) => oracleMarketScheduledEvent.create(item)),
        );
      }

      return { scanned: candidates.length };
    },
  );
}
