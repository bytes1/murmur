import { createHash } from "node:crypto";
import type { DataProviderId, DiscoveredEvent, EventProvider, EvidenceQuery, SourceObservation } from "./index";

export const CRYPTO_ASSETS = ["BTC/USD", "ETH/USD", "SOL/USD"] as const;
export type CryptoAsset = typeof CRYPTO_ASSETS[number];
export const PYTH_FEEDS: Readonly<Record<CryptoAsset, string>> = {
  "BTC/USD": "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  "ETH/USD": "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  "SOL/USD": "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
};
export const NWS_STATION = "KJFK";
export const NWS_COORDINATES = { latitude: 40.6398, longitude: -73.7789 };
const candleSeconds = 300;
const maximumPythDelay = 30;
const maximumPythConfidenceBps = 50n;
const stationLookbackSeconds = 3600;

export class ProviderError extends Error {
  constructor(readonly providerId: DataProviderId, readonly code: "AUTH" | "RATE_LIMIT" | "UNAVAILABLE" | "INVALID_DATA") {
    super(`${providerId}: ${code}`);
  }
}

function sha256(value: string) { return createHash("sha256").update(value).digest("hex"); }
function utc(seconds: number) { return new Date(seconds * 1000).toISOString(); }
function unix(iso: string) {
  if (!/Z$/.test(iso)) return NaN;
  return Date.parse(iso) / 1000;
}

export function normalizeDecimal(input: string): string {
  const match = /^(-?)(\d{1,40})(?:\.(\d{1,24}))?$/.exec(input);
  if (!match) throw new Error("Invalid source decimal");
  const integer = BigInt(match[2]!).toString();
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  return `${match[1] && (integer !== "0" || fraction) ? "-" : ""}${integer}${fraction ? `.${fraction}` : ""}`;
}

function scaledDecimal(coefficient: string, exponent: number) {
  if (!/^-?\d{1,24}$/.test(coefficient) || !Number.isInteger(exponent) || exponent < -18 || exponent > 12) {
    throw new Error("Invalid fixed-point observation");
  }
  const negative = coefficient.startsWith("-");
  const digits = coefficient.replace(/^-/, "");
  if (exponent >= 0) return normalizeDecimal((negative ? "-" : "") + digits + "0".repeat(exponent));
  const padded = digits.padStart(1 - exponent, "0");
  return normalizeDecimal(`${negative ? "-" : ""}${padded.slice(0, exponent)}.${padded.slice(exponent)}`);
}

function sourceDecimal(value: unknown) {
  if (typeof value !== "string") throw new Error("Invalid source decimal");
  const scientific = /^(-?\d+)(?:\.(\d+))?[eE]([+-]?\d{1,2})$/.exec(value);
  if (!scientific) return normalizeDecimal(value);
  const fraction = scientific[2] ?? "";
  return scaledDecimal(scientific[1]! + fraction, Number(scientific[3]) - fraction.length);
}

type JsonObject = Record<string, unknown>;
function record(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
}

async function fetchData(provider: DataProviderId, url: URL, request: typeof fetch, headers?: Record<string, string>) {
  let response: Response;
  try { response = await request(url, { headers, redirect: "error", signal: AbortSignal.timeout(8000) }); }
  catch { throw new ProviderError(provider, "UNAVAILABLE"); }
  if (response.status === 401 || response.status === 403) throw new ProviderError(provider, "AUTH");
  if (response.status === 429) throw new ProviderError(provider, "RATE_LIMIT");
  if (response.status === 404) return null;
  if (!response.ok) throw new ProviderError(provider, "UNAVAILABLE");
  try {
    // Preserve the decimal lexemes before JavaScript can round a provider number.
    const raw = await response.text();
    if (raw.length > 512_000) throw new Error("Provider response exceeded limit");
    const parseExact = JSON.parse as (raw: string, reviver: (key: string, value: unknown, context?: { source?: string }) => unknown) => unknown;
    const data = parseExact(raw, (_key, value, context) => {
      if (typeof value !== "number") return value;
      if (!context?.source) throw new Error("Exact JSON number decoding is unavailable.");
      return context.source;
    });
    return { data, rawBytesSha256: sha256(raw) };
  } catch { throw new ProviderError(provider, "INVALID_DATA"); }
}

function evidence(providerId: DataProviderId, query: EvidenceQuery, observation: SourceObservation | null) {
  if (!observation) return null;
  return { ...observation, id: sha256(`${providerId}:${query.sourceIdentifier}:${observation.observedAtUtc}:${observation.rawBytesSha256}`),
    marketId: query.marketId, providerId, normalizedDecimalValue: observation.value };
}

function cryptoEvent(asset: CryptoAsset, providerId: "coinbase-exchange" | "pyth-hermes", now: Date,
  reference: SourceObservation, historicalCheck: SourceObservation, sourceIdentifier: string): DiscoveredEvent {
  const observation = Math.floor(now.getTime() / 900_000) * 900 + 1800;
  return {
    eventId: `crypto:${asset}:${observation}`, providerId, category: "crypto", title: `${asset} at ${utc(observation)}`,
    sourceIdentifier, subject: asset, observationTimestampUtc: utc(observation), tradingEndAtUtc: utc(observation - 60),
    observationSelection: providerId === "pyth-hermes" ? "FIRST_UPDATE_AT_OR_AFTER" : "EXACT_CANDLE_CLOSE",
    maxObservationDelaySeconds: providerId === "pyth-hermes" ? maximumPythDelay : 0,
    referenceKind: "observed", reference, historicalCheck,
  };
}

async function collect<T>(assets: readonly CryptoAsset[], fetchOne: (asset: CryptoAsset) => Promise<T | null>): Promise<T[]> {
  const results = await Promise.allSettled(assets.map(fetchOne));
  const available = results.flatMap((result) => result.status === "fulfilled" && result.value !== null ? [result.value] : []);
  const rejection = results.find((result) => result.status === "rejected");
  if (!available.length && rejection) throw rejection.reason;
  return available;
}

function health(discover: () => Promise<DiscoveredEvent[]>) {
  return async () => {
    try { return (await discover()).length ? "available" as const : "no-data" as const; }
    catch { return "unavailable" as const; }
  };
}

export function createCoinbaseProvider(assets: readonly CryptoAsset[], request = fetch): EventProvider {
  const id = "coinbase-exchange";
  async function candle(symbol: string, closedAt: number, now: number): Promise<SourceObservation | null> {
    if (!CRYPTO_ASSETS.some((asset) => asset.replace("/", "-") === symbol) || !Number.isInteger(closedAt) ||
      closedAt % candleSeconds || closedAt + 15 > now || closedAt <= 0) return null;
    const open = closedAt - candleSeconds;
    const url = new URL(`https://api.exchange.coinbase.com/products/${symbol}/candles`);
    url.search = new URLSearchParams({ start: utc(open), end: utc(closedAt), granularity: String(candleSeconds) }).toString();
    const result = await fetchData(id, url, request);
    if (!result) return null;
    if (!Array.isArray(result.data)) throw new ProviderError(id, "INVALID_DATA");
    const exact = result.data.filter((row) => Array.isArray(row) && Number(row[0]) === open);
    if (exact.length !== 1) return null;
    try {
      const value = sourceDecimal(exact[0][4]);
      if (value === "0" || value.startsWith("-")) return null;
      return { sourceUrl: url.href, observedAtUtc: utc(closedAt), rawBytesSha256: result.rawBytesSha256, value, unit: "USD" };
    } catch { throw new ProviderError(id, "INVALID_DATA"); }
  }
  const discoverEvents = async (now = new Date()) => collect(assets, async (asset) => {
    const seconds = Math.floor(now.getTime() / 1000);
    const close = Math.floor((seconds - 15) / candleSeconds) * candleSeconds;
    const symbol = asset.replace("/", "-");
    const [reference, historical] = await Promise.all([candle(symbol, close, seconds), candle(symbol, close - candleSeconds, seconds)]);
    return reference && historical ? cryptoEvent(asset, id, now, reference, historical, symbol) : null;
  });
  return { id, supportedCategories: ["crypto"], requiresApiKey: false, discoverEvents, health: health(discoverEvents),
    async fetchEvidence(query) {
      return evidence(id, query, await candle(query.sourceIdentifier, unix(query.observationTimestampUtc), Date.now() / 1000));
    },
  };
}

export function createPythProvider(base: string, key: string, assets: readonly CryptoAsset[], request = fetch): EventProvider {
  const id = "pyth-hermes";
  const root = new URL(base.endsWith("/") ? base : base + "/");
  if (root.protocol !== "https:" || root.username || root.password || root.search || root.hash) throw new Error("Invalid PYTH_API_URL");
  async function update(feed: string, now: number, target?: number): Promise<SourceObservation | null> {
    if (!Object.values(PYTH_FEEDS).includes(feed) || (target !== undefined && (!Number.isInteger(target) || target > now || target <= 0))) return null;
    if (!key) throw new ProviderError(id, "AUTH");
    const url = new URL(`v2/updates/price/${target ?? "latest"}`, root);
    url.searchParams.append("ids[]", feed);
    url.searchParams.set("parsed", "true");
    const result = await fetchData(id, url, request, { Authorization: `Bearer ${key}` });
    const parsed = record(result?.data).parsed;
    if (!Array.isArray(parsed)) return null;
    const matching = parsed.map(record).filter((entry) => String(entry.id).replace(/^0x/, "") === feed);
    if (matching.length !== 1) return null;
    const entry = matching[0]!;
    const price = record(entry.price);
    const timestamp = Number(price.publish_time);
    if (!Number.isInteger(timestamp) || timestamp > now || timestamp <= 0 ||
      (target === undefined ? now - timestamp > maximumPythDelay : timestamp < target || timestamp - target > maximumPythDelay)) return null;
    if (target !== undefined) {
      const previous = Number(record(entry.metadata).prev_publish_time);
      if (!Number.isInteger(previous) || previous >= target || previous > timestamp) return null;
    }
    try {
      const value = scaledDecimal(String(price.price), Number(price.expo));
      const confidence = scaledDecimal(String(price.conf), Number(price.expo));
      if (BigInt(String(price.price)) <= 0n || BigInt(String(price.conf)) < 0n ||
        BigInt(String(price.conf)) * 10_000n > BigInt(String(price.price)) * maximumPythConfidenceBps) return null;
      return { sourceUrl: url.href, observedAtUtc: utc(timestamp), rawBytesSha256: result!.rawBytesSha256, value, unit: "USD", confidence };
    } catch { throw new ProviderError(id, "INVALID_DATA"); }
  }
  const discoverEvents = async (now = new Date()) => collect(assets, async (asset) => {
    const seconds = Math.floor(now.getTime() / 1000);
    const feed = PYTH_FEEDS[asset];
    const [reference, history] = await Promise.all([update(feed, seconds), update(feed, seconds, seconds - 180)]);
    return reference && history ? cryptoEvent(asset, id, now, reference, history, feed) : null;
  });
  return { id, supportedCategories: ["crypto"], requiresApiKey: true, discoverEvents, health: health(discoverEvents),
    async fetchEvidence(query) {
      return evidence(id, query, await update(query.sourceIdentifier, Date.now() / 1000, unix(query.observationTimestampUtc)));
    },
  };
}

export function createWeatherProvider(request = fetch): EventProvider {
  const id = "nws-station";
  async function observation(target: number): Promise<SourceObservation | null> {
    if (!Number.isInteger(target) || target <= 0 || target > Date.now() / 1000) return null;
    const url = new URL(`https://api.weather.gov/stations/${NWS_STATION}/observations`);
    url.search = new URLSearchParams({ start: utc(target - stationLookbackSeconds), end: utc(target), limit: "100" }).toString();
    const result = await fetchData(id, url, request, { "User-Agent": "Murmur-devnet weather research", Accept: "application/geo+json" });
    const features = record(result?.data).features;
    if (!Array.isArray(features)) return null;
    const reports = features.map((row) => record(record(row).properties))
      .map((row) => ({ timestamp: Date.parse(String(row.timestamp)), temp: record(row.temperature), station: String(row.station) }))
      .filter((row) => row.station === `https://api.weather.gov/stations/${NWS_STATION}` &&
        row.timestamp / 1000 <= target && row.timestamp / 1000 >= target - stationLookbackSeconds &&
        row.temp.unitCode === "wmoUnit:degC" && typeof row.temp.value === "string")
      .sort((a, b) => b.timestamp - a.timestamp);
    if (!reports.length) return null;
    if (reports[0]!.timestamp === reports[1]?.timestamp && reports[0]!.temp.value !== reports[1]?.temp.value) return null;
    try {
      return { sourceUrl: url.href, observedAtUtc: new Date(reports[0]!.timestamp).toISOString(),
        rawBytesSha256: result!.rawBytesSha256, value: sourceDecimal(reports[0]!.temp.value), unit: "C" };
    } catch { throw new ProviderError(id, "INVALID_DATA"); }
  }
  const discoverEvents = async (now = new Date()): Promise<DiscoveredEvent[]> => {
    const seconds = Math.floor(now.getTime() / 1000);
    const target = Math.floor(seconds / 3600) * 3600 + 7200;
    const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
    forecastUrl.search = new URLSearchParams({ latitude: String(NWS_COORDINATES.latitude), longitude: String(NWS_COORDINATES.longitude),
      hourly: "temperature_2m", temperature_unit: "celsius", timezone: "UTC", timeformat: "unixtime", forecast_days: "2" }).toString();
    const [history, forecast] = await Promise.all([observation(seconds), fetchData(id, forecastUrl, request)]);
    const data = record(record(forecast?.data).hourly);
    if (!history || !Array.isArray(data.time) || !Array.isArray(data.temperature_2m) ||
      record(record(forecast?.data).hourly_units).temperature_2m !== "°C" || Number(record(forecast?.data).utc_offset_seconds) !== 0) return [];
    const index = data.time.findIndex((value) => Number(value) === target);
    if (index < 0 || typeof data.temperature_2m[index] !== "string") return [];
    return [{
      eventId: `weather:${NWS_STATION}:${target}`, providerId: id, category: "weather",
      title: `JFK Airport temperature at ${utc(target)}`, sourceIdentifier: NWS_STATION, subject: "JFK Airport",
      observationTimestampUtc: utc(target), tradingEndAtUtc: utc(target - 300),
      observationSelection: "LATEST_STATION_REPORT_AT_OR_BEFORE", maxObservationDelaySeconds: stationLookbackSeconds,
      referenceKind: "forecast", historicalCheck: history,
      reference: { sourceUrl: forecastUrl.href, observedAtUtc: utc(target), rawBytesSha256: forecast!.rawBytesSha256,
        value: sourceDecimal(data.temperature_2m[index]), unit: "C" },
    }];
  };
  return { id, supportedCategories: ["weather"], requiresApiKey: false, discoverEvents, health: health(discoverEvents),
    async fetchEvidence(query) {
      return evidence(id, query, query.sourceIdentifier === NWS_STATION ? await observation(unix(query.observationTimestampUtc)) : null);
    },
  };
}
