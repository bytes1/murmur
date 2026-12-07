import { parseBooleanSwitch } from "@murmur/core";
import {
  CRYPTO_ASSETS,
  ESPN_SPORTS_LEAGUES,
  FEDERAL_REGISTER_DOC_TYPES,
  type CryptoAsset,
  type EspnSportsLeaguePath,
  type FederalRegisterDocType,
} from "@murmur/data-providers";

function integer(env: Record<string, string | undefined>, key: string, fallback: number, min: number, max: number) {
  const raw = env[key]?.trim() || String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${key}.`);
  }
  return value;
}

export function parseWorkflowConfig(env: Record<string, string | undefined>) {
  const aiProvider = env.AI_PROVIDER?.trim() || "google";
  if (aiProvider !== "google" && aiProvider !== "openai") throw new Error("Invalid AI_PROVIDER.");
  const aiModel = env.AI_MODEL?.trim() || (aiProvider === "google" ? "gemini-3.5-flash-lite" : "gpt-5-mini");
  if (!/^[a-zA-Z0-9._-]{1,90}$/.test(aiModel)) throw new Error("Invalid AI_MODEL.");
  const aiKey = (aiProvider === "google" ? env.GOOGLE_GENERATIVE_AI_API_KEY : env.OPENAI_API_KEY)?.trim() || null;
  const assets = [...new Set((env.DISCOVERY_CRYPTO_ASSETS?.trim() || CRYPTO_ASSETS.join(",")).split(",").map((asset) => asset.trim()))];
  if (!assets.every((asset) => CRYPTO_ASSETS.some((supported) => supported === asset))) throw new Error("Invalid DISCOVERY_CRYPTO_ASSETS.");
  const supportedLeagues = ESPN_SPORTS_LEAGUES.map((l) => l.path);
  const sportsLeagues = [
    ...new Set(
      (env.DISCOVERY_SPORTS_LEAGUES?.trim() || supportedLeagues.join(","))
        .split(",")
        .map((league) => league.trim())
        .filter(Boolean),
    ),
  ];
  if (!sportsLeagues.every((league) => supportedLeagues.some((supported) => supported === league))) {
    throw new Error("Invalid DISCOVERY_SPORTS_LEAGUES.");
  }
  const discoveryIntervalSeconds = integer(env, "DISCOVERY_INTERVAL_SECONDS", 300, 60, 1800);
  if (discoveryIntervalSeconds % 60 !== 0 || 3600 % discoveryIntervalSeconds !== 0) {
    throw new Error("DISCOVERY_INTERVAL_SECONDS must be a whole-minute interval dividing one hour.");
  }
  const liquidity = integer(env, "DEFAULT_MARKET_LIQUIDITY_MICRO", 50_000_000, 1_000_000, 500_000_000);
  const pythUrl = env.PYTH_API_URL?.trim() || "https://pyth.dourolabs.app/hermes";
  const endpoint = URL.canParse(pythUrl) ? new URL(pythUrl) : null;
  if (!endpoint || endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error("Invalid PYTH_API_URL.");
  }
  return {
    enabled: parseBooleanSwitch(env.ENABLE_EVENT_DISCOVERY, false),
    weatherEnabled: parseBooleanSwitch(env.ENABLE_WEATHER_DISCOVERY, true),
    sportsEnabled: parseBooleanSwitch(env.ENABLE_SPORTS_DISCOVERY, true),
    politicsEnabled: parseBooleanSwitch(env.ENABLE_POLITICS_DISCOVERY, true),
    discoveryIntervalSeconds, assets: assets as CryptoAsset[],
    sportsLeagues: sportsLeagues as EspnSportsLeaguePath[],
    politicsDocTypes: [...FEDERAL_REGISTER_DOC_TYPES] as FederalRegisterDocType[],
    aiProvider, aiModel, aiKey,
    pythUrl,
    pythKey: env.PYTH_API_KEY?.trim() || null,
    liquidityMicro: liquidity,
    dailyLiquidityMicro: integer(env, "MAX_DAILY_MARKET_LIQUIDITY_MICRO", 150_000_000, liquidity, 1_000_000_000),
    dailySolLamports: integer(env, "MAX_DAILY_MARKET_SOL_LAMPORTS", 150_000_000, 1_000_000, 1_000_000_000),
    maxActiveMarkets: integer(env, "MAX_ACTIVE_MARKETS", 10, 1, 100),
    maxMarketsPerHour: integer(env, "MAX_MARKETS_CREATED_PER_HOUR", 3, 1, 20),
    oraclePolicy: {
      quorum: integer(env, "ORACLE_QUORUM", 2, 2, 2),
      challengeWindowSeconds: integer(env, "ORACLE_CHALLENGE_WINDOW_SECONDS", 300, 1, 86_400),
      initialVoteWindowSeconds: integer(env, "ORACLE_INITIAL_VOTE_WINDOW_SECONDS", 300, 1, 86_400),
      appealWindowSeconds: integer(env, "ORACLE_APPEAL_WINDOW_SECONDS", 600, 1, 86_400),
      challengeBondMicro: integer(env, "ORACLE_CHALLENGE_BOND_MICRO", 10_000_000, 1, 1_000_000_000),
    },
  } as const;
}

export type WorkflowConfig = ReturnType<typeof parseWorkflowConfig>;
