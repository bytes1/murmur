"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  MessageSquareText,
  Radio,
  Scale,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";
import { ALL_MURMUR_CITIZENS } from "@murmur/core";
import { ActivityHistory } from "@/features/activity/history";
import { useActivityStream } from "@/features/activity/stream";
import { OracleLifecyclePanel } from "@/features/trading/oracle-lifecycle-panel";
import { ConcordiumReceipt } from "./concordium-receipt";
import {
  explorer,
  useMarketEvents,
  useTradingQuery,
  type MarketDetail,
  type MarketResolutionResponse,
} from "@/features/trading/market-data";
import { Button } from "@/components/ui/button";

const label = (value: string) => value.toLowerCase().replaceAll("_", " ");
const formatTime = (iso: string) => new Date(iso).toLocaleString();
const shortHash = (hash: string) => `${hash.slice(0, 10)}…`;

type CommTone = "positive" | "negative" | "warning" | "info" | "neutral";
type CommChannel = "oracle" | "pipeline" | "trading" | "governance";

interface CouncilSeatReport {
  agentId: string;
  agentName: string;
  wallet: string | null;
  evaluatedOutcome: string | null;
  onchainOutcome: string | null;
  onchainVoted: boolean;
  rationale: string | null;
  reasonCode: string | null;
  taskStatus: string | null;
  taskDetail: string | null;
  providerId: string | null;
  observedValue: string | null;
  evidenceHash: string | null;
  txSignature: string | null;
  updatedAtUtc: string | null;
}

interface VigilAuditSummary {
  summary: string;
  anomalyCount: number;
  expectedOutcome: string | null;
  challengeRecommended: boolean;
  settlementMismatch: boolean;
  createdAtUtc: string;
}

interface TribunalCommItem {
  id: string;
  channel: CommChannel;
  fromAgentId: string;
  fromName: string;
  fromRole: string;
  toLabel: string;
  eventType: string;
  badge: string;
  tone: CommTone;
  message: string;
  marketId: string | null;
  marketTitle: string | null;
  evidenceHash: string | null;
  txSignature: string | null;
  createdAtUtc: string;
}

interface TribunalRosterMember {
  agentId: string;
  name: string;
  roleLabel: string;
  concordiumStatus: string;
  active: boolean;
  wallet: string | null;
  latestAction: string | null;
  latestMessage: string | null;
  latestStatus: string | null;
  lastActiveAtUtc: string | null;
  evaluationsCount: number;
}

interface TribunalCaseSummary {
  id: string;
  title: string;
  category: string;
  status: string | null;
  onchainStatus?: string | null;
  settlement?: "PENDING" | "VERIFIED" | "MISMATCH" | null;
  proposedOutcome: string | null;
  finalOutcome: string | null;
  tradingEndAtUtc?: string;
  observationAtUtc?: string;
  initialVoteDeadline?: string | null;
  challengeDeadline?: string | null;
  appealDeadline?: string | null;
  marketRecordPda?: string | null;
  quorum?: number;
  tallies?: { yes: number; no: number; unknown: number };
  councilReports?: CouncilSeatReport[];
  vigilAudit?: VigilAuditSummary | null;
  communications?: TribunalCommItem[];
}

interface TribunalCommsResponse {
  stage: string;
  roster: TribunalRosterMember[];
  communications: TribunalCommItem[];
}

function statusPillClass(status: string | null | undefined): string {
  switch (status) {
    case "SETTLED":
    case "VERIFIED":
      return "border-trading-yes/40 bg-trading-yes/10 text-trading-yes";
    case "SETTLEMENT_MISMATCH":
      return "border-destructive/50 bg-destructive/15 text-destructive";
    case "ESCALATED":
    case "DISPUTED":
    case "PROPOSED":
    case "VOTING":
    case "NO_QUORUM_DEADLINE_PASSED":
      return "border-trading-warn/40 bg-trading-warn/10 text-trading-warn";
    default:
      return "border-border bg-background/70 text-muted-foreground";
  }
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

function outcomePillClass(outcome: string | null): string {
  if (outcome === "YES") return "border-trading-yes/40 bg-trading-yes/10 text-trading-yes";
  if (outcome === "NO") return "border-trading-no/40 bg-trading-no/10 text-trading-no";
  if (outcome === "UNKNOWN") return "border-trading-warn/40 bg-trading-warn/10 text-trading-warn";
  return "border-border bg-background/70 text-muted-foreground";
}

function agentMonogram(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function CommRow({
  item,
  hideMarketLink = false,
}: {
  item: TribunalCommItem;
  hideMarketLink?: boolean;
}) {
  return (
    <li className="space-y-1.5 py-3 first:pt-1 last:pb-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="inline-flex size-6 items-center justify-center rounded-full border bg-background font-mono text-[10px] font-semibold text-foreground">
            {agentMonogram(item.fromName)}
          </span>
          <span className="font-semibold text-foreground">{item.fromName}</span>
          <span className="text-muted-foreground">({item.fromRole})</span>
          <ArrowRight className="size-3 text-muted-foreground" />
          <span className="font-medium text-foreground/80">{item.toLabel}</span>
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${tonePillClass(item.tone)}`}
          >
            {item.badge}
          </span>
        </div>
        <time
          dateTime={item.createdAtUtc}
          className="flex items-center gap-1 text-[11px] tabular-nums text-muted-foreground"
        >
          <Clock className="size-3" />
          {formatTime(item.createdAtUtc)}
        </time>
      </div>

      <p className="pl-7 text-sm leading-relaxed text-foreground/90">{item.message}</p>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-xs">
        {!hideMarketLink && item.marketId && (
          <Link
            href={`/oracle/${item.marketId}`}
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            {item.marketTitle ? `Case: ${item.marketTitle}` : "Inspect case"}
          </Link>
        )}
        {!hideMarketLink && item.marketId && (
          <Link
            href={`/market/${item.marketId}`}
            className="text-muted-foreground hover:text-primary hover:underline"
          >
            Open market
          </Link>
        )}
        {item.evidenceHash && (
          <Link
            href={`/oracle/evidence/${item.evidenceHash}`}
            className="inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
          >
            Evidence {shortHash(item.evidenceHash)}
            <ArrowUpRight className="size-3" />
          </Link>
        )}
        {item.txSignature && (
          <a
            href={explorer(`tx/${item.txSignature}`)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
          >
            Solana tx {shortHash(item.txSignature)}
            <ArrowUpRight className="size-3" />
          </a>
        )}
      </div>
    </li>
  );
}

export function TribunalCases() {
  useMarketEvents();
  const [filter, setFilter] = useState("all");
  const [pages, setPages] = useState<string[]>([]);
  const cursor = pages.at(-1);
  const query = useTradingQuery<{ cases: TribunalCaseSummary[]; nextCursor: string | null }>(
    `/api/tribunal/cases${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  );
  const list = (query.data?.cases ?? []).filter(
    (item) => filter === "all" || filter === (item.status ?? "UNAVAILABLE"),
  );

  return (
    <section className="space-y-4 rounded-lg border bg-card p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium">Governed markets & council deliberation</h2>
          <p className="text-xs text-muted-foreground">
            Live on-chain oracle state paired with each council agent&apos;s evidence evaluation, Vigil audit, and handoff trace.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          Filter this page
          <select
            className="rounded border bg-background px-2 py-1"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            {[
              ["all", "All stages"],
              ["OPEN", "Open"],
              ["VOTING", "Voting"],
              ["PROPOSED", "Proposed"],
              ["DISPUTED", "Disputed"],
              ["ESCALATED", "Escalated"],
              ["REVIEWED", "Reviewed"],
              ["FINALIZED", "Finalized"],
              ["SETTLED", "Settled"],
              ["SETTLEMENT_MISMATCH", "Settlement mismatch"],
              ["UNAVAILABLE", "Chain unavailable"],
            ].map(([key, name]) => (
              <option value={key} key={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </header>

      {!!list.length && (
        <div className="space-y-4">
          {list.map((item, idx) => {
            const tallies = item.tallies ?? { yes: 0, no: 0, unknown: 0 };
            const quorum = item.quorum ?? 2;
            const council = item.councilReports ?? [];
            const comms = item.communications ?? [];

            return (
              <article
                key={item.id}
                className="space-y-3 rounded-lg border bg-background/40 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border bg-background px-2 py-0.5 font-mono text-[11px] uppercase text-muted-foreground">
                        {item.category}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium uppercase ${statusPillClass(item.status)}`}
                      >
                        {item.status ? label(item.status) : "chain unavailable"}
                        {item.finalOutcome
                          ? ` · ${item.finalOutcome}`
                          : item.proposedOutcome
                            ? ` · proposed ${item.proposedOutcome}`
                            : ""}
                      </span>
                      {item.settlement && (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          settlement: {item.settlement.toLowerCase()}
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-semibold">
                      <Link className="text-primary hover:underline" href={`/oracle/${item.id}`}>
                        {item.title}
                      </Link>
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Link
                      href={`/oracle/${item.id}`}
                      className="inline-flex items-center gap-1 rounded border bg-card px-2.5 py-1 font-medium text-primary hover:bg-accent"
                    >
                      <Scale className="size-3.5" />
                      Inspect &amp; review
                    </Link>
                    <Link
                      href={`/market/${item.id}`}
                      className="inline-flex items-center gap-1 rounded border bg-card px-2.5 py-1 text-muted-foreground hover:text-foreground"
                    >
                      Open market
                    </Link>
                    {item.marketRecordPda && (
                      <a
                        href={explorer(`address/${item.marketRecordPda}`)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border bg-card px-2.5 py-1 text-muted-foreground hover:text-primary"
                      >
                        Oracle PDA
                        <ArrowUpRight className="size-3" />
                      </a>
                    )}
                  </div>
                </div>

                <dl className="grid grid-cols-2 gap-2 rounded-md border bg-card/70 px-3 py-2 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-muted-foreground">On-chain council tally</dt>
                    <dd className="mt-0.5 font-medium tabular-nums">
                      {tallies.yes} YES · {tallies.no} NO · {tallies.unknown} abstain ({quorum}/3 quorum)
                    </dd>
                  </div>
                  {item.observationAtUtc && (
                    <div>
                      <dt className="text-muted-foreground">Observation UTC</dt>
                      <dd className="mt-0.5 tabular-nums">{formatTime(item.observationAtUtc)}</dd>
                    </div>
                  )}
                  {item.initialVoteDeadline && (
                    <div>
                      <dt className="text-muted-foreground">Initial vote deadline</dt>
                      <dd className="mt-0.5 tabular-nums">{formatTime(item.initialVoteDeadline)}</dd>
                    </div>
                  )}
                  {item.challengeDeadline ? (
                    <div>
                      <dt className="text-muted-foreground">Challenge deadline</dt>
                      <dd className="mt-0.5 tabular-nums">{formatTime(item.challengeDeadline)}</dd>
                    </div>
                  ) : item.tradingEndAtUtc ? (
                    <div>
                      <dt className="text-muted-foreground">Trading closed</dt>
                      <dd className="mt-0.5 tabular-nums">{formatTime(item.tradingEndAtUtc)}</dd>
                    </div>
                  ) : null}
                </dl>

                {council.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">
                      Oracle Council evaluations &amp; vote status
                    </p>
                    <div className="grid gap-2.5 md:grid-cols-3">
                      {council.map((seat) => (
                        <div
                          key={seat.agentId}
                          className="flex flex-col justify-between space-y-2 rounded-md border bg-card p-3 text-xs"
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-foreground">{seat.agentName}</span>
                              <span
                                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${outcomePillClass(seat.onchainOutcome ?? seat.evaluatedOutcome)}`}
                              >
                                {seat.onchainOutcome
                                  ? `VOTED ${seat.onchainOutcome}`
                                  : seat.evaluatedOutcome
                                    ? `EVAL ${seat.evaluatedOutcome}`
                                    : "PENDING"}
                              </span>
                            </div>

                            <p className="text-[11px] text-muted-foreground">
                              {seat.onchainVoted ? (
                                <span className="text-trading-yes">Confirmed on Solana devnet</span>
                              ) : seat.taskStatus ? (
                                <span className="text-trading-warn">
                                  {label(seat.taskStatus)}
                                  {seat.taskDetail ? ` · ${label(seat.taskDetail)}` : ""}
                                </span>
                              ) : (
                                "Awaiting observation window"
                              )}
                            </p>

                            {seat.rationale && (
                              <p className="rounded bg-background/80 p-2 text-[11px] leading-relaxed text-foreground/90">
                                {seat.rationale}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[11px]">
                            <span className="font-mono text-muted-foreground">
                              {seat.providerId
                                ? `${seat.providerId}${seat.observedValue ? ` · ${seat.observedValue}` : ""}`
                                : "No snapshot yet"}
                            </span>
                            <div className="flex items-center gap-2">
                              {seat.evidenceHash && (
                                <Link
                                  href={`/oracle/evidence/${seat.evidenceHash}`}
                                  className="inline-flex items-center gap-0.5 font-mono text-primary hover:underline"
                                >
                                  {shortHash(seat.evidenceHash)}
                                  <ArrowUpRight className="size-3" />
                                </Link>
                              )}
                              {seat.txSignature && (
                                <a
                                  href={explorer(`tx/${seat.txSignature}`)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-0.5 text-primary hover:underline"
                                >
                                  Tx
                                  <ArrowUpRight className="size-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {item.vigilAudit && (
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
                      item.vigilAudit.settlementMismatch || item.vigilAudit.challengeRecommended
                        ? "border-trading-warn/50 bg-trading-warn/10 text-foreground"
                        : "border-trading-yes/30 bg-trading-yes/5 text-foreground"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {item.vigilAudit.settlementMismatch || item.vigilAudit.challengeRecommended ? (
                        <ShieldAlert className="size-4 shrink-0 text-trading-warn" />
                      ) : (
                        <ShieldCheck className="size-4 shrink-0 text-trading-yes" />
                      )}
                      <span>
                        <strong className="font-semibold">Vigil Independent Audit:</strong>{" "}
                        {item.vigilAudit.summary} · {item.vigilAudit.anomalyCount} anomalies
                      </span>
                    </div>
                    <time
                      dateTime={item.vigilAudit.createdAtUtc}
                      className="text-[11px] tabular-nums text-muted-foreground"
                    >
                      {formatTime(item.vigilAudit.createdAtUtc)}
                    </time>
                  </div>
                )}

                {comms.length > 0 && (
                  <details
                    open={idx === 0}
                    className="rounded-md border bg-card px-3 py-2"
                  >
                    <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <MessageSquareText className="size-3.5 text-primary" />
                        Market agent communication log ({comms.length} recorded events)
                      </span>
                      <span className="text-[11px] text-muted-foreground">Toggle thread</span>
                    </summary>
                    <ol className="mt-2 divide-y border-t pt-1">
                      {comms.map((comm) => (
                        <CommRow key={comm.id} item={comm} hideMarketLink />
                      ))}
                    </ol>
                  </details>
                )}
              </article>
            );
          })}
        </div>
      )}

      {!list.length && (
        <p className="text-sm text-muted-foreground" role="status">
          {query.loading
            ? "Loading cases…"
            : query.error
              ? "Case directory unavailable."
              : filter === "all"
                ? "No governed markets have been published in this stage."
                : "No cases match this filter on this page."}
        </p>
      )}

      {(pages.length > 0 || query.data?.nextCursor) && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={!pages.length}
            onClick={() => setPages((old) => old.slice(0, -1))}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            disabled={!query.data?.nextCursor}
            onClick={() => {
              if (query.data?.nextCursor) setPages((old) => [...old, query.data!.nextCursor!]);
            }}
          >
            Next
          </Button>
        </div>
      )}
    </section>
  );
}

export function TribunalAgentComms({
  marketId,
  compact = false,
}: {
  marketId?: string;
  compact?: boolean;
}) {
  useMarketEvents();
  const stream = useActivityStream();
  const [scope, setScope] = useState<"all" | "oracle" | "pipeline" | "trading">("all");

  const endpoint = `/api/tribunal/communications?limit=${compact ? 20 : 35}&scope=${scope}${
    marketId ? `&marketId=${encodeURIComponent(marketId)}` : ""
  }`;
  const query = useTradingQuery<TribunalCommsResponse>(endpoint);

  // Merge any freshly arrived live SSE events that haven't been polled yet.
  const mergedComms = useMemo(() => {
    const base = query.data?.communications ?? [];
    const seen = new Set(base.map((item) => item.id));
    const extras: TribunalCommItem[] = [];
    for (const ev of stream.events) {
      if (seen.has(ev.id) || ev.type === "AGENT_ATTESTATION_REFRESHED") continue;
      if (marketId && ev.marketId !== marketId) continue;
      const channel: CommChannel =
        ev.type.startsWith("oracle.") || ev.type.startsWith("vigil.")
          ? "oracle"
          : ev.type.startsWith("trade.") || ev.type.startsWith("agent.trade")
            ? "trading"
            : ev.type.startsWith("market.") || ev.type.startsWith("workflow.")
              ? "pipeline"
              : "governance";
      if (scope !== "all" && channel !== scope) continue;
      const citizen = ALL_MURMUR_CITIZENS.find((c) => c.id === ev.agentId);
      const fromName =
        citizen?.name ?? (ev.agentId === "keeper" ? "Keeper" : ev.agentId ?? "Murmur Runtime");
      const fromRole =
        citizen?.roleLabel ?? (ev.agentId === "keeper" ? "Settlement & Trust" : "Runtime");
      extras.push({
        id: ev.id,
        channel,
        fromAgentId: ev.agentId ?? "runtime",
        fromName,
        fromRole,
        toLabel:
          channel === "oracle"
            ? "Oracle Tribunal"
            : channel === "trading"
              ? "PREDICT pm-AMM"
              : "Murmur Village",
        eventType: ev.type,
        badge: (ev.outcome ?? ev.status).toUpperCase(),
        tone:
          ev.status === "confirmed" || ev.status === "completed"
            ? "positive"
            : ev.status === "failed"
              ? "negative"
              : ev.status === "blocked" || ev.status === "abstained"
                ? "warning"
                : "info",
        message: ev.detail ?? ev.summary,
        marketId: ev.marketId,
        marketTitle: null,
        evidenceHash: ev.evidenceHash,
        txSignature: ev.txSignature,
        createdAtUtc: ev.createdAt,
      });
    }
    return [...extras, ...base].sort(
      (a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc),
    );
  }, [query.data?.communications, stream.events, scope, marketId]);

  const roster = query.data?.roster ?? [];

  return (
    <div className="space-y-4">
      {!compact && roster.length > 0 && (
        <section className="space-y-3 rounded-lg border bg-card p-4">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">Oracle Tribunal roster</h2>
              <p className="text-xs text-muted-foreground">
                Live Concordium verification status and latest recorded deliberation across council, auditor, and keeper roles.
              </p>
            </div>
            <Link href="/agents" className="text-xs text-primary hover:underline">
              Full Agent Embassy
            </Link>
          </header>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {roster.map((member) => {
              const verified =
                member.concordiumStatus === "VERIFIED_ACTIVE" ||
                member.concordiumStatus === "RUNTIME_ROLE" ||
                member.concordiumStatus === "NOT_APPLICABLE_SERVICE";
              return (
                <div
                  key={member.agentId}
                  className="flex flex-col justify-between space-y-2 rounded-md border bg-background/50 p-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-foreground">{member.name}</span>
                      <span
                        className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                          verified
                            ? "border-trading-yes/40 bg-trading-yes/10 text-trading-yes"
                            : "border-trading-warn/40 bg-trading-warn/10 text-trading-warn"
                        }`}
                      >
                        {verified && <CheckCircle2 className="size-2.5" />}
                        {member.concordiumStatus === "VERIFIED_ACTIVE"
                          ? "VERIFIED"
                          : member.concordiumStatus === "RUNTIME_ROLE" ||
                              member.concordiumStatus === "NOT_APPLICABLE_SERVICE"
                            ? "ACTIVE"
                            : label(member.concordiumStatus)}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{member.roleLabel}</p>
                    {member.latestMessage ? (
                      <p className="line-clamp-2 text-[11px] text-foreground/85">
                        {member.latestMessage}
                      </p>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">No recent messages recorded.</p>
                    )}
                  </div>
                  <div className="flex items-center justify-between border-t pt-1.5 text-[10px] text-muted-foreground">
                    <span>{member.evaluationsCount} decisions</span>
                    <span>
                      {member.lastActiveAtUtc
                        ? new Date(member.lastActiveAtUtc).toLocaleTimeString()
                        : "idle"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="space-y-3 rounded-lg border bg-card p-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <MessageSquareText className="size-4 text-primary" />
              <h2 className="text-base font-semibold">
                {marketId ? "Case agent communications" : "Live agent communications"}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                <Radio
                  className={`size-3 ${
                    stream.status === "connected" ? "text-trading-yes" : "text-muted-foreground"
                  }`}
                />
                {stream.status === "connected" ? "Live" : "Synced"}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Verified inter-agent handoffs, oracle evaluations, Sentinel approvals, Vigil audits, and on-chain keeper actions.
            </p>
          </div>

          {!marketId && (
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", "All comms"],
                  ["oracle", "Oracle & Vigil"],
                  ["pipeline", "Market pipeline"],
                  ["trading", "Traders"],
                ] as const
              ).map(([key, title]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setScope(key)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    scope === key
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {title}
                </button>
              ))}
            </div>
          )}
        </header>

        {mergedComms.length > 0 ? (
          <ol className="divide-y">
            {mergedComms.map((item) => (
              <CommRow key={item.id} item={item} hideMarketLink={Boolean(marketId)} />
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground" role="status">
            {query.loading
              ? "Loading live agent communications…"
              : query.error
                ? "Agent communications stream unavailable."
                : "No recorded agent communications for this filter yet."}
          </p>
        )}
      </section>
    </div>
  );
}

export function TribunalCase({ id }: { id: string }) {
  useMarketEvents();
  const base = `/api/markets/${encodeURIComponent(id)}`;
  const market = useTradingQuery<{ market: MarketDetail }>(base);
  const resolution = useTradingQuery<MarketResolutionResponse>(
    market.data?.market ? `${base}/resolution` : null,
  );
  const votes = useTradingQuery<{
    votes: Array<{ voter: string; agentId?: string | null; txSignature: string | null }>;
  }>(market.data?.market ? `${base}/oracle-votes` : null);
  const o = resolution.data?.oracle;
  const evidences = resolution.data?.evidences ?? [];

  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
      <Link href="/oracle" className="text-sm text-primary">
        Back to Tribunal
      </Link>
      <h1 className="text-2xl font-semibold">{market.data?.market.title ?? "Oracle case"}</h1>
      {market.data?.market.description && (
        <p className="text-sm text-muted-foreground">{market.data.market.description}</p>
      )}
      <div className="flex flex-wrap gap-4 text-sm text-primary">
        <Link href={`/market/${id}`}>Market and rules</Link>
        <Link href="/agents">Agent Embassy</Link>
      </div>
      {!o && (
        <p role="status" className="text-sm text-muted-foreground">
          {market.error
            ? "This market is unavailable in the current stage."
            : resolution.loading
              ? "Reading on-chain resolution…"
              : "On-chain resolution is unavailable."}
        </p>
      )}
      {o && (
        <>
          {market.data?.market.canonicalRulesText && (
            <details className="rounded-lg border bg-card p-4">
              <summary className="cursor-pointer font-semibold">Committed rules</summary>
              <p className="my-2 break-all text-xs text-muted-foreground">
                {market.data.market.rulesHash}
              </p>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all text-xs">
                {market.data.market.canonicalRulesText}
              </pre>
            </details>
          )}
          <section className="rounded-lg border bg-card p-4">
            <h2 className="font-semibold">Assigned council</h2>
            <p className="my-2 text-sm text-muted-foreground">
              {o.tallies.yes} YES · {o.tallies.no} NO · {o.tallies.unknown} abstained · {o.quorum}{" "}
              matching binary votes required
            </p>
            <ul className="grid gap-2.5 sm:grid-cols-3">
              {o.council.map((wallet, index) => {
                const vote = o.votes?.find((entry) => entry.voter === wallet);
                const voteMeta = votes.data?.votes?.find((entry) => entry.voter === wallet);
                const receipt = voteMeta?.txSignature;
                const seatIds = ["oracle-alpha", "oracle-beta", "oracle-gamma"] as const;
                const agentId = voteMeta?.agentId ?? seatIds[index] ?? null;
                const citizen = ALL_MURMUR_CITIZENS.find((c) => c.id === agentId);
                const seatEvidence = evidences.find((ev) => ev.agentId === agentId);
                return (
                  <li key={wallet} className="space-y-1.5 rounded border bg-background/40 p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium">
                        {citizen?.name ?? `Council seat ${index + 1}`}
                      </p>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${outcomePillClass(vote?.outcome ?? null)}`}
                      >
                        {vote?.outcome === "UNKNOWN"
                          ? "ABSTAINED"
                          : vote?.outcome
                            ? `VOTED ${vote.outcome}`
                            : seatEvidence
                              ? "EVALUATED"
                              : "NO VOTE"}
                      </span>
                    </div>
                    <a
                      href={explorer(`address/${wallet}`)}
                      className="block break-all font-mono text-[11px] text-primary hover:underline"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {wallet}
                    </a>
                    {seatEvidence?.normalizedDecimalValue && (
                      <p className="text-xs text-muted-foreground">
                        Observed {seatEvidence.providerId}: {seatEvidence.normalizedDecimalValue}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-3 text-xs text-primary">
                      {(vote?.evidenceHash || seatEvidence?.evidenceHash) && (
                        <Link
                          href={`/oracle/evidence/${vote?.evidenceHash ?? seatEvidence!.evidenceHash}`}
                          className="hover:underline"
                        >
                          Evidence
                        </Link>
                      )}
                      {receipt && (
                        <a
                          href={explorer(`tx/${receipt}`)}
                          target="_blank"
                          rel="noreferrer"
                          className="hover:underline"
                        >
                          Vote receipt
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
          <OracleLifecyclePanel marketId={resolution.data!.marketId} fallbackOracle={o} />
          {o.settlement === "VERIFIED" && <ConcordiumReceipt marketId={resolution.data!.marketId} />}
          <TribunalAgentComms marketId={resolution.data!.marketId} compact />
          <ActivityHistory marketId={resolution.data!.marketId} title="Raw activity stream" />
        </>
      )}
    </main>
  );
}

export function EvidenceExplorer({ hash }: { hash: string }) {
  const query = useTradingQuery<{
    evidence: {
      marketId: string;
      evidenceHash: string;
      providerId: string;
      kind: string;
      canonicalText: string | null;
      observedAtUtc: string;
      normalizedDecimalValue: string | null;
    };
  }>(`/api/evidence/${hash}`);
  const [verification, setVerification] = useState<{ hash: string; status: string } | null>(null);
  const evidence = query.data?.evidence;
  async function verify() {
    if (!evidence?.canonicalText) return;
    try {
      const bytes = new TextEncoder().encode(evidence.canonicalText);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actual = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      setVerification({
        hash,
        status:
          actual === hash && evidence.evidenceHash === hash
            ? "Canonical bytes match the committed hash."
            : "Hash mismatch.",
      });
    } catch {
      setVerification({ hash, status: "Browser hash verification unavailable." });
    }
  }
  return (
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
      <Link href={evidence ? `/oracle/${evidence.marketId}` : "/oracle"} className="text-sm text-primary">
        Back to Tribunal
      </Link>
      <h1 className="text-2xl font-semibold">Evidence record</h1>
      <code className="block break-all text-sm">{hash}</code>
      {evidence ? (
        <section className="space-y-3 rounded-lg border bg-card p-4">
          <p>
            {evidence.providerId} · {label(evidence.kind)}
          </p>
          <p className="text-sm text-muted-foreground">
            Observed {new Date(evidence.observedAtUtc).toLocaleString()}
            {evidence.normalizedDecimalValue && ` · value ${evidence.normalizedDecimalValue}`}
          </p>
          {evidence.canonicalText ? (
            <>
              <Button variant="outline" onClick={() => void verify()}>
                Verify committed hash
              </Button>
              <p role="status" className="text-sm">
                {verification?.hash === hash ? verification.status : ""}
              </p>
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded border bg-background p-3 text-xs">
                {evidence.canonicalText}
              </pre>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Canonical evidence bytes are unavailable.
            </p>
          )}
        </section>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {query.loading ? "Reading evidence…" : "Evidence is unavailable for this stage."}
        </p>
      )}
    </main>
  );
}
