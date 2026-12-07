"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, CheckCircle2, CircleHelp, Clock, Search } from "lucide-react";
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
import { categoryLabel, TradingLayout } from "./trading-layout";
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
  return <div className="flex min-h-44 flex-col items-center justify-center rounded-lg border bg-trading-surface px-5 py-8 text-center">
    <CircleHelp className="mb-2 size-5 text-muted-foreground" />
    <h2 className="text-sm font-semibold">{title}</h2>
    <div className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">{children}</div>
  </div>;
}

function MarketRow({ market, now, select }: { market: MarketOverview; now: number; select: (selection: TradeSelection) => void }) {
  const resolved = isMarketResolved(market);
  const winningOutcome = marketWinningOutcome(market);
  const active = isMarketActive(market, now);
  const closed = !active;
  const settlingLabel =
    market.onchainStatus && market.onchainStatus !== "OPEN"
      ? market.onchainStatus.toLowerCase().replaceAll("_", " ")
      : "awaiting settlement";

  return <article className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b px-2.5 py-3 last:border-b-0 sm:gap-3 sm:px-3.5">
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase",
            resolved
              ? winningOutcome === "NO"
                ? "border-trading-no/40 bg-trading-no/12 text-trading-no"
                : "border-trading-yes/40 bg-trading-yes/12 text-trading-yes"
              : active
                ? "border-trading-yes/30 bg-trading-yes/10 text-trading-yes"
                : "border-trading-warn/40 bg-trading-warn/12 text-trading-warn",
          )}
        >
          {resolved ? (
            <>
              <CheckCircle2 className="size-2.5" />
              {winningOutcome ? `Resolved · ${winningOutcome}` : "Resolved"}
            </>
          ) : active ? (
            "Active"
          ) : (
            <>
              <Clock className="size-2.5" />
              {settlingLabel}
            </>
          )}
        </span>
        <Link href={`/market/${market.id}`} className="min-w-0 text-xs leading-snug font-semibold hover:text-primary sm:text-sm">
          {market.title}
        </Link>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
        <span>{categoryLabel(market.category)}</span>
        <span>{market.proposal.selectedMechanism}</span>
        <span className="inline-flex items-center gap-1">
          <span>{market.proposal.proposerAgent.name}</span>
          <AgentIdentityBadge
            kind={market.proposal.proposerAgent.kind ?? "execution_agent"}
            state={market.proposal.proposerAgent.concordiumStatus}
            active={market.proposal.proposerAgent.active ?? true}
            compact
          />
        </span>
        <span className="hidden sm:inline">{new Date(market.tradingEndAtUtc).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        <span className="hidden md:inline">{units(market.liquidityMicro)} mUSDC listed liquidity</span>
      </div>
    </div>
    <div className="flex gap-1">
      {(["YES", "NO"] as const).map((side) => {
        const isWinner = resolved && winningOutcome === side;
        const isLoser = resolved && winningOutcome !== null && winningOutcome !== side;
        return (
          <button
            key={side}
            type="button"
            disabled={closed}
            onClick={() => select({ id: market.id, title: market.title, side })}
            aria-label={resolved ? `${side} ${isWinner ? "won" : "lost"} for ${market.title}` : `Quote ${side} for ${market.title}`}
            className={cn(
              "grid min-w-12 gap-0.5 rounded border px-1.5 py-1.5 text-[11px] font-semibold tabular-nums sm:min-w-[74px]",
              isWinner
                ? side === "YES"
                  ? "border-trading-yes/60 bg-trading-yes/20 text-trading-yes"
                  : "border-trading-no/60 bg-trading-no/20 text-trading-no"
                : isLoser
                  ? "border-border bg-secondary/40 text-muted-foreground opacity-60"
                  : side === "YES"
                    ? "border-trading-yes/25 bg-trading-yes/10 text-trading-yes hover:bg-trading-yes/18 disabled:opacity-65"
                    : "border-trading-no/25 bg-trading-no/10 text-trading-no hover:bg-trading-no/18 disabled:opacity-65",
            )}
          >
            <span>{isWinner ? `${side} WON` : side}</span>
            <span>{percent(side === "YES" ? market.snapshot?.yesPriceBps : market.snapshot?.noPriceBps)}</span>
          </button>
        );
      })}
    </div>
  </article>;
}

export function MarketBrowser({ category }: { category: string }) {
  const result = useTradingQuery<{ markets: MarketOverview[] }>("/api/markets");
  const now = useTradingClock();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "soon" | "settling" | "resolved">("all");
  const [sport, setSport] = useState("All");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<TradeSelection | null>(null);

  const available = (result.data?.markets ?? []).filter((market) => visibleInCategory(market, category));
  const activeAvailable = available.filter((market) => isMarketActive(market, now));
  const featured =
    category === "trending" && !query && filter === "all" && sort === "recent" && page === 0
      ? activeAvailable.slice(0, 2)
      : [];

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchesSearch = (market: MarketOverview) => {
    if (!terms.length) return true;
    const searchable = `${market.title} ${market.proposal.description} ${market.proposal.proposerAgent.name}`.toLowerCase();
    return terms.every((term) => searchable.includes(term));
  };
  const matchesStatus = (market: MarketOverview, statusTab: typeof filter) => {
    if (statusTab === "all" || statusTab === "active") return isMarketActive(market, now);
    if (statusTab === "soon") return isMarketEndingSoon(market, now);
    if (statusTab === "settling") return isMarketSettling(market, now);
    return isMarketResolved(market);
  };

  // Markets matching category + search + topic (used for status tab counts)
  const topicScoped = available.filter((market) => classify(market, sport) && matchesSearch(market));
  const statusCounts = {
    all: topicScoped.filter((market) => isMarketActive(market, now)).length,
    active: topicScoped.filter((market) => isMarketActive(market, now)).length,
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
  const groups = new Map<string, MarketOverview[]>();
  for (const market of results.slice(clampedPage * pageSize, (clampedPage + 1) * pageSize)) {
    const group = market.proposal.sourceEventId ?? market.category;
    const items = groups.get(group) ?? [];
    items.push(market);
    groups.set(group, items);
  }
  const filters = category === "sports" ? [...Object.keys(sports), "Other sports"] : category === "crypto"
    ? [...Object.keys(assets), "Other assets", "Price thresholds", "Short duration"] : [];

  const statusTabs: ReadonlyArray<{ id: typeof filter; label: string; count: number }> = [
    { id: "all", label: "All markets", count: statusCounts.all },
    { id: "active", label: "Active", count: statusCounts.active },
    { id: "soon", label: "Ending soon", count: statusCounts.soon },
    ...(statusCounts.settling > 0 ? [{ id: "settling" as const, label: "Settling", count: statusCounts.settling }] : []),
    { id: "resolved", label: "Resolved", count: statusCounts.resolved },
  ];

  return <TradingLayout category={category}>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_286px] xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
          <div><h1 className="text-xl font-semibold tracking-tight">{categoryLabel(category)} markets</h1>
            <p className="mt-0.5 text-xs text-muted-foreground">{category === "trending" ? "Recently published devnet markets" : "Binary prediction markets on Solana devnet"}</p></div>
          <Link href="/portfolio" className="flex items-center gap-1 rounded border px-2 py-1.5 text-xs text-muted-foreground hover:text-foreground">Portfolio <ArrowRight className="size-3" /></Link>
        </div>
        <label className="flex items-center gap-2 rounded-md border bg-trading-surface px-3">
          <Search className="size-4 text-muted-foreground" />
          <input aria-label="Search markets" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }}
            placeholder="Search questions, topics, creators…" className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none" />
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
        {featured.length > 0 && <section className="space-y-2">
          <h2 className="text-xs font-semibold text-muted-foreground">Recently listed</h2>
          <div className="grid gap-2 xl:grid-cols-2">
            {featured.map((market) => <div key={market.id} className="rounded-md border bg-card"><MarketRow market={market} now={now} select={setSelection} /></div>)}
          </div>
        </section>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-y py-2">
          <div className="flex flex-wrap gap-1" aria-label="Market status">
            {statusTabs.map((tab) => (
              <Button
                key={tab.id}
                size="xs"
                variant={filter === tab.id ? "secondary" : "ghost"}
                aria-pressed={filter === tab.id}
                onClick={() => { setFilter(tab.id); setPage(0); }}
                className="gap-1.5"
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
          <select aria-label="Sort markets" value={sort} onChange={(event) => { setSort(event.target.value); setPage(0); }} className="h-7 max-w-full rounded border bg-background px-2 text-xs text-muted-foreground">
            <option value="recent">Recently created</option><option value="ending">Expiration</option><option value="liquidity">Liquidity</option>
            <option value="volume">Indexed volume · 24h</option>
          </select>
        </div>
        {result.loading && <div aria-busy="true" className="space-y-2" aria-label="Loading markets">{[0, 1, 2].map((row) => <div className="h-11 animate-pulse rounded-md bg-secondary/45" key={row} />)}</div>}
        {result.error && <MarketEmptyState title="Market feed unavailable"><p>{result.error}</p><Button variant="outline" size="sm" className="mt-2" onClick={result.retry}>Retry</Button></MarketEmptyState>}
        {!result.loading && !result.error && !results.length && (
          <MarketEmptyState
            title={
              filter === "all" || filter === "active"
                ? "No active markets"
                : available.length
                  ? "No matches"
                  : "No published markets"
            }
          >
            {(filter === "all" || filter === "active") && statusCounts.resolved > 0 ? (
              <div className="space-y-2">
                <p>All {statusCounts.resolved} published market{statusCounts.resolved === 1 ? "" : "s"} in this view {statusCounts.resolved === 1 ? "has" : "have"} already resolved.</p>
                <Button variant="outline" size="xs" onClick={() => { setFilter("resolved"); setPage(0); }}>
                  View resolved ({statusCounts.resolved})
                </Button>
              </div>
            ) : (filter === "all" || filter === "active") && statusCounts.settling > 0 ? (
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
        {[...groups].map(([key, markets]) => <section key={key} className="overflow-hidden rounded-md border bg-trading-surface">
          <h2 className="border-b bg-secondary/38 px-3 py-2 text-xs font-semibold">{markets[0]?.proposal.sourceEvent?.title ?? categoryLabel(markets[0]!.category)}</h2>
          {markets.map((market) => <MarketRow key={market.id} market={market} now={now} select={setSelection} />)}
        </section>)}
        {results.length > pageSize && <div className="flex items-center justify-between text-xs text-muted-foreground" aria-label="Market pages">
          <Button size="sm" variant="outline" disabled={!clampedPage} onClick={() => setPage(clampedPage - 1)}>Previous</Button>
          <span>Page {clampedPage + 1} of {Math.ceil(results.length / pageSize)}</span>
          <Button size="sm" variant="outline" disabled={(clampedPage + 1) * pageSize >= results.length} onClick={() => setPage(clampedPage + 1)}>Next</Button>
        </div>}
      </div>
      <TradeDock selection={selection} onClose={() => setSelection(null)} />
    </div>
  </TradingLayout>;
}
