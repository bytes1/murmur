"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgentIdentityBadge } from "@/features/agents";
import { explorer, useTradingClock, useTradingQuery, type MarketDetail as MarketData, type MarketOracleState } from "./market-data";
import { MarketEmptyState } from "./market-browser";
import { categoryLabel, TradingLayout } from "./trading-layout";
import { ProbabilityChart } from "./probability-chart";
import { percent, TradeDock, units, type TradeSelection } from "./trade-panel";
import { OracleLifecyclePanel } from "./oracle-lifecycle-panel";

const formatDate = (iso: string) => new Date(iso).toLocaleString();

export function MarketDetail({ id, initialTrade }: { id: string; initialTrade?: "YES" | "NO" }) {
  const data = useTradingQuery<{ market: MarketData }>(`/api/markets/${encodeURIComponent(id)}`);
  const stats = useTradingQuery<{ totals: null | { volumeMicro: string; distinctWallets: number; trades: number; feeMicro: string };
    coverage: { status: string } }>(data.data?.market ? `/api/analytics/markets/${encodeURIComponent(data.data.market.id)}/statistics` : null);
  const now = useTradingClock();
  const [selection, setSelection] = useState<TradeSelection | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const market = data.data?.market;
  const oracleQuery = useTradingQuery<{ oracle: MarketOracleState }>(market?.marketRecordPda ? `/api/markets/${encodeURIComponent(market.id)}/oracle` : null);
  const oracle = oracleQuery.data?.oracle;
  const outcome = market?.marketRecordPda ? oracle?.settlement === "VERIFIED" ? oracle.finalOutcome : null : market?.live?.resolvedOutcome ?? null;
  const oracleStatus = oracle?.status.toLowerCase().replaceAll("_", " ");
  const closed = !!market && (outcome !== null || market.onchainStatus !== "OPEN" || Date.parse(market.tradingEndAtUtc) <= now);
  const effective = selection ?? (!dismissed && market && !closed && initialTrade ? { id: market.id, title: market.title, side: initialTrade, action: "SELL" as const } : null);
  const lastSnapshot = market?.history.at(-1);
  const source = market?.resolutionRules as { sourceUrl?: string } | null | undefined;
  const sourceUrl = typeof source?.sourceUrl === "string" && source.sourceUrl.startsWith("https://") ? source.sourceUrl : null;
  return <TradingLayout category={market?.category ?? ""}>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_286px] xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-3">
        <Link href={`/markets/${market?.category ?? "trending"}`} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" />{market ? categoryLabel(market.category) : "Markets"}</Link>
        {data.loading && <div className="h-36 animate-pulse rounded-md bg-secondary/45" aria-busy="true" aria-label="Loading market" />}
        {data.error && <MarketEmptyState title="Market unavailable"><p>{data.error}</p><Button variant="outline" size="sm" className="mt-2" onClick={data.retry}>Retry</Button></MarketEmptyState>}
        {market && <>
          <header className="rounded-md border bg-trading-surface p-3.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{categoryLabel(market.category)}</span>
              <span>{market.mechanism === "AMM" ? "PREDICT pm-AMM" : market.mechanism}</span>
              <span
                className={
                  outcome === "YES"
                    ? "rounded border border-trading-yes/40 bg-trading-yes/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-trading-yes"
                    : outcome === "NO"
                      ? "rounded border border-trading-no/40 bg-trading-no/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-trading-no"
                      : closed
                        ? "rounded border border-trading-warn/40 bg-trading-warn/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-trading-warn"
                        : "rounded border border-trading-yes/30 bg-trading-yes/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-trading-yes"
                }
              >
                {outcome
                  ? `Resolved · ${outcome}`
                  : closed
                    ? oracleStatus
                      ? `Closed · ${oracleStatus}`
                      : "Closed · Awaiting resolution"
                    : "Active"}
              </span>
              {market.stage === "qa" && <span className="text-trading-warn">QA</span>}
            </div>
            <h1 className="mt-1.5 text-xl leading-snug font-semibold sm:text-2xl">{market.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{market.description}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(["YES", "NO"] as const).map((side) => {
                const isWinner = outcome === side;
                const isLoser = outcome !== null && outcome !== side;
                return (
                  <Button
                    key={side}
                    variant="outline"
                    disabled={closed}
                    className={
                      isWinner
                        ? side === "YES"
                          ? "border-trading-yes/60 bg-trading-yes/20 font-semibold text-trading-yes disabled:opacity-100"
                          : "border-trading-no/60 bg-trading-no/20 font-semibold text-trading-no disabled:opacity-100"
                        : isLoser
                          ? "border-border bg-secondary/40 text-muted-foreground disabled:opacity-60"
                          : side === "YES"
                            ? "bg-trading-yes/10 text-trading-yes hover:bg-trading-yes/18"
                            : "bg-trading-no/10 text-trading-no hover:bg-trading-no/18"
                    }
                    onClick={() => setSelection({ id: market.id, title: market.title, side })}
                  >
                    {side} {isWinner ? "WON · " : ""}
                    {percent(side === "YES" ? market.live?.yesPriceBps ?? lastSnapshot?.yesPriceBps : market.live?.noPriceBps ?? lastSnapshot?.noPriceBps)}
                  </Button>
                );
              })}
            </div>
            {!market.live && <p className="mt-2 text-xs text-trading-warn">Live devnet state is unavailable{lastSnapshot ? ". Showing the last verified prices." : "."}</p>}
          </header>
          <ProbabilityChart history={market.history} current={market.live?.yesPriceBps} />
          <section className="rounded-md border bg-trading-surface p-3.5">
            <h2 className="mb-2 text-sm font-semibold">Market information</h2>
            <dl className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
              <div><dt className="text-muted-foreground">Creator</dt><dd className="mt-0.5 flex flex-wrap items-center gap-1.5">{market.proposer.solanaPublicKey
                ? <a href={explorer(`address/${market.proposer.solanaPublicKey}`)} className="text-primary hover:underline" target="_blank" rel="noreferrer">{market.proposer.name}</a>
                : market.proposer.name}
                <Link href="/agents" className="text-[11px] text-muted-foreground hover:text-foreground">(Embassy)</Link></dd></div>
              <div><dt className="text-muted-foreground">Identity</dt><dd className="mt-0.5 flex flex-wrap items-center gap-1.5">
                <AgentIdentityBadge
                  kind={market.proposer.kind ?? "execution_agent"}
                  state={market.proposer.concordiumStatus}
                  active={market.proposer.active ?? true}
                  capability={market.proposer.capability}
                  tokenId={market.proposer.concordiumTokenId}
                  lastVerifiedAtUtc={market.proposer.concordiumVerifiedAt}
                  compact
                />
                <span className="text-muted-foreground">{market.proposer.concordiumStatus === "VERIFIED_ACTIVE" && market.proposer.concordiumVerifiedAt ? `Verified ${formatDate(market.proposer.concordiumVerifiedAt)}` : "No active Concordium verification"}</span>
              </dd></div>
              <div><dt className="text-muted-foreground">Created</dt><dd className="mt-0.5">{formatDate(market.createdAt)}</dd></div>
              {market.initialPrice && <div><dt className="text-muted-foreground">Opening prices</dt><dd className="mt-0.5">YES {percent(market.initialPrice.yesPriceBps)} · NO {percent(market.initialPrice.noPriceBps)}</dd></div>}
              <div><dt className="text-muted-foreground">Trading ends</dt><dd className="mt-0.5">{formatDate(market.tradingEndAtUtc)}</dd></div>
              <div><dt className="text-muted-foreground">Observation time</dt><dd className="mt-0.5">{formatDate(market.observationAtUtc)}</dd></div>
              <div><dt className="text-muted-foreground">{market.live ? "Collateral in vault" : "Last recorded liquidity"}</dt><dd className="mt-0.5">{units(market.live?.liquidityMicro ?? market.liquidityMicro)} mUSDC</dd></div>
              <div><dt className="text-muted-foreground">Swap fee</dt><dd className="mt-0.5">2% of the mUSDC leg</dd></div>
              <div><dt className="text-muted-foreground">Market authority</dt><dd className="mt-0.5">{market.authorityMode === "PDA" ? "Murmur program-derived authority" : "Restricted settlement signer"}</dd></div>
              <div><dt className="text-muted-foreground">Oracle record</dt><dd className="mt-0.5">
                {oracleStatus ?? (market.marketRecordPda ? oracleQuery.loading ? "Checking chain" : "On-chain status unavailable" : "No oracle record")}
              </dd></div>
              <div><dt className="text-muted-foreground">Collateral mint</dt><dd className="mt-0.5"><a className="text-primary" href={explorer(`address/${market.collateralMint}`)} target="_blank" rel="noreferrer">Devnet mUSDC</a></dd></div>
              <div><dt className="text-muted-foreground">Indexed volume</dt><dd className="mt-0.5">
                {stats.data?.totals ? `${units(stats.data.totals.volumeMicro)} mUSDC · ${stats.data.totals.trades} trades · ${stats.data.totals.distinctWallets} wallets`
                  : "Verified volume unavailable"}
                {stats.data?.totals && stats.data.coverage.status !== "COMPLETE" && <span className="ml-1 text-muted-foreground">(partial history)</span>}
              </dd></div>
            </dl>
            <a href={explorer(`address/${market.chainAddress}`)} target="_blank" rel="noreferrer" className="mt-3 flex w-fit items-center gap-1 text-xs text-primary">Market on Solana Explorer <ArrowUpRight className="size-3" /></a>
          </section>
          {market.marketRecordPda && (
            <><OracleLifecyclePanel marketId={market.id} fallbackOracle={oracle ?? null} />
              <Link className="text-sm text-primary" href={`/oracle/${market.id}`}>Open Tribunal case</Link></>
          )}
          <details className="rounded-md border bg-trading-surface p-3.5">
            <summary className="cursor-pointer text-sm font-semibold">Resolution rules</summary>
            <div className="mt-2 space-y-2 text-xs text-muted-foreground">
              <p className="break-all">Rules hash <code>{market.rulesHash}</code></p>
              {market.paidResearchRequestId && <Link href={`/services/${market.paidResearchRequestId}`} className="block text-primary hover:underline">
                Sage research · Concordium x402 receipt
              </Link>}
              {market.sourceEvent && <p>{sourceUrl ? <a href={sourceUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">{market.sourceEvent.providerId} source</a> : market.sourceEvent.providerId} · {market.sourceEvent.title}</p>}
              <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2">{market.canonicalRulesText || JSON.stringify(market.resolutionRules, null, 2)}</p>
            </div>
          </details>
          <section className="rounded-md border bg-trading-surface p-3.5">
            <h2 className="mb-2 text-sm font-semibold">Indexed trades</h2>
            {market.trades.length ? market.trades.map((trade) =>
              <a className="flex flex-wrap justify-between gap-2 border-t py-2 text-xs hover:text-primary" key={`${trade.signature}-${trade.instructionIndex}-${trade.innerInstructionIndex ?? -1}`} href={explorer(`tx/${trade.signature}`)} target="_blank" rel="noreferrer">
                <span>{trade.direction.replace("_", " ")} · {trade.agentId ? `${trade.agentId} (Murmur agent)` : trade.actorClass === "KNOWN_QA_WALLET" ? "QA wallet" : "Unclassified wallet"}</span>
                <span>{units(trade.direction.startsWith("BUY") ? trade.amountInMicro : trade.amountOutMicro)} mUSDC · {formatDate(trade.executedAtUtc)}</span>
              </a>) : <p className="text-xs text-muted-foreground">No verified trade history is available yet.</p>}
          </section>
        </>}
      </div>
      <TradeDock
        selection={effective}
        defaultSelection={market && !closed ? { id: market.id, title: market.title, side: "YES", action: "BUY" } : null}
        onClose={() => { setSelection(null); setDismissed(true); }}
      />
    </div>
  </TradingLayout>;
}
