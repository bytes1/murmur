"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Radar, TrendingDown, TrendingUp } from "lucide-react";
import type { RadarResponse } from "@murmur/runtime/radar-types";
import { explorer, useTradingClock, useTradingQuery } from "@/features/trading/market-data";
import { AskSage, Debate } from "./intelligence";
import { price as usd, change as pct } from "./questions";

type Snapshot = NonNullable<RadarResponse["snapshot"]>;
type Asset = Snapshot["signals"][number];
const compact = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact" });
const tint = (n: number) => n >= 0 ? "text-trading-yes" : "text-trading-no";
const time = (value: string) => new Date(value).toLocaleString();
const panel = "rounded-2xl border bg-card p-4 sm:p-5";
const limits = { momentum: 30, turnover: 30, volatility: 25, trending: 15 } as const;
const factors = Object.keys(limits) as (keyof typeof limits)[];
const source = <a href="https://www.coingecko.com/en/api" className="text-xs text-muted-foreground underline underline-offset-4">Data provided by CoinGecko</a>;

function Trace({ prices, large = false }: { prices: number[]; large?: boolean }) {
  const low = Math.min(...prices), high = Math.max(...prices);
  const path = prices.map((v, i) => (i ? "L" : "M") + (i * 600 / (prices.length - 1)).toFixed(2) + " " +
    (high === low ? 75 : 144 - (v - low) * 138 / (high - low)).toFixed(2)).join(" ");
  return <svg viewBox="0 0 600 150" preserveAspectRatio="none" className={(large ? "h-40 w-full " : "h-7 w-16 ") + tint(prices[prices.length - 1] - prices[0])}
    role="img" aria-label={"Seven-day price, " + usd(low) + " to " + usd(high)}>
    {large && <>
      <defs><linearGradient id="radar-fill" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".24"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/>
      </linearGradient></defs>
      <path d="M0 6H600 M0 75H600 M0 144H600" stroke="currentColor" opacity=".2" strokeDasharray="3 5"/>
      <path d={path + " L600 150H0Z"} fill="url(#radar-fill)"/>
    </>}
    <path d={path} fill="none" stroke="currentColor" strokeWidth={large ? 2 : 1.3} vectorEffect="non-scaling-stroke"/>
  </svg>;
}

export function MarketRadar({ id }: { id: string }) {
  const { data } = useTradingQuery<RadarResponse>("/api/radar");
  const now = useTradingClock();
  const market = data?.markets.find(m => m.id === id);
  const asset = data?.snapshot?.signals.find(s => s.symbol === market?.symbol);
  if (!asset || data?.status !== "ok" || now - Date.parse(asset.observed) > 1800000) return null;
  return <section className={panel}>
    <Link className="flex flex-wrap items-center gap-3 text-sm font-medium" href={"/radar?asset=" + asset.id}>
      <Radar className="size-4 text-primary"/> {asset.symbol} Radar · {asset.score}/100
      <span>{usd(asset.price)}</span><span className={tint(asset.change)}>{pct(asset.change)} in 24h</span>
      <ArrowUpRight className="ml-auto size-4"/>
    </Link>{source}
  </section>;
}

function Detail({ asset: s, snapshot, stale }: { asset: Asset; snapshot: Snapshot; stale: boolean }) {
  const reviews = snapshot.reviews.filter(r => r.id === s.id);
  const evidence = {
    momentum: pct(s.change) + " over 24h",
    range: usd((Math.min(...s.prices) + Math.max(...s.prices)) / 2) + " weekly midpoint",
    turnover: s.turnover.toFixed(2) + "% turnover",
    volatility: s.volatility.toFixed(2) + "% hourly volatility",
  };
  return <>
    <section className={panel}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{s.symbol} / USD</h2>
        <span className="text-xs text-muted-foreground">{stale ? "Stale · " : ""}{time(s.observed)}</span>
      </div>
      <div className="my-4 flex flex-wrap items-baseline gap-3"><strong className="text-3xl tracking-tight">{usd(s.price)}</strong>
        <span className={tint(s.change)}>{pct(s.change)} · 24h</span></div>
      <Trace prices={s.prices} large/>
      <div className="flex justify-between text-xs text-muted-foreground"><span>7 days ago</span><span>Hourly samples</span></div>
      <dl className="mt-5 grid grid-cols-2 gap-3 border-t pt-4 text-sm sm:grid-cols-4">
        {Object.entries({ "24h volume": compact(s.volume), "Market cap": compact(s.marketCap),
          "7d low": usd(Math.min(...s.prices)), "7d high": usd(Math.max(...s.prices)) }).map(([label, value]) =>
          <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold">{value}</dd></div>)}
      </dl>
    </section>
    <section className="grid gap-3 sm:grid-cols-2">
      {(["Bull", "Bear"] as const).map((side, i) => {
        const r = reviews.find(v => v.side === side);
        const Icon = i ? TrendingDown : TrendingUp;
        return <div key={side} className={panel}>
          <h3 className={"flex items-center gap-2 font-semibold " + tint(i ? -1 : 1)}><Icon className="size-5"/>{side}
            <span className="ml-auto text-xs text-muted-foreground">{r?.stance}</span></h3>
          <div className="mt-3 text-sm leading-relaxed">{r ? <>
            <p>{r.reason} {r.stance === "Neutral" ? "This alone doesn’t support the " + (i ? "downside" : "upside") + " case." : ""}</p>
            <p className="mt-2 text-muted-foreground">{r.check}</p>
            <p className="mt-3 text-xs font-medium">Evidence · {evidence[r.evidence]}</p>
          </> : s.score < 60 ? "Monitoring only. AI review starts at 60 points." :
            snapshot.signals.indexOf(s) >= 3 ? "Outside this scan’s top three." : "AI review unavailable."}</div>
        </div>;
      })}
    </section>
    <Debate asset={s} snapshot={snapshot} stale={stale}/>
    <details className={panel}>
      <summary className="cursor-pointer text-sm font-semibold">Score breakdown and source evidence · {s.score}/100</summary>
      <div className="mt-4 space-y-3 text-sm">
        {factors.map(name => <div key={name} className="grid grid-cols-[6rem_1fr_5rem] items-center gap-2">
          <span className="capitalize">{name}</span><progress aria-label={name} className="w-full accent-primary" value={s.points[name]} max={limits[name]}/>
          <span className="text-right">{s.points[name].toFixed(1)} / {limits[name]}</span>
        </div>)}
        <p>Volume / market cap {s.turnover.toFixed(2)}% · Hourly volatility {s.volatility.toFixed(2)}% · Trending {s.rank ? "#" + s.rank : "unranked"}</p>
        <p className="text-muted-foreground">Full points at an absolute daily move of 8%, turnover of 20% and hourly volatility of 2%. Trending starts at 15 points and drops one per rank. The total measures research priority.</p>
        <a href={"https://www.coingecko.com/en/coins/" + s.id} className="text-primary underline">View {s.symbol} on CoinGecko</a>
        <p className="break-all font-mono text-xs">/coins/markets · SHA-256<br/>{snapshot.marketHash}</p>
        <p className="break-all font-mono text-xs">/search/trending · SHA-256<br/>{snapshot.trendingHash}</p>
      </div>
    </details>
  </>;
}

export function RadarDashboard({ initial }: { initial?: string }) {
  const query = useTradingQuery<RadarResponse>("/api/radar");
  const [chosen, choose] = useState(initial);
  const [filter, setFilter] = useState("All");
  const now = useTradingClock();
  const data = query.data, snapshot = data?.snapshot;
  const rows = snapshot?.signals.filter(s => filter === "All" || (filter === "Trending" ? s.rank > 0 :
    filter === "Solana" ? !["BTC","ETH"].includes(s.symbol) : s.score >= 60)) ?? [];
  const s = rows.find(r => r.id === chosen) ?? rows[0];
  const stale = !!query.error || data?.status === "unavailable" || (!!s && now - Date.parse(s.observed) > 1800000);
  const markets = data?.markets.filter(m => m.symbol === s?.symbol && Date.parse(m.closes) > now) ?? [];
  return <div className="mx-auto max-w-7xl space-y-5 px-4 py-7 tabular-nums sm:px-6">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight"><Radar className="size-8 text-primary"/>Market Radar</h1>
        <p className="mt-2 text-sm text-muted-foreground">Crypto signals ranked for research every 15 minutes.</p></div>
      <div className="space-y-1 text-sm sm:text-right">{source}
        {snapshot && <p>{snapshot.signals.length} tracked · {snapshot.rejected} excluded · {time(snapshot.scannedAt)}</p>}</div>
    </header>
    {!snapshot ? <div className={panel} role="status">{query.error ? "Radar service unavailable." : query.loading ? "Loading observations…" :
      data?.status === "disabled" ? "Radar is disabled on this runtime." : data?.status === "unavailable" ? "The latest scan failed." :
      "Waiting for the first authorized scan."} <button className="ml-2 text-primary underline" onClick={query.retry}>Refresh</button></div> :
      <>
        {stale && <p role="alert" className="rounded-xl border border-trading-warn p-3 text-sm">Showing saved observations. A fresh scan is unavailable.</p>}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
          <div className="min-w-0 space-y-4">
          {s && <AskSage key={s.id + snapshot.scannedAt} asset={s} snapshot={snapshot} stale={stale}/>}
          <section className="min-w-0 overflow-hidden rounded-2xl border bg-card">
            <div className="flex flex-wrap gap-1 border-b p-3">
              {["All","Trending","Solana","Score ≥ 60"].map(f => <button key={f} aria-pressed={f === filter}
                onClick={() => setFilter(f)} className="rounded-lg px-3 py-2 text-xs font-medium hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground">{f}</button>)}
            </div>
            <div className="grid grid-cols-[1fr_1.5fr_1fr_3rem] px-4 py-3 text-right text-xs text-muted-foreground">
              <span className="text-left">Asset</span><span>USD</span><span>24h</span><span>Score</span>
            </div>
            {rows.map(r => <button key={r.id} aria-pressed={r === s} onClick={() => choose(r.id)}
              className="grid w-full grid-cols-[1fr_1.5fr_1fr_3rem] items-center border-t px-4 py-3 text-right text-xs hover:bg-muted aria-pressed:bg-primary/10 sm:text-sm">
              <span className="space-y-1 text-left font-bold">{r.symbol}
                {snapshot.debates?.some(d => d.id === r.id) && <span className="block text-[10px] font-medium text-primary">Debate</span>}
                <Trace prices={r.prices}/></span>
              <span>{usd(r.price)}</span><span className={tint(r.change)}>{pct(r.change)}</span>
              <strong className="text-primary">{r.score}</strong>
            </button>)}
            {!s && <p className="p-5 text-sm">No tracked assets match this filter.</p>}
          </section>
          </div>
          {s && <div className="min-w-0 space-y-4">
            <Detail asset={s} snapshot={snapshot} stale={stale}/>
            <section className={panel}><h2 className="font-semibold">Solana devnet markets</h2>
              {data?.snapshot && data.creation && ["BTC", "ETH", "SOL"].includes(s.symbol) &&
                <p className="my-2 rounded-lg bg-muted/50 p-3 text-sm">
                  {stale ? "Waiting for fresh data before ranking new markets." :
                    data.prioritySymbols.some(symbol => symbol === s.symbol)
                      ? "Priority candidate for the next crypto cycle. Capacity, research and approval checks still apply."
                      : "Standard discovery order. Radar gives priority to verified scores of 60 or higher."}
                </p>}
              {!markets.length && <p className="mt-2 text-sm text-muted-foreground">Research only. No open market for {s.symbol}.</p>}
              {markets.map(m => <div key={m.id} className="mt-3 space-y-2 border-t pt-3 text-sm">
                <Link href={"/market/" + encodeURIComponent(m.id)} className="font-medium text-primary">{m.title} ↗</Link>
                {m.radar && <details className="rounded-lg border bg-muted/40 p-3 text-xs">
                  <summary className="cursor-pointer font-medium">Selected by Radar · {m.radar.score}/100 · {time(m.radar.scannedAt)}</summary>
                  <p className="mt-2">CoinGecko informed the asset choice. The market’s original rules determine settlement.</p>
                  <p className="mt-2 break-all font-mono">Market SHA-256 · {m.radar.marketHash}</p>
                  <p className="break-all font-mono">Trending SHA-256 · {m.radar.trendingHash}</p>
                </details>}
                <p>{Number(m.liquidity) / 1e6} mUSDC · Closes {time(m.closes)}</p>
                {m.captured && m.yes !== null && m.no !== null && <p>YES {m.yes / 100}% · NO {m.no / 100}% · {time(m.captured)}</p>}
                <a href={explorer("address/" + m.address)} className="underline">View on Solana Explorer</a>
              </div>)}
            </section>
          </div>}
        </div>
      </>}
  </div>;
}
