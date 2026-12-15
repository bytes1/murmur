import { cron } from "inngest";
import { checkAutonomousReadiness } from "../workflows/finance";
import { workflowLanguageModel } from "../workflows/research";
import { scan } from "../radar/coingecko";
import { analyze } from "../radar/analysis";
import { debate } from "../radar/debate";
import type { Snapshot } from "../api/radar";
import { murmurInngest } from "./client";
import { withInngestContext, type InngestRuntimeContext } from "./context";

function authorize(ctx: InngestRuntimeContext) {
  const { runtime, boot } = ctx;
  const stage = runtime.appStage;
  const authorizedQaJob = stage === "qa" && ctx.qaScheduledPublishAllowed === true;
  checkAutonomousReadiness({ stage, runtimeStage: stage, bootReady: boot.ready,
    enabled: runtime.autonomousExecutionEnabled || authorizedQaJob, authorizedQaJob, releaseGates: ctx.releaseGates });
  return stage;
}

export async function runRadar(ctx: InngestRuntimeContext, now = Date.now()) {
  const { env, db, workflowConfig } = ctx;
  if (env.RADAR_ENABLED !== "true") return { status: "disabled" };
  const key = env.COINGECKO_API_KEY?.trim();
  if (!key) return { status: "missing_key" };
  const stage = authorize(ctx);
  const slot = "radar-" + stage + "-" + Math.floor(now / 900_000);
  const events = db.prisma.activityEvent;
  const claim = await events.createMany({ data: [{ eventId: slot, stage, type: "radar.scan_started", payloadJson: {} }],
    skipDuplicates: true });
  if (!claim.count) return { status: "duplicate" };
  try {
    const snapshot = await scan(key, fetch, now);
    const reviews = await analyze(snapshot.signals, workflowLanguageModel(workflowConfig));
    await events.create({ data: { stage, type: "radar.scan_completed", eventId: slot + "-result",
      payloadJson: { ...snapshot, reviews } } });
    return { status: "complete", scanId: slot + "-result", signals: snapshot.signals.length, reviews: reviews.length };
  } catch (error) {
    const reason = error instanceof Error && error.message === "RADAR_RATE_LIMIT" ? "rate_limit" : "scan_unavailable";
    await events.create({ data: { stage, type: "radar.scan_failed", payloadJson: { reason } } });
    return { status: reason };
  }
}

// A separate durable step can fail without invalidating the saved market scan.
export async function runDebate(ctx: InngestRuntimeContext, scanId: string) {
  if (ctx.env.RADAR_ENABLED !== "true") return { status: "disabled" };
  const stage = authorize(ctx);
  const events = ctx.db.prisma.activityEvent;
  const latest = await events.findFirst({ where: { stage, type: { in: ["radar.scan_completed", "radar.scan_failed"] } },
    orderBy: { sequence: "desc" }, select: { eventId: true, payloadJson: true, type: true } });
  if (latest?.eventId !== scanId || latest.type !== "radar.scan_completed") return { status: "superseded" };
  const snapshot = latest.payloadJson as unknown as Snapshot;
  const claim = await events.createMany({ data: [{ eventId: scanId + "-debating-v2", stage,
    type: "radar.debate_started", payloadJson: { scanId } }], skipDuplicates: true });
  if (!claim.count) return { status: "duplicate" };
  const debates = await debate(snapshot.signals, snapshot.reviews, workflowLanguageModel(ctx.workflowConfig),
    workflowLanguageModel(ctx.workflowConfig, "sage")).catch(() => []);
  if (!debates.length) return { status: "unavailable" };
  await events.create({ data: { eventId: scanId + "-debate", stage,
    type: "radar.debate_completed", payloadJson: { scanId, debates } } });
  return { status: "complete", count: debates.length };
}

export function createRadarFunction(deps: { readonly withContext?: typeof withInngestContext } = {}) {
  const run = deps.withContext ?? withInngestContext;
  return murmurInngest.createFunction({
    id: "murmur-radar-cycle", name: "Murmur CoinGecko Radar", triggers: [cron("TZ=UTC */15 * * * *")],
    concurrency: [{ limit: 1 }], retries: 0,
  }, async ({ step }) => {
    const result = await step.run("scan", () => run({ scheduledCron: true }, ctx => runRadar(ctx)));
    if (!("scanId" in result) || !result.reviews) return result;
    const scanId = result.scanId;
    const discussion = await step.run("debate", () => run({ scheduledCron: true }, ctx => runDebate(ctx, scanId)));
    return { ...result, discussion };
  });
}
