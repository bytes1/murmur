import type { AppStage } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { INNGEST_JOB_NAMES, MARKET_CATEGORY_SCHEDULES } from "../inngest/client";
import type { WorkflowConfig } from "../workflows/config";

function fields(input: unknown) {
  return input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
}

function publicId(input: unknown) {
  return typeof input === "string" && /^[A-Za-z0-9_:-]{1,110}$/.test(input) ? input : null;
}

export async function readVillageMarketBoard(
  db: MurmurDatabase, stage: AppStage,
  schedule?: Pick<WorkflowConfig, "enabled" | "sportsEnabled" | "weatherEnabled" | "politicsEnabled">,
  now = Date.now(),
) {
  const tasks = await db.prisma.agentTask.findMany({
    where: { jobName: INNGEST_JOB_NAMES.MARKET_CYCLE, payloadJson: { path: ["stage"], equals: stage } },
    orderBy: { createdAt: "desc" }, take: 12,
    select: { id: true, status: true, lastError: true, agentId: true, updatedAt: true, resultJson: true, payloadJson: true },
  });
  const runs = tasks.map(({ resultJson, payloadJson, lastError, ...task }) => {
    const result = fields(resultJson);
    const input = fields(payloadJson);
    const reason = result.reason ?? lastError;
    const slotTime = typeof input.slotIso === "string" ? Date.parse(input.slotIso) : NaN;
    return { ...task, sourceEventId: publicId(result.sourceEventId), marketId: publicId(result.marketId),
      category: publicId(result.selectedCategory ?? result.requestedCategory),
      slotAtUtc: Number.isFinite(slotTime) ? new Date(slotTime).toISOString() : null,
      reason: typeof reason === "string" && /^[A-Z0-9_]{1,80}$/.test(reason) ? reason : null };
  });
  const sourceIds = [...new Set(runs.flatMap((run) => run.sourceEventId ? [run.sourceEventId] : []))];
  const sources = sourceIds.length ? await db.prisma.sourceEvent.findMany({
    where: { id: { in: sourceIds } }, select: { id: true, title: true },
  }) : [];
  const titles = new Map(sources.map(({ id, title }) => [id, title]));
  const enabled = { crypto: true, sports: schedule?.sportsEnabled, weather: schedule?.weatherEnabled, politics: schedule?.politicsEnabled };
  const schedules = schedule?.enabled ? Object.entries(MARKET_CATEGORY_SCHEDULES)
    .filter(([category]) => enabled[category as keyof typeof enabled])
    .map(([category, entry]) => {
      const period = entry.intervalHours * 3_600_000;
      return { category, nextSlotAtUtc: new Date((Math.floor(now / period) + 1) * period).toISOString() };
    }).sort((a, b) => a.nextSlotAtUtc.localeCompare(b.nextSlotAtUtc)) : [];
  return { stage, schedules, discoveryEnabled: schedule?.enabled ?? null,
    runs: runs.map((run) => ({ ...run, title: run.sourceEventId ? titles.get(run.sourceEventId) ?? null : null })) };
}
