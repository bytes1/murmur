"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUpRight, SlidersHorizontal, X } from "lucide-react";
import { formatMicroToHuman, parseHumanAmountToMicro } from "@murmur/core";
import type { OutcomeSide, TradeAction } from "@murmur/market-engine";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { explorer, tradingEnv, tradingRequest, useTradingQuery, type MarketDetail, type PositionSummary, type Quote } from "./market-data";
import { useWallet, useWalletFunds } from "./wallet-provider";
import { WalletControl } from "./wallet-control";

export const units = (raw: string | bigint) => formatMicroToHuman(BigInt(raw), 6, { trimTrailingZeros: true });
export const percent = (bps?: number | null) => bps === undefined || bps === null ? "—" : `${(bps / 100).toFixed(2)}%`;

function subscribeDesktop(change: () => void) {
  const media = matchMedia("(min-width: 1024px)");
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}
function getDesktop() { return matchMedia("(min-width: 1024px)").matches; }

export type TradeSelection = { id: string; title: string; side: OutcomeSide; action?: TradeAction };

export function TransactionStatus() {
  const { transaction, busy, recheck } = useWallet();
  if (!transaction) return null;
  return <div className={cn("rounded-md border p-2.5 text-xs leading-relaxed", transaction.status === "failed" && "border-destructive/50 text-destructive")} role="status">
    {transaction.message}
    {transaction.signature && <a href={explorer(`tx/${transaction.signature}`)} target="_blank" rel="noreferrer" className="mt-1 flex w-fit items-center gap-1 text-primary hover:underline">Solana Explorer <ArrowUpRight className="size-3" /></a>}
    {transaction.status === "unknown" && <Button size="xs" variant="outline" className="mt-2" disabled={busy} onClick={() => void recheck()}>Check confirmation</Button>}
  </div>;
}

function TradeTicket({ selection, close, showClose = true }: { selection: TradeSelection; close: () => void; showClose?: boolean }) {
  const [side, setSide] = useState<OutcomeSide>(selection.side);
  const [action, setAction] = useState<TradeAction>(selection.action ?? "BUY");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState("100");
  const [quoteResult, setQuoteResult] = useState<{ key: string; quote?: Quote; error?: string } | null>(null);
  const [clock, setClock] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const { connection, execute, busy } = useWallet();
  const funds = useWalletFunds();
  const marketUrl = `/api/markets/${encodeURIComponent(selection.id)}`;
  const market = useTradingQuery<{ market: MarketDetail }>(marketUrl);
  const config = useTradingQuery<{ runtimeStage: string }>("/api/config");
  const position = useTradingQuery<{ positions: PositionSummary[] }>(connection
    ? `/api/trading/positions/${connection.account.address}?marketId=${encodeURIComponent(selection.id)}` : null);
  const held = position.data?.positions.find(({ id }) => id === selection.id);
  const yesSharesMicro = position.data ? held?.yesSharesMicro ?? "0" : null;
  const noSharesMicro = position.data ? held?.noSharesMicro ?? "0" : null;
  const live = market.data?.market.live;
  const end = market.data?.market.tradingEndAtUtc;
  const closed = Boolean(live?.resolvedOutcome || (market.data && market.data.market.onchainStatus !== "OPEN") || (end && clock >= Date.parse(end)));
  const availableRaw = action === "BUY" ? funds.data?.collateralMicro
    : position.data ? (side === "YES" ? held?.yesSharesMicro : held?.noSharesMicro) ?? "0" : undefined;
  const available = availableRaw === undefined ? null : BigInt(availableRaw);
  let raw = 0n;
  try { if (amount.length <= 28) raw = parseHumanAmountToMicro(amount); } catch {}
  const slippageValid = /^\d{1,3}$/.test(slippage) && Number(slippage) <= 500;
  const quoteKey = !closed && raw > 0n && raw <= 0xffff_ffff_ffff_ffffn && slippageValid
    ? `${marketUrl}/quote?action=${action}&side=${side}&amountInMicro=${raw}&maxSlippageBps=${slippage}` : "";
  const revision = `${quoteKey}|${attempt}|${live?.slot ?? ""}`;
  const quote = quoteResult?.key === revision ? quoteResult.quote : undefined;
  const quoteError = quoteResult?.key === revision ? quoteResult.error : undefined;
  const quoteFresh = Boolean(quote && quote.quotedAtUnix * 1000 + 30_000 > clock);
  const stageReady = tradingEnv.appStage === "qa" && config.data?.runtimeStage === tradingEnv.appStage;
  const walletReady = Boolean(connection?.account.chains.includes("solana:devnet"));
  const enabled = stageReady && walletReady && !!live && quoteFresh && !closed && !!quote && BigInt(quote.minOutMicro) > 0n &&
    available !== null && available >= raw && funds.data?.qaEligible && funds.data.solLamports !== "0" && !busy;

  useEffect(() => {
    const interval = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  useEffect(() => {
    if (!quoteKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void tradingRequest<{ quote: Quote }>(quoteKey, undefined, controller.signal).then(
        ({ quote }) => { if (!controller.signal.aborted) setQuoteResult({ key: revision, quote }); },
        () => { if (!controller.signal.aborted) setQuoteResult({ key: revision, error: "Quote unavailable. Check the market or retry." }); },
      );
    }, 325);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [quoteKey, revision]);

  const outputUnit = action === "BUY" ? "shares" : "mUSDC";
  const inputUnit = action === "BUY" ? "mUSDC" : `${side} shares`;
  const average = quote && BigInt(quote.expectedOutMicro) > 0n
    ? units(action === "BUY" ? raw * 1_000_000n / BigInt(quote.expectedOutMicro) : BigInt(quote.expectedOutMicro) * 1_000_000n / raw) : null;

  return <section className="min-w-0 rounded-2xl border bg-trading-surface shadow-sm">
    <div className="flex items-start justify-between gap-3 border-b px-4 py-4">
      <div className="min-w-0">
        <h2 className="text-base font-semibold tracking-tight">Trade</h2>
        <Link href={`/market/${selection.id}`} className="mt-0.5 line-clamp-2 text-xs text-muted-foreground hover:text-foreground">{selection.title}</Link>
      </div>
      {showClose && <Button variant="ghost" size="icon-xs" aria-label="Close trade panel" onClick={close}><X /></Button>}
    </div>
    <form className="space-y-3.5 p-4" onSubmit={(event) => {
      event.preventDefault();
      if (!enabled || !quote || Date.now() >= quote.quotedAtUnix * 1000 + 30_000) return;
      void execute({ kind: "swap", marketId: selection.id, side, action, amountInMicro: raw.toString(),
        minOutMicro: quote.minOutMicro, maxSlippageBps: Number(slippage), quotedAtUnix: quote.quotedAtUnix });
    }}>
      <div className="grid grid-cols-2 gap-1 rounded-xl border bg-background p-1" aria-label="Trade direction">
        {(["BUY", "SELL"] as const).map((value) => <button key={value} type="button" aria-pressed={action === value}
          onClick={() => setAction(value)} className={cn("min-h-8 rounded-lg py-1.5 text-sm font-medium", action === value ? "bg-secondary text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{value === "BUY" ? "Buy" : "Sell"}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["YES", "NO"] as const).map((value) => <button key={value} type="button" aria-pressed={side === value}
          onClick={() => setSide(value)} className={cn("flex min-h-11 items-center justify-between gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold",
            value === "YES" ? "bg-trading-yes/10 text-trading-yes" : "bg-trading-no/10 text-trading-no",
            side === value && (value === "YES" ? "border-trading-yes/65" : "border-trading-no/65"))}>
          {value} <span className="ml-1 tabular-nums">{percent(value === "YES" ? live?.yesPriceBps : live?.noPriceBps)}</span>
        </button>)}
      </div>
      {connection && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/50 px-2.5 py-1.5 text-[11px]">
        <span className="text-muted-foreground">Your shares</span>
        {position.error ? (
          <span className="flex items-center gap-1.5 text-trading-warn">
            Unavailable <Button type="button" variant="ghost" size="xs" onClick={position.retry}>Retry</Button>
          </span>
        ) : position.loading && !position.data ? (
          <span className="text-muted-foreground">Loading…</span>
        ) : (
          <span className="flex items-center gap-2.5 font-medium tabular-nums">
            <span className="text-trading-yes">YES {units(yesSharesMicro ?? "0")}</span>
            <span className="text-trading-no">NO {units(noSharesMicro ?? "0")}</span>
          </span>
        )}
      </div>}
      <label className="block text-xs font-medium">
        Amount <span className="text-muted-foreground">({inputUnit})</span>
        <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" maxLength={28}
          className="mt-1.5 w-full rounded-xl border bg-background px-3 py-2.5 text-xl font-medium tabular-nums focus-visible:outline-ring" placeholder="0.00" />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-muted-foreground">Available {available === null ? "—" : units(available)} {inputUnit}</span>
        <div className="flex gap-1">
          {[25, 50, 100].map((pct) => <Button size="xs" type="button" variant="outline" key={pct} disabled={available === null}
            onClick={() => { if (available !== null) setAmount(units(available * BigInt(pct) / 100n)); }}>{pct === 100 ? "Max" : `${pct}%`}</Button>)}
        </div>
      </div>
      <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><SlidersHorizontal className="size-3.5" aria-hidden="true" />Slippage (bps)</span>
        <input type="number" min="0" max="500" step="1" value={slippage} onChange={(event) => setSlippage(event.target.value)}
          className="w-20 rounded-md border bg-background p-1.5 text-right tabular-nums text-foreground" />
      </label>
      {quote && <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1.5 border-t pt-2 text-xs">
        <dt className="text-muted-foreground">Estimated output</dt><dd>{units(quote.expectedOutMicro)} {outputUnit}</dd>
        <dt className="text-muted-foreground">Minimum output</dt><dd className="font-medium">{units(quote.minOutMicro)} {outputUnit}</dd>
        <dt className="text-muted-foreground">Average price</dt><dd>{average ?? "—"} mUSDC</dd>
        <dt className="text-muted-foreground">Price impact</dt><dd>{percent(Math.abs(quote.priceImpactBps))}</dd>
        <dt className="text-muted-foreground">Trading fee</dt><dd>{units(quote.feeMicro)} mUSDC</dd>
      </dl>}
      <div aria-live="polite" className="space-y-1 text-xs text-muted-foreground">
        {closed ? <p>Trading is closed.</p> : null}
        {quoteKey && !quote && !quoteError && <p>Calculating devnet quote…</p>}
        {quoteError && <p>{quoteError}</p>}
        {quote && !quoteFresh && <p>Quote expired.</p>}
        {quoteKey && (quoteError || (quote && !quoteFresh)) && <Button type="button" size="xs" variant="outline" onClick={() => setAttempt((value) => value + 1)}>Refresh quote</Button>}
        {!slippageValid && <p>Use a whole number between 0 and 500 basis points.</p>}
        {amount && raw === 0n && <p>Enter a positive amount with up to six decimal places.</p>}
        {available !== null && raw > available && <p>Insufficient {inputUnit}.</p>}
        {connection && (!walletReady || !stageReady || funds.data?.solLamports === "0") && <p className="text-trading-warn">
          {!walletReady ? "Switch your wallet to Solana devnet." : !stageReady ? "QA trading is unavailable while the runtime is offline or the stages disagree." : "Add devnet SOL to pay transaction fees."}
        </p>}
        {connection && stageReady && funds.data && !funds.data.qaEligible && <p className="text-trading-warn">This wallet has no QA trading access.</p>}
      </div>
      {!connection ? <WalletControl className="h-11 w-full rounded-xl" /> : <Button type="submit" className="h-11 w-full rounded-xl" disabled={!enabled}>{busy ? "Wallet action in progress" : `Review ${action.toLowerCase()} ${side}`}</Button>}
      <TransactionStatus />
    </form>
  </section>;
}

export function TradeDock({
  selection,
  defaultSelection = null,
  onClose,
}: {
  selection: TradeSelection | null;
  defaultSelection?: TradeSelection | null;
  onClose: () => void;
}) {
  const desktop = useSyncExternalStore(subscribeDesktop, getDesktop, () => true);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (selection && element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, [selection, desktop]);
  if (desktop) {
    const active = selection ?? defaultSelection;
    return <aside className="hidden min-w-0 lg:sticky lg:top-[4.25rem] lg:block lg:self-start" aria-label="Trade ticket">
      {active ? <TradeTicket key={`${active.id}-${active.side}-${active.action ?? "BUY"}`} selection={active} close={onClose} showClose={Boolean(selection && !defaultSelection)} />
        : <div className="rounded-md border bg-trading-surface p-3.5"><h2 className="text-sm font-semibold">Trade</h2><p className="mt-1 text-xs text-muted-foreground">Select a YES or NO outcome to get a quote.</p></div>}
    </aside>;
  }
  return selection && <dialog ref={dialog} aria-label="Trade ticket" onCancel={onClose}
    className="fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none max-h-[86dvh] overflow-auto bg-transparent p-2 text-foreground backdrop:bg-black/65">
    <TradeTicket key={`${selection.id}-${selection.side}-${selection.action ?? "BUY"}`} selection={selection} close={onClose} />
  </dialog>;
}
