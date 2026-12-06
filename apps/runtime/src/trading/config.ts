import { parseBooleanSwitch } from "@murmur/core";

export function parseTradingConfig(env: Record<string, string | undefined>) {
  function integer(key: string, fallback: number, min: number, max: number) {
    const raw = env[key]?.trim() || String(fallback);
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${key}.`);
    return value;
  }
  function interval(key: string, fallback: number) {
    const seconds = integer(key, fallback, 60, 1800);
    if (seconds % 60 !== 0 || 3600 % seconds !== 0) throw new Error(`${key} must be a whole-minute interval dividing an hour.`);
    return seconds;
  }
  return {
    analysis: parseBooleanSwitch(env.ENABLE_AGENT_TRADING_ANALYSIS, false),
    indexing: parseBooleanSwitch(env.ENABLE_SOLANA_INDEXER, false),
    bullSeconds: interval("BULL_EVALUATION_INTERVAL_SECONDS", 180),
    bearSeconds: interval("BEAR_EVALUATION_INTERVAL_SECONDS", 300),
    indexSeconds: interval("INDEXER_POLL_INTERVAL_SECONDS", 60),
    snapshotSeconds: integer("PRICE_SNAPSHOT_INTERVAL_SECONDS", 60, 30, 3600),
    maxTrade: BigInt(integer("MAX_AGENT_TRADE_MICRO", 5_000_000, 1, 50_000_000)),
    maxExposure: BigInt(integer("MAX_AGENT_MARKET_EXPOSURE_MICRO", 15_000_000, 1, 100_000_000)),
    maxDaily: BigInt(integer("MAX_AGENT_DAILY_SPEND_MICRO", 50_000_000, 1, 250_000_000)),
    maxPositions: integer("MAX_AGENT_CONCURRENT_POSITIONS", 5, 1, 20),
    edgeBps: integer("MIN_AGENT_EDGE_BPS", 500, 1, 5000),
    slippageBps: integer("MAX_AGENT_SLIPPAGE_BPS", 100, 1, 300),
    cooldownSeconds: integer("AGENT_TRADE_COOLDOWN_SECONDS", 120, 30, 3600),
    maxPriceImpactBps: integer("MAX_AGENT_PRICE_IMPACT_BPS", 300, 1, 1000),
    minLiquidity: BigInt(integer("MIN_AGENT_MARKET_LIQUIDITY_MICRO", 20_000_000, 1, 500_000_000)),
    maxAnalyses: integer("MAX_AGENT_ANALYSES_PER_CYCLE", 1, 1, 3),
    maxDailyAnalyses: integer("MAX_AGENT_DAILY_ANALYSES", 24, 1, 500),
    indexConcurrency: integer("INDEXER_MAX_CONCURRENCY", 2, 1, 3),
  };
}
export type TradingConfig = ReturnType<typeof parseTradingConfig>;
