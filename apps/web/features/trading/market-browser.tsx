"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, CircleHelp, Clock, Layers, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgentIdentityBadge } from "@/features/agents";
import { cn } from "@/lib/utils";
import {
  isMarketActive,
  isMarketEndingSoon,
  isMarketResolved,
  isMarketSettling,
  marketWinningOutcome,
  useTradingClock,
  useTradingQuery,
  visibleInCategory,
  type MarketOverview,
} from "./market-data";
import { categoryLabel, MarketCategoryIcon, TradingLayout } from "./trading-layout";
import { percent, TradeDock, units, type TradeSelection } from "./trade-panel";

const sports = {
  Football: /\b(soccer|football|premier league|uefa|serie a|la liga)\b/i,
  Cricket: /\b(cricket|ipl|t20)\b/i,
  Tennis: /\b(tennis|atp|wta|wimbledon)\b/i,
  Basketball: /\b(nba|wnba|basketball)\b/i,
  "American football": /\b(nfl|american football|super bowl)\b/i,
};
const assets = {
  Bitcoin: /\b(bitcoin|btc)\b/i, Ethereum: /\b(ethereum|eth)\b/i, Solana: /\b(solana|sol)\b/i,
};
const pageSize = 14;

function classify(market: MarketOverview, selected: string) {
  const text = `${market.title} ${market.proposal.description}`;
  if (selected === "All") return true;
  if (market.category === "sports") {
    if (selected === "Football" && sports["American football"].test(text)) return false;
    return selected === "Other sports" ? !Object.values(sports).some((pattern) => pattern.test(text))
      : sports[selected as keyof typeof sports]?.test(text) ?? false;
  }
  if (selected === "Other assets") return !Object.values(assets).some((pattern) => pattern.test(text));
  if (selected === "Price thresholds") return /\b(above|below|threshold|price)\b/i.test(text);
  if (selected === "Short duration") return Date.parse(market.tradingEndAtUtc) - Date.parse(market.createdAt) <= 60 * 60 * 1000;
  return assets[selected as keyof typeof assets]?.test(text) ?? false;
}

export function MarketEmptyState({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="flex min-h-52 flex-col items-center justify-center rounded-2xl border border-dashed bg-trading-surface px-5 py-8 text-center">
    <span className="mb-3 rounded-xl bg-secondary p-2.5 text-muted-foreground"><CircleHelp className="size-5" aria-hidden="true" /></span>
    <h2 className="text-sm font-semibold">{title}</h2>
    <div className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">{children}</div>
  </div>;
}

function MarketCard({ market, now, select, featured = false }: {
  market: MarketOverview; now: number; select: (selection: TradeSelection) => void; featured?: boolean;
}) {
  const resolved = isMarketResolved(market);
  const winner = marketWinningOutcome(market);
  const active = isMarketActive(market, now);
  const yes = market.snapshot?.yesPriceBps;
  const no = market.snapshot?.noPriceBps;
  const close = new Date(market.tradingEndAtUtc);
  const closeLabel = close.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const status = resolved ? (winner ? "Resolved · " + winner : "Resolved") : active ? "Open" :
    market.onchainStatus === "OPEN" ? "Awaiting settlement" : market.onchainStatus.toLowerCase().replaceAll("_", " ");

  return <article className={cn("group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-trading-surface transition-colors hover:border-primary/30",
    featured && "border-primary/25 bg-linear-to-br from-primary/14 via-trading-surface to-trading-surface")}>
    <div className={cn("flex h-full flex-col gap-4 p-4 sm:p-5", featured && "sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-8 sm:p-7")}>
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <MarketCategoryIcon category={market.category} />
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-muted-foreground">
            <span>{categoryLabel(market.category)}</span>
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 capitalize",
              active ? "bg-trading-yes/9 text-trading-yes" : resolved ? "bg-secondary text-foreground" : "bg-trading-warn/10 text-trading-warn")}>
              {active && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}{status}
            </span>
          </div>
        </div>
        <h3 className={cn("mt-3 text-[1.05rem] leading-snug font-semibold tracking-tight wrap-break-word", featured && "max-w-2xl text-xl sm:text-[1.75rem]")}>
          <Link href={`/market/${market.id}`} className="transition-colors hover:text-primary focus-visible:text-primary">{market.title}</Link>
        </h3>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1"><Clock className="size-3.5" aria-hidden="true" /><time dateTime={market.tradingEndAtUtc}>{active ? "Closes " : "Closed "}{closeLabel}</time></span>
          <span className="inline-flex items-center gap-1"><Layers className="size-3.5" aria-hidden="true" />{units(market.liquidityMicro)} mUSDC liquidity</span>
        </div>
      </div>
      {featured && yes !== undefined && <div className="hidden self-center rounded-full p-1.5 sm:row-span-2 sm:grid sm:size-27 sm:place-items-center"
        style={{ background: `conic-gradient(var(--trading-yes) ${yes / 100}%, var(--secondary) 0)` }}>
        <div className="grid size-full place-content-center rounded-full bg-trading-surface text-center">
          <span className="text-xl font-semibold tracking-tight text-trading-yes tabular-nums">{percent(yes)}</span>
          <span className="text-[11px] text-muted-foreground">YES chance</span>
        </div>
      </div>}
      <div className="mt-auto space-y-2">
        {yes !== undefined && <div aria-hidden="true" className="flex h-1 w-full overflow-hidden rounded-full bg-secondary">
          <span className="bg-trading-yes" style={{ width: `${yes / 100}%` }} /><span className="flex-1 bg-trading-no/65" />
        </div>}
        <div className="grid grid-cols-2 gap-2">
          {(["YES", "NO"] as const).map((side) => (
            <button key={side} type="button" disabled={!active}
              onClick={() => select({ id: market.id, title: market.title, side })}
              aria-label={resolved && winner ? `${side} ${winner === side ? "won" : "lost"} for ${market.title}` : `Quote ${side} for ${market.title}`}
              className={cn("flex min-h-10 items-center justify-between gap-1 rounded-xl border px-3 py-2 text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                side === "YES" ? "border-trading-yes/20 bg-trading-yes/9 text-trading-yes enabled:hover:bg-trading-yes/20"
                  : "border-trading-no/20 bg-trading-no/9 text-trading-no enabled:hover:bg-trading-no/20",
                resolved && winner !== null && winner !== side && "opacity-55")}>
              <span>{winner === side ? `${side} won` : side}</span>
              <span className="text-sm">{percent(side === "YES" ? yes : no)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
    {!featured && <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t bg-background/40 px-4 py-2.5 text-[11px] text-muted-foreground sm:px-5">
      {market.indexedVolume24hMicro != null && <span>{units(market.indexedVolume24hMicro)} mUSDC vol. · 24h</span>}
      <span className="inline-flex flex-wrap items-center gap-1.5">
        {market.proposal.proposerAgent.name}
        <AgentIdentityBadge kind={market.proposal.proposerAgent.kind ?? "execution_agent"}
          state={market.proposal.proposerAgent.concordiumStatus} active={market.proposal.proposerAgent.active ?? true} compact />
      </span>
    </footer>}
  </article>;
}

export function MarketBrowser({ category }: { category: string }) {
  const result = useTradingQuery<{ markets: MarketOverview[] }>("/api/markets");
  const now = useTradingClock();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"open" | "soon" | "settling" | "resolved">("open");
  const [sport, setSport] = useState("All");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<TradeSelection | null>(null);

  const available = (result.data?.markets ?? []).filter((market) => visibleInCategory(market, category));

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchesSearch = (market: MarketOverview) => {
    if (!terms.length) return true;
    const searchable = `${market.title} ${market.proposal.description} ${market.proposal.proposerAgent.name}`.toLowerCase();
    return terms.every((term) => searchable.includes(term));
  };
  const matchesStatus = (market: MarketOverview, statusTab: typeof filter) => {
    if (statusTab === "open") return isMarketActive(market, now);
    if (statusTab === "soon") return isMarketEndingSoon(market, now);
    if (statusTab === "settling") return isMarketSettling(market, now);
    return isMarketResolved(market);
  };

  // Markets matching category + search + topic (used for status tab counts)
  const topicScoped = available.filter((market) => classify(market, sport) && matchesSearch(market));
  const statusCounts = {
    open: topicScoped.filter((market) => isMarketActive(market, now)).length,
    soon: topicScoped.filter((market) => isMarketEndingSoon(market, now)).length,
    settling: topicScoped.filter((market) => isMarketSettling(market, now)).length,
    resolved: topicScoped.filter((market) => isMarketResolved(market)).length,
  };

  // Markets matching category + search + status tab (used for topic pill counts)
  const statusScoped = available.filter((market) => matchesSearch(market) && matchesStatus(market, filter));

  const results = topicScoped
    .filter((market) => matchesStatus(market, filter))
    .sort((a, b) => {
      if (sort === "volume" || (sort === "recent" && category === "trending")) {
        const lhs = BigInt(a.indexedVolume24hMicro ?? "0");
        const rhs = BigInt(b.indexedVolume24hMicro ?? "0");
        if (lhs !== rhs) return lhs > rhs ? -1 : 1;
      }
      if (sort === "ending") return Date.parse(a.tradingEndAtUtc) - Date.parse(b.tradingEndAtUtc);
      if (sort === "liquidity") {
        const difference = BigInt(b.liquidityMicro) - BigInt(a.liquidityMicro);
        return difference > 0n ? 1 : difference < 0n ? -1 : 0;
      }
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });

  const clampedPage = Math.min(page, Math.max(0, Math.ceil(results.length / pageSize) - 1));
  const featured = category === "trending" && !query && filter === "open" && sort === "recent" && page === 0 ? results[0] : undefined;
  const groups = new Map<string, MarketOverview[]>();
  for (const market of results.slice(clampedPage * pageSize, (clampedPage + 1) * pageSize)) {
    if (market.id === featured?.id) continue;
    const group = market.category === "sports" ? market.proposal.sourceEventId ?? market.id : market.id;
    const items = groups.get(group) ?? [];
    items.push(market);
    groups.set(group, items);
  }
  const filters = category === "sports" ? [...Object.keys(sports), "Other sports"] : category === "crypto"
    ? [...Object.keys(assets), "Other assets", "Price thresholds", "Short duration"] : [];

  const statusTabs: ReadonlyArray<{ id: typeof filter; label: string; count: number }> = [
    { id: "open", label: "Open", count: statusCounts.open },
    { id: "soon", label: "Ending soon", count: statusCounts.soon },
    ...(statusCounts.settling > 0 ? [{ id: "settling" as const, label: "Settling", count: statusCounts.settling }] : []),
    { id: "resolved", label: "Resolved", count: statusCounts.resolved },
  ];

  return <TradingLayout category={category}>
    <div className={cn("grid min-w-0 gap-5", selection && "lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_328px]")}>
      <div className="min-w-0 space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-3xl leading-tight font-semibold tracking-[-0.045em] sm:text-4xl">{category === "trending" ? "Markets" : `${categoryLabel(category)} markets`}</h1>
          <Link href="/portfolio" className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border bg-trading-surface px-3 text-xs font-medium text-muted-foreground hover:text-foreground">Portfolio <ArrowUpRight className="size-3.5" aria-hidden="true" /></Link>
        </header>
        <label className="flex items-center gap-2.5 rounded-xl border bg-trading-surface px-3.5 focus-within:border-primary/50">
          <Search className="size-4 text-muted-foreground" aria-hidden="true" />
          <input aria-label="Search markets" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }}
            placeholder="Search markets, topics, or agents" className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none" />
        </label>
        {filters.length > 0 && <div aria-label="Market topics" className="flex flex-wrap gap-1.5">
          {["All", ...filters].map((topicLabel) => {
            const topicCount = statusScoped.filter((market) => classify(market, topicLabel)).length;
            return (
              <Button
                key={topicLabel}
                size="xs"
                variant={sport === topicLabel ? "default" : "outline"}
                aria-pressed={sport === topicLabel}
                onClick={() => { setSport(topicLabel); setPage(0); }}
                className="gap-1.5"
              >
                <span>{topicLabel}</span>
                {result.data && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0 font-mono text-[10px] tabular-nums",
                      sport === topicLabel
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-secondary text-muted-foreground",
                    )}
                  >
                    {topicCount}
                  </span>
                )}
              </Button>
            );
          })}
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-trading-surface p-2">
          <div className="flex flex-wrap gap-1" aria-label="Market status">
            {statusTabs.map((tab) => (
              <Button
                key={tab.id}
                size="xs"
                variant={filter === tab.id ? "secondary" : "ghost"}
                aria-pressed={filter === tab.id}
                onClick={() => { setFilter(tab.id); setPage(0); }}
                className="min-h-8 gap-1.5 rounded-lg"
              >
                <span>{tab.label}</span>
                {result.data && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0 font-mono text-[10px] tabular-nums",
                      filter === tab.id
                        ? "bg-background text-foreground"
                        : tab.count > 0
                          ? "bg-secondary text-foreground"
                          : "bg-secondary/60 text-muted-foreground",
                    )}
                  >
                    {tab.count}
                  </span>
                )}
              </Button>
            ))}
          </div>
          <select aria-label="Sort markets" value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }} className="h-8 max-w-full rounded-lg border bg-background px-2 text-xs text-muted-foreground">
            <option value="recent">{category === "trending" ? "Trending" : "Recently created"}</option><option value="ending">Closing time</option><option value="liquidity">Liquidity</option>
            <option value="volume">Indexed volume · 24h</option>
          </select>
        </div>
        {featured && <section aria-label="Featured market"><MarketCard market={featured} now={now} select={setSelection} featured /></section>}
        {result.loading && <div aria-busy="true" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Loading markets">{[0, 1, 2].map((row) => <div className="h-52 animate-pulse rounded-2xl border bg-secondary/45" key={row} />)}</div>}
        {result.error && <MarketEmptyState title="Market feed unavailable"><p>{result.error}</p><Button variant="outline" size="sm" className="mt-2" onClick={result.retry}>Retry</Button></MarketEmptyState>}
        {!result.loading && !result.error && !results.length && (
          <MarketEmptyState
            title={
              filter === "open"
                ? "No active markets"
                : available.length
                  ? "No matches"
                  : "No published markets"
            }
          >
            {filter === "open" && statusCounts.resolved > 0 ? (
              <div className="space-y-2">
                <p>All {statusCounts.resolved} published market{statusCounts.resolved === 1 ? "" : "s"} in this view {statusCounts.resolved === 1 ? "has" : "have"} already resolved.</p>
                <Button variant="outline" size="xs" onClick={() => { setFilter("resolved"); setPage(0); }}>
                  View resolved ({statusCounts.resolved})
                </Button>
              </div>
            ) : filter === "open" && statusCounts.settling > 0 ? (
              <div className="space-y-2">
                <p>{statusCounts.settling} closed market{statusCounts.settling === 1 ? " is" : "s are"} currently awaiting settlement.</p>
                <Button variant="outline" size="xs" onClick={() => { setFilter("settling"); setPage(0); }}>
                  View settling ({statusCounts.settling})
                </Button>
              </div>
            ) : available.length ? (
              "Change the search or filters to see other markets."
            ) : (
              "Published markets will appear here when available on Solana devnet."
            )}
          </MarketEmptyState>
        )}
        {groups.size > 0 && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3.5">
          {[...groups].map(([key, markets]) => markets.length > 1 ? (
            <section key={key} className="col-span-full min-w-0 space-y-3 rounded-2xl border p-3 sm:p-4">
              <h2 className="text-sm font-semibold">{markets[0]?.proposal.sourceEvent?.title ?? "Related sports markets"}</h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3.5">
                {markets.map((market) => <MarketCard key={market.id} market={market} now={now} select={setSelection} />)}
              </div>
            </section>
          ) : <MarketCard key={key} market={markets[0]!} now={now} select={setSelection} />)}
        </div>}
        {results.length > pageSize && <div className="flex items-center justify-between text-xs text-muted-foreground" aria-label="Market pages">
          <Button size="sm" variant="outline" disabled={!clampedPage} onClick={() => setPage(clampedPage - 1)}>Previous</Button>
          <span>Page {clampedPage + 1} of {Math.ceil(results.length / pageSize)}</span>
          <Button size="sm" variant="outline" disabled={(clampedPage + 1) * pageSize >= results.length} onClick={() => setPage(clampedPage + 1)}>Next</Button>
        </div>}
      </div>
      {selection && <TradeDock selection={selection} onClose={() => setSelection(null)} />}
    </div>
  </TradingLayout>;
}
