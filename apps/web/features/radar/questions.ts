import type { RadarResponse } from "@murmur/runtime/radar-types";

export type Snapshot = NonNullable<RadarResponse["snapshot"]>;
export type Asset = Snapshot["signals"][number];
export const change = (n: number) => (n > 0 ? "+" : "") + n.toFixed(2) + "%";
export const price = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 6 });

export function compare(a: Asset, b: Asset) {
  const gap = Math.abs(a.change - b.change);
  const lead = gap < .005 ? "Their daily moves are nearly equal." :
    (a.change > b.change ? a.symbol : b.symbol) + " leads by " + gap.toFixed(2) + " percentage points.";
  return a.symbol + " moved " + change(a.change) + " over 24h and " + b.symbol + " moved " + change(b.change) +
    ". " + lead + " Hourly volatility was " + a.volatility.toFixed(2) + "% and " + b.volatility.toFixed(2) + "% respectively.";
}

export function summarize(s: Asset) {
  const drivers = Object.entries(s.points).sort((a, b) => b[1] - a[1]);
  return s.symbol + " scored " + s.score + "/100 for research priority. " +
    (drivers[0][1] > 0 ? "The biggest contribution came from " + drivers[0][0] + " (" + drivers[0][1].toFixed(1) + " points). " : "") +
    "Price moved " + change(s.change) + " in 24h. Volume was " + s.turnover.toFixed(2) + "% of market cap. " +
    (s.rank ? "It ranked #" + s.rank + " in CoinGecko searches." : "It was outside the trending list.");
}

export function leader(signals: Asset[], field: "change" | "volatility") {
  const ranked = [...signals].sort((a, b) => b[field] - a[field]);
  if (!ranked.length) return "No recent observations available.";
  const first = ranked[0];
  const names = ranked.filter(a => a[field] === first[field]).map(a => a.symbol).join(", ");
  return (field === "change" ? "Highest 24h return" : "Highest hourly volatility") + " among " + ranked.length +
    " tracked assets — " + names + " at " + (field === "change" ? change(first.change) : first.volatility.toFixed(2) + "%") +
    ". " + (field === "change" && first.change < 0 ? "All tracked assets declined." :
      field === "volatility" ? "This measures the spread of hourly returns over the past week." : "");
}
