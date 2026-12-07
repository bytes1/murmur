"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Radio, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mergeActivity, normalizeActivity } from "@/features/activity/activity";
import { ActivityLinks } from "@/features/activity/history";
import { tradingEnv, useTradingQuery } from "@/features/trading/market-data";
import { labelVillageStatus } from "../activity/market-follow";
import { momentTarget, villageMoment, type VillageMoment } from "../activity/moments";
import { getHubById } from "../config/hub-registry";
import type { RuntimeVillageDataState } from "../hooks/use-runtime-village-data";
import { useVillageStore } from "../stores/use-village-store";
import type { VillageMarketBoardSnapshot } from "../types/village";

function MomentDetails({ moment }: { moment: VillageMoment }) {
  const { activity, label, speaker, handoff, hubId } = moment;
  const follow = useVillageStore((state) => state.setFollowedMarket);
  const followCitizen = useVillageStore((state) => state.setFollowedCitizenId);
  const view = useVillageStore((state) => state.viewMode);
  const target = momentTarget(moment);

  return <article className="space-y-1.5 rounded-lg border border-slate-700 bg-slate-900/80 p-3">
    <p className="font-semibold text-white">{speaker} · {label}</p>
    {handoff && <p className="flex flex-wrap items-center gap-1 font-medium text-emerald-200">
      {handoff.fromName} <ArrowRight aria-hidden className="size-3" /> {speaker}
      <span className="text-slate-400">· Workflow handoff</span>
    </p>}
    <p className="text-slate-300">{getHubById(hubId)?.name} · <time dateTime={activity.createdAt}>{new Date(activity.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time></p>
    {activity.detail && <p className="break-words text-amber-100">{/^[A-Z0-9_]+$/.test(activity.detail) ? labelVillageStatus(activity.detail) : activity.detail}</p>}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <ActivityLinks item={activity} />
      {activity.workflowId && activity.sourceEventId && <Link className="text-cyan-200 underline" href={`/news-guild?workflowId=${encodeURIComponent(activity.workflowId)}`}>Source evidence</Link>}
      {target && <button type="button" className="text-emerald-200 underline" onClick={() => {
        follow(target);
        if (view === "3d" && activity.agentId) followCitizen(activity.agentId);
      }}>Follow workflow</button>}
    </div>
  </article>;
}

export function VillageWorkflowPanel({ runtimeData, onClose }: {
  runtimeData: RuntimeVillageDataState;
  onClose?: () => void;
}) {
  const inspected = useVillageStore((state) => state.inspectedMoment);
  const inspect = useVillageStore((state) => state.inspectMoment);
  const watching = useVillageStore((state) => state.watchNextMoment);
  const watch = useVillageStore((state) => state.setWatchNextMoment);
  const setReplay = useVillageStore((state) => state.setReplayMoment);
  const reducedMotion = useVillageStore((state) => state.reducedMotion);
  const [replay, setReplayRun] = useState<{ id: string; title: string; reason?: string | null } | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const recent = useMemo(() => runtimeData.recentActivity.flatMap((event) => {
    const moment = villageMoment(event);
    return moment ? [moment] : [];
  }), [runtimeData.recentActivity]);
  const board = useTradingQuery<VillageMarketBoardSnapshot>("/api/village/market-board");
  const latestRun = board.data?.stage === tradingEnv.appStage ? board.data.runs[0] : undefined;
  const latestWorkflow = recent.find(({ activity }) => activity.workflowId)?.activity.workflowId;
  const history = useTradingQuery<{ events: unknown[] }>(replay ? `/api/activity?limit=50&workflowId=${encodeURIComponent(replay.id)}` : null);
  const steps = useMemo(() => {
    if (!replay) return [];
    const persisted = (history.data?.events ?? []).flatMap((raw) => {
      const event = normalizeActivity(raw, tradingEnv.appStage);
      return event?.workflowId === replay.id ? [event] : [];
    });
    return mergeActivity(persisted, runtimeData.recentActivity.filter((event) => event.workflowId === replay.id))
      .events.slice().reverse().flatMap((event) => {
        const moment = villageMoment(event);
        return moment ? [moment] : [];
      });
  }, [history.data, replay, runtimeData.recentActivity]);
  const step = steps[index] ?? null;
  const nextStepId = steps[index + 1]?.activity.id;

  useEffect(() => {
    setReplay(step);
    return () => setReplay(null);
  }, [setReplay, step]);

  useEffect(() => {
    if (!playing || !nextStepId) return;
    const timer = setTimeout(() => setIndex(index + 1), 2400);
    return () => clearTimeout(timer);
  }, [index, nextStepId, playing]);

  function beginReplay() {
    const id = latestRun?.id ?? latestWorkflow;
    if (!id) return;
    watch(false);
    setReplayRun({ id, title: latestRun?.title ?? "Last discovery run", reason: latestRun?.reason });
    setIndex(0);
    setPlaying(!reducedMotion);
  }

  return <section aria-label="Village workflow activity" className="space-y-3 rounded-xl border border-slate-700 bg-[#08101c]/95 p-3 text-xs text-slate-200 shadow-xl">
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-semibold text-white"><Radio className="size-4 text-emerald-300" />Village activity</h2>
      {onClose && <button type="button" aria-label="Close village activity" onClick={onClose}><X className="size-4" /></button>}
    </div>
    {replay ? <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded bg-violet-400/15 px-2 py-1 font-medium text-violet-200">Replay{step && ` · ${index + 1} of ${steps.length}`}</span>
        <button type="button" className="text-cyan-200 underline" onClick={() => setReplayRun(null)}>Return to live</button>
      </div>
      <div className="space-y-2" aria-live="polite">
        <p className="break-words font-medium">{replay.title}</p>
        {step ? <MomentDetails moment={step} /> : <p className="text-slate-300">{history.loading ? "Reading workflow history…" : history.error ? "Workflow history is unavailable." : "No steps recorded for this run."}</p>}
        {replay.reason && !nextStepId && !history.loading && !step?.activity.detail && <p className="text-amber-200">{labelVillageStatus(replay.reason)}</p>}
      </div>
      {!!steps.length && <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="xs" aria-label="Previous replay step" disabled={index === 0} onClick={() => { setPlaying(false); setIndex(index - 1); }}><ChevronLeft /></Button>
        <Button variant="outline" size="xs" onClick={() => {
          if (!nextStepId) { setIndex(0); setPlaying(!reducedMotion); }
          else setPlaying(!playing);
        }}>{!nextStepId ? "Restart" : playing ? "Pause" : "Play"}</Button>
        <Button variant="outline" size="xs" aria-label="Next replay step" disabled={!nextStepId} onClick={() => { setPlaying(false); setIndex(index + 1); }}><ChevronRight /></Button>
      </div>}
    </> : <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="xs" aria-pressed={watching} onClick={() => watch(!watching)}>{watching ? "Cancel watch" : "Watch next"}</Button>
        <Button variant="outline" size="xs" disabled={!latestRun && !latestWorkflow} onClick={beginReplay}><RotateCcw />Replay last run</Button>
      </div>
      {watching && <p role="status" className="text-emerald-200">Waiting for the next live workflow update.</p>}
      {inspected && <MomentDetails moment={inspected} />}
      {recent.length ? <ul className="max-h-[32vh] space-y-1 overflow-y-auto">
        {recent.slice(0, 14).map((moment) => <li key={moment.activity.id}>
          <button type="button" aria-pressed={inspected?.activity.id === moment.activity.id} onClick={() => inspect(moment)}
            className="flex w-full items-start justify-between gap-3 rounded-md px-2 py-1.5 text-left hover:bg-slate-800 aria-pressed:bg-slate-800">
            <span className="min-w-0 break-words">{moment.speaker} · {moment.label}</span>
            <span className="shrink-0 text-slate-400">{getHubById(moment.hubId)?.shortName}</span>
          </button>
        </li>)}
      </ul> : <p className="text-slate-300">{runtimeData.status === "offline" ? "Live activity is unavailable." : "No recorded workflow activity yet."}</p>}
    </>}
  </section>;
}
