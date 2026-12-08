import { Inngest, eventType, staticSchema } from "inngest";
import type { AppStage } from "@murmur/core";

export const SIX_HOUR_MARKET_CRON = "TZ=UTC 0 0,6,12,18 * * *" as const;
export const MARKET_CATEGORY_SCHEDULES = Object.freeze({
  crypto: {
    id: "murmur-market-crypto",
    name: "Murmur Crypto Market Cycle",
    cron: "TZ=UTC 0 */3 * * *",
    intervalHours: 3,
    eventName: "murmur/market.crypto.requested",
  },
  sports: {
    id: "murmur-market-sports",
    name: "Murmur Sports Market Cycle",
    cron: "TZ=UTC 0 */4 * * *",
    intervalHours: 4,
    eventName: "murmur/market.sports.requested",
  },
  weather: {
    id: "murmur-market-weather",
    name: "Murmur Weather Market Cycle",
    cron: "TZ=UTC 0 */6 * * *",
    intervalHours: 6,
    eventName: "murmur/market.weather.requested",
  },
  politics: {
    id: "murmur-market-politics",
    name: "Murmur Politics Market Cycle",
    cron: "TZ=UTC 0 */12 * * *",
    intervalHours: 12,
    eventName: "murmur/market.politics.requested",
  },
} as const);

export const ORACLE_SWEEP_CRON = "TZ=UTC 0 */2 * * *" as const;
export const TRUST_REFRESH_CRON = "TZ=UTC 0 */6 * * *" as const;
export const ACTIVE_MARKET_WATCHDOG_CRON = "TZ=UTC */15 * * * *" as const;
export const DEFAULT_SLOT_EXPIRY_MINUTES = 45;
export const ORACLE_OBSERVATION_BUFFER_MS = 25_000;

export const INNGEST_JOB_NAMES = Object.freeze({
  MARKET_CYCLE: "murmur.inngest.market-cycle",
  ORACLE_LIFECYCLE: "murmur.inngest.oracle-lifecycle",
} as const);

export type MarketCycleCategory = "crypto" | "sports" | "weather" | "politics";

export type MarketCycleEventData = {
  readonly stage?: AppStage;
  readonly slotIso?: string;
  readonly category?: MarketCycleCategory;
  readonly operatorAuthorized?: boolean;
  readonly triggerSource?: "cron" | "operator" | "api";
  readonly maxSlotAgeMinutes?: number;
  readonly villageSuggestionId?: string;
};

export type EnsureActiveMarketEventData = {
  readonly stage?: AppStage;
  readonly operatorAuthorized?: boolean;
  readonly triggerSource?: "cron" | "operator" | "api" | "oracle";
  readonly preferredCategory?: MarketCycleCategory;
};

export type OracleMarketScheduledData = {
  readonly marketId: string;
  readonly stage?: AppStage;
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

export const marketCryptoRequestedEvent = eventType("murmur/market.crypto.requested", {
  schema: staticSchema<MarketCycleEventData>(),
});

export const marketSportsRequestedEvent = eventType("murmur/market.sports.requested", {
  schema: staticSchema<MarketCycleEventData>(),
});

export const marketWeatherRequestedEvent = eventType("murmur/market.weather.requested", {
  schema: staticSchema<MarketCycleEventData>(),
});

export const marketPoliticsRequestedEvent = eventType("murmur/market.politics.requested", {
  schema: staticSchema<MarketCycleEventData>(),
});

export const MARKET_CATEGORY_EVENTS = Object.freeze({
  crypto: marketCryptoRequestedEvent,
  sports: marketSportsRequestedEvent,
  weather: marketWeatherRequestedEvent,
  politics: marketPoliticsRequestedEvent,
} as const);

export const oracleMarketScheduledEvent = eventType("murmur/oracle.market.scheduled", {
  schema: staticSchema<OracleMarketScheduledData>(),
});

export function scheduleOracleObservation(data: OracleMarketScheduledData, now = Date.now()) {
  const observation = Date.parse(data.observationAtUtc ?? "");
  const readyAt = observation + ORACLE_OBSERVATION_BUFFER_MS;
  return oracleMarketScheduledEvent.create(data, readyAt > now ? { ts: readyAt } : undefined);
}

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

export const marketEnsureActiveRequestedEvent = eventType(
  "murmur/market.ensure-active.requested",
  {
    schema: staticSchema<EnsureActiveMarketEventData>(),
  },
);

export const murmurInngest = new Inngest({
  id: "murmur",
  name: "Murmur Autonomous Village",
});

/**
 * Snaps a UTC timestamp down to its canonical interval boundary (e.g., 3h, 4h, 6h, 12h).
 */
export function computeIntervalSlot(now = new Date(), intervalHours = 6): string {
  const utcHour = Math.floor(now.getUTCHours() / intervalHours) * intervalHours;
  const slot = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour, 0, 0, 0),
  );
  return slot.toISOString();
}

/**
 * Snaps a UTC timestamp down to its canonical minute boundary (e.g., 15m).
 */
export function computeMinuteSlot(now = new Date(), intervalMinutes = 15): string {
  const utcMinute = Math.floor(now.getUTCMinutes() / intervalMinutes) * intervalMinutes;
  const slot = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      now.getUTCHours(),
      utcMinute,
      0,
      0,
    ),
  );
  return slot.toISOString();
}

/**
 * Snaps a UTC timestamp down to its canonical 6-hour boundary:
 * 00:00, 06:00, 12:00, or 18:00 UTC.
 */
export function computeSixHourSlot(now = new Date()): string {
  return computeIntervalSlot(now, 6);
}

/**
 * Validates whether a requested slot is expired (or malformed / implausibly far in the future).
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

export function buildSlotIdempotencyKey(
  stage: AppStage,
  slotIso: string,
  category?: MarketCycleCategory,
): string {
  return category
    ? `inngest:market-cycle:${stage}:${category}:${slotIso}`
    : `inngest:market-cycle:${stage}:${slotIso}`;
}

/**
 * Deterministically rotates preferred categories across the four 6-hour UTC slots
 * when no explicit category is supplied. When `requested` is supplied, ONLY that category runs.
 */
export function selectCategoryOrderForSlot(
  slotIso: string,
  requested?: MarketCycleCategory,
  enabled: {
    readonly crypto?: boolean;
    readonly sports?: boolean;
    readonly weather?: boolean;
    readonly politics?: boolean;
  } = {},
): MarketCycleCategory[] {
  const isEnabled = (cat: MarketCycleCategory) => {
    if (cat === "crypto") return enabled.crypto ?? true;
    if (cat === "sports") return enabled.sports ?? true;
    if (cat === "weather") return enabled.weather ?? true;
    return enabled.politics ?? true;
  };
  if (requested) {
    return isEnabled(requested) ? [requested] : [];
  }
  const ms = Date.parse(slotIso);
  const utcHour = Number.isFinite(ms) ? new Date(ms).getUTCHours() : 0;
  const bucket = Math.floor(utcHour / 6) % 4;
  const baseOrder: readonly MarketCycleCategory[] =
    bucket === 0
      ? ["crypto", "sports", "weather", "politics"]
      : bucket === 1
        ? ["sports", "crypto", "weather", "politics"]
        : bucket === 2
          ? ["weather", "politics", "crypto", "sports"]
          : ["politics", "sports", "weather", "crypto"];
  return baseOrder.filter(isEnabled);
}

export async function emitOracleMarketScheduled(data: OracleMarketScheduledData): Promise<void> {
  if (!process.env.INNGEST_EVENT_KEY && !process.env.INNGEST_DEV) return;
  await murmurInngest.send(scheduleOracleObservation(data)).catch(() => undefined);
}

export async function emitOracleAppealReviewed(data: OracleAppealReviewedData): Promise<void> {
  if (!process.env.INNGEST_EVENT_KEY && !process.env.INNGEST_DEV) return;
  await murmurInngest.send(oracleAppealReviewedEvent.create(data)).catch(() => undefined);
}

export async function emitMarketCycleRequested(data: MarketCycleEventData): Promise<void> {
  if (!process.env.INNGEST_EVENT_KEY && !process.env.INNGEST_DEV) return;
  const event = data.category
    ? MARKET_CATEGORY_EVENTS[data.category].create(data)
    : marketCycleRequestedEvent.create(data);
  await murmurInngest.send(event).catch(() => undefined);
}

export async function emitEnsureActiveMarketRequested(
  data: EnsureActiveMarketEventData = {},
): Promise<void> {
  if (!process.env.INNGEST_EVENT_KEY && !process.env.INNGEST_DEV) return;
  await murmurInngest.send(marketEnsureActiveRequestedEvent.create(data)).catch(() => undefined);
}
