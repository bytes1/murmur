import { createHash } from "node:crypto";
import { z } from "zod";

export const assets = {
  bitcoin: "BTC", ethereum: "ETH", solana: "SOL", "jupiter-exchange-solana": "JUP",
  bonk: "BONK", dogwifcoin: "WIF", "pyth-network": "PYTH", raydium: "RAY",
  "jito-governance-token": "JTO", orca: "ORCA",
} as const;

const positive = z.number().finite().positive();
const coinSchema = z.object({
  id: z.string(), symbol: z.string(), current_price: positive, market_cap: positive,
  total_volume: z.number().finite().nonnegative(), price_change_percentage_24h: z.number().finite(),
  last_updated: z.string().datetime(), sparkline_in_7d: z.object({ price: z.array(positive).min(144).max(180) }),
});
const trending = z.object({ coins: z.array(z.object({ item: z.object({ id: z.string() }) })).min(1) });

export const freshness = 30 * 60_000;

export function scoreCoin(input: unknown, trends: string[], now: number) {
  const parsed = coinSchema.safeParse(input);
  if (!parsed.success) return null;
  const coin = parsed.data;
  return scoreObservation(coin, trends.indexOf(coin.id) + 1, now);
}

export function scoreObservation(coin: z.infer<typeof coinSchema>, rank: number, now: number) {
  const symbol = assets[coin.id as keyof typeof assets];
  const age = now - Date.parse(coin.last_updated);
  if (typeof symbol !== "string" || symbol !== coin.symbol.toUpperCase() || age > freshness || age < -60_000) return null;
  const prices = coin.sparkline_in_7d.price;
  const returns = prices.slice(1).map((p, i) => Math.log(p / prices[i]!));
  const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
  const volatility = 100 * Math.sqrt(returns.reduce((sum, n) => sum + (n - mean) ** 2, 0) / returns.length);
  const turnover = 100 * coin.total_volume / coin.market_cap;
  const change = coin.price_change_percentage_24h;
  if (![volatility, turnover].every(Number.isFinite)) return null;
  // Full points at 8% absolute movement, 20% turnover, 2% hourly dispersion.
  const points = {
    momentum: Math.min(30, Math.abs(change) * 30 / 8),
    turnover: Math.min(30, turnover * 1.5),
    volatility: Math.min(25, volatility * 12.5),
    trending: rank ? Math.max(0, 16 - rank) : 0,
  };
  const score = Math.round(Object.values(points).reduce((a, b) => a + b, 0));
  return { id: coin.id, symbol, price: coin.current_price, marketCap: coin.market_cap,
    volume: coin.total_volume, observed: coin.last_updated, prices, rank, change, turnover, volatility, points, score };
}

export type Signal = NonNullable<ReturnType<typeof scoreCoin>>;

export async function scan(key: string, request = fetch, now = Date.now()) {
  if (!key.trim()) throw new Error("RADAR_KEY_MISSING");
  const controller = AbortSignal.timeout(10_000);
  async function read(path: string) {
    const response = await request("https://api.coingecko.com/api/v3/" + path, {
      headers: { "x-cg-demo-api-key": key }, signal: controller, redirect: "error",
    });
    if (!response.ok) throw new Error(response.status === 429 ? "RADAR_RATE_LIMIT" : "RADAR_UPSTREAM");
    const raw = await response.text();
    return { data: JSON.parse(raw) as unknown, hash: createHash("sha256").update(raw).digest("hex") };
  }
  const [markets, search] = await Promise.all([
    read("coins/markets?vs_currency=usd&sparkline=true&ids=" + Object.keys(assets).join(",")),
    read("search/trending"),
  ]);
  const trends = trending.parse(search.data).coins.map(c => c.item.id);
  const signals = z.array(z.unknown()).parse(markets.data).map(row => scoreCoin(row, trends, now))
    .filter((s): s is Signal => !!s).sort((a, b) => b.score - a.score);
  if (!signals.length || new Set(signals.map(s => s.id)).size !== signals.length) throw new Error("RADAR_INVALID_DATA");
  return { scannedAt: new Date(now).toISOString(), marketHash: markets.hash, trendingHash: search.hash,
    rejected: Object.keys(assets).length - signals.length, signals };
}
