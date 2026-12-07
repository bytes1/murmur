"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Clock3, X } from "lucide-react";
import { mergeActivity, normalizeActivity } from "@/features/activity/activity";
import { ActivityLinks } from "@/features/activity/history";
import { tradingEnv, useTradingClock, useTradingQuery } from "@/features/trading/market-data";
import { labelVillageStatus, matchesMarketActivity } from "../activity/market-follow";
import { getCitizenConfigById } from "../config/agent-registry";
import type { RuntimeVillageDataState } from "../hooks/use-runtime-village-data";
import { useVillageStore } from "../stores/use-village-store";
import type { RuntimeAgentSnapshot, VillageMarketBoardSnapshot, VillageMarketFollow } from "../types/village";

function localTime(value: string) {
  return new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

export function VillageMarketBoard({ runtimeData, onClose }: {
  runtimeData: RuntimeVillageDataState;
  onClose?: () => void;
}) {
  const followed = useVillageStore((s) => s.followedMarket);
  const follow = useVillageStore((s) => s.setFollowedMarket);
  const response = useTradingQuery<VillageMarketBoardSnapshot>("/api/village/market-board");
  const board = response.data?.stage === tradingEnv.appStage ? response.data : undefined;
  const runs = board?.runs ?? [];
  const followedRun = followed ? runs.find((run) =>
    run.id === followed.workflowId || (followed.marketId && run.marketId === followed.marketId)) : undefined;
  const workflowId = followed?.workflowId ?? followedRun?.id;
  const marketId = followed?.marketId ?? followedRun?.marketId ?? undefined;
  const sourceEventId = followed?.sourceEventId ?? followedRun?.sourceEventId ?? undefined;
  const markets = runtimeData.markets;
  const market = markets.find((row) => row.id === marketId);
  const workflowHistory = useTradingQuery<{ events: unknown[] }>(workflowId ? `/api/activity?limit=50&workflowId=${encodeURIComponent(workflowId)}` : null);
  const marketHistory = useTradingQuery<{ events: unknown[] }>(marketId ? `/api/activity?limit=50&marketId=${encodeURIComponent(marketId)}` : null);
  const items = useMemo(() => {
    if (!followed) return [];
    const target = { ...followed, workflowId, marketId, sourceEventId };
    const history = [...workflowHistory.data?.events ?? [], ...marketHistory.data?.events ?? []].flatMap((raw) => {
      const item = normalizeActivity(raw, tradingEnv.appStage);
      return item ? [item] : [];
    });
    return mergeActivity(history, runtimeData.recentActivity).events.filter((item) => matchesMarketActivity(item, target)).slice(0, 18).reverse();
  }, [followed, marketId, marketHistory.data, runtimeData.recentActivity, sourceEventId, workflowId, workflowHistory.data]);
  function select(target: VillageMarketFollow) {
    follow(target);
  }
  const next = board?.schedules[0];

  return (
    <section aria-label="Town Hall market board" className="pointer-events-auto rounded-xl border border-slate-700 bg-[#08101c]/95 p-3 text-xs text-slate-200 shadow-xl">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">{followed ? "Market journey" : "Town Hall market board"}</h2>
        <div className="flex items-center gap-3">
          {followed && <button type="button" onClick={() => follow(null)} className="text-cyan-300 underline">Back to board</button>}
          {onClose && <button type="button" onClick={onClose} aria-label="Close market board"><X className="size-4" /></button>}
        </div>
      </header>
      {followed ? (
        <>
          <p className="mt-2 font-medium">{market?.title ?? followedRun?.title ?? followed.title}</p>
          {market && <Link href={`/market/${market.id}`} className="text-cyan-300 underline">Open market</Link>}
          {items.length ? <ol className="mt-2 max-h-[36vh] space-y-2 overflow-y-auto">
            {items.map((item) => <li key={item.id} className="space-y-1 border-l border-slate-700 pl-3">
              <p className="font-medium">{getCitizenConfigById(item.agentId ?? "")?.name ?? "Runtime"} · {item.summary}</p>
              <p className="text-slate-400">{labelVillageStatus(item.status)} · {localTime(item.createdAt)}</p>
              {item.detail && <p>{item.detail}</p>}
              <ActivityLinks item={market ? item : { ...item, marketId: null }} />
            </li>)}
          </ol> : <p className="mt-2 text-slate-400">{workflowHistory.error || marketHistory.error ? "Timeline is temporarily unavailable." : "Waiting for recorded activity."}</p>}
        </>
      ) : (
        <>
          <p className="mt-2 flex items-center gap-1.5 text-slate-300"><Clock3 className="size-3.5" />
            {next ? `Next configured slot · ${labelVillageStatus(next.category)} · ${localTime(next.nextSlotAtUtc)}`
              : response.loading ? "Reading schedule…" : board?.discoveryEnabled === false ? "Scheduled discovery is disabled." : "Schedule status unavailable."}
          </p>
          {board && board.schedules.length > 1 && <details className="mt-1 text-slate-300">
            <summary className="cursor-pointer text-cyan-300">All discovery schedules</summary>
            <ul className="space-y-1 pt-1">{board.schedules.map((slot) =>
              <li key={slot.category}>{labelVillageStatus(slot.category)} · {localTime(slot.nextSlotAtUtc)}</li>)}</ul>
          </details>}
          <div className="mt-2 max-h-[34vh] space-y-2 overflow-y-auto">
            {runs.length ? runs.map((run) => (
              <div key={run.id} className="flex items-start justify-between gap-3 rounded-md border border-slate-800 p-2">
                <div className="min-w-0">
                  <p className="break-words font-medium">{run.title ?? (run.category ? `${labelVillageStatus(run.category)} discovery` : "Discovery run")}</p>
                  <p className="text-slate-300">{labelVillageStatus(run.status)} · {localTime(run.slotAtUtc ?? run.updatedAt)}</p>
                  {run.reason && <p className="text-amber-200">{labelVillageStatus(run.reason)}</p>}
                </div>
                <button type="button" className="shrink-0 text-cyan-300 underline" onClick={() => select({
                  title: run.title ?? "Discovery run", workflowId: run.id, marketId: run.marketId ?? undefined,
                  sourceEventId: run.sourceEventId ?? undefined,
                })}>{run.marketId ? "Follow market" : "Follow run"}</button>
              </div>
            )) : <p className="text-slate-400">{response.error ? "Run history is temporarily unavailable." : "No discovery runs recorded yet."}</p>}
            {markets.filter((row) => !runs.some((run) => run.marketId === row.id)).slice(0, 6).map((row) =>
              <div className="flex items-start justify-between gap-3 rounded-md border border-slate-800 p-2" key={row.id}>
                <p className="min-w-0 break-words">{row.title}</p>
                <button type="button" className="shrink-0 text-cyan-300 underline" onClick={() => select({
                  title: row.title, marketId: row.id, sourceEventId: row.proposal?.sourceEventId ?? undefined,
                })}>Follow market</button>
              </div>)}
          </div>
        </>
      )}
    </section>
  );
}

export function VillageOraclePreview({ runtimeData }: { runtimeData: RuntimeVillageDataState }) {
  const followedMarketId = useVillageStore((s) => s.followedMarket?.marketId);
  const now = useTradingClock(1_000);
  const cases = runtimeData.markets.filter((row) => row.marketRecordPda && row.onchainStatus !== "SETTLED");
  const current = cases.find((row) => row.id === followedMarketId) ??
    [...cases].sort((a, b) => Date.parse(a.observationAtUtc) - Date.parse(b.observationAtUtc)).find((row) => Date.parse(row.observationAtUtc) >= now) ?? cases[0];
  const history = useTradingQuery<{ events: unknown[] }>(current ? `/api/activity?limit=30&marketId=${encodeURIComponent(current.id)}` : null);
  if (!current) return <p className="mt-2 text-xs text-slate-300">{runtimeData.status === "offline" ? "Oracle cases unavailable." : "No open governed cases in the market feed."}</p>;
  const seconds = Math.max(0, Math.ceil((Date.parse(current.observationAtUtc) - now) / 1000));
  const recorded = (history.data?.events ?? []).flatMap((raw) => {
    const item = normalizeActivity(raw, tradingEnv.appStage);
    return item ? [item] : [];
  });
  const votes = mergeActivity(recorded, runtimeData.recentActivity).events
    .filter((item) => item.marketId === current.id && item.type === "oracle.vote_confirmed" && item.status === "confirmed");
  return <section className="mt-3 space-y-1 rounded-lg border border-slate-700 p-2 text-xs text-slate-200">
    <h3 className="font-semibold">{current.title}</h3>
    <p>{!now ? localTime(current.observationAtUtc) : seconds > 0
      ? `Observation in ${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m ${seconds % 60}s`
      : `Observation time reached · ${labelVillageStatus(current.onchainStatus)}`}</p>
    {votes.map((vote) => <div key={vote.id}>{getCitizenConfigById(vote.agentId ?? "")?.name ?? "Oracle"} · {vote.outcome ?? "Confirmed vote"}<ActivityLinks item={vote} /></div>)}
    <Link className="text-cyan-300 underline" href={`/oracle/${current.id}`}>Open Tribunal case</Link>
  </section>;
}

export function VillageTrustReceipts({ agent }: { agent?: RuntimeAgentSnapshot }) {
  const trust = agent?.trust;
  if (!trust) return null;
  return <div className="mt-2 space-y-1 rounded-md border border-slate-700 p-2 text-xs text-slate-200">
    {trust.tokenId && <p>Concordium token #{trust.tokenId} · {labelVillageStatus(trust.dimensions.registryStatus)}</p>}
    <p>Solana attestation · {labelVillageStatus(trust.dimensions.attestationStatus)}</p>
    <p>{trust.dimensions.executionEligible ? "Eligible for the assigned capability" : "Execution restricted"}</p>
    <div className="flex flex-wrap gap-x-3 text-cyan-300 underline">
      {trust.explorer.concordiumRegistrationTxUrl && <a href={trust.explorer.concordiumRegistrationTxUrl} target="_blank" rel="noreferrer">Registration receipt</a>}
      {trust.explorer.concordiumBindingTxUrl && <a href={trust.explorer.concordiumBindingTxUrl} target="_blank" rel="noreferrer">Wallet binding</a>}
      {trust.explorer.solanaAttestationUrl && <a href={trust.explorer.solanaAttestationUrl} target="_blank" rel="noreferrer">Solana attestation</a>}
      {trust.cardUrl && <a href={trust.cardUrl} target="_blank" rel="noreferrer">Agent Card</a>}
    </div>
  </div>;
}
