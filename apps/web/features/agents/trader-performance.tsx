"use client";

import Link from "next/link";
import { useState } from "react";
import { formatMicroToHuman } from "@murmur/core";
import { explorer, useTradingQuery } from "@/features/trading/market-data";

type Performance = {
  strategy: string;
  activity: { volume: string; fees: string; count: number } | null;
  balance: { solLamports: string; collateralMicro: string } | null;
  positions: { marketId: string; title: string; yesSharesRaw: string; noSharesRaw: string }[] | null;
  nextEvaluationAt: string | null;
  counts: Array<{ status: string; _count: { _all: number } }>;
  decisions: Array<{ id: string; marketId: string; status: string; reason: string | null; createdAt: string; confirmedSignature: string | null;
    marketYesPriceBps: number | null; previewEdgeBps: number | null;
    recommendation: null | { action: string; estimatedYesProbabilityBps: number; publicRationale: string; evidenceIds: string[] } }>;
  trades: Array<{ marketId: string; signature: string; instructionIndex: number; innerInstructionIndex: number; direction: string }>;
};
const amount = (value: string, decimals = 6) => formatMicroToHuman(BigInt(value), decimals, { trimTrailingZeros: true });
const statusLabel = (value: string) => value.toLowerCase().replaceAll("_", " ");

export function TraderPerformance({ agentId, wallet }: { agentId: "bull" | "bear"; wallet: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const { data, error, loading } = useTradingQuery<Performance>(expanded ? `/api/analytics/agents/${agentId}/performance` : null);
  return <details className="rounded-md border bg-background/50 p-2.5" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">Trading activity</summary>
    <div className="mt-2 space-y-2">
      <p className="text-muted-foreground">{agentId === "bull" ? "Evidence-driven momentum" : "Contrarian probability analysis"}</p>
      {loading && <p>Reading trading records…</p>}
      {error && <p>Trading records are unavailable.</p>}
      {data?.counts && <>
        <p>{data.balance ? `${amount(data.balance.solLamports, 9)} SOL · ${amount(data.balance.collateralMicro)} mUSDC` : "Live balance unavailable"}</p>
        <p>{data.activity?.count ?? 0} finalized trades · {amount(data.activity?.volume ?? "0")} mUSDC volume · {amount(data.activity?.fees ?? "0")} mUSDC fees</p>
        <p>{data.counts.reduce((n, row) => n + row._count._all, 0)} evaluations
          {data.counts.some((row) => row.status === "HOLD") && ` · ${data.counts.find((row) => row.status === "HOLD")?._count._all} holds`}
          {data.counts.some((row) => row.status === "REJECTED") && ` · ${data.counts.find((row) => row.status === "REJECTED")?._count._all} rejected`}
          {data.counts.some((row) => row.status === "BLOCKED") && ` · ${data.counts.find((row) => row.status === "BLOCKED")?._count._all} blocked`}</p>
        {data.nextEvaluationAt && <p>Next scheduled evaluation <time dateTime={data.nextEvaluationAt}>{new Date(data.nextEvaluationAt).toLocaleString()}</time></p>}
        {data.positions ? <div>
          <p>{data.positions.length} active {data.positions.length === 1 ? "position" : "positions"}</p>
          {data.positions.slice(0, 5).map((position) => <p key={position.marketId}>
            <Link className="text-primary" href={`/market/${position.marketId}`}>{position.title}</Link>
            {` · ${amount(position.yesSharesRaw)} YES · ${amount(position.noSharesRaw)} NO`}
          </p>)}
        </div> : <p className="text-muted-foreground">Live positions unavailable.</p>}
        {data.decisions.length > 0 && <ul className="space-y-2 border-t pt-2">
          {data.decisions.slice(0, 6).map((decision) => <li key={decision.id}>
            <Link href={`/market/${decision.marketId}`} className="font-medium text-primary">
              {decision.recommendation ? `${statusLabel(decision.recommendation.action)} · YES estimate ${(decision.recommendation.estimatedYesProbabilityBps / 100).toFixed(1)}%` : "Market evaluation"}
            </Link>
            <span className="ml-2 text-muted-foreground">{statusLabel(decision.status)}</span>
            <time className="ml-2 text-muted-foreground" dateTime={decision.createdAt}>{new Date(decision.createdAt).toLocaleString()}</time>
            {decision.marketYesPriceBps != null && <p className="text-muted-foreground">AMM YES {(decision.marketYesPriceBps / 100).toFixed(1)}%
              {decision.previewEdgeBps != null && ` · quoted edge ${(decision.previewEdgeBps / 100).toFixed(2)}%`}</p>}
            {decision.reason && <p className="text-muted-foreground">{statusLabel(decision.reason)}</p>}
            {decision.recommendation?.publicRationale && <p>{decision.recommendation.publicRationale}</p>}
            {decision.recommendation?.evidenceIds.length ? <p className="break-all text-muted-foreground" title={decision.recommendation.evidenceIds.join(", ")}>
              Evidence {decision.recommendation.evidenceIds.map((id) => id.slice(0, 10)).join(", ")}</p> : null}
            {decision.confirmedSignature && <a className="text-primary" href={explorer(`tx/${decision.confirmedSignature}`)} target="_blank" rel="noreferrer">Confirmed signature</a>}
          </li>)}
        </ul>}
        {data.trades.length > 0 && <div className="space-y-1 border-t pt-2">
          {data.trades.map((trade) => <div className="flex flex-wrap gap-x-2" key={`${trade.signature}:${trade.instructionIndex}:${trade.innerInstructionIndex}`}>
            <a href={explorer(`tx/${trade.signature}`)} className="text-primary" target="_blank" rel="noreferrer">{statusLabel(trade.direction)} · finalized</a>
            <Link href={`/market/${trade.marketId}`} className="text-primary">Market</Link>
          </div>)}
        </div>}
        {wallet && <a className="text-primary" href={explorer(`address/${wallet}`)} target="_blank" rel="noreferrer">Agent wallet on Solana Explorer</a>}
        <p className="text-muted-foreground">Overall P&L is unavailable without complete wallet history.</p>
      </>}
    </div>
  </details>;
}
