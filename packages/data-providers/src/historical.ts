import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  scaleFixedPointDecimal,
  type HistoricalObservation,
  type ObservationRequest,
} from "@murmur/oracle";
import type { DataProviderId } from "./index";
import {
  buildFederalRegisterCountUrl,
  CRYPTO_ASSETS,
  extractEspnMatchResult,
  normalizeDecimal,
  WEATHER_STATIONS,
  parseEspnSourceIdentifier,
  parseFederalRegisterCount,
  parseFederalRegisterSourceIdentifier,
  ProviderError,
  PYTH_FEEDS,
  type CryptoAsset,
} from "./providers";

const CANDLE_SECONDS = 300;
const CANDLE_CLOSE_SAFETY_SECONDS = 15;
const DEFAULT_PYTH_DELAY_SECONDS = 30;
const DEFAULT_STATION_LOOKBACK_SECONDS = 3600;

export interface HistoricalFetchOptions {
  readonly pythApiUrl?: string;
  readonly pythApiKey?: string;
  readonly request?: typeof fetch;
  readonly nowSeconds?: () => number;
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function utcIso(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseExactSourceDecimal(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid source decimal");
  const sci = /^(-?\d+)(?:\.(\d+))?[eE]([+-]?\d{1,2})$/.exec(value);
  if (!sci) return normalizeDecimal(value);
  const frac = sci[2] ?? "";
  return scaleFixedPointDecimal(sci[1]! + frac, Number(sci[3]) - frac.length);
}

async function fetchJsonExact(
  provider: DataProviderId,
  url: URL,
  request: typeof fetch,
  headers?: Record<string, string>,
): Promise<{ data: unknown; rawBytesSha256: string } | null> {
  let response: Response;
  try {
    response = await request(url, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new ProviderError(provider, "UNAVAILABLE");
  }
  if (response.status === 401 || response.status === 403) {
    throw new ProviderError(provider, "AUTH");
  }
  if (response.status === 429) {
    throw new ProviderError(provider, "RATE_LIMIT");
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new ProviderError(provider, "UNAVAILABLE");
  try {
    const raw = await response.text();
    if (raw.length > 512_000) throw new Error("Response too large");
    const parseExact = JSON.parse as (
      text: string,
      reviver: (key: string, val: unknown, ctx?: { source?: string }) => unknown,
    ) => unknown;
    const data = parseExact(raw, (_key, val, ctx) => {
      if (typeof val !== "number") return val;
      if (!ctx?.source) throw new Error("Exact JSON reviver unavailable");
      return ctx.source;
    });
    return { data, rawBytesSha256: sha256(raw) };
  } catch {
    throw new ProviderError(provider, "INVALID_DATA");
  }
}

async function fetchCoinbaseHistorical(
  req: ObservationRequest,
  opts: HistoricalFetchOptions,
): Promise<HistoricalObservation | null> {
  const provider: DataProviderId = "coinbase-exchange";
  if (req.observationRule !== "EXACT_CANDLE_CLOSE") {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  const symbol = req.assetOrEventId;
  const closedAt = req.observationTimestamp;
  const now = Math.floor(opts.nowSeconds?.() ?? Date.now() / 1000);
  if (
    !CRYPTO_ASSETS.some((asset) => asset.replace("/", "-") === symbol) ||
    !Number.isInteger(closedAt) ||
    closedAt <= 0 ||
    closedAt % CANDLE_SECONDS !== 0
  ) {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  // Never return an incomplete candle before closedAt + safety buffer.
  if (closedAt + CANDLE_CLOSE_SAFETY_SECONDS > now) return null;

  const open = closedAt - CANDLE_SECONDS;
  const url = new URL(`https://api.exchange.coinbase.com/products/${symbol}/candles`);
  url.search = new URLSearchParams({
    start: utcIso(open),
    end: utcIso(closedAt),
    granularity: String(CANDLE_SECONDS),
  }).toString();

  const res = await fetchJsonExact(provider, url, opts.request ?? fetch);
  if (!res) return null;
  if (!Array.isArray(res.data)) throw new ProviderError(provider, "INVALID_DATA");
  const matching = res.data.filter(
    (row) => Array.isArray(row) && Number(row[0]) === open,
  );
  if (matching.length !== 1) return null;
  const row = matching[0] as unknown[];
  try {
    const close = parseExactSourceDecimal(row[4]);
    if (close === "0" || close.startsWith("-")) return null;
    return {
      providerId: provider,
      sourceIdentifier: symbol,
      sourceReference: url.href,
      observedAt: closedAt,
      retrievedAt: now,
      value: close,
      unit: "USD",
      rawResponseHash: res.rawBytesSha256,
      observationKind: "observed",
      candleOpenAt: open,
      candleCloseAt: closedAt,
      sanitizedSnapshot: {
        time: Number(row[0]),
        low: String(row[1] ?? ""),
        high: String(row[2] ?? ""),
        open: String(row[3] ?? ""),
        close,
        volume: String(row[5] ?? ""),
      },
    };
  } catch {
    throw new ProviderError(provider, "INVALID_DATA");
  }
}

async function fetchPythHistorical(
  req: ObservationRequest,
  opts: HistoricalFetchOptions,
): Promise<HistoricalObservation | null> {
  const provider: DataProviderId = "pyth-hermes";
  if (req.observationRule !== "FIRST_UPDATE_AT_OR_AFTER") {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  const base = opts.pythApiUrl ?? "https://pyth.dourolabs.app/hermes";
  const key = opts.pythApiKey?.trim() ?? "";
  if (!key) throw new ProviderError(provider, "AUTH");
  const root = new URL(base.endsWith("/") ? base : `${base}/`);
  if (
    root.protocol !== "https:" ||
    root.username ||
    root.password ||
    root.search ||
    root.hash
  ) {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  const feed = req.assetOrEventId.replace(/^0x/, "");
  const target = req.observationTimestamp;
  const maxDelay = req.maxObservationDelaySeconds ?? DEFAULT_PYTH_DELAY_SECONDS;
  const now = Math.floor(opts.nowSeconds?.() ?? Date.now() / 1000);
  if (
    !Object.values(PYTH_FEEDS).includes(feed) ||
    !Number.isInteger(target) ||
    target <= 0
  ) {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  if (target > now) return null;

  const url = new URL(`v2/updates/price/${target}`, root);
  url.searchParams.append("ids[]", feed);
  url.searchParams.set("parsed", "true");

  const res = await fetchJsonExact(provider, url, opts.request ?? fetch, {
    Authorization: `Bearer ${key}`,
  });
  const parsed = asRecord(res?.data).parsed;
  if (!Array.isArray(parsed)) return null;
  const matching = parsed
    .map(asRecord)
    .filter((entry) => String(entry.id ?? "").replace(/^0x/, "") === feed);
  if (matching.length !== 1) return null;

  const entry = matching[0]!;
  const priceObj = asRecord(entry.price);
  const metaObj = asRecord(entry.metadata);
  const publishTime = Number(priceObj.publish_time);
  const prevPublishTime = Number(metaObj.prev_publish_time);
  const expo = Number(priceObj.expo);

  if (
    !Number.isInteger(publishTime) ||
    publishTime <= 0 ||
    publishTime > now ||
    publishTime < target ||
    publishTime - target > maxDelay ||
    !Number.isInteger(prevPublishTime) ||
    prevPublishTime >= target ||
    prevPublishTime > publishTime ||
    !Number.isInteger(expo)
  ) {
    return null;
  }

  try {
    const rawPrice = String(priceObj.price ?? "");
    const rawConf = String(priceObj.conf ?? "");
    const value = scaleFixedPointDecimal(rawPrice, expo);
    const confidence = scaleFixedPointDecimal(rawConf, expo);
    if (BigInt(rawPrice) <= 0n || BigInt(rawConf) < 0n) return null;
    return {
      providerId: provider,
      sourceIdentifier: feed,
      sourceReference: url.href,
      observedAt: publishTime,
      retrievedAt: now,
      value,
      unit: "USD",
      exponent: expo,
      confidence,
      rawResponseHash: res!.rawBytesSha256,
      observationKind: "observed",
      previousPublishTime: prevPublishTime,
      sanitizedSnapshot: {
        feedId: feed,
        price: rawPrice,
        conf: rawConf,
        expo,
        publishTime,
        prevPublishTime,
      },
    };
  } catch {
    throw new ProviderError(provider, "INVALID_DATA");
  }
}

async function fetchNwsHistorical(
  req: ObservationRequest,
  opts: HistoricalFetchOptions,
): Promise<HistoricalObservation | null> {
  const provider: DataProviderId = "nws-station";
  if (req.observationRule !== "LATEST_STATION_REPORT_AT_OR_BEFORE") {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  const station = req.assetOrEventId;
  const target = req.observationTimestamp;
  const lookback =
    req.maxObservationDelaySeconds ?? DEFAULT_STATION_LOOKBACK_SECONDS;
  const now = Math.floor(opts.nowSeconds?.() ?? Date.now() / 1000);
  if (!WEATHER_STATIONS.some((item) => item.id === station) || !Number.isInteger(target) || target <= 0) {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  if (target > now) return null;

  const url = new URL(`https://api.weather.gov/stations/${station}/observations`);
  url.search = new URLSearchParams({
    start: utcIso(target - lookback),
    end: utcIso(target),
    limit: "100",
  }).toString();

  const res = await fetchJsonExact(provider, url, opts.request ?? fetch, {
    "User-Agent": "Murmur-devnet oracle verification",
    Accept: "application/geo+json",
  });
  const features = asRecord(res?.data).features;
  if (!Array.isArray(features)) return null;

  const reports = features
    .map((row) => asRecord(asRecord(row).properties))
    .map((props) => ({
      timestampMs: Date.parse(String(props.timestamp ?? "")),
      temp: asRecord(props.temperature),
      stationUrl: String(props.station ?? ""),
    }))
    .filter(
      (row) =>
        Number.isFinite(row.timestampMs) &&
        row.stationUrl === `https://api.weather.gov/stations/${station}` &&
        row.timestampMs / 1000 <= target &&
        row.timestampMs / 1000 >= target - lookback &&
        row.temp.unitCode === "wmoUnit:degC" &&
        typeof row.temp.value === "string",
    )
    .sort((a, b) => b.timestampMs - a.timestampMs);

  if (!reports.length) return null;
  if (
    reports[0]!.timestampMs === reports[1]?.timestampMs &&
    reports[0]!.temp.value !== reports[1]?.temp.value
  ) {
    return null;
  }

  try {
    const value = parseExactSourceDecimal(reports[0]!.temp.value);
    const observedAt = Math.floor(reports[0]!.timestampMs / 1000);
    return {
      providerId: provider,
      sourceIdentifier: station,
      sourceReference: url.href,
      observedAt,
      retrievedAt: now,
      value,
      unit: "C",
      rawResponseHash: res!.rawBytesSha256,
      observationKind: "observed",
      sanitizedSnapshot: {
        station,
        observedAtUtc: new Date(reports[0]!.timestampMs).toISOString(),
        temperatureC: value,
      },
    };
  } catch {
    throw new ProviderError(provider, "INVALID_DATA");
  }
}

/**
 * Retrieve a committed historical observation without ever silently substituting another provider.
 */
async function fetchEspnHistorical(
  req: ObservationRequest,
  opts: HistoricalFetchOptions,
): Promise<HistoricalObservation | null> {
  const provider: DataProviderId = "espn-scoreboard";
  if (req.observationRule !== "MATCH_FINAL_RESULT") {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  const parsed = parseEspnSourceIdentifier(req.assetOrEventId);
  if (!parsed) {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  const now = Math.floor(opts.nowSeconds?.() ?? Date.now() / 1000);
  const url = new URL(
    `https://site.api.espn.com/apis/site/v2/sports/${parsed.league.path}/scoreboard/${parsed.eventId}`,
  );
  const res = await fetchJsonExact(provider, url, opts.request ?? fetch);
  if (!res) return null;
  const match = extractEspnMatchResult(res.data, parsed.eventId, parsed.teamId);
  if (!match || !match.completed) return null;
  return {
    providerId: provider,
    sourceIdentifier: req.assetOrEventId,
    sourceReference: url.href,
    observedAt: now,
    retrievedAt: now,
    value: match.teamWon ? "1" : "0",
    unit: "WIN",
    rawResponseHash: res.rawBytesSha256,
    observationKind: "observed",
    sanitizedSnapshot: {
      eventId: parsed.eventId,
      league: parsed.league.label,
      leaguePath: parsed.league.path,
      statusName: match.statusName,
      completed: true,
      teamId: parsed.teamId,
      teamName: match.teamName,
      teamScore: match.teamScore,
      opponentName: match.opponentName,
      opponentScore: match.opponentScore,
      winner: match.teamWon,
      kickoffSeconds: match.kickoffSeconds,
    },
  };
}

async function fetchFederalRegisterHistorical(
  req: ObservationRequest,
  opts: HistoricalFetchOptions,
): Promise<HistoricalObservation | null> {
  const provider: DataProviderId = "federal-register";
  if (req.observationRule !== "DAILY_PUBLICATION_COUNT") {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  const parsed = parseFederalRegisterSourceIdentifier(req.assetOrEventId);
  if (!parsed) {
    throw new ProviderError(provider, "INVALID_DATA");
  }
  const now = Math.floor(opts.nowSeconds?.() ?? Date.now() / 1000);
  if (now < req.observationTimestamp) return null;

  const requestImpl = opts.request ?? fetch;
  // First verify the daily Federal Register issue was actually published on this date (guards holidays).
  const dailyUrl = buildFederalRegisterCountUrl(parsed.publicationDate);
  const dailyRes = await fetchJsonExact(provider, dailyUrl, requestImpl);
  const dailyTotal = parseFederalRegisterCount(dailyRes?.data);
  if (!dailyTotal || dailyTotal <= 0) return null;

  const typeUrl = buildFederalRegisterCountUrl(parsed.publicationDate, parsed.docType);
  const typeRes = await fetchJsonExact(provider, typeUrl, requestImpl);
  if (!typeRes) return null;
  const typeCount = parseFederalRegisterCount(typeRes.data);
  if (typeCount === null) throw new ProviderError(provider, "INVALID_DATA");

  return {
    providerId: provider,
    sourceIdentifier: req.assetOrEventId,
    sourceReference: typeUrl.href,
    observedAt: now,
    retrievedAt: now,
    value: String(typeCount),
    unit: "DOCS",
    rawResponseHash: typeRes.rawBytesSha256,
    observationKind: "observed",
    sanitizedSnapshot: {
      documentType: parsed.docType,
      publicationDate: parsed.publicationDate,
      count: typeCount,
      dailyTotalDocuments: dailyTotal,
    },
  };
}

export async function fetchHistoricalObservation(
  request: ObservationRequest,
  opts: HistoricalFetchOptions = {},
): Promise<HistoricalObservation | null> {
  switch (request.providerId) {
    case "coinbase-exchange":
      return fetchCoinbaseHistorical(request, opts);
    case "pyth-hermes":
      return fetchPythHistorical(request, opts);
    case "nws-station":
      return fetchNwsHistorical(request, opts);
    case "espn-scoreboard":
      return fetchEspnHistorical(request, opts);
    case "federal-register":
      return fetchFederalRegisterHistorical(request, opts);
    default:
      throw new ProviderError("coinbase-exchange", "INVALID_DATA");
  }
}

/**
 * Bounded retry wrapper with exponential backoff for transient provider failures only.
 */
export async function fetchHistoricalObservationWithRetry(
  request: ObservationRequest,
  opts: HistoricalFetchOptions = {},
): Promise<HistoricalObservation | null> {
  const maxRetries = Math.max(0, Math.min(5, opts.maxRetries ?? 3));
  const baseDelayMs = Math.max(10, Math.min(5_000, opts.baseDelayMs ?? 250));
  let attempt = 0;
  while (true) {
    try {
      return await fetchHistoricalObservation(request, opts);
    } catch (error) {
      const retryable =
        error instanceof ProviderError &&
        (error.code === "RATE_LIMIT" || error.code === "UNAVAILABLE");
      if (!retryable || attempt >= maxRetries) throw error;
      await delay(baseDelayMs * 2 ** attempt);
      attempt += 1;
    }
  }
}

/**
 * Supplementary cross-check observation ONLY for Oracle Beta anomaly detection.
 * Never replaces the provider committed in the immutable market rules.
 */
export async function fetchSupplementaryCryptoReference(
  committedProviderId: string,
  subject: string,
  observationTimestamp: number,
  opts: HistoricalFetchOptions = {},
): Promise<HistoricalObservation | null> {
  const asset = CRYPTO_ASSETS.find((item): item is CryptoAsset => item === subject);
  if (!asset) return null;
  try {
    if (committedProviderId === "pyth-hermes") {
      if (observationTimestamp % CANDLE_SECONDS !== 0) return null;
      return await fetchCoinbaseHistorical(
        {
          providerId: "coinbase-exchange",
          assetOrEventId: asset.replace("/", "-"),
          observationTimestamp,
          observationRule: "EXACT_CANDLE_CLOSE",
          maxObservationDelaySeconds: 0,
        },
        opts,
      );
    }
    if (committedProviderId === "coinbase-exchange" && opts.pythApiKey?.trim()) {
      return await fetchPythHistorical(
        {
          providerId: "pyth-hermes",
          assetOrEventId: PYTH_FEEDS[asset],
          observationTimestamp,
          observationRule: "FIRST_UPDATE_AT_OR_AFTER",
          maxObservationDelaySeconds: DEFAULT_PYTH_DELAY_SECONDS,
        },
        opts,
      );
    }
    return null;
  } catch {
    return null;
  }
}
