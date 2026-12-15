import type { AppStage } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { z } from "zod";
import { publicMarketWhere } from "./human-trading";
import { marketPriorities, selectionSchema } from "../radar/market-selection";
import type { analyze } from "../radar/analysis";
import type { scan } from "../radar/coingecko";
import { debateSchema, matchesSnapshot } from "../radar/debate";

export type Snapshot = Awaited<ReturnType<typeof scan>> & { reviews: Awaited<ReturnType<typeof analyze>> };

const rule = z.object({ type: z.literal("PRICE_THRESHOLD"), category: z.literal("crypto"),
  provider: z.enum(["coinbase-exchange", "pyth-hermes"]), subject: z.enum(["BTC/USD", "ETH/USD", "SOL/USD"]) });

export async function readRadar(db: MurmurDatabase, stage: AppStage, enabled: boolean, creation = false) {
  if (!enabled) return { status: "disabled", snapshot: null, markets: [] } as const;
  const latest = await db.prisma.activityEvent.findFirst({
    where: { type: "radar.scan_completed", stage }, orderBy: { sequence: "desc" }, select: { payloadJson: true, sequence: true, eventId: true },
  });
  const failed = await db.prisma.activityEvent.findFirst({
    where: { type: "radar.scan_failed", stage, ...(latest && { sequence: { gt: latest.sequence } }) },
    select: { eventId: true },
  });
  if (!latest) return { status: failed ? "unavailable" : "waiting", snapshot: null, markets: [] } as const;
  const snapshot = latest.payloadJson as unknown as Snapshot;
  const rows = await db.prisma.market.findMany({
    where: { ...publicMarketWhere(stage), category: "crypto", onchainStatus: "OPEN", marketRecordPda: { not: null },
      tradingEndAtUtc: { gt: new Date() } },
    orderBy: { tradingEndAtUtc: "asc" },
    select: { id: true, title: true, chainAddress: true, liquidityMicro: true, tradingEndAtUtc: true,
      proposal: { select: { resolutionRulesJson: true } },
      priceSnapshots: { take: 1, orderBy: { capturedAtUtc: "desc" }, select: { yesPriceBps: true, noPriceBps: true, capturedAtUtc: true } } },
  });
  const publications = await db.prisma.activityEvent.findMany({
    where: { stage, OR: [
      { type: "workflow.published", marketId: { in: rows.map(row => row.id) } },
      { type: "radar.debate_completed", eventId: latest.eventId + "-debate" },
    ] },
    select: { type: true, marketId: true, payloadJson: true },
  });
  const discussion = z.object({ scanId: z.string(), debates: z.array(debateSchema).max(3) })
    .safeParse(publications.find(p => p.type === "radar.debate_completed")?.payloadJson);
  const debates = discussion.success && discussion.data.scanId === latest.eventId
    ? discussion.data.debates.filter(d => matchesSnapshot(d, snapshot.signals)) : [];
  const selections = new Map(publications.flatMap(p => {
    const parsed = z.object({ radar: selectionSchema }).safeParse(p.payloadJson);
    return parsed.success ? [[p.marketId, parsed.data.radar] as const] : [];
  }));
  const markets = rows.flatMap(row => {
    const rules = rule.safeParse(row.proposal.resolutionRulesJson);
    if (!rules.success || !/^[1-9]\d*$/.test(row.liquidityMicro)) return [];
    const price = row.priceSnapshots[0];
    const selection = selections.get(row.id);
    return [{ id: row.id, title: row.title, address: row.chainAddress, liquidity: row.liquidityMicro,
      radar: selection && selection.symbol + "/USD" === rules.data.subject ? selection : null,
      closes: row.tradingEndAtUtc.toISOString(), symbol: rules.data.subject.split("/")[0]!,
      yes: price?.yesPriceBps ?? null, no: price?.noPriceBps ?? null, captured: price?.capturedAtUtc.toISOString() ?? null }];
  });
  const prioritySymbols = creation && !failed
    ? Array.from(marketPriorities(latest, Date.now()).values(), p => p.symbol)
    : [];
  return { status: failed ? "unavailable" : "ok", snapshot: { ...snapshot, debates }, markets, creation, prioritySymbols } as const;
}

export type RadarResponse = Awaited<ReturnType<typeof readRadar>>;
