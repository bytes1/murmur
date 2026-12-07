"use client";

import Link from "next/link";
import { useMarketEvents, useTradingQuery } from "@/features/trading/market-data";
import { ActivityHistory } from "./history";

type Report = { id: string; title: string; category: string; providerId: string; observationAtUtc: string; rawPayloadSha256: string;
  workflow: string | null; proposals: { title: string; market: { id: string } | null }[] };

export function ResearchReports({ workflowId }: { workflowId?: string }) {
  useMarketEvents();
  const query = useTradingQuery<{ reports: Report[] }>(`/api/research/reports${workflowId ? `?workflowId=${encodeURIComponent(workflowId)}` : ""}`);
  return <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
    <section className="space-y-3 rounded-lg border bg-card p-4"><h2 className="font-semibold">Recorded source events</h2>
      {query.data?.reports?.length ? <ul className="divide-y">{query.data.reports.map((entry) => <li className="space-y-1 py-3" key={entry.id}>
        <p className="font-medium">{entry.title}</p><p className="text-xs text-muted-foreground">{entry.providerId} · {entry.category} · observation {new Date(entry.observationAtUtc).toLocaleString()}</p>
        {entry.workflow && <p className="text-xs text-muted-foreground">{entry.workflow.replace(/[._]+/g, " ")}</p>}
        {entry.proposals.map((proposal) => proposal.market && <Link className="block text-sm text-primary" key={proposal.market.id} href={`/market/${proposal.market.id}`}>{proposal.title}</Link>)}
        <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Source fingerprint</summary><code className="break-all">{entry.rawPayloadSha256}</code></details>
      </li>)}</ul> : <p role="status" className="text-sm text-muted-foreground">{query.loading ? "Reading source events…" : query.error ? "Research reports unavailable." : "No source events have been recorded in this stage."}</p>}
    </section>
    <ActivityHistory agentId="sage" workflowId={workflowId} title="Research activity" />
  </div>;
}
