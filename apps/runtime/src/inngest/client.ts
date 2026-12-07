import { Inngest, eventType, staticSchema } from "inngest";
import type { AppStage } from "@murmur/core";

export const SIX_HOUR_MARKET_CRON = "TZ=UTC 0 0,6,12,18 * * *" as const;
export const ORACLE_SWEEP_CRON = "TZ=UTC 0 */2 * * *" as const;
export const TRUST_REFRESH_CRON = "TZ=UTC */10 * * * *" as const;
export const DEFAULT_SLOT_EXPIRY_MINUTES = 45;

export const INNGEST_JOB_NAMES = Object.freeze({
  MARKET_CYCLE: "murmur.inngest.market-cycle",
  ORACLE_LIFECYCLE: "murmur.inngest.oracle-lifecycle",
} as const);

export type MarketCycleEventData = {
  readonly stage?: AppStage;
  readonly slotIso?: string;
  readonly operatorAuthorized?: boolean;
  readonly triggerSource?: "cron" | "operator" | "api";
  readonly maxSlotAgeMinutes?: number;
};

export type OracleMarketScheduledData = {
  readonly marketId: string;
  readonly stage: AppStage;
  readonly observationAtUtc?: string;
  readonly tradingEndAtUtc?: string;
};

export type OracleAppealReviewedData = {
  readonly marketId: string;
  readonly reviewTxSignature?: string;
};

export type OracleSweepRequestedData = {
  readonly stage?: AppStage;
};

export type TradingCycleRequestedData = {
  readonly stage?: AppStage;
  readonly agentIds?: readonly ("bull" | "bear")[];
};

export type TrustRefreshRequestedData = {
  readonly stage?: AppStage;
  readonly agentIds?: readonly string[];
  readonly writeAttestations?: boolean;
};

export const marketCycleRequestedEvent = eventType("murmur/market.cycle.requested", {
  schema: staticSchema<MarketCycleEventData>(),
});

export const oracleMarketScheduledEvent = eventType("murmur/oracle.market.scheduled", {
  schema: staticSchema<OracleMarketScheduledData>(),
});

export const oracleAppealReviewedEvent = eventType("murmur/oracle.appeal.reviewed", {
  schema: staticSchema<OracleAppealReviewedData>(),
});

export const oracleSweepRequestedEvent = eventType("murmur/oracle.sweep.requested", {
  schema: staticSchema<OracleSweepRequestedData>(),
});

export const tradingCycleRequestedEvent = eventType("murmur/trading.cycle.requested", {
  schema: staticSchema<TradingCycleRequestedData>(),
});

export const trustRefreshRequestedEvent = eventType("murmur/trust.refresh.requested", {
  schema: staticSchema<TrustRefreshRequestedData>(),
});

export const murmurInngest = new Inngest({
  id: "murmur",
  name: "Murmur Autonomous Village",
});

/**
 * Snaps a UTC timestamp down to its canonical 6-hour boundary:
 * 00:00, 06:00, 12:00, or 18:00 UTC.
 */
export function computeSixHourSlot(now = new Date()): string {
  const utcHour = Math.floor(now.getUTCHours() / 6) * 6;
  const slot = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour, 0, 0, 0),
  );
  return slot.toISOString();
}

/**
 * Validates whether a requested 6-hour slot is expired (or malformed / implausibly far in the future).
 */
export function isSlotExpired(
  slotIso: string,
  now = new Date(),
  maxAgeMinutes = DEFAULT_SLOT_EXPIRY_MINUTES,
): boolean {
  const slotMs = Date.parse(slotIso);
  if (!Number.isFinite(slotMs)) return true;
  const ageMs = now.getTime() - slotMs;
  if (ageMs < -5 * 60_000) return true;
  return ageMs > maxAgeMinutes * 60_000;
}

export function buildSlotIdempotencyKey(stage: AppStage, slotIso: string): string {
  return `inngest:market-cycle:${stage}:${slotIso}`;
}

export async function emitOracleMarketScheduled(data: OracleMarketScheduledData): Promise<void> {
  if (!process.env.INNGEST_EVENT_KEY && !process.env.INNGEST_DEV) return;
  await murmurInngest.send(oracleMarketScheduledEvent.create(data)).catch(() => undefined);
}

export async function emitOracleAppealReviewed(data: OracleAppealReviewedData): Promise<void> {
  if (!process.env.INNGEST_EVENT_KEY && !process.env.INNGEST_DEV) return;
  await murmurInngest.send(oracleAppealReviewedEvent.create(data)).catch(() => undefined);
}

export async function emitMarketCycleRequested(data: MarketCycleEventData): Promise<void> {
  if (!process.env.INNGEST_EVENT_KEY && !process.env.INNGEST_DEV) return;
  await murmurInngest.send(marketCycleRequestedEvent.create(data)).catch(() => undefined);
}
