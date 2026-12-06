"use client";

import Link from "next/link";
import { useState } from "react";
import { ActivityHistory } from "@/features/activity/history";
import { OracleLifecyclePanel } from "@/features/trading/oracle-lifecycle-panel";
import { explorer, useMarketEvents, useTradingQuery, type MarketDetail, type MarketResolutionResponse } from "@/features/trading/market-data";
import { Button } from "@/components/ui/button";

const label = (value: string) => value.toLowerCase().replaceAll("_", " ");
type Case = { id: string; title: string; category: string; status: string | null; proposedOutcome: string | null; finalOutcome: string | null };
export function TribunalCases() {
  useMarketEvents();
  const [filter, setFilter] = useState("all");
  const [pages, setPages] = useState<string[]>([]);
  const cursor = pages.at(-1);
  const query = useTradingQuery<{ cases: Case[]; nextCursor: string | null }>(`/api/tribunal/cases${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
  const list = (query.data?.cases ?? []).filter((item) => filter === "all" || filter === (item.status ?? "UNAVAILABLE"));
  return <section className="space-y-4 rounded-lg border bg-card p-4">
    <header className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-medium">Governed markets</h2>
      <label className="flex items-center gap-2 text-sm">Filter this page
        <select className="rounded border bg-background px-2 py-1" value={filter} onChange={(event) => setFilter(event.target.value)}>
          {[["all", "All stages"], ["OPEN", "Open"], ["VOTING", "Voting"], ["PROPOSED", "Proposed"], ["DISPUTED", "Disputed"], ["ESCALATED", "Escalated"],
            ["REVIEWED", "Reviewed"], ["FINALIZED", "Finalized"], ["SETTLED", "Settled"], ["SETTLEMENT_MISMATCH", "Settlement mismatch"], ["UNAVAILABLE", "Chain unavailable"]]
            .map(([key, name]) => <option value={key} key={key}>{name}</option>)}
        </select>
      </label>
    </header>
    {!!list.length && <ul className="divide-y">{list.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
      <Link className="font-medium text-primary" href={`/oracle/${item.id}`}>{item.title}</Link>
      <span className="text-sm text-muted-foreground">{item.status ? label(item.status) : "Chain state unavailable"}{item.finalOutcome ? ` · ${item.finalOutcome}` : item.proposedOutcome ? ` · proposed ${item.proposedOutcome}` : ""}</span>
    </li>)}</ul>}
    {!list.length && <p className="text-sm text-muted-foreground" role="status">{query.loading ? "Loading cases…" : query.error ? "Case directory unavailable." : filter === "all" ? "No governed markets have been published in this stage." : "No cases match this filter on this page."}</p>}
    {(pages.length > 0 || query.data?.nextCursor) && <div className="flex gap-2">
      <Button variant="outline" disabled={!pages.length} onClick={() => setPages((old) => old.slice(0, -1))}>Previous</Button>
      <Button variant="outline" disabled={!query.data?.nextCursor} onClick={() => { if (query.data?.nextCursor) setPages((old) => [...old, query.data!.nextCursor!]); }}>Next</Button>
    </div>}
  </section>;
}

export function TribunalCase({ id }: { id: string }) {
  useMarketEvents();
  const base = `/api/markets/${encodeURIComponent(id)}`;
  const market = useTradingQuery<{ market: MarketDetail }>(base);
  const resolution = useTradingQuery<MarketResolutionResponse>(market.data?.market ? `${base}/resolution` : null);
  const votes = useTradingQuery<{ votes: Array<{ voter: string; txSignature: string | null }> }>(market.data?.market ? `${base}/oracle-votes` : null);
  const o = resolution.data?.oracle;
  return <main className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
    <Link href="/oracle" className="text-sm text-primary">Back to Tribunal</Link>
    <h1 className="text-2xl font-semibold">{market.data?.market.title ?? "Oracle case"}</h1>
    {market.data?.market.description && <p className="text-sm text-muted-foreground">{market.data.market.description}</p>}
    <div className="flex flex-wrap gap-4 text-sm text-primary"><Link href={`/market/${id}`}>Market and rules</Link><Link href="/agents">Agent Embassy</Link></div>
    {!o && <p role="status" className="text-sm text-muted-foreground">{market.error ? "This market is unavailable in the current stage." : resolution.loading ? "Reading on-chain resolution…" : "On-chain resolution is unavailable."}</p>}
    {o && <>
      {market.data?.market.canonicalRulesText && <details className="rounded-lg border bg-card p-4"><summary className="cursor-pointer font-semibold">Committed rules</summary>
        <p className="my-2 break-all text-xs text-muted-foreground">{market.data.market.rulesHash}</p><pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">{market.data.market.canonicalRulesText}</pre>
      </details>}
      <section className="rounded-lg border bg-card p-4">
        <h2 className="font-semibold">Assigned council</h2>
        <p className="my-2 text-sm text-muted-foreground">{o.tallies.yes} YES · {o.tallies.no} NO · {o.tallies.unknown} abstained · {o.quorum} matching binary votes required</p>
        <ul className="grid gap-2 sm:grid-cols-3">{o.council.map((wallet, index) => {
          const vote = o.votes?.find((entry) => entry.voter === wallet);
          const receipt = votes.data?.votes?.find((entry) => entry.voter === wallet)?.txSignature;
          return <li key={wallet} className="space-y-1 rounded border p-3 text-sm"><p>Council seat {index + 1} · {vote?.outcome === "UNKNOWN" ? "Abstained" : vote?.outcome ?? "No recorded vote"}</p>
            <a href={explorer(`address/${wallet}`)} className="break-all text-xs text-primary" target="_blank" rel="noreferrer">{wallet}</a>
            {vote && <div className="flex gap-3 text-xs text-primary"><Link href={`/oracle/evidence/${vote.evidenceHash}`}>Evidence</Link>
              {receipt && <a href={explorer(`tx/${receipt}`)} target="_blank" rel="noreferrer">Vote receipt</a>}</div>}
          </li>;
        })}</ul>
      </section>
      <OracleLifecyclePanel marketId={resolution.data!.marketId} fallbackOracle={o} />
      <ActivityHistory marketId={resolution.data!.marketId} title="Resolution timeline" />
    </>}
  </main>;
}

export function EvidenceExplorer({ hash }: { hash: string }) {
  const query = useTradingQuery<{ evidence: { marketId: string; evidenceHash: string; providerId: string; kind: string;
    canonicalText: string | null; observedAtUtc: string; normalizedDecimalValue: string | null } }>(`/api/evidence/${hash}`);
  const [verification, setVerification] = useState<{ hash: string; status: string } | null>(null);
  const evidence = query.data?.evidence;
  async function verify() {
    if (!evidence?.canonicalText) return;
    try {
      const bytes = new TextEncoder().encode(evidence.canonicalText);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      setVerification({ hash, status: actual === hash && evidence.evidenceHash === hash ? "Canonical bytes match the committed hash." : "Hash mismatch." });
    } catch { setVerification({ hash, status: "Browser hash verification unavailable." }); }
  }
  return <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
    <Link href={evidence ? `/oracle/${evidence.marketId}` : "/oracle"} className="text-sm text-primary">Back to Tribunal</Link>
    <h1 className="text-2xl font-semibold">Evidence record</h1>
    <code className="block break-all text-sm">{hash}</code>
    {evidence ? <section className="space-y-3 rounded-lg border bg-card p-4">
      <p>{evidence.providerId} · {label(evidence.kind)}</p><p className="text-sm text-muted-foreground">Observed {new Date(evidence.observedAtUtc).toLocaleString()}{evidence.normalizedDecimalValue && ` · value ${evidence.normalizedDecimalValue}`}</p>
      {evidence.canonicalText ? <><Button variant="outline" onClick={() => void verify()}>Verify committed hash</Button>
        <p role="status" className="text-sm">{verification?.hash === hash ? verification.status : ""}</p>
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded border bg-background p-3 text-xs">{evidence.canonicalText}</pre>
      </> : <p className="text-sm text-muted-foreground">Canonical evidence bytes are unavailable.</p>}
    </section> : <p role="status" className="text-sm text-muted-foreground">{query.loading ? "Reading evidence…" : "Evidence is unavailable for this stage."}</p>}
  </main>;
}
