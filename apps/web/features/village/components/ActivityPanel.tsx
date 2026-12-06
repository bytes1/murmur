"use client";

import { Activity, Cpu, Radio, Shield, X } from "lucide-react";
import { ActivityLinks } from "@/features/activity/history";
import { Badge } from "@/components/ui/badge";
import { AgentIdentityBadge } from "@/features/agents";
import {
  getCitizenConfigById,
  VILLAGE_EXECUTION_AGENTS,
  VILLAGE_SUPPORTING_SERVICES,
} from "../config/agent-registry";
import type { RuntimeVillageDataState } from "../hooks/use-runtime-village-data";
import { useVillageStore } from "../stores/use-village-store";

interface ActivityPanelProps {
  runtimeData: RuntimeVillageDataState;
}

/**
 * Collapsible side panel listing all 12 Murmur citizens (strictly separating
 * the 7 execution agents from the 5 non-signing services) alongside real
 * runtime `/api/activity` events (or honest offline/ambient status).
 */
export function ActivityPanel({ runtimeData }: ActivityPanelProps) {
  const open = useVillageStore((s) => s.activityPanelOpen);
  const setOpen = useVillageStore((s) => s.setActivityPanelOpen);
  const citizenSnapshots = useVillageStore((s) => s.citizenSnapshots);
  const setSelectedCitizenId = useVillageStore((s) => s.setSelectedCitizenId);

  if (!open) return null;

  const snapById = new Map(citizenSnapshots.map((s) => [s.id, s]));

  return (
    <aside className="pointer-events-auto absolute top-1 right-0 bottom-2 z-30 flex w-80 max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#08101c]/95 shadow-2xl backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-semibold text-white">
            Citizens & Activity
          </span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close activity panel"
          className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-3.5">
        {/* Runtime status banner */}
        <div className="rounded-lg border border-slate-800 bg-[#050a12]/80 p-2.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
              <Radio
                className={`h-3 w-3 ${
                  runtimeData.status === "connected"
                    ? "text-emerald-400"
                    : "text-amber-400"
                }`}
              />
              Runtime Feed
            </span>
            <Badge
              variant="outline"
              className="font-mono text-[9px] uppercase text-slate-300"
            >
              {runtimeData.status === "connected"
                ? `Live · ${runtimeData.config?.runtimeStage ?? "qa"}`
                : runtimeData.status === "recovering" ? "Reconnecting" : runtimeData.status === "loading" ? "Connecting" : "Offline · Ambient patrol"}
            </Badge>
          </div>
          <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
            {runtimeData.status === "connected"
              ? "Recorded runtime activity appears here as it arrives."
              : "Showing any previously received activity. Citizens can still follow ambient routes."}
          </p>
        </div>

        {/* 7 Execution Agents */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-emerald-300">
              <Shield className="h-3 w-3" />
              Execution Agents ({VILLAGE_EXECUTION_AGENTS.length})
            </span>
            <span className="font-mono text-[9px] text-slate-500">
              Dedicated Wallets
            </span>
          </div>
          <div className="space-y-1">
            {VILLAGE_EXECUTION_AGENTS.map((agent) => {
              const snap = snapById.get(agent.id);
              const runtimeAgent = runtimeData.agentsById.get(agent.id);
              return (
                <button
                  key={agent.id}
                  type="button"
                  aria-label={`Inspect ${agent.name}`}
                  onClick={() => setSelectedCitizenId(agent.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800/90 bg-slate-900/60 px-2.5 py-1.5 text-left transition hover:border-emerald-500/50 hover:bg-slate-900"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: agent.primaryHex }}
                      />
                      <span className="truncate text-xs font-medium text-slate-100">
                        {agent.name}
                      </span>
                    </div>
                    <p className="truncate text-[10px] text-slate-400">
                      {snap?.activityLabel ?? agent.roleLabel}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <AgentIdentityBadge
                      kind="execution_agent"
                      state={
                        runtimeAgent?.trust?.lifecycleState ??
                        runtimeAgent?.concordiumStatus ??
                        (runtimeData.status === "offline"
                          ? "UNAVAILABLE"
                          : "UNREGISTERED")
                      }
                      badgeStatus={runtimeAgent?.trust?.badgeStatus}
                      active={runtimeAgent?.active ?? true}
                      compact
                    />
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                      {agent.capability}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 5 Supporting Workflow Services */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              <Cpu className="h-3 w-3" />
              Supporting Services ({VILLAGE_SUPPORTING_SERVICES.length})
            </span>
            <span className="font-mono text-[9px] text-slate-500">
              No Signing Key
            </span>
          </div>
          <div className="space-y-1">
            {VILLAGE_SUPPORTING_SERVICES.map((svc) => {
              const snap = snapById.get(svc.id);
              return (
                <button
                  key={svc.id}
                  type="button"
                  aria-label={`Inspect ${svc.name}`}
                  onClick={() => setSelectedCitizenId(svc.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/40 px-2.5 py-1.5 text-left transition hover:border-slate-600 hover:bg-slate-900/80"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: svc.primaryHex }}
                      />
                      <span className="truncate text-xs font-medium text-slate-200">
                        {svc.name}
                      </span>
                    </div>
                    <p className="truncate text-[10px] text-slate-400">
                      {snap?.activityLabel ?? svc.roleLabel}
                    </p>
                  </div>
                  <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
                    SVC
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Recent verified runtime activity (never fabricated) */}
        <section className="space-y-1.5 border-t border-slate-800 pt-3">
          <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
            Recent Public Events
          </span>
          {runtimeData.recentActivity.length > 0 ? (
            <div className="space-y-1.5">
              {runtimeData.recentActivity.slice(0, 6).map((item) => {
                const actor = item.agentId
                  ? getCitizenConfigById(item.agentId)
                  : undefined;
                const runtimeActor = item.agentId
                  ? runtimeData.agentsById.get(item.agentId)
                  : undefined;
                return (
                  <div
                    key={item.id}
                    className="rounded-md border border-slate-800/80 bg-[#050a12]/70 p-2 text-[10px]"
                  >
                    <div className="flex items-center justify-between gap-1 font-mono text-[9px] text-slate-500">
                      <span className="truncate">{item.type}</span>
                      <span>{item.status} · #{item.sequence}</span>
                    </div>
                    {actor ? (
                      <div className="mt-1 flex items-center gap-1.5">
                        <span className="font-medium text-slate-200">
                          {actor.name}
                        </span>
                        <AgentIdentityBadge
                          kind={actor.kind}
                          state={
                            runtimeActor?.trust?.lifecycleState ??
                            runtimeActor?.concordiumStatus
                          }
                          badgeStatus={runtimeActor?.trust?.badgeStatus}
                          active={runtimeActor?.active ?? true}
                          compact
                        />
                      </div>
                    ) : null}
                    <p className="mt-0.5 text-slate-300">{item.summary}</p>
                    <ActivityLinks item={item} />
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="rounded-md border border-dashed border-slate-800 p-2.5 text-[10px] text-slate-500">
              No public autonomous activity events published yet. Murmur never
              synthesizes fake trades, votes, or activity feed items.
            </p>
          )}
        </section>
      </div>
    </aside>
  );
}
