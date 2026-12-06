"use client";

import { useTradingQuery } from "./market-data";

interface OracleHealthPayload {
  status: string;
  discoveryEnabled: boolean;
  evaluationEnabled: boolean;
  autonomousExecutionEnabled: boolean;
  unresolvedMarkets: number;
  disputedOrEscalatedMarkets: number;
  criticalMismatchIncidents: number;
  releaseReadiness?: {
    runtimeStage: string;
    releaseReady: boolean;
    recommendation: string;
  };
}

export function OracleStatusBoard() {
  const health = useTradingQuery<OracleHealthPayload>("/api/oracle/health");
  const data = health.data;

  if (health.loading && !data) {
    return (
      <p className="text-xs text-muted-foreground">
        Checking live runtime oracle health…
      </p>
    );
  }
  if (!data) {
    return (
      <p className="text-xs text-muted-foreground">
        Runtime oracle health endpoint is currently offline. No fabricated votes,
        evidence hashes, or dispute outcomes are displayed.
      </p>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
      <div className="rounded border bg-background/60 p-2.5">
        <p className="text-muted-foreground">Unresolved markets</p>
        <p className="mt-0.5 text-base font-semibold tabular-nums">
          {data.unresolvedMarkets}
        </p>
      </div>
      <div className="rounded border bg-background/60 p-2.5">
        <p className="text-muted-foreground">Disputed / escalated</p>
        <p className="mt-0.5 text-base font-semibold tabular-nums">
          {data.disputedOrEscalatedMarkets}
        </p>
      </div>
      <div className="rounded border bg-background/60 p-2.5">
        <p className="text-muted-foreground">Mismatch incidents</p>
        <p className="mt-0.5 text-base font-semibold tabular-nums">
          {data.criticalMismatchIncidents}
        </p>
      </div>
      <div className="rounded border bg-background/60 p-2.5">
        <p className="text-muted-foreground">Release gate</p>
        <p className="mt-0.5 font-mono text-xs font-semibold">
          {data.releaseReadiness?.releaseReady ? "READY" : "QA GATED"}
        </p>
      </div>
    </div>
  );
}
