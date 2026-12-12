import { cron } from "inngest";
import { checkAutonomousReadiness } from "../workflows/finance";
import { workflowLanguageModel } from "../workflows/research";
import { scan } from "../radar/coingecko";
import { analyze } from "../radar/analysis";
import { murmurInngest } from "./client";
import { withInngestContext, type InngestRuntimeContext } from "./context";

export async function runRadar(ctx: InngestRuntimeContext, now = Date.now()) {
  const { runtime, env, boot, db, workflowConfig } = ctx;
  const stage = runtime.appStage;
  if (env.RADAR_ENABLED !== "true") return { status: "disabled" };
  const key = env.COINGECKO_API_KEY?.trim();
  if (!key) return { status: "missing_key" };
  const authorizedQaJob = stage === "qa" && ctx.qaScheduledPublishAllowed === true;
  checkAutonomousReadiness({ stage, runtimeStage: stage, bootReady: boot.ready,
    enabled: runtime.autonomousExecutionEnabled || authorizedQaJob, authorizedQaJob, releaseGates: ctx.releaseGates });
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
    return { status: "complete", signals: snapshot.signals.length, reviews: reviews.length };
  } catch (error) {
    const reason = error instanceof Error && error.message === "RADAR_RATE_LIMIT" ? "rate_limit" : "scan_unavailable";
    await events.create({ data: { stage, type: "radar.scan_failed", payloadJson: { reason } } });
    return { status: reason };
  }
}

export function createRadarFunction(deps: { readonly withContext?: typeof withInngestContext } = {}) {
  const run = deps.withContext ?? withInngestContext;
  return murmurInngest.createFunction({
    id: "murmur-radar-cycle", name: "Murmur CoinGecko Radar", triggers: [cron("TZ=UTC */15 * * * *")],
    concurrency: [{ limit: 1 }], retries: 0,
  }, async ({ step }) => step.run("scan", () => run({ scheduledCron: true }, ctx => runRadar(ctx))));
}
