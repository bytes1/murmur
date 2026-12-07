import { createMarketIndexer } from "../indexer";
import { createTradingWorkflow } from "../trading/workflow";
import {
  murmurInngest,
  tradingCycleRequestedEvent,
  type TradingCycleRequestedData,
} from "./client";
import { withInngestContext } from "./context";

export function createTradingCycleFunction(
  deps: { readonly withContext?: typeof withInngestContext } = {},
) {
  const runWithCtx = deps.withContext ?? withInngestContext;
  return murmurInngest.createFunction(
    {
      id: "murmur-trading-analysis-cycle",
      name: "Murmur Bounded Trading Analysis & Indexer Cycle",
      triggers: [tradingCycleRequestedEvent],
      concurrency: [{ limit: 1 }],
      retries: 2,
    },
    async ({ event, step }) => {
      const data = (event?.data ?? {}) as TradingCycleRequestedData;
      const agents = data.agentIds?.length ? data.agentIds : (["bull", "bear"] as const);

      const indexed = await step.run("refresh-market-index", async () =>
        runWithCtx({}, async (ctx) => {
          if (!ctx.tradingConfig.indexing) {
            return { skipped: true, reason: "INDEXER_DISABLED" };
          }
          const indexer = createMarketIndexer(
            ctx.db,
            ctx.runtime,
            ctx.tradingConfig,
            ctx.rpc,
          );
          const markets = await ctx.db.prisma.market.findMany({
            where: {
              stage: ctx.runtime.appStage,
              isSmokeTest: false,
              publishedAt: { not: null },
              marketRecordPda: { not: null },
            },
            orderBy: [{ updatedAt: "desc" }],
            take: 10,
            select: { id: true },
          });
          let synced = 0;
          for (const m of markets) {
            await indexer.reconcile(m.id).catch(() => undefined);
            synced += 1;
          }
          return { skipped: false, synced };
        }),
      );

      const analyses: Array<{ agent: string; status: string }> = [];
      for (const trader of agents) {
        const result = await step.run(`analyze-${trader}`, async () =>
          runWithCtx({}, async (ctx) => {
            if (!ctx.tradingConfig.analysis) {
              return { agent: trader, status: "ANALYSIS_DISABLED" };
            }
            const workflow = createTradingWorkflow({
              db: ctx.db,
              runtime: ctx.runtime,
              config: ctx.tradingConfig,
              workflow: ctx.workflowConfig,
              boot: ctx.boot,
              keeper: ctx.keeper,
              rpc: ctx.rpc,
            });
            await workflow.analyze(trader);
            return { agent: trader, status: "ANALYZED" };
          }),
        );
        analyses.push(result);
      }

      return { indexed, analyses };
    },
  );
}
