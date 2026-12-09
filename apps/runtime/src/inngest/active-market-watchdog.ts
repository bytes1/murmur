import { cron } from "inngest";
import { evaluateStagePolicy, type AppStage } from "@murmur/core";
import { WorkflowBlocked } from "../workflows/proposals";
import {
  ACTIVE_MARKET_WATCHDOG_CRON,
  computeMinuteSlot,
  INNGEST_JOB_NAMES,
  marketEnsureActiveRequestedEvent,
  murmurInngest,
  type EnsureActiveMarketEventData,
  type MarketCycleCategory,
} from "./client";
import { withInngestContext } from "./context";
import { executeMarketCycle, type MarketCycleStepTools } from "./market-cycle";

/**
 * Ensure a replacement market is prepared slightly before the last active market closes
 * so users always see at least one open, tradeable market.
 */
export const ACTIVE_MARKET_LEAD_MS = 60 * 60_000;
const REPLACEMENT_MIN_TRADING_MS = 2 * ACTIVE_MARKET_LEAD_MS;
const IN_FLIGHT_TASK_WINDOW_MS = 10 * 60_000;
const IN_FLIGHT_TASK_STATUSES = [
  "SLOT_CLAIMED",
  "DISCOVERED",
  "RESEARCHED",
  "APPROVED",
  "BUDGET_RESERVED",
  "REGISTERED",
  "FUNDED",
] as const;

/**
 * Prefer longer-lived categories first (sports/weather/politics stay open for hours),
 * with round-the-clock crypto discovery as the fallback.
 */
export const WATCHDOG_CATEGORY_ORDER: readonly MarketCycleCategory[] = [
  "sports",
  "weather",
  "politics",
  "crypto",
];

const GLOBAL_STOP_BLOCK_CODES = new Set([
  "DAILY_TREASURY_LIMIT",
  "INSUFFICIENT_TREASURY_BALANCE",
  "MARKET_RATE_LIMIT",
  "ACTIVE_MARKET_LIMIT",
  "MARKET_HOURLY_LIMIT",
  "AUTONOMOUS_EXECUTION_DISABLED",
  "BOOT_INTEGRITY_LOCKED",
  "STAGE_MISMATCH",
  "STAGE_DISALLOWS_SCHEDULED_EXECUTION",
  "TRUST_AND_SETTLEMENT_GATES_PENDING",
  "FINANCIAL_WORKER_BUSY",
  "DEVNET_REQUIRED",
  "MURMUR_CONFIG_UNAVAILABLE",
  "GOVERNANCE_CONFIG_MISMATCH",
  "SPONSOR_DAILY_FEE_LIMIT",
]);

export interface EnsureActiveMarketAttempt {
  readonly category: MarketCycleCategory;
  readonly status: string;
  readonly marketId?: string;
  readonly reason?: string;
}

export interface EnsureActiveMarketResult {
  readonly status:
    | "ALREADY_ACTIVE"
    | "CYCLE_IN_PROGRESS"
    | "FINANCIAL_EXECUTION_DISABLED"
    | "STAGE_MISMATCH"
    | "PUBLISHED"
    | "BLOCKED"
    | "NO_MARKET_CREATED";
  readonly stage: AppStage;
  readonly activeMarkets: number;
  readonly marketId?: string;
  readonly category?: MarketCycleCategory;
  readonly inFlightTaskId?: string;
  readonly reason?: string;
  readonly attempts: readonly EnsureActiveMarketAttempt[];
}

export async function executeEnsureActiveMarket(params: {
  readonly eventData?: EnsureActiveMarketEventData;
  readonly step: MarketCycleStepTools;
  readonly withContext?: typeof withInngestContext;
  readonly now?: () => Date;
}): Promise<EnsureActiveMarketResult> {
  const runWithCtx = params.withContext ?? withInngestContext;
  const now = params.now ?? (() => new Date());
  const eventData = params.eventData ?? {};
  const operatorAuthorized = Boolean(eventData.operatorAuthorized);
  const triggerSource = eventData.triggerSource ?? "cron";
  const ctxOpts = {
    operatorAuthorized,
    scheduledCron: !operatorAuthorized,
  } as const;

  const check = await params.step.run("check-active-markets", async () =>
    runWithCtx(ctxOpts, async (ctx) => {
      const stage: AppStage = eventData.stage ?? ctx.runtime.appStage;
      if (stage !== ctx.runtime.appStage) {
        return {
          action: "STAGE_MISMATCH" as const,
          stage,
          activeMarkets: 0,
        };
      }

      const current = now();
      const activeThreshold = new Date(current.getTime() + ACTIVE_MARKET_LEAD_MS);
      const activeMarkets = await ctx.db.prisma.market.count({
        where: {
          stage,
          isSmokeTest: false,
          publishedAt: { not: null },
          onchainStatus: "OPEN",
          tradingEndAtUtc: { gt: activeThreshold },
        },
      });

      if (activeMarkets >= 1) {
        return {
          action: "ALREADY_ACTIVE" as const,
          stage,
          activeMarkets,
        };
      }

      const stageDecision = evaluateStagePolicy({
        frontendStage: stage,
        runtimeStage: ctx.runtime.appStage,
        autonomousExecutionEnabled: ctx.runtime.autonomousExecutionEnabled,
        incidentRollbackActive: ctx.boot.mode === "mismatch_locked",
        releaseGates: ctx.releaseGates,
      });
      const canExecuteFinancial =
        stageDecision.canRunAutonomousExecution ||
        (stage === "qa" &&
          ((operatorAuthorized && ctx.qaOperatorExecutionAllowed) ||
            (!operatorAuthorized && Boolean(ctx.qaScheduledPublishAllowed))));

      if (!canExecuteFinancial) {
        return {
          action: "FINANCIAL_EXECUTION_DISABLED" as const,
          stage,
          activeMarkets: 0,
        };
      }

      if (typeof ctx.db.prisma.agentTask?.findFirst === "function") {
        const recentThreshold = new Date(current.getTime() - IN_FLIGHT_TASK_WINDOW_MS);
        const inFlight = await ctx.db.prisma.agentTask.findFirst({
          where: {
            jobName: INNGEST_JOB_NAMES.MARKET_CYCLE,
            payloadJson: { path: ["stage"], equals: stage },
            status: { in: [...IN_FLIGHT_TASK_STATUSES] },
            lastError: null,
            updatedAt: { gte: recentThreshold },
          },
          orderBy: { updatedAt: "desc" },
          select: { id: true },
        });
        if (inFlight) {
          return {
            action: "CYCLE_IN_PROGRESS" as const,
            stage,
            activeMarkets: 0,
            inFlightTaskId: inFlight.id,
          };
        }
      }

      const enabled = WATCHDOG_CATEGORY_ORDER.filter((cat) => {
        if (cat === "crypto") return true;
        if (cat === "sports") return ctx.workflowConfig.sportsEnabled;
        if (cat === "weather") return ctx.workflowConfig.weatherEnabled;
        return ctx.workflowConfig.politicsEnabled;
      });
      const categories =
        eventData.preferredCategory && enabled.includes(eventData.preferredCategory)
          ? [
              eventData.preferredCategory,
              ...enabled.filter((cat) => cat !== eventData.preferredCategory),
            ]
          : enabled;

      return {
        action: "CREATE_NEEDED" as const,
        stage,
        activeMarkets: 0,
        slotIso: computeMinuteSlot(current, 15),
        categories,
      };
    }),
  );

  if (check.action !== "CREATE_NEEDED") {
    return {
      status: check.action,
      stage: check.stage,
      activeMarkets: check.activeMarkets,
      inFlightTaskId: check.action === "CYCLE_IN_PROGRESS" ? check.inFlightTaskId : undefined,
      attempts: [],
    };
  }

  const attempts: EnsureActiveMarketAttempt[] = [];
  const cycleTriggerSource = operatorAuthorized ? "operator" : "cron";

  for (const category of check.categories) {
    const prefixedStep: MarketCycleStepTools = {
      run: <T>(id: string, fn: () => Promise<T> | T) =>
        params.step.run(`watchdog-${category}-${id}`, fn),
      sendEvent: (id: string, payload: unknown) =>
        params.step.sendEvent(`watchdog-${category}-${id}`, payload),
      sleep: (id, duration) => params.step.sleep(`watchdog-${category}-${id}`, duration),
    };

    try {
      const result = await executeMarketCycle({
        eventData: {
          stage: check.stage,
          category,
          slotIso: check.slotIso,
          triggerSource: cycleTriggerSource,
          operatorAuthorized,
        },
        step: prefixedStep,
        withContext: runWithCtx,
        now,
        coverage: { minimumTradingLeadMs: REPLACEMENT_MIN_TRADING_MS },
      });

      attempts.push({
        category,
        status: result.status,
        marketId: result.marketId,
        reason: result.reason,
      });

      if (result.status === "PUBLISHED" && result.marketId) {
        return {
          status: "PUBLISHED",
          stage: check.stage,
          activeMarkets: 1,
          marketId: result.marketId,
          category,
          attempts,
        };
      }
      if (result.reason && GLOBAL_STOP_BLOCK_CODES.has(result.reason)) {
        return { status: "BLOCKED", stage: check.stage, activeMarkets: 0, category, reason: result.reason, attempts };
      }
    } catch (error) {
      const blockCode = error instanceof WorkflowBlocked ? error.code : null;
      const reason =
        blockCode ?? (error instanceof Error ? error.message : "WATCHDOG_CATEGORY_ERROR");
      attempts.push({
        category,
        status: "BLOCKED",
        reason,
      });
      if (blockCode && GLOBAL_STOP_BLOCK_CODES.has(blockCode)) {
        return {
          status: "BLOCKED",
          stage: check.stage,
          activeMarkets: 0,
          category,
          reason: blockCode,
          attempts,
        };
      }
      // Otherwise fall through to the next category (e.g. sports -> weather -> politics -> crypto).
    }
  }

  return {
    status: "NO_MARKET_CREATED",
    stage: check.stage,
    activeMarkets: 0,
    reason: attempts[attempts.length - 1]?.reason ?? `NO_ELIGIBLE_MARKET_${triggerSource.toUpperCase()}`,
    attempts,
  };
}

export function createActiveMarketWatchdogFunction(
  deps: { readonly withContext?: typeof withInngestContext } = {},
) {
  return murmurInngest.createFunction(
    {
      id: "murmur-ensure-active-market",
      name: "Murmur Always-Active Market Watchdog",
      triggers: [cron(ACTIVE_MARKET_WATCHDOG_CRON), marketEnsureActiveRequestedEvent],
      concurrency: [{ limit: 1 }],
      retries: 2,
    },
    async ({ event, step }) => {
      const data = (event?.data ?? {}) as EnsureActiveMarketEventData;
      const isCron = event?.name === "inngest/scheduled.timer";
      const adaptedStep: MarketCycleStepTools = {
        run: <T>(id: string, fn: () => Promise<T> | T) =>
          step.run(id, fn) as unknown as Promise<T>,
        sendEvent: (id: string, payload: unknown) =>
          step.sendEvent(id, payload as never),
        sleep: (id, duration) => step.sleep(id, duration),
      };
      return executeEnsureActiveMarket({
        eventData: isCron
          ? { triggerSource: "cron", operatorAuthorized: false }
          : { ...data, triggerSource: data.triggerSource ?? "operator" },
        step: adaptedStep,
        withContext: deps.withContext,
      });
    },
  );
}
