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
export const WEATHER_STATIONS = [
  { id: NWS_STATION, subject: "JFK Airport", coordinates: NWS_COORDINATES },
  { id: "KLAX", subject: "Los Angeles LAX", coordinates: { latitude: 33.93806, longitude: -118.38889 } },
  { id: "KORD", subject: "Chicago O'Hare", coordinates: { latitude: 41.9602, longitude: -87.9316 } },
] as const;
const cryptoHorizons = [1800, 6 * 3600, 24 * 3600];
const weatherHorizons = [7200, 24 * 3600, 48 * 3600];
export const CRYPTO_MAX_LOOKAHEAD_SECONDS = cryptoHorizons.at(-1)!;
export const WEATHER_MAX_LOOKAHEAD_SECONDS = weatherHorizons.at(-1)!;
export const ESPN_SPORTS_LEAGUES = [
  { path: "basketball/nba", label: "NBA", durationSeconds: 14_400 },
  { path: "football/nfl", label: "NFL", durationSeconds: 14_400 },
  { path: "hockey/nhl", label: "NHL", durationSeconds: 12_600 },
  { path: "soccer/eng.1", label: "EPL", durationSeconds: 10_800 },
  { path: "soccer/uefa.champions", label: "UCL", durationSeconds: 10_800 },
] as const;
export type EspnSportsLeague = (typeof ESPN_SPORTS_LEAGUES)[number];
export type EspnSportsLeaguePath = EspnSportsLeague["path"];
export const ESPN_FINAL_STATUS_NAMES = new Set([
  "STATUS_FINAL",
  "STATUS_FULL_TIME",
  "STATUS_FINAL_OT",
  "STATUS_FINAL_SO",
  "STATUS_FINAL_PEN",
  "STATUS_FINAL_AET",
]);
export const ESPN_SPORTS_MAX_DELAY_SECONDS = 14_400;
export const ESPN_SPORTS_MAX_LOOKAHEAD_SECONDS = 7 * 86_400;
export const FEDERAL_REGISTER_DOC_TYPES = ["PRESDOCU", "RULE"] as const;
export type FederalRegisterDocType = (typeof FEDERAL_REGISTER_DOC_TYPES)[number];
export const FEDERAL_REGISTER_MAX_DELAY_SECONDS = 14_400;
export const FEDERAL_REGISTER_MAX_LOOKAHEAD_SECONDS = 7 * 86_400;

export function parseFederalRegisterSourceIdentifier(sourceIdentifier: string): {
  docType: FederalRegisterDocType;
  publicationDate: string;
} | null {
  const match = /^(PRESDOCU|RULE):(\d{4}-\d{2}-\d{2})$/.exec(sourceIdentifier);
  if (!match) return null;
  return {
    docType: match[1] as FederalRegisterDocType,
    publicationDate: match[2]!,
  };
}

export function parseEspnSourceIdentifier(sourceIdentifier: string): {
  league: EspnSportsLeague;
  eventId: string;
  teamId: string;
} | null {
  const match = /^([a-z]+\/[a-z0-9.]+):(\d{5,15}):(\d{1,10})$/.exec(sourceIdentifier);
  if (!match) return null;
  const league = ESPN_SPORTS_LEAGUES.find((item) => item.path === match[1]);
  if (!league) return null;
  return { league, eventId: match[2]!, teamId: match[3]! };
}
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

function cryptoEvents(asset: CryptoAsset, providerId: "coinbase-exchange" | "pyth-hermes", now: Date,
  reference: SourceObservation, historicalCheck: SourceObservation, sourceIdentifier: string): DiscoveredEvent[] {
  const boundary = Math.floor(now.getTime() / 900_000) * 900;
  return cryptoHorizons.map((horizon) => {
    const observation = boundary + horizon;
    return {
      eventId: `crypto:${asset}:${observation}`, providerId, category: "crypto", title: `${asset} at ${utc(observation)}`,
      sourceIdentifier, subject: asset, observationTimestampUtc: utc(observation), tradingEndAtUtc: utc(observation - 60),
      observationSelection: providerId === "pyth-hermes" ? "FIRST_UPDATE_AT_OR_AFTER" : "EXACT_CANDLE_CLOSE",
      maxObservationDelaySeconds: providerId === "pyth-hermes" ? maximumPythDelay : 0,
      referenceKind: "observed", reference, historicalCheck,
    };
  });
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
  const discoverEvents = async (now = new Date()) => (await collect(assets, async (asset) => {
    const seconds = Math.floor(now.getTime() / 1000);
    const close = Math.floor((seconds - 15) / candleSeconds) * candleSeconds;
    const symbol = asset.replace("/", "-");
    const [reference, historical] = await Promise.all([candle(symbol, close, seconds), candle(symbol, close - candleSeconds, seconds)]);
    return reference && historical ? cryptoEvents(asset, id, now, reference, historical, symbol) : null;
  })).flat();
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
  const discoverEvents = async (now = new Date()) => (await collect(assets, async (asset) => {
    const seconds = Math.floor(now.getTime() / 1000);
    const feed = PYTH_FEEDS[asset];
    const [reference, history] = await Promise.all([update(feed, seconds), update(feed, seconds, seconds - 180)]);
    return reference && history ? cryptoEvents(asset, id, now, reference, history, feed) : null;
  })).flat();
  return { id, supportedCategories: ["crypto"], requiresApiKey: true, discoverEvents, health: health(discoverEvents),
    async fetchEvidence(query) {
      return evidence(id, query, await update(query.sourceIdentifier, Date.now() / 1000, unix(query.observationTimestampUtc)));
    },
  };
}

export function createWeatherProvider(request = fetch): EventProvider {
  const id = "nws-station";
  async function observation(station: string, target: number): Promise<SourceObservation | null> {
    if (!Number.isInteger(target) || target <= 0 || target > Date.now() / 1000) return null;
    const url = new URL(`https://api.weather.gov/stations/${station}/observations`);
    url.search = new URLSearchParams({ start: utc(target - stationLookbackSeconds), end: utc(target), limit: "100" }).toString();
    const result = await fetchData(id, url, request, { "User-Agent": "Murmur-devnet weather research", Accept: "application/geo+json" });
    const features = record(result?.data).features;
    if (!Array.isArray(features)) return null;
    const reports = features.map((row) => record(record(row).properties))
      .map((row) => ({ timestamp: Date.parse(String(row.timestamp)), temp: record(row.temperature), station: String(row.station) }))
      .filter((row) => row.station === `https://api.weather.gov/stations/${station}` &&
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
  async function discoverStation(station: typeof WEATHER_STATIONS[number], now: Date): Promise<DiscoveredEvent[]> {
    const seconds = Math.floor(now.getTime() / 1000);
    const hour = Math.floor(seconds / 3600) * 3600;
    const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
    forecastUrl.search = new URLSearchParams({ latitude: String(station.coordinates.latitude), longitude: String(station.coordinates.longitude),
      hourly: "temperature_2m", temperature_unit: "celsius", timezone: "UTC", timeformat: "unixtime", forecast_days: "3" }).toString();
    const [history, forecast] = await Promise.all([observation(station.id, seconds), fetchData(id, forecastUrl, request)]);
    const data = record(record(forecast?.data).hourly);
    if (!history || !Array.isArray(data.time) || !Array.isArray(data.temperature_2m) ||
      record(record(forecast?.data).hourly_units).temperature_2m !== "°C" || Number(record(forecast?.data).utc_offset_seconds) !== 0) return [];
    const { time, temperature_2m: temperatures } = data;
    return weatherHorizons.flatMap((horizon): DiscoveredEvent[] => {
      const target = hour + horizon;
      const value = temperatures[time.findIndex((entry) => Number(entry) === target)];
      if (typeof value !== "string") return [];
      return [{
        eventId: `weather:${station.id}:${target}`, providerId: id, category: "weather",
        title: `${station.subject} temperature at ${utc(target)}`, sourceIdentifier: station.id, subject: station.subject,
        observationTimestampUtc: utc(target), tradingEndAtUtc: utc(target - 300),
        observationSelection: "LATEST_STATION_REPORT_AT_OR_BEFORE", maxObservationDelaySeconds: stationLookbackSeconds,
        referenceKind: "forecast", historicalCheck: history,
        reference: { sourceUrl: forecastUrl.href, observedAtUtc: utc(target), rawBytesSha256: forecast!.rawBytesSha256,
          value: sourceDecimal(value), unit: "C" },
      }];
    });
  }
  const discoverEvents = async (now = new Date()) => {
    const outcomes = await Promise.allSettled(WEATHER_STATIONS.map((station) => discoverStation(station, now)));
    const events = outcomes.flatMap((result) => result.status === "fulfilled" ? result.value : []);
    if (!events.length && outcomes.every((result) => result.status === "rejected")) {
      const failed = outcomes[0];
      if (failed?.status === "rejected") throw failed.reason;
    }
    return events;
  };
  return { id, supportedCategories: ["weather"], requiresApiKey: false, discoverEvents, health: health(discoverEvents),
    async fetchEvidence(query) {
      return evidence(id, query, WEATHER_STATIONS.some((station) => station.id === query.sourceIdentifier)
        ? await observation(query.sourceIdentifier, unix(query.observationTimestampUtc)) : null);
    },
  };
}

function cleanTeamLabel(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? fallback)
    .replace(/[^a-zA-Z0-9 .'-]/g, "")
    .trim();
  return (cleaned || fallback).slice(0, 16).trim();
}

function parseEspnEventDateSeconds(raw: unknown): number {
  if (typeof raw !== "string") return NaN;
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(raw)
    ? raw.replace("Z", ":00.000Z")
    : raw;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

export function extractEspnMatchResult(
  rawEvent: unknown,
  expectedEventId: string,
  expectedTeamId: string,
): {
  completed: boolean;
  statusName: string;
  teamWon: boolean;
  teamScore: string;
  opponentScore: string;
  teamName: string;
  opponentName: string;
  kickoffSeconds: number;
} | null {
  const ev = record(rawEvent);
  if (String(ev.id ?? "") !== expectedEventId) return null;
  const comps = ev.competitions;
  if (!Array.isArray(comps) || comps.length === 0) return null;
  const comp = record(comps[0]);
  const statusType = record(record(comp.status ?? ev.status).type);
  const statusName = String(statusType.name ?? "");
  const state = String(statusType.state ?? "");
  const completed = statusType.completed === true;
  const competitors = comp.competitors;
  if (!Array.isArray(competitors) || competitors.length !== 2) return null;
  const parsedCompetitors = competitors.map((item) => {
    const c = record(item);
    const team = record(c.team);
    return {
      id: String(c.id ?? team.id ?? ""),
      homeAway: String(c.homeAway ?? ""),
      score: String(c.score ?? ""),
      winner: c.winner === true,
      name: cleanTeamLabel(team.shortDisplayName ?? team.abbreviation ?? team.displayName, "Team"),
    };
  });
  const subject = parsedCompetitors.find((c) => c.id === expectedTeamId);
  const opponent = parsedCompetitors.find((c) => c.id !== expectedTeamId);
  if (!subject || !opponent) return null;
  const kickoffSeconds = parseEspnEventDateSeconds(comp.date ?? ev.date);
  if (!Number.isFinite(kickoffSeconds) || kickoffSeconds <= 0) return null;

  if (!completed || state !== "post" || !ESPN_FINAL_STATUS_NAMES.has(statusName)) {
    return {
      completed: false,
      statusName,
      teamWon: false,
      teamScore: subject.score,
      opponentScore: opponent.score,
      teamName: subject.name,
      opponentName: opponent.name,
      kickoffSeconds,
    };
  }

  if (!/^\d{1,4}$/.test(subject.score) || !/^\d{1,4}$/.test(opponent.score)) {
    return null;
  }
  const subjectScore = BigInt(subject.score);
  const opponentScore = BigInt(opponent.score);
  const scoreWin = subjectScore > opponentScore;
  // Require ESPN's explicit winner flag to agree with numeric scores (except shootout/penalty tie-breaks).
  if (subjectScore !== opponentScore && subject.winner !== scoreWin) {
    return null;
  }
  const teamWon = subjectScore === opponentScore ? subject.winner : scoreWin;

  return {
    completed: true,
    statusName,
    teamWon,
    teamScore: subject.score,
    opponentScore: opponent.score,
    teamName: subject.name,
    opponentName: opponent.name,
    kickoffSeconds,
  };
}

export function createEspnSportsProvider(
  leaguePaths: readonly EspnSportsLeaguePath[] = ESPN_SPORTS_LEAGUES.map((l) => l.path),
  request: typeof fetch = fetch,
): EventProvider {
  const id: DataProviderId = "espn-scoreboard";
  const leagues = ESPN_SPORTS_LEAGUES.filter((l) => leaguePaths.includes(l.path));

  async function discoverLeague(league: EspnSportsLeague, now: Date): Promise<DiscoveredEvent[]> {
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const minKickoff = nowSeconds + 600; // at least 10m out so tradingEnd (kickoff - 5m) >= 5m lead
    const maxKickoff = nowSeconds + ESPN_SPORTS_MAX_LOOKAHEAD_SECONDS;
    const scoreboard = `https://site.api.espn.com/apis/site/v2/sports/${league.path}/scoreboard`;
    const daySeconds = 86_400;
    const firstDay = Math.floor(nowSeconds / daySeconds) * daySeconds;
    // The scoreboard API supports a single date. Keep the source and hash for each day's games.
    const days = 1 + Math.floor(ESPN_SPORTS_MAX_LOOKAHEAD_SECONDS / daySeconds);
    const schedules = await Promise.allSettled(Array.from({ length: days }, async (_, offset) => {
      const url = new URL(scoreboard);
      url.searchParams.set("dates", utc(firstDay + offset * daySeconds).slice(0, 10).replaceAll("-", ""));
      const result = await fetchData(id, url, request);
      const events = record(result?.data).events;
      return result && Array.isArray(events)
        ? events.map((event) => ({ ev: record(event), sourceUrl: url.href, rawBytesSha256: result.rawBytesSha256 }))
        : [];
    }));
    const discovered: DiscoveredEvent[] = [];
    const listedEvents = schedules.flatMap((result) => result.status === "fulfilled" ? result.value : []);
    const kickoffOrder = listedEvents.map(({ ev, sourceUrl, rawBytesSha256 }) => {
      const firstCompetition = Array.isArray(ev.competitions) ? record(ev.competitions[0]) : {};
      return { ev, sourceUrl, rawBytesSha256, kickoff: parseEspnEventDateSeconds(firstCompetition.date ?? ev.date) };
    }).filter(({ kickoff }) => kickoff >= minKickoff && kickoff <= maxKickoff)
      .sort((a, b) => a.kickoff - b.kickoff);
    // Sample both ends of the week while keeping the per-league evidence request budget.
    const scheduled = kickoffOrder.map((_, index) => index % 2
      ? kickoffOrder[kickoffOrder.length - 1 - Math.floor(index / 2)]!
      : kickoffOrder[index / 2]!);
    for (const { ev, kickoff, sourceUrl, rawBytesSha256 } of scheduled) {
      if (discovered.length >= 2) break;
      const eventId = String(ev.id ?? "");
      const candidateId = `sports:${league.label.toLowerCase()}:${eventId}`;
      if (!/^\d{5,15}$/.test(eventId) || discovered.some((event) => event.eventId === candidateId)) continue;
      const comps = ev.competitions;
      if (!Array.isArray(comps) || comps.length === 0) continue;
      const comp = record(comps[0]);
      const statusType = record(record(comp.status ?? ev.status).type);
      if (statusType.state !== "pre" || statusType.name !== "STATUS_SCHEDULED" || statusType.completed === true) {
        continue;
      }
      const competitors = comp.competitors;
      if (!Array.isArray(competitors) || competitors.length !== 2) continue;
      const home = competitors.map(record).find((c) => c.homeAway === "home");
      const away = competitors.map(record).find((c) => c.homeAway === "away");
      if (!home || !away) continue;

      const homeTeam = record(home.team);
      const awayTeam = record(away.team);
      const homeId = String(home.id ?? homeTeam.id ?? "");
      if (!/^\d{1,10}$/.test(homeId)) continue;

      const homeLabel = cleanTeamLabel(homeTeam.shortDisplayName ?? homeTeam.abbreviation, "Home");
      const awayLabel = cleanTeamLabel(awayTeam.shortDisplayName ?? awayTeam.abbreviation, "Away");
      if (!homeLabel || !awayLabel || homeLabel === awayLabel) continue;

      const eventUrl = new URL(`${scoreboard}/${eventId}`);
      const eventDetail = await fetchData(id, eventUrl, request).catch(() => null);
      if (!eventDetail) continue;

      const subject = `${homeLabel} vs ${awayLabel}`.slice(0, 40).trim();
      const observationTs = kickoff + league.durationSeconds;
      const tradingEndTs = kickoff - 300;
      const sourceIdentifier = `${league.path}:${eventId}:${homeId}`;

      discovered.push({
        eventId: candidateId,
        providerId: id,
        category: "sports",
        title: `${league.label}: ${subject}`,
        sourceIdentifier,
        subject,
        observationTimestampUtc: utc(observationTs),
        tradingEndAtUtc: utc(tradingEndTs),
        observationSelection: "MATCH_FINAL_RESULT",
        maxObservationDelaySeconds: ESPN_SPORTS_MAX_DELAY_SECONDS,
        referenceKind: "forecast",
        reference: {
          sourceUrl: eventUrl.href,
          observedAtUtc: utc(kickoff),
          rawBytesSha256: eventDetail.rawBytesSha256,
          value: "0.5",
          unit: "WIN",
        },
        historicalCheck: {
          sourceUrl,
          observedAtUtc: utc(nowSeconds),
          rawBytesSha256,
          value: "0",
          unit: "WIN",
        },
      });
    }

    return discovered;
  }

  const discoverEvents = async (now = new Date()): Promise<DiscoveredEvent[]> => {
    const settled = await Promise.allSettled(leagues.map((league) => discoverLeague(league, now)));
    const all: DiscoveredEvent[] = [];
    for (const item of settled) {
      if (item.status === "fulfilled") all.push(...item.value);
    }
    all.sort((a, b) => Date.parse(a.tradingEndAtUtc) - Date.parse(b.tradingEndAtUtc));
    return all;
  };

  return {
    id,
    supportedCategories: ["sports"],
    requiresApiKey: false,
    discoverEvents,
    health: health(discoverEvents),
    async fetchEvidence(query) {
      const parsed = parseEspnSourceIdentifier(query.sourceIdentifier);
      if (!parsed) return null;
      const url = new URL(`https://site.api.espn.com/apis/site/v2/sports/${parsed.league.path}/scoreboard/${parsed.eventId}`);
      const res = await fetchData(id, url, request);
      if (!res) return null;
      const match = extractEspnMatchResult(res.data, parsed.eventId, parsed.teamId);
      if (!match || !match.completed) return null;
      const obs: SourceObservation = {
        sourceUrl: url.href,
        observedAtUtc: utc(Math.floor(Date.now() / 1000)),
        rawBytesSha256: res.rawBytesSha256,
        value: match.teamWon ? "1" : "0",
        unit: "WIN",
      };
      return evidence(id, query, obs);
    },
  };
}

function upcomingFederalRegisterDates(now: Date): {
  dateIso: string;
  tradingEndSeconds: number;
  observationSeconds: number;
}[] {
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const baseDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 1000;
  const dates = [];
  for (let offsetDays = 0; offsetDays <= 7; offsetDays++) {
    const dayStart = baseDay + offsetDays * 86_400;
    const dow = new Date(dayStart * 1000).getUTCDay();
    if (dow === 0 || dow === 6) continue; // Federal Register publishes Mon–Fri
    const tradingEndSeconds = dayStart + 12 * 3600; // 12:00 UTC (before ~13:45 UTC daily issue)
    if (tradingEndSeconds >= nowSeconds + 600 && dayStart + 16 * 3600 <= nowSeconds + FEDERAL_REGISTER_MAX_LOOKAHEAD_SECONDS) {
      dates.push({
        dateIso: new Date(dayStart * 1000).toISOString().slice(0, 10),
        tradingEndSeconds,
        observationSeconds: dayStart + 16 * 3600, // 16:00 UTC (post-publication)
      });
    }
  }
  return dates;
}

export function buildFederalRegisterCountUrl(
  publicationDate: string,
  docType?: FederalRegisterDocType,
): URL {
  const url = new URL("https://www.federalregister.gov/api/v1/documents.json");
  if (docType) {
    url.searchParams.set("conditions[type][]", docType);
  }
  url.searchParams.set("conditions[publication_date][is]", publicationDate);
  url.searchParams.set("per_page", "1");
  return url;
}

export function parseFederalRegisterCount(data: unknown): number | null {
  const raw = record(data).count;
  const num = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  return Number.isInteger(num) && num >= 0 ? num : null;
}

export function createFederalRegisterProvider(
  docTypes: readonly FederalRegisterDocType[] = FEDERAL_REGISTER_DOC_TYPES,
  request: typeof fetch = fetch,
): EventProvider {
  const id: DataProviderId = "federal-register";

  async function discoverEvents(now = new Date()): Promise<DiscoveredEvent[]> {
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const targets = upcomingFederalRegisterDates(now);
    const recentUrl = new URL("https://www.federalregister.gov/api/v1/documents.json");
    recentUrl.searchParams.set("per_page", "1");
    recentUrl.searchParams.set("order", "newest");
    const recentRes = await fetchData(id, recentUrl, request);
    if (!recentRes) return [];
    const results = record(recentRes.data).results;
    const latestDoc = Array.isArray(results) && results.length > 0 ? record(results[0]) : null;
    const latestPubDate = typeof latestDoc?.publication_date === "string" ? latestDoc.publication_date : null;
    if (!latestPubDate || !/^\d{4}-\d{2}-\d{2}$/.test(latestPubDate)) return [];

    const discovered: DiscoveredEvent[] = [];
    for (const docType of docTypes) {
      const checkUrl = buildFederalRegisterCountUrl(latestPubDate, docType);
      const checkRes = await fetchData(id, checkUrl, request).catch(() => null);
      if (!checkRes) continue;
      const latestCount = parseFederalRegisterCount(checkRes.data);
      if (latestCount === null) continue;

      const isPres = docType === "PRESDOCU";
      const referenceThreshold = isPres ? "1" : String(Math.max(5, Math.min(20, latestCount || 5)));

      for (const target of targets) discovered.push({
        eventId: `politics:fedreg:${docType.toLowerCase()}:${target.dateIso}`,
        providerId: id,
        category: "politics",
        title: isPres
          ? `US Presidential Documents on ${target.dateIso}`
          : `US Federal Final Rules on ${target.dateIso}`,
        sourceIdentifier: `${docType}:${target.dateIso}`,
        subject: isPres ? "US Presidential Doc" : "US Federal Rules",
        observationTimestampUtc: utc(target.observationSeconds),
        tradingEndAtUtc: utc(target.tradingEndSeconds),
        observationSelection: "DAILY_PUBLICATION_COUNT",
        maxObservationDelaySeconds: FEDERAL_REGISTER_MAX_DELAY_SECONDS,
        referenceKind: "forecast",
        reference: {
          sourceUrl: buildFederalRegisterCountUrl(target.dateIso, docType).href,
          observedAtUtc: utc(target.observationSeconds),
          rawBytesSha256: recentRes.rawBytesSha256,
          value: referenceThreshold,
          unit: "DOCS",
        },
        historicalCheck: {
          sourceUrl: checkUrl.href,
          observedAtUtc: utc(nowSeconds),
          rawBytesSha256: checkRes.rawBytesSha256,
          value: String(latestCount),
          unit: "DOCS",
        },
      });
    }
    return discovered;
  }

  return {
    id,
    supportedCategories: ["politics"],
    requiresApiKey: false,
    discoverEvents,
    health: health(discoverEvents),
    async fetchEvidence(query) {
      const parsed = parseFederalRegisterSourceIdentifier(query.sourceIdentifier);
      if (!parsed) return null;
      const targetObs = unix(query.observationTimestampUtc);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(targetObs) || nowSec < targetObs) return null;
      const dailyRes = await fetchData(id, buildFederalRegisterCountUrl(parsed.publicationDate), request);
      const dailyTotal = parseFederalRegisterCount(dailyRes?.data);
      if (!dailyTotal || dailyTotal <= 0) return null;
      const typeUrl = buildFederalRegisterCountUrl(parsed.publicationDate, parsed.docType);
      const typeRes = await fetchData(id, typeUrl, request);
      const typeCount = parseFederalRegisterCount(typeRes?.data);
      if (!typeRes || typeCount === null) return null;
      const obs: SourceObservation = {
        sourceUrl: typeUrl.href,
        observedAtUtc: utc(nowSec),
        rawBytesSha256: typeRes.rawBytesSha256,
        value: String(typeCount),
        unit: "DOCS",
      };
      return evidence(id, query, obs);
    },
  };
}
