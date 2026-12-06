import type { OutcomeSide, TradeAction, TradeQuote } from "@murmur/market-engine";
import type { TradingConfig } from "./config";
import type { Recommendation } from "./strategy";

export class TradeBlocked extends Error {
  constructor(readonly code: string) { super(code); }
}

export class TradeRiskRejected extends TradeBlocked {}

export function tradeOrder(decision: Recommendation): { side: OutcomeSide; action: TradeAction; amount: bigint } | null {
  if (decision.action === "HOLD") return null;
  return { side: decision.action.endsWith("_YES") ? "YES" : "NO",
    action: "suggestedCollateralMicro" in decision ? "BUY" : "SELL",
    amount: BigInt("suggestedCollateralMicro" in decision ? decision.suggestedCollateralMicro : decision.suggestedSharesRaw) };
}

export function edgeAtMinimumOutput(decision: Recommendation, order: NonNullable<ReturnType<typeof tradeOrder>>, minimum: bigint) {
  const fair = BigInt(order.side === "YES" ? decision.estimatedYesProbabilityBps : 10_000 - decision.estimatedYesProbabilityBps);
  return order.action === "BUY" ? fair - (order.amount * 10_000n + minimum - 1n) / minimum
    : minimum * 10_000n / order.amount - fair;
}

export function evaluateTradeRisk(input: {
  config: TradingConfig; decision: Recommendation; quote: TradeQuote; now: number; marketEnd: number; liquidity: bigint;
  walletCollateral: bigint; walletSol: bigint; requiredSol: bigint; ownedShares: bigint; heldMarketShares: bigint;
  openPositions: number; confirmedToday: bigint; reservedToday: bigint; occupiedMarket: boolean; pendingExposure: bigint;
  reservedCollateral: bigint; dailyLimit: bigint; tradeLimit: bigint; latestTradeAt: number | null; unresolved: boolean;
}) {
  const { config, decision, quote } = input;
  const order = tradeOrder(decision);
  if (!order) throw new TradeRiskRejected("HOLD");
  if (input.marketEnd - input.now < 90) throw new TradeRiskRejected("MARKET_TOO_CLOSE");
  if (input.liquidity < config.minLiquidity) throw new TradeRiskRejected("INSUFFICIENT_MARKET_LIQUIDITY");
  if (input.unresolved) throw new TradeBlocked("UNRESOLVED_AGENT_TRANSACTION");
  if (input.latestTradeAt !== null && input.now - input.latestTradeAt < config.cooldownSeconds) throw new TradeRiskRejected("TRADE_COOLDOWN");
  if (input.walletSol < input.requiredSol || input.requiredSol <= 0n) throw new TradeRiskRejected("INSUFFICIENT_AGENT_SOL");
  if (quote.quotedAtUnix > input.now || input.now - quote.quotedAtUnix > 20 || quote.amountInMicro !== order.amount ||
      quote.side !== order.side || quote.action !== order.action || quote.minOutMicro <= 0n || quote.expectedOutMicro <= 0n ||
      quote.minOutMicro > quote.expectedOutMicro || quote.priceImpactBps > config.maxPriceImpactBps ||
      quote.minOutMicro < quote.expectedOutMicro * BigInt(10_000 - config.slippageBps) / 10_000n) throw new TradeRiskRejected("QUOTE_INVALID_OR_STALE");

  const buy = order.action === "BUY";
  const collateral = buy ? order.amount : quote.expectedOutMicro + quote.feeMicro;
  if (collateral > input.tradeLimit || collateral > config.maxTrade) throw new TradeRiskRejected("TRADE_SIZE_LIMIT");
  if (buy) {
    if (order.amount + input.reservedCollateral > input.walletCollateral) throw new TradeRiskRejected("INSUFFICIENT_COLLATERAL");
    if (order.amount + input.confirmedToday + input.reservedToday > input.dailyLimit ||
        order.amount + input.confirmedToday + input.reservedToday > config.maxDaily) throw new TradeRiskRejected("DAILY_SPEND_LIMIT");
    // Max payout value measures exposure on both outcomes, including unconfirmed buys.
    if (input.heldMarketShares + input.pendingExposure + quote.expectedOutMicro > config.maxExposure) throw new TradeRiskRejected("MARKET_EXPOSURE_LIMIT");
    if (!input.occupiedMarket && input.openPositions >= config.maxPositions) throw new TradeRiskRejected("POSITION_LIMIT");
  } else if (order.amount > input.ownedShares) throw new TradeRiskRejected("INSUFFICIENT_OUTCOME_SHARES");
  // The executable quote already includes AMM fees and impact. Evaluate the slippage-bound output.
  const edge = edgeAtMinimumOutput(decision, order, quote.minOutMicro);
  if (edge < BigInt(config.edgeBps)) throw new TradeRiskRejected("EDGE_TOO_LOW");
  return { edgeBps: Number(edge), minOutput: quote.minOutMicro };
}
