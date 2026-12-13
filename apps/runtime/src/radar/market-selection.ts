import type { AppStage } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { z } from "zod";
import { assets, freshness, scoreObservation } from "./coingecko";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const observation = z.object({
  id: z.string(), symbol: z.string(), price: z.number().positive(),
  marketCap: z.number().positive(), volume: z.number().nonnegative(), change: z.number(),
  rank: z.number().int().min(0).max(100), observed: z.string().datetime(),
  prices: z.array(z.number().positive()).min(144).max(180),
  score: z.number().int().min(0).max(100),
});
const snapshot = z.object({
  scannedAt: z.string().datetime(), marketHash: digest, trendingHash: digest,
  signals: z.array(observation).min(1).max(Object.keys(assets).length),
});

export const selectionSchema = z.object({
  scanId: z.string(), scannedAt: z.string().datetime(), observed: z.string().datetime(),
  marketHash: digest, trendingHash: digest, symbol: z.enum(["BTC", "ETH", "SOL"]),
  score: z.number().int().min(60).max(100),
});
export type RadarSelection = z.infer<typeof selectionSchema>;

// Recompute from the original measurements. Model opinions never determine eligibility.
export function marketPriorities(row: { eventId: string; payloadJson: unknown } | null, now: number) {
  const result = new Map<string, RadarSelection>();
  const parsed = snapshot.safeParse(row?.payloadJson);
  if (!row || !parsed.success) return result;
  const { scannedAt, marketHash, trendingHash, signals } = parsed.data;
  const age = now - Date.parse(scannedAt);
  if (age < 0 || age > freshness || new Set(signals.map(s => s.id)).size !== signals.length) return result;
  for (const s of signals) {
    if (s.symbol !== "BTC" && s.symbol !== "ETH" && s.symbol !== "SOL") continue;
    if (s.score < 60 || Date.parse(s.observed) > Date.parse(scannedAt) + 60_000) continue;
    const verified = scoreObservation({ id: s.id, symbol: s.symbol, current_price: s.price,
      market_cap: s.marketCap, total_volume: s.volume, price_change_percentage_24h: s.change,
      last_updated: s.observed, sparkline_in_7d: { price: s.prices } }, s.rank, now);
    if (verified?.score !== s.score) continue;
    result.set(s.symbol + "/USD", { scanId: row.eventId, scannedAt, observed: s.observed,
      marketHash, trendingHash, symbol: s.symbol, score: s.score });
  }
  return result;
}

export async function readMarketPriorities(db: MurmurDatabase, stage: AppStage, now: number) {
  const latest = await db.prisma.activityEvent.findFirst({
    where: { stage, type: { in: ["radar.scan_completed", "radar.scan_failed"] } },
    orderBy: { sequence: "desc" }, select: { type: true, eventId: true, payloadJson: true },
  });
  return marketPriorities(latest?.type === "radar.scan_completed" ? latest : null, now);
}

export function prioritize<T extends { subject: string }>(events: T[], priorities: Map<string, RadarSelection>) {
  // Stable sort keeps the original slot-specific order for ties and ordinary fallback candidates.
  return [...events].sort((a, b) => (priorities.get(b.subject)?.score ?? 0) - (priorities.get(a.subject)?.score ?? 0));
}
