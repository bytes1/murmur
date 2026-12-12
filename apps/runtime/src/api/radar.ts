import type { AppStage } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { z } from "zod";
import { publicMarketWhere } from "./human-trading";
import type { analyze } from "../radar/analysis";
import type { scan } from "../radar/coingecko";

type Snapshot = Awaited<ReturnType<typeof scan>> & { reviews: Awaited<ReturnType<typeof analyze>> };

const rule = z.object({ type: z.literal("PRICE_THRESHOLD"), category: z.literal("crypto"),
  provider: z.enum(["coinbase-exchange", "pyth-hermes"]), subject: z.enum(["BTC/USD", "ETH/USD", "SOL/USD"]) });

export async function readRadar(db: MurmurDatabase, stage: AppStage, enabled: boolean) {
  if (!enabled) return { status: "disabled", snapshot: null, markets: [] } as const;
  const latest = await db.prisma.activityEvent.findFirst({
    where: { type: "radar.scan_completed", stage }, orderBy: { sequence: "desc" }, select: { payloadJson: true, sequence: true },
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
  const markets = rows.flatMap(row => {
    const rules = rule.safeParse(row.proposal.resolutionRulesJson);
    if (!rules.success || !/^[1-9]\d*$/.test(row.liquidityMicro)) return [];
    const price = row.priceSnapshots[0];
    return [{ id: row.id, title: row.title, address: row.chainAddress, liquidity: row.liquidityMicro,
      closes: row.tradingEndAtUtc.toISOString(), symbol: rules.data.subject.split("/")[0]!,
      yes: price?.yesPriceBps ?? null, no: price?.noPriceBps ?? null, captured: price?.capturedAtUtc.toISOString() ?? null }];
  });
  return { status: failed ? "unavailable" : "ok", snapshot, markets } as const;
}

export type RadarResponse = Awaited<ReturnType<typeof readRadar>>;
