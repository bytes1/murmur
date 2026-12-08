"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { formatMicroToHuman } from "@murmur/core";
import { Button } from "@/components/ui/button";
import { explorer, tradingEnv, useTradingClock, useTradingQuery, type PositionSummary } from "./market-data";
import { MarketEmptyState } from "./market-browser";
import { TradingLayout } from "./trading-layout";
import { TransactionStatus, units } from "./trade-panel";
import { WalletControl } from "./wallet-control";
import { useWallet, useWalletFunds } from "./wallet-provider";
import { ActivityHistory } from "@/features/activity/history";
import { CommercePanel } from "@/features/commerce/CommercePanel";

function signedAmount(raw: string) {
  const value = BigInt(raw);
  return value < 0n ? `−${units(-value)}` : units(value);
}

function PositionAnalytics({ address, marketId }: { address: string; marketId: string }) {
  const [open, setOpen] = useState(false);
  const data = useTradingQuery<{ positions: Array<{ side: string; sharesRaw: string; markValueMicro: string | null;
    costBasis: null | { remainingBasisMicro: string; realizedMicro: string; unrealizedMicro: string | null; feeMicro: string };
    exit: null | { expectedMicro: string; minMicro: string } }> }>(open ? `/api/analytics/portfolio/${address}/${marketId}` : null);
  return <details className="rounded border p-2 text-xs md:col-span-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-muted-foreground">Position value and cost basis</summary>
    {open && <div className="mt-2 space-y-1">
      {data.loading && <p>Checking finalized trade and wallet history…</p>}
      {data.error && <p>Position analytics unavailable.</p>}
      {data.data?.positions?.filter((position) => position.sharesRaw !== "0" || position.costBasis).map((position) =>
        <div key={position.side} className="space-y-0.5">
          <p className="font-medium">{position.side} · {units(position.sharesRaw)} shares</p>
          {position.markValueMicro !== null && <p>Snapshot estimate {units(position.markValueMicro)} mUSDC</p>}
          {position.exit && <p>Sell quote {units(position.exit.expectedMicro)} mUSDC · minimum {units(position.exit.minMicro)}</p>}
          {position.costBasis ? <p>Cost basis {units(position.costBasis.remainingBasisMicro)} · realized P&L {signedAmount(position.costBasis.realizedMicro)}
            {position.costBasis.unrealizedMicro !== null ? ` · estimated unrealized P&L ${signedAmount(position.costBasis.unrealizedMicro)}` : ""}
            {` · fees ${units(position.costBasis.feeMicro)} mUSDC`}</p>
            : <p className="text-muted-foreground">Cost basis unavailable for this wallet history.</p>}
        </div>)}
    </div>}
  </details>;
}

export function Portfolio() {
  const { connection, execute, busy } = useWallet();
  const funds = useWalletFunds();
  const address = connection?.account.address;
  const [page, setPage] = useState(0);
  const [treasuryOpen, setTreasuryOpen] = useState(false);
  const clock = useTradingClock(2000);
  const positions = useTradingQuery<{ positions: PositionSummary[]; hasMore: boolean }>(address ? `/api/trading/positions/${address}?page=${page}` : null);
  const activity = useTradingQuery<{ transactions: Array<{ signature: string; actionType: string; status: string; createdAt: string }> }>(address ? `/api/trading/activity/${address}` : null);
  const treasury = useTradingQuery<{ treasury: { wallet: string; solLamports: string; collateralMicro: string } | null }>(treasuryOpen ? "/api/treasury/overview" : null);
  const retryAt = funds.data?.retryAt ?? 0;
  const remaining = clock > 0 && retryAt > clock ? Math.ceil((retryAt - clock) / 60_000) : 0;
  const devnet = connection?.account.chains.includes("solana:devnet");
  return <TradingLayout category="portfolio">
    <div className="mx-auto max-w-5xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div><h1 className="text-xl font-semibold tracking-tight">Portfolio</h1><p className="mt-0.5 text-xs text-muted-foreground">Solana devnet · Wallet balances and market positions</p></div>
        <WalletControl />
      </header>
      <details className="space-y-2 rounded-md border bg-trading-surface p-3.5 text-sm" onToggle={(event) => setTreasuryOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold">Protocol treasury</summary>
        {treasury.data?.treasury ? <p>{units(treasury.data.treasury.collateralMicro)} mUSDC · {formatMicroToHuman(BigInt(treasury.data.treasury.solLamports), 9, { trimTrailingZeros: true })} SOL · <a href={explorer(`address/${treasury.data.treasury.wallet}`)} target="_blank" rel="noreferrer" className="text-primary">Treasury wallet</a></p>
          : <p className="text-muted-foreground">{treasury.loading ? "Checking treasury configuration…" : treasury.error ? "Treasury balances unavailable." : "Protocol treasury is awaiting configuration."}</p>}
        {treasuryOpen && <ActivityHistory agentId="mint" title="Treasury operations" />}
      </details>
      <CommercePanel view="treasury" />
      {address ? <>
        <section className="grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-3">
          <div className="bg-trading-surface p-3.5"><p className="text-xs text-muted-foreground">Available SOL</p>
            <p className="text-lg font-semibold tabular-nums">{funds.data ? formatMicroToHuman(BigInt(funds.data.solLamports), 9, { trimTrailingZeros: true }) : "—"} SOL</p>
            {funds.data?.solLamports === "0" && <a href="https://faucet.solana.com" className="mt-1 flex items-center gap-1 text-xs text-primary" target="_blank" rel="noreferrer">Get devnet SOL <ArrowUpRight className="size-3" /></a>}
          </div>
          <div className="bg-trading-surface p-3.5"><p className="text-xs text-muted-foreground">Test collateral</p>
            <p className="text-lg font-semibold tabular-nums">{funds.data ? units(funds.data.collateralMicro) : "—"} mUSDC</p>
            {funds.error && <p className="mt-1 text-xs text-trading-warn">{funds.error}</p>}
          </div>
          <div className="space-y-2 bg-trading-surface p-3.5"><p className="text-xs text-muted-foreground">PREDICT faucet</p>
            <Button size="sm" disabled={busy || !devnet || tradingEnv.appStage !== "qa" || !funds.data?.qaEligible || remaining > 0} onClick={() => void execute({ kind: "faucet" })}>
              {remaining ? `Retry in ${remaining} min` : "Claim test mUSDC"}
            </Button>
            {!devnet && <p className="text-xs text-trading-warn">Switch the connected wallet to Solana devnet.</p>}
            <p className="text-xs text-muted-foreground">
              {funds.data?.openQaTrading ? "Open devnet testing enabled — any connected devnet wallet can claim test mUSDC." : "Funding requires an allowlisted QA wallet."}
            </p>
          </div>
        </section>
        <TransactionStatus />
        <section className="overflow-hidden rounded-md border bg-trading-surface">
          <div className="border-b px-3.5 py-2.5"><h2 className="text-sm font-semibold">Positions</h2><p className="mt-0.5 text-xs text-muted-foreground">Cost basis and P&L require complete trade history.</p></div>
          {positions.loading && <p className="p-3.5 text-xs text-muted-foreground" role="status">Reading outcome token balances…</p>}
          {positions.error && <div className="p-3.5 text-xs text-trading-warn">{positions.error} <Button variant="ghost" size="xs" onClick={positions.retry}>Retry</Button></div>}
          {positions.data && !positions.data.positions.length && <p className="p-3.5 text-sm text-muted-foreground">No outcome-token positions on this page.</p>}
          {positions.data?.positions.map((position) => {
            const claimable = BigInt(position.claimableMicro) > 0n;
            const active = !claimable && position.onchainStatus === "OPEN" && Date.parse(position.tradingEndAtUtc) > clock;
            const canSell = active && position.stage === tradingEnv.appStage;
            const lastMark = position.lastPrice ?
              (BigInt(position.yesSharesMicro) * BigInt(position.lastPrice.yesPriceBps) + BigInt(position.noSharesMicro) * BigInt(position.lastPrice.noPriceBps)) / 10_000n : null;
            return <article className="grid gap-2 border-b p-3.5 last:border-b-0 md:grid-cols-[minmax(0,1fr)_auto_auto]" key={position.id}>
              <div><Link className="text-sm font-semibold hover:text-primary" href={`/market/${position.id}`}>{position.title}</Link><p className="mt-1 text-xs text-muted-foreground">{claimable ? `${units(position.claimableMicro)} mUSDC claimable` : active ? lastMark === null ? "Estimated value unavailable" : `Estimated value ${units(lastMark)} mUSDC at last snapshot` : "Trading closed"}</p></div>
              <div className="flex gap-3 text-xs tabular-nums"><span className="text-trading-yes">YES {units(position.yesSharesMicro)}</span><span className="text-trading-no">NO {units(position.noSharesMicro)}</span></div>
              <div className="flex flex-wrap gap-2 text-xs">
                {claimable && <Button size="xs" disabled={busy || !devnet} onClick={() => void execute({ kind: "claim", marketId: position.id })}>Redeem</Button>}
                {canSell && BigInt(position.yesSharesMicro) > 0n && <Link className="rounded border px-2 py-1 hover:bg-secondary" href={`/market/${position.id}?sell=YES`}>Sell YES</Link>}
                {canSell && BigInt(position.noSharesMicro) > 0n && <Link className="rounded border px-2 py-1 hover:bg-secondary" href={`/market/${position.id}?sell=NO`}>Sell NO</Link>}
              </div>
              {position.stage === tradingEnv.appStage && address && <PositionAnalytics address={address} marketId={position.id} />}
            </article>;
          })}
          {(page > 0 || positions.data?.hasMore) && <div className="flex justify-between border-t p-2.5">
            <Button size="xs" variant="outline" disabled={!page} onClick={() => setPage((value) => value - 1)}>Previous</Button>
            <Button size="xs" variant="outline" disabled={!positions.data?.hasMore} onClick={() => setPage((value) => value + 1)}>Next</Button>
          </div>}
        </section>
        <section className="space-y-2 rounded-md border bg-trading-surface p-3.5">
          <h2 className="text-sm font-semibold">Recent Murmur transactions</h2>
          {activity.data?.transactions.length ? activity.data.transactions.map((row) => <a key={row.signature} href={explorer(`tx/${row.signature}`)} target="_blank" rel="noreferrer"
            className="flex flex-wrap justify-between gap-2 border-t py-2 text-xs hover:text-primary">
            <span>{row.actionType.replace("HUMAN_", "")}</span><span>{row.status.toLowerCase().replaceAll("_", " ")} <ArrowUpRight className="inline size-3" /></span>
          </a>) : <p className="text-xs text-muted-foreground">{activity.error ?? (activity.loading ? "Loading transactions…" : "No recorded trades or redemptions for this wallet yet.")}</p>}
        </section>
      </> : <MarketEmptyState title="Connect a wallet to view positions"><p className="mb-3">Use a Solana devnet wallet to check balances or fund it with test collateral.</p><WalletControl /></MarketEmptyState>}
    </div>
  </TradingLayout>;
}
