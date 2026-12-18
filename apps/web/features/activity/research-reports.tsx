"use client";

import Link from "next/link";
import { ArrowRight, ArrowUpRight, ChevronDown, Clock, MessageSquareText } from "lucide-react";
import { explorer, useMarketEvents, useTradingQuery } from "@/features/trading/market-data";
import { ActivityHistory } from "./history";

type CommTone = "positive" | "negative" | "warning" | "info" | "neutral";

interface ResearchCommItem {
  id: string;
  fromAgentId: string;
  fromName: string;
  fromRole: string;
  toLabel: string;
  eventType: string;
  badge: string;
  tone: CommTone;
  message: string;
  model: string | null;
  evidenceHash: string | null;
  txSignature: string | null;
  createdAtUtc: string;
}

interface Report {
  id: string;
  title: string;
  category: string;
  providerId: string;
  observationAtUtc: string;
  rawPayloadSha256: string;
  workflow: string | null;
  workflowId?: string | null;
  workflowStatus?: string | null;
  workflowReason?: string | null;
  draftSummary?: {
    title: string;
    status: string;
    initialProbabilityBps: number;
    liquidityMicro: string;
    selectedMechanism: string;
    mechanismRationale: string;
  } | null;
  proposals: Array<{
    title: string;
    status?: string;
    market: { id: string; onchainStatus?: string; winningSide?: number } | null;
  }>;
  communications?: ResearchCommItem[];
}

function tonePillClass(tone: CommTone): string {
  switch (tone) {
    case "positive":
      return "border-trading-yes/40 bg-trading-yes/10 text-trading-yes";
    case "negative":
      return "border-trading-no/40 bg-trading-no/10 text-trading-no";
    case "warning":
      return "border-trading-warn/40 bg-trading-warn/10 text-trading-warn";
    case "info":
      return "border-primary/35 bg-primary/10 text-primary";
    default:
      return "border-border bg-background/70 text-muted-foreground";
  }
}

function reportBadge(entry: Report): { text: string; tone: CommTone } {
  const published = entry.proposals.find((p) => p.market)?.market;
  if (published) {
    if (published.winningSide === 1) return { text: "Settled · YES", tone: "positive" };
    if (published.winningSide === 2) return { text: "Settled · NO", tone: "negative" };
    if (published.onchainStatus === "SETTLED") return { text: "Settled", tone: "positive" };
    return { text: "Published live", tone: "positive" };
  }
  if (entry.workflowStatus === "PROPOSAL_READY" || entry.workflowReason === "FINANCIAL_EXECUTION_DISABLED") {
    return { text: "Proposal ready · QA gate", tone: "warning" };
  }
  if (entry.workflowStatus === "RESEARCH_UNSUITABLE" || entry.workflowReason === "RESEARCH_UNSUITABLE") {
    return { text: "Unsuitable · skipped", tone: "warning" };
  }
  if (entry.workflowStatus === "REJECTED" || entry.workflow === "market.rejected") {
    return { text: "Rejected", tone: "negative" };
  }
  if (entry.workflowStatus === "FAILED") {
    return { text: "Failed", tone: "negative" };
  }
  if (entry.workflowStatus === "APPROVED" || entry.workflow === "market.approved") {
    return { text: "Approved", tone: "info" };
  }
  if (entry.workflow) {
    return { text: entry.workflow.replace(/[._]+/g, " "), tone: "neutral" };
  }
  return { text: "Recorded", tone: "neutral" };
}

function agentInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function formatLiquidity(micro: string): string {
  if (!/^\d+$/.test(micro)) return "";
  const val = Number(micro) / 1_000_000;
  return `${Number.isInteger(val) ? val.toFixed(0) : val.toFixed(2)} mUSDC`;
}

export function ResearchReports({ workflowId }: { workflowId?: string }) {
  useMarketEvents();
  const query = useTradingQuery<{ reports: Report[]; hiddenWorkflowIds?: string[] }>(
    `/api/research/reports${workflowId ? `?workflowId=${encodeURIComponent(workflowId)}` : ""}`,
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <section className="space-y-3 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Recorded source events</h2>
            <p className="text-xs text-muted-foreground">
              Expand any event to inspect the Echo → Sage → Atlas → Sentinel → Mint agent communication thread.
            </p>
          </div>
          {query.data?.reports && (
            <span className="rounded-full border bg-background px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
              {query.data.reports.length} events
            </span>
          )}
        </div>

        {query.data?.reports?.length ? (
          <ul className="divide-y">
            {query.data.reports.map((entry) => {
              const badge = reportBadge(entry);
              const comms = entry.communications ?? [];
              const participants = [...new Set(comms.map((c) => c.fromName))];
              const publishedProposals = entry.proposals.filter((p) => p.market);

              return (
                <li className="space-y-2 py-3.5 first:pt-1 last:pb-1" key={entry.id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                          {entry.category}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${tonePillClass(badge.tone)}`}
                        >
                          {badge.text}
                        </span>
                      </div>
                      <p className="font-medium leading-snug">{entry.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {entry.providerId} · observation {new Date(entry.observationAtUtc).toLocaleString()}
                      </p>
                    </div>

                    {publishedProposals.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-xs">
                        {publishedProposals.map((proposal) => (
                          <div key={proposal.market!.id} className="flex items-center gap-1.5">
                            <Link
                              className="inline-flex items-center gap-1 rounded border bg-background px-2 py-1 font-medium text-primary hover:bg-accent"
                              href={`/market/${proposal.market!.id}`}
                            >
                              Open market
                              <ArrowUpRight className="size-3" />
                            </Link>
                            <Link
                              className="inline-flex items-center gap-1 rounded border bg-background px-2 py-1 text-muted-foreground hover:text-primary"
                              href={`/oracle/${proposal.market!.id}`}
                            >
                              Tribunal
                            </Link>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {publishedProposals.length > 0 ? (
                    <div className="space-y-0.5">
                      {publishedProposals.map((proposal) => (
                        <Link
                          className="block text-sm font-medium text-primary hover:underline"
                          key={proposal.market!.id}
                          href={`/market/${proposal.market!.id}`}
                        >
                          {proposal.title}
                        </Link>
                      ))}
                    </div>
                  ) : entry.draftSummary ? (
                    <p className="rounded border bg-background/60 px-2.5 py-1.5 text-xs text-foreground/85">
                      <span className="font-medium">Drafted market:</span> {entry.draftSummary.title}
                      <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">
                        · {(entry.draftSummary.initialProbabilityBps / 100).toFixed(0)}% YES ·{" "}
                        {formatLiquidity(entry.draftSummary.liquidityMicro)} · {entry.draftSummary.selectedMechanism}
                      </span>
                    </p>
                  ) : null}

                  <div className="space-y-1.5 pt-0.5">
                    <details
                      open={Boolean(workflowId)}
                      className="group rounded-md border bg-background/40"
                    >
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-foreground hover:bg-accent/40">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <MessageSquareText className="size-3.5 text-primary" />
                          <span>Agent communications ({comms.length})</span>
                          {participants.length > 0 && (
                            <span className="font-normal text-muted-foreground">
                              · {participants.join(" → ")}
                            </span>
                          )}
                        </span>
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                      </summary>

                      <div className="border-t px-3 py-2">
                        {comms.length > 0 ? (
                          <ol className="divide-y">
                            {comms.map((comm) => (
                              <li key={comm.id} className="space-y-1 py-2.5 first:pt-1 last:pb-1">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    <span className="inline-flex size-5 items-center justify-center rounded-full border bg-card font-mono text-[9px] font-semibold">
                                      {agentInitials(comm.fromName)}
                                    </span>
                                    <span className="font-semibold text-foreground">{comm.fromName}</span>
                                    <ArrowRight className="size-3 text-muted-foreground" />
                                    <span className="text-foreground/80">{comm.toLabel}</span>
                                    <span
                                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${tonePillClass(comm.tone)}`}
                                    >
                                      {comm.badge}
                                    </span>
                                    {comm.model && (
                                      <span className="rounded border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                        {comm.model}
                                      </span>
                                    )}
                                  </div>
                                  <time
                                    dateTime={comm.createdAtUtc}
                                    className="inline-flex items-center gap-1 text-[11px] tabular-nums text-muted-foreground"
                                  >
                                    <Clock className="size-3" />
                                    {new Date(comm.createdAtUtc).toLocaleTimeString()}
                                  </time>
                                </div>

                                <p className="pl-6 text-xs leading-relaxed text-foreground/90">
                                  {comm.message}
                                </p>

                                {(comm.evidenceHash || comm.txSignature) && (
                                  <div className="flex flex-wrap gap-3 pl-6 text-[11px]">
                                    {comm.evidenceHash && (
                                      <Link
                                        href={`/oracle/evidence/${comm.evidenceHash}`}
                                        className="inline-flex items-center gap-0.5 font-mono text-primary hover:underline"
                                      >
                                        Evidence {comm.evidenceHash.slice(0, 10)}…
                                        <ArrowUpRight className="size-3" />
                                      </Link>
                                    )}
                                    {comm.txSignature && (
                                      <a
                                        href={explorer(`tx/${comm.txSignature}`)}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-0.5 font-mono text-primary hover:underline"
                                      >
                                        Solana tx {comm.txSignature.slice(0, 10)}…
                                        <ArrowUpRight className="size-3" />
                                      </a>
                                    )}
                                  </div>
                                )}
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            No inter-agent communications recorded for this event yet.
                          </p>
                        )}
                      </div>
                    </details>

                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer select-none hover:text-foreground">
                        Source fingerprint
                      </summary>
                      <code className="mt-1 block break-all rounded bg-background/60 px-2 py-1 font-mono text-[11px]">
                        {entry.rawPayloadSha256}
                      </code>
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {query.loading
              ? "Reading source events…"
              : query.error
                ? "Research reports unavailable."
                : "No matching source events to display."}
          </p>
        )}
      </section>

      <ActivityHistory workflowId={workflowId} hiddenWorkflowIds={query.data?.hiddenWorkflowIds} title="Pipeline & research activity" />
    </div>
  );
}
