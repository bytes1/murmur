import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { Signal } from "./coingecko";

// Models choose from verified observations. They cannot introduce new numbers, claims or links.
const choice = z.object({
  stance: z.enum(["support", "neutral"]),
  evidence: z.enum(["momentum", "range", "turnover", "volatility"]),
  check: z.enum(["breakout", "reversal", "participation"]),
});
const checks = {
  breakout: "Check whether the next price clears the seven-day high.",
  reversal: "Check for a reversal in the daily move on the next scan.",
  participation: "See whether turnover holds as the price moves.",
};

export function interpret(s: Signal, side: "Bull" | "Bear", raw: unknown) {
  const decision = choice.parse(raw);
  const up = side === "Bull";
  const high = Math.max(...s.prices);
  const low = Math.min(...s.prices);
  const middle = (high + low) / 2;
  const reasons = {
    momentum: s.change > 0 ? "The daily move is positive." : s.change < 0 ? "The daily move is negative." : "Price is flat over the day.",
    range: s.price > middle ? "Price sits above the midpoint of the sampled weekly range." :
      s.price < middle ? "Price sits below the midpoint of the sampled weekly range." : "Price sits at the weekly midpoint.",
    turnover: "Turnover measures participation, but cannot establish buying or selling pressure.",
    volatility: "Hourly volatility measures the size of swings without establishing direction.",
  };
  const direction = decision.evidence === "momentum" ? s.change : decision.evidence === "range" ? s.price - middle : 0;
  const supported = decision.stance === "support" && (up ? direction > 0 : direction < 0);
  return { side, stance: supported ? (up ? "Bullish" : "Bearish") : "Neutral",
    evidence: decision.evidence, reason: reasons[decision.evidence], check: checks[decision.check] };
}

export async function analyze(signals: Signal[], model: LanguageModel | null) {
  const candidates = signals.filter(s => s.score >= 60).slice(0, 3);
  if (!model || !candidates.length) return [];
  const prompt = JSON.stringify(candidates.map(s => ({
    symbol: s.symbol, price: s.price, low: Math.min(...s.prices), high: Math.max(...s.prices),
    dailyChangePct: s.change, turnoverPct: s.turnover, hourlyVolatilityPct: s.volatility,
  })));
  const sides = await Promise.all((["Bull", "Bear"] as const).map(async side => {
    try {
      const result = await generateText({ model, maxRetries: 0, maxOutputTokens: 800,
        abortSignal: AbortSignal.timeout(14_000),
        output: Output.object({ schema: z.object({ decisions: z.array(choice.extend({ symbol: z.string() })) }) }),
        system: "You are " + side + ". Evaluate the " + (side === "Bull" ? "upside" : "downside") +
          " case independently for each symbol. Select the most relevant evidence and next check. " +
          "Use support only if daily momentum or price versus weekly midpoint backs your direction. Otherwise be neutral. Return one decision per symbol.",
        prompt });
      return candidates.flatMap(s => {
        const matches = result.output.decisions.filter(d => d.symbol === s.symbol);
        return matches.length === 1 ? [{ id: s.id, ...interpret(s, side, matches[0]) }] : [];
      });
    } catch { return []; }
  }));
  return sides.flat();
}
