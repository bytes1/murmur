"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ALL_MURMUR_CITIZENS, buildConcordiumTxExplorerUrl, formatMicroToHuman } from "@murmur/core";
import { explorer, tradingEnv, useTradingQuery } from "@/features/trading/market-data";
import { mergeActivity, normalizeActivity, type Activity } from "./activity";
import { useActivityStream } from "./stream";

export function ActivityLinks({ item }: { item: Activity }) {
  return <span className="flex flex-wrap gap-x-3 text-primary">
    {item.marketId && <Link href={`/market/${item.marketId}`}>Market</Link>}
    {item.marketId && item.type.startsWith("oracle.") && <Link href={`/oracle/${item.marketId}`}>Case</Link>}
    {item.txSignature && <a href={explorer(`tx/${item.txSignature}`)} target="_blank" rel="noreferrer">Transaction</a>}
    {item.evidenceHash && <Link href={`/oracle/evidence/${item.evidenceHash}`}>Evidence</Link>}
    {item.external && <Link href={`/agents/external/${item.external.wallet}`}>External agent profile</Link>}
    {item.commerce && <Link href={`/services/${item.commerce.requestId}`}>Inspect payment</Link>}
    {item.commerce?.buyer && <Link href={`/agents#agent-${item.commerce.buyer}`}>View buyer</Link>}
    {item.commerce?.provider && <Link href={`/agents#agent-${item.commerce.provider}`}>View provider</Link>}
    {item.commerce?.transactionHash && <a href={buildConcordiumTxExplorerUrl(item.commerce.transactionHash)}
      target="_blank" rel="noreferrer">Concordium transaction</a>}
  </span>;
}

export function ActivityHistory({ agentId, marketId, workflowId, hiddenWorkflowIds, prefix, title = "Recent activity" }: {
  hiddenWorkflowIds?: readonly string[];
  agentId?: string; marketId?: string; workflowId?: string; prefix?: string; title?: string;
}) {
  const stream = useActivityStream();
  const filters = new URLSearchParams({ limit: "30" });
  if (agentId) filters.set("agentId", agentId);
  if (marketId) filters.set("marketId", marketId);
  if (workflowId) filters.set("workflowId", workflowId);
  const query = useTradingQuery<{ events: unknown[] }>(`/api/activity?${filters}`);
  const items = useMemo(() => {
    const history = (query.data?.events ?? []).flatMap((raw) => {
      const item = normalizeActivity(raw, tradingEnv.appStage);
      return item ? [item] : [];
    });
    return mergeActivity(history, stream.events).events.filter((item) => (!agentId || item.agentId === agentId) &&
      (!marketId || item.marketId === marketId) && (!workflowId || item.workflowId === workflowId) &&
      (!item.workflowId || !hiddenWorkflowIds?.includes(item.workflowId)) &&
      (!prefix || item.type.startsWith(prefix))).slice(0, 16);
  }, [query.data, stream.events, agentId, marketId, workflowId, hiddenWorkflowIds, prefix]);
  return <section className="space-y-2 rounded-lg border bg-card p-4">
    <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">{title}</h2>
      <span className="text-xs text-muted-foreground" role="status">{stream.status === "connected" ? "Live" : stream.status === "loading" ? "Connecting" : "Live updates unavailable"}</span></div>
    {items.length ? <ol className="divide-y text-sm">{items.map((item) => <li className="space-y-1 py-2" key={item.id}>
      <div className="flex flex-wrap justify-between gap-1">
        <span className="font-medium">{item.summary}{item.outcome ? ` · ${item.outcome}` : ""}</span>
        <span className="text-xs text-muted-foreground">{item.status}</span>
      </div>
      {item.detail && <p className="text-xs text-foreground/90">{item.detail}</p>}
      <p className="text-xs text-muted-foreground">{item.external ? "External agent" : ALL_MURMUR_CITIZENS.find(({ id }) => id === item.agentId)?.name ?? (item.agentId === "keeper" ? "Keeper" : "Runtime")} · <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></p>
      {item.commerce && <p className="text-xs text-muted-foreground">Atlas → Sage · Sage Research Intelligence
        {item.commerce.amountAtomic && item.commerce.decimals !== null && item.commerce.asset &&
          ` · ${formatMicroToHuman(BigInt(item.commerce.amountAtomic), item.commerce.decimals, { trimTrailingZeros: true })} ${item.commerce.asset}`}</p>}
      <ActivityLinks item={item} />
    </li>)}</ol> : <p className="text-sm text-muted-foreground">{query.loading ? "Reading activity…" : query.error ? "Activity history unavailable." : "No recorded activity for this view."}</p>}
  </section>;
}
