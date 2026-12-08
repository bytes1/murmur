import { z } from "zod";
import { hashCanonicalJson } from "@murmur/core";
import {
  CRYPTO_ASSETS,
  CRYPTO_MAX_LOOKAHEAD_SECONDS,
  ESPN_SPORTS_MAX_DELAY_SECONDS,
  ESPN_SPORTS_MAX_LOOKAHEAD_SECONDS,
  FEDERAL_REGISTER_MAX_DELAY_SECONDS,
  FEDERAL_REGISTER_MAX_LOOKAHEAD_SECONDS,
  normalizeDecimal,
  WEATHER_MAX_LOOKAHEAD_SECONDS,
  WEATHER_STATIONS,
  parseEspnSourceIdentifier,
  parseFederalRegisterSourceIdentifier,
  PYTH_FEEDS,
} from "@murmur/data-providers";
import { compareFixedPointDecimals } from "@murmur/oracle";
import { fitSplitPayerMarketName } from "@murmur/solana/client";
import { MIN_MARKET_LIQUIDITY_MICRO, type WorkflowConfig } from "./config";

export const POLICY_VERSION = "part07-v1";
export const MIN_TRADE_LEAD_SECONDS = 330;
const date = z.string().datetime();
const decimal = z.string().regex(/^-?\d{1,40}(\.\d{1,24})?$/);
const observationSchema = z.object({
  sourceUrl: z.string().url().max(400), observedAtUtc: date,
  rawBytesSha256: z.string().regex(/^[a-f0-9]{64}$/), value: decimal,
  unit: z.enum(["USD", "C", "WIN", "DOCS"]), confidence: decimal.optional(),
}).strict();

export const eventSchema = z.object({
  eventId: z.string().min(1).max(100), providerId: z.enum(["coinbase-exchange", "pyth-hermes", "nws-station", "espn-scoreboard", "federal-register"]),
  category: z.enum(["crypto", "weather", "sports", "politics"]), title: z.string().min(1).max(100),
  sourceIdentifier: z.string().min(1).max(64), subject: z.string().min(1).max(40),
  observationTimestampUtc: date, tradingEndAtUtc: date,
  observationSelection: z.enum(["EXACT_CANDLE_CLOSE", "FIRST_UPDATE_AT_OR_AFTER", "LATEST_STATION_REPORT_AT_OR_BEFORE", "MATCH_FINAL_RESULT", "DAILY_PUBLICATION_COUNT"]),
  maxObservationDelaySeconds: z.number().int().min(0).max(ESPN_SPORTS_MAX_DELAY_SECONDS),
  referenceKind: z.enum(["observed", "forecast"]),
  reference: observationSchema, historicalCheck: observationSchema,
}).strict();

export type CandidateEvent = z.infer<typeof eventSchema>;
export const researchSchema = z.object({
  suitable: z.boolean(), confidenceBps: z.number().int().min(0).max(10_000),
  summary: z.string().min(1).max(400),
  uncertainties: z.array(z.string().min(1).max(160)).max(4),
}).strict();

export const atlasSchema = z.object({
  question: z.string().min(1).max(100), comparison: z.enum(["GT", "GTE"]),
  initialProbabilityBps: z.number().int().min(100).max(9900),
  liquidityMicro: z.string().regex(/^[1-9]\d{0,11}$/),
  preferredMechanism: z.enum(["AMM", "ORDERBOOK", "HYBRID"]),
  mechanismReason: z.string().min(1).max(240),
  confidenceBps: z.number().int().min(0).max(10_000),
}).strict();

export class PolicyRejection extends Error {
  constructor(readonly code: string) { super(code); }
}

export class WorkflowBlocked extends Error {
  constructor(readonly code: string) { super(code); }
}

function allowedSource(raw: string, origin: string, path: string) {
  const url = new URL(raw);
  return url.origin === origin && !url.username && !url.password && url.pathname.startsWith(path) &&
    [...url.searchParams.keys()].every((key) => ["ids[]", "parsed", "start", "end", "granularity", "limit",
      "latitude", "longitude", "hourly", "temperature_unit", "timezone", "timeformat", "forecast_days", "dates",
      "conditions[type][]", "conditions[publication_date][is]", "per_page", "order"].includes(key));
}

export function validateEvent(event: CandidateEvent, config: WorkflowConfig, now = new Date()) {
  const end = Date.parse(event.tradingEndAtUtc);
  const observation = Date.parse(event.observationTimestampUtc);
  const reference = Date.parse(event.reference.observedAtUtc);
  const historical = Date.parse(event.historicalCheck.observedAtUtc);
  const current = now.getTime();
  if (end - current < MIN_TRADE_LEAD_SECONDS * 1000 || observation <= end) throw new PolicyRejection("EVENT_TOO_LATE");
  const asset = CRYPTO_ASSETS.find((item) => item === event.subject);
  if (event.category === "crypto" && asset && config.assets.includes(asset)) {
    const expectedId = event.providerId === "pyth-hermes" ? PYTH_FEEDS[asset] : asset.replace("/", "-");
    const isPyth = event.providerId === "pyth-hermes";
    const origin = isPyth ? new URL(config.pythUrl).origin : "https://api.exchange.coinbase.com";
    const path = isPyth ? new URL(config.pythUrl.replace(/\/?$/, "/")).pathname + "v2/updates/price/" : `/products/${expectedId}/candles`;
    const delay = isPyth ? 30 : 0;
    const selection = isPyth ? "FIRST_UPDATE_AT_OR_AFTER" : "EXACT_CANDLE_CLOSE";
    if (!["pyth-hermes", "coinbase-exchange"].includes(event.providerId) || (isPyth && !config.pythKey) ||
      event.sourceIdentifier !== expectedId || event.observationSelection !== selection || event.maxObservationDelaySeconds !== delay ||
      event.eventId !== `crypto:${asset}:${observation / 1000}` || observation % 900_000 !== 0 ||
      observation - end !== 60_000 || observation - current > CRYPTO_MAX_LOOKAHEAD_SECONDS * 1000 || event.referenceKind !== "observed" ||
      event.reference.unit !== "USD" || event.historicalCheck.unit !== "USD" ||
      reference > current || current - reference > 600_000 || historical >= reference || reference - historical > 600_000 ||
      compareFixedPointDecimals(event.reference.value, "0") <= 0 ||
      !allowedSource(event.reference.sourceUrl, origin, path) || !allowedSource(event.historicalCheck.sourceUrl, origin, path)) {
      throw new PolicyRejection("INVALID_CRYPTO_SOURCE");
    }
    return;
  }
  const station = WEATHER_STATIONS.find((item) => item.id === event.sourceIdentifier);
  const forecast = station && event.category === "weather" ? new URL(event.reference.sourceUrl).searchParams : null;
  if (event.category === "weather" && config.weatherEnabled && event.providerId === "nws-station" && station &&
    event.subject === station.subject &&
    event.eventId === `weather:${station.id}:${observation / 1000}` && observation % 3_600_000 === 0 &&
    observation - end === 300_000 && observation - current <= WEATHER_MAX_LOOKAHEAD_SECONDS * 1000 &&
    event.referenceKind === "forecast" && reference === observation && historical <= current && current - historical <= 3_600_000 &&
    event.reference.unit === "C" && event.historicalCheck.unit === "C" &&
    event.observationSelection === "LATEST_STATION_REPORT_AT_OR_BEFORE" && event.maxObservationDelaySeconds === 3600 &&
    allowedSource(event.reference.sourceUrl, "https://api.open-meteo.com", "/v1/forecast") &&
    forecast?.get("latitude") === String(station.coordinates.latitude) &&
    forecast.get("longitude") === String(station.coordinates.longitude) &&
    allowedSource(event.historicalCheck.sourceUrl, "https://api.weather.gov", `/stations/${station.id}/observations`)) return;
  if (event.category === "sports" && config.sportsEnabled && event.providerId === "espn-scoreboard") {
    const parsedSports = parseEspnSourceIdentifier(event.sourceIdentifier);
    const scoreboard = parsedSports && `/apis/site/v2/sports/${parsedSports.league.path}/scoreboard`;
    if (
      parsedSports && scoreboard &&
      config.sportsLeagues.includes(parsedSports.league.path) &&
      event.eventId === `sports:${parsedSports.league.label.toLowerCase()}:${parsedSports.eventId}` &&
      event.observationSelection === "MATCH_FINAL_RESULT" &&
      event.maxObservationDelaySeconds === ESPN_SPORTS_MAX_DELAY_SECONDS &&
      event.referenceKind === "forecast" &&
      event.reference.unit === "WIN" &&
      event.historicalCheck.unit === "WIN" &&
      reference - end === 300_000 &&
      observation - reference === parsedSports.league.durationSeconds * 1000 &&
      reference - current <= ESPN_SPORTS_MAX_LOOKAHEAD_SECONDS * 1000 &&
      historical <= current &&
      current - historical <= 3_600_000 &&
      event.subject.includes(" vs ") &&
      allowedSource(
        event.reference.sourceUrl,
        "https://site.api.espn.com",
        `${scoreboard}/${parsedSports.eventId}`,
      ) &&
      new URL(event.reference.sourceUrl).pathname === `${scoreboard}/${parsedSports.eventId}` &&
      allowedSource(
        event.historicalCheck.sourceUrl,
        "https://site.api.espn.com",
        scoreboard,
      ) &&
      new URL(event.historicalCheck.sourceUrl).pathname === scoreboard
    ) {
      return;
    }
    throw new PolicyRejection("INVALID_SPORTS_SOURCE");
  }
  if (event.category === "politics" && config.politicsEnabled && event.providerId === "federal-register") {
    const parsedPol = parseFederalRegisterSourceIdentifier(event.sourceIdentifier);
    if (
      parsedPol &&
      config.politicsDocTypes.includes(parsedPol.docType) &&
      event.eventId === `politics:fedreg:${parsedPol.docType.toLowerCase()}:${parsedPol.publicationDate}` &&
      event.observationSelection === "DAILY_PUBLICATION_COUNT" &&
      event.maxObservationDelaySeconds === FEDERAL_REGISTER_MAX_DELAY_SECONDS &&
      event.referenceKind === "forecast" &&
      event.reference.unit === "DOCS" &&
      event.historicalCheck.unit === "DOCS" &&
      observation - end === 4 * 3_600_000 &&
      reference === observation &&
      observation - current <= FEDERAL_REGISTER_MAX_LOOKAHEAD_SECONDS * 1000 &&
      historical <= current &&
      current - historical <= 3_600_000 &&
      allowedSource(event.reference.sourceUrl, "https://www.federalregister.gov", "/api/v1/documents.json") &&
      allowedSource(event.historicalCheck.sourceUrl, "https://www.federalregister.gov", "/api/v1/documents.json")
    ) {
      return;
    }
    throw new PolicyRejection("INVALID_POLITICS_SOURCE");
  }
  throw new PolicyRejection("UNSUPPORTED_OR_UNVERIFIED_PROVIDER");
}

function splitSportsMatchup(subject: string): { home: string; away: string } {
  const parts = subject.split(" vs ");
  const home = (parts[0] ?? subject).trim().slice(0, 16).trim();
  const away = (parts[1] ?? "Opponent").trim().slice(0, 16).trim();
  return { home, away };
}

const MARKET_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatMarketQuestion(question: string) {
  return question.replace(/ at (0[1-9]|1[0-2])-(\d{2}) (\d{2}:\d{2})Z\?$/, (_, month, day, time) =>
    ` at ${MARKET_MONTHS[Number(month) - 1]} ${Number(day)}, ${time} UTC?`);
}

export function questionTemplates(event: CandidateEvent) {
  if (event.category === "sports") {
    const { home, away } = splitSportsMatchup(event.subject);
    const league = parseEspnSourceIdentifier(event.sourceIdentifier)?.league.label ?? "SPORTS";
    return {
      GT: `Will ${home} beat ${away} (${league})?`,
      GTE: `Will ${home} defeat ${away} (${league})?`,
    };
  }
  if (event.category === "politics") {
    const parsedPol = parseFederalRegisterSourceIdentifier(event.sourceIdentifier);
    const pubDate = parsedPol?.publicationDate ?? event.observationTimestampUtc.slice(0, 10);
    const threshold = normalizeDecimal(event.reference.value);
    if (parsedPol?.docType === "PRESDOCU") {
      return {
        GT: `Will US issue a Presidential Doc on ${pubDate}?`,
        GTE: `Will US issue >=1 Presidential Doc on ${pubDate}?`,
      };
    }
    return {
      GT: `Will US post >${threshold} Federal Rules on ${pubDate}?`,
      GTE: `Will US post >=${threshold} Federal Rules on ${pubDate}?`,
    };
  }
  const target = event.observationTimestampUtc;
  const leadHours = (Date.parse(target) - Date.parse(event.historicalCheck.observedAtUtc)) / 3_600_000;
  const time = leadHours >= 3 ? target.slice(5, 16).replace("T", " ") + "Z" : target.slice(11, 16) + " UTC";
  const threshold = normalizeDecimal(event.reference.value);
  const amount = event.reference.unit === "USD" ? `$${threshold}` : `${threshold} C`;
  return {
    GT: formatMarketQuestion(`Will ${event.subject} be above ${amount} at ${time}?`),
    GTE: formatMarketQuestion(`Will ${event.subject} be at least ${amount} at ${time}?`),
  };
}

export async function validateProposal(eventInput: unknown, output: unknown, config: WorkflowConfig, now = new Date()) {
  const event = eventSchema.parse(eventInput);
  validateEvent(event, config, now);
  const draft = atlasSchema.parse(output);
  const question = formatMarketQuestion(draft.question);
  if (question !== questionTemplates(event)[draft.comparison] || new TextEncoder().encode(question).length > 100) {
    throw new PolicyRejection("QUESTION_DOES_NOT_MATCH_RULES");
  }
  draft.question = question;
  const proposedLiquidity = BigInt(draft.liquidityMicro);
  if (proposedLiquidity > BigInt(config.liquidityMicro)) {
    throw new PolicyRejection("LIQUIDITY_OUT_OF_RANGE");
  }
  if (proposedLiquidity < BigInt(MIN_MARKET_LIQUIDITY_MICRO)) draft.liquidityMicro = String(MIN_MARKET_LIQUIDITY_MICRO);
  const isSports = event.category === "sports";
  const isPolitics = event.category === "politics";
  const parsedPolitics = isPolitics ? parseFederalRegisterSourceIdentifier(event.sourceIdentifier) : null;
  const threshold = isSports
    ? draft.comparison === "GTE" ? "1" : "0"
    : isPolitics && parsedPolitics?.docType === "PRESDOCU"
      ? draft.comparison === "GTE" ? "1" : "0"
      : normalizeDecimal(event.reference.value);
  const provider = event.providerId;
  const outcomes: ["YES", "NO"] = ["YES", "NO"];
  const rules = {
    version: 1,
    type: isSports
      ? "SPORTS_MATCH_WINNER"
      : isPolitics
        ? "OFFICIAL_RECORD_COUNT"
        : event.category === "crypto"
          ? "PRICE_THRESHOLD"
          : "TEMPERATURE_THRESHOLD",
    provider, category: event.category, sourceIdentifier: event.sourceIdentifier,
    subject: event.subject, timezone: "UTC", units: event.reference.unit, decimalPolicy: "EXACT_DECIMAL",
    observationTimestamp: Date.parse(event.observationTimestampUtc) / 1000,
    tradingEndTimestamp: Date.parse(event.tradingEndAtUtc) / 1000,
    observationRule: event.observationSelection, maxObservationDelaySeconds: event.maxObservationDelaySeconds,
    dataAvailabilityGraceSeconds: provider === "pyth-hermes" ? 60 : isSports || isPolitics ? 3600 : 300,
    comparison: draft.comparison, equalityOutcome: draft.comparison === "GTE" ? "YES" : "NO",
    threshold, outcomes,
    missingDataPolicy: "ESCALATE", maxConfidenceBps: provider === "pyth-hermes" ? 50 : null,
    referenceKind: event.referenceKind,
    sourceUrl: isSports || isPolitics ? event.reference.sourceUrl : event.historicalCheck.sourceUrl,
    coordinates: event.category === "weather" ? WEATHER_STATIONS.find((station) => station.id === event.sourceIdentifier)!.coordinates : null,
    challengePolicy: config.oraclePolicy,
  } as const;
  const { canonical, sha256: rulesHash } = await hashCanonicalJson(rules);
  const { sha256: canonicalKey } = await hashCanonicalJson({
    version: rules.version, provider, category: rules.category, sourceIdentifier: rules.sourceIdentifier,
    observationTimestamp: rules.observationTimestamp, comparison: rules.comparison, threshold,
  });
  const sportsMatchup = isSports ? splitSportsMatchup(event.subject) : null;
  const sportsLeague = isSports ? (parseEspnSourceIdentifier(event.sourceIdentifier)?.league.label ?? "SPORTS") : null;
  return {
    canonicalKey, rulesHash, canonical, rules, draft, upstreamShortName: fitSplitPayerMarketName(draft.question, false),
    description: isSports && sportsMatchup
      ? `At or after ${event.observationTimestampUtc}, use ${provider} under ${event.observationSelection} (${event.sourceIdentifier}). YES if ${sportsMatchup.home} wins the official final ${sportsLeague} result against ${sportsMatchup.away}; otherwise NO (including draws). Postponed or non-final games are escalated.`
      : isPolitics
        ? `At or after ${event.observationTimestampUtc}, use ${provider} under ${event.observationSelection} (${event.sourceIdentifier}). YES if the official US Federal Register daily publication count is ${draft.comparison === "GTE" ? "at least" : "above"} ${threshold}; otherwise NO. Federal holidays or unpublished issues are escalated.`
        : `At ${event.observationTimestampUtc}, use ${provider} under ${event.observationSelection}. YES if the reported ${event.reference.unit} value is ${draft.comparison === "GTE" ? "at least" : "above"} ${threshold}; otherwise NO. Equality resolves ${rules.equalityOutcome}. Missing qualifying data is escalated.`,
    mechanismRationale: draft.preferredMechanism === "AMM" ? "PREDICT pm-AMM supplies funded quotes in a short trading window."
      : `Atlas preferred ${draft.preferredMechanism}. PREDICT pm-AMM is the only executable mechanism and supplies funded quotes without waiting for counterparties.`,
  };
}
