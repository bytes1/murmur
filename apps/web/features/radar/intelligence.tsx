"use client";

import { useState, type FormEvent } from "react";
import { MessagesSquare, Sparkles } from "lucide-react";
import { useWallet } from "@/features/trading/wallet-provider";
import { useTradingQuery } from "@/features/trading/market-data";
import { change, compare, leader, price, summarize, type Asset, type Snapshot } from "./questions";

type Props = { asset: Asset; snapshot: Snapshot; stale: boolean };
const chip = "rounded-lg border px-2.5 py-2 text-xs font-medium hover:border-primary hover:text-primary disabled:opacity-50";

export function Debate({ asset, snapshot, stale }: Props) {
  const debate = snapshot.debates?.find(d => d.id === asset.id);
  if (!debate) return null;
  const citations = { change24hPct: change(asset.change) + " daily change", turnoverPct: asset.turnover.toFixed(2) + "% turnover",
    hourlyVolatilityPct: asset.volatility.toFixed(2) + "% hourly volatility", low7d: price(Math.min(...asset.prices)) + " weekly low",
    high7d: price(Math.max(...asset.prices)) + " weekly high" };
  return <section className="rounded-2xl border bg-card p-4 sm:p-5">
    <h2 className="flex items-center gap-2 font-semibold"><MessagesSquare className="size-5 text-primary"/>Agent debate
      <span className="ml-auto text-xs font-normal text-muted-foreground">{stale ? "Archived" : asset.symbol} · Round 2</span>
    </h2>
    <div className="mt-4 space-y-4">
      {(["bull", "bear", "sage"] as const).map((role, i) => {
        const turn = debate[role];
        return <article key={role} className={i === 2 ? "rounded-xl bg-primary/5 p-3" : "border-l-2 pl-3"}>
          <h3 className={"text-sm font-semibold " + ["text-trading-yes","text-trading-no","text-primary"][i]}>
            {["Bull replies","Bear replies","Sage’s assessment"][i]}</h3>
          <p className="my-1 text-sm leading-relaxed">{turn.argument}</p>
          <p className="text-xs text-muted-foreground">{citations[turn.evidence]}</p>
        </article>;
      })}
    </div>
    <p className="mt-3 text-xs text-muted-foreground">AI interpretation of the saved CoinGecko scan. Check the evidence below.</p>
  </section>;
}

type Turn = { question: string; reply: string; ai: boolean };
export function AskSage({ asset, snapshot, stale }: Props) {
  const { connection, sendVillageMessage, busy } = useWallet();
  const { data } = useTradingQuery<{ chatEnabled: boolean }>(connection ? "/api/v1/village/conversations" : null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState(false);
  const [other, setOther] = useState("");
  const peers = snapshot.signals.filter(s => s.id !== asset.id);
  const peer = peers.find(s => s.id === other) ?? peers.find(s => s.symbol === "SOL") ?? peers[0];
  function add(question: string, reply: string, ai = false) {
    setError("");
    setTurns(old => [{ question, reply, ai }, ...old].slice(0, 5));
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = text.trim();
    if (!message || !connection || !data?.chatEnabled || stale || pending || busy) return;
    setPending(true);
    setError("");
    try {
      const { reply } = await sendVillageMessage<{ reply: string }>({ kind: "radar", asset: asset.id,
        scannedAt: snapshot.scannedAt, message }, crypto.randomUUID());
      add(message, reply, true);
      setText("");
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes("RATE_LIMIT") ? "Chat limit reached. Try a saved comparison." :
        "Sage couldn’t answer. Check your wallet signature and scan time, then try again.");
    } finally { setPending(false); }
  }
  return <section className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">
    <h2 className="flex items-center gap-2 font-semibold"><Sparkles className="size-5 text-primary"/>Ask Sage
      <span className="ml-auto text-xs font-normal text-muted-foreground">{asset.symbol} · {new Date(snapshot.scannedAt).toLocaleTimeString()}</span>
    </h2>
    <p className="my-3 text-xs text-muted-foreground">{stale ? "Historical snapshot only. " : ""}Quick answers use saved CoinGecko data. No wallet needed.</p>
    <fieldset className="flex flex-wrap gap-2">
      <button className={chip} onClick={() => add("Why this score?", summarize(asset))}>Why this score?</button>
      <button className={chip} onClick={() => add("Who led this scan?", leader(snapshot.signals, "change"))}>Highest return</button>
      <button className={chip} onClick={() => add("Which asset was most volatile?", leader(snapshot.signals, "volatility"))}>Most volatile</button>
      {peer && <div className="flex gap-1">
        <button className={chip} onClick={() => add(asset.symbol + " vs " + peer.symbol, compare(asset, peer))}>Compare {asset.symbol} with</button>
        <select aria-label="Comparison asset" className="rounded-lg border bg-background px-2 text-xs" value={peer.id}
          onChange={e => setOther(e.target.value)}>{peers.map(s => <option key={s.id} value={s.id}>{s.symbol}</option>)}</select>
      </div>}
    </fieldset>
    <div aria-live="polite" className="mt-3 max-h-72 space-y-3 overflow-auto">
      {turns.map((t, i) => <div key={i} className="rounded-xl bg-muted/50 p-3 text-sm">
        <div className="break-words font-medium">{t.question}</div>
        <p className="mt-2 whitespace-pre-line break-words leading-relaxed">{t.reply}</p>
        <p className="mt-2 text-xs text-muted-foreground">{t.ai ? "Sage AI" : "Snapshot calculation"} · CoinGecko</p>
      </div>)}
    </div>
    {stale ? <p className="mt-2 text-sm">Custom AI questions resume after the next fresh scan.</p> :
      !connection ? <p className="mt-2 text-xs text-muted-foreground">Connect your wallet in the header to ask a custom AI question.</p> :
      data?.chatEnabled ? <form onSubmit={submit} className="mt-3 space-y-2">
        <label htmlFor="ask-sage" className="text-xs">Custom question · Sign a message with your wallet. No transaction.</label>
        <div className="flex gap-2">
          <input id="ask-sage" value={text} maxLength={500} disabled={pending} onChange={e => setText(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border bg-background px-3 py-2 text-sm" placeholder={"What stands out about " + asset.symbol + "?"}/>
          <button disabled={busy || pending || !text.trim()} className="rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">{pending ? "Asking…" : "Ask"}</button>
        </div>
        {error && <p role="alert" className="text-xs text-trading-no">{error}</p>}
      </form> : <p className="text-xs text-muted-foreground">Custom AI questions are unavailable on this runtime.</p>}
  </section>;
}
