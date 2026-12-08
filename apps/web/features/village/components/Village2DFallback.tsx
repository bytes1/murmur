"use client";

import { CitizenProfilePanel } from "./CitizenProfilePanel";
import { VillageMarketBoard, VillageOraclePreview, VillageTrustReceipts } from "./VillageMarketBoard";

import Link from "next/link";
import { ArrowRight, Compass, Cpu, Shield, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActivityHistory } from "@/features/activity/history";
import {
  VILLAGE_EXECUTION_AGENTS,
  VILLAGE_SUPPORTING_SERVICES,
} from "../config/agent-registry";
import { ENABLED_HUBS } from "../config/hub-registry";
import { WORLD_CONFIG } from "../config/world-config";
import type { RuntimeVillageDataState } from "../hooks/use-runtime-village-data";
import { useVillageStore } from "../stores/use-village-store";

import { VillageMapLandscape } from "./VillageMapLandscape";
import { VillageWorkflowPanel } from "./VillageWorkflowPanel";
import { useVisibleVillageMoments } from "../hooks/use-visible-village-moments";

interface Village2DFallbackProps {
  runtimeData: RuntimeVillageDataState;
  compact?: boolean;
}

const SVG_SIZE = 320;
const SVG_CENTER = SVG_SIZE / 2;
const SVG_SCALE = (SVG_SIZE / 2 - 28) / (WORLD_CONFIG.walkableRadius + 1);

function toSvg(x: number, z: number) {
  return {
    x: SVG_CENTER + x * SVG_SCALE,
    y: SVG_CENTER + z * SVG_SCALE,
  };
}

/**
 * Full responsive 2D village map & district directory for mobile, low-GPU,
 * accessibility, or WebGL fallback sessions — derived from the exact same
 * `HUB_REGISTRY` and citizen definitions as the 3D scene.
 */
export function Village2DFallback({
  runtimeData,
  compact = false,
}: Village2DFallbackProps) {
  const selectedHubId = useVillageStore((s) => s.selectedHubId);
  const setSelectedHubId = useVillageStore((s) => s.setSelectedHubId);
  const selectCitizen = useVillageStore((s) => s.setSelectedCitizenId);
  const openConversation = useVillageStore((s) => s.setConversationAgentId);
  const setViewMode = useVillageStore((s) => s.setViewMode);
  const webglError = useVillageStore((s) => s.webglError);
  const setWebglError = useVillageStore((s) => s.setWebglError);
  const { moments, replaying, pulse } = useVisibleVillageMoments();

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-[#070d17] p-4 pb-16 sm:p-6 sm:pb-16">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#0b1322] p-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Compass className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-white">
                Village Map
              </h2>
              <Badge
                variant="outline"
                className="font-mono text-[10px] text-emerald-300"
              >
                {ENABLED_HUBS.length} Districts · 12 Citizens
              </Badge>
            </div>
            <p className="text-xs text-slate-400">
              {webglError
                ? "The 3D view paused. You can still explore districts and citizens here."
                : "Select a district to explore."}
            </p>
          </div>
          {!compact && <Button type="button" variant="outline" size="sm" onClick={() => openConversation("atlas")}>
            Chat with agents
          </Button>}
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setWebglError(null);
              setViewMode("3d");
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Switch to 3D Village
          </Button>
        </div>

        {!compact && <VillageWorkflowPanel runtimeData={runtimeData} />}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_1fr]">
          {/* Interactive 2D Vector Village Map */}
          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-[#0b1322] p-4">
            <svg
              viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
              className="h-auto w-full max-w-[320px]"
              role="img"
              aria-label="Murmur Village 2D District Map"
            >
              <VillageMapLandscape center={SVG_CENTER} scale={SVG_SCALE} />
              {ENABLED_HUBS.map((hub) => {
                const p = toSvg(hub.position[0], hub.position[2]);
                const active = hub.id === selectedHubId;
                const activity = !compact && moments.find((moment) => moment.hubId === hub.id);
                return (
                  <g
                    key={`2d-hub-${hub.id}`}
                    className="cursor-pointer"
                    onClick={() => setSelectedHubId(hub.id)}
                  >
                    {activity && <circle cx={p.x} cy={p.y} r={11} stroke={replaying ? "#c4b5fd" : "#6ee7b7"}
                      fill="none" strokeWidth={2} className={pulse ? "motion-safe:animate-pulse" : undefined} />}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={active ? 11 : 8.5}
                      fill={hub.accentHex}
                      stroke={active ? "#ffffff" : "#070d17"}
                      strokeWidth={active ? 2.5 : 1.5}
                    />
                    <text
                      x={p.x}
                      y={p.y + (hub.position[2] >= 0 ? 20 : -13)}
                      textAnchor="middle"
                      className="fill-slate-200 font-sans text-[10px] font-semibold"
                    >
                      {hub.shortName}
                    </text>
                  </g>
                );
              })}
            </svg>
            <p className="mt-2 font-mono text-[10px] text-slate-400">
              Select a landmark node or browse district cards
            </p>
          </div>

          {/* All 9 District Cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {ENABLED_HUBS.map((hub) => {
              const active = hub.id === selectedHubId;
              const activity = !compact && moments.find((moment) => moment.hubId === hub.id);
              const liveMarkets =
                runtimeData.activeMarketCountByCategory[hub.category] ?? 0;
              return (
                <div
                  key={hub.id}
                  onClick={() => setSelectedHubId(hub.id)}
                  className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${
                    active
                      ? "border-emerald-500/70 bg-emerald-500/10"
                      : "border-slate-800 bg-[#0b1322] hover:border-slate-600"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: hub.accentHex }}
                        />
                        <h3 className="text-sm font-semibold text-white">
                          {hub.name}
                        </h3>
                      </div>
                      <span className="font-mono text-[10px] uppercase text-slate-400">
                        {hub.isMarketHub ? `${liveMarkets} live` : hub.category}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-400">
                      {hub.subtitle}
                    </p>
                    {activity && <p className={`mt-2 text-xs font-medium ${replaying ? "text-violet-200" : "text-emerald-200"}`}>
                      {replaying && "Replay · "}{activity.speaker} · {activity.label}
                    </p>}
                    {!compact && active && hub.id === "oracle-temple" && <VillageOraclePreview runtimeData={runtimeData} />}
                    {!compact && active && hub.id === "agent-embassy" && <VillageTrustReceipts agent={runtimeData.agentsById.get("atlas")} />}
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-slate-500">
                      ({hub.position[0]}, {hub.position[2]})
                    </span>
                    {hub.route !== "/village" ? (
                      <Link
                        href={hub.route}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300"
                      >
                        Enter
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    ) : (
                      <span className="font-mono text-[10px] text-emerald-400">
                        Spawn Point
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {!compact && <VillageMarketBoard runtimeData={runtimeData} />}
        {!compact ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-[#0b1322] p-4">
              <div className="mb-2.5 flex items-center gap-2">
                <Shield className="h-4 w-4 text-emerald-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Execution Agents ({VILLAGE_EXECUTION_AGENTS.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {VILLAGE_EXECUTION_AGENTS.map((agent) => (
                  <button
                    type="button"
                    key={agent.id}
                    onClick={() => selectCitizen(agent.id)}
                    className="rounded-lg border border-slate-800/80 bg-[#070d17] px-2.5 py-2 text-left hover:border-cyan-500"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-white">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: agent.primaryHex }}
                        />
                        {agent.name}
                      </span>
                      <span className="font-mono text-[9px] text-emerald-300">
                        {agent.capability}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {agent.roleLabel}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#0b1322] p-4">
              <div className="mb-2.5 flex items-center gap-2">
                <Cpu className="h-4 w-4 text-slate-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Supporting Services ({VILLAGE_SUPPORTING_SERVICES.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {VILLAGE_SUPPORTING_SERVICES.map((svc) => (
                  <button
                    type="button"
                    key={svc.id}
                    onClick={() => selectCitizen(svc.id)}
                    className="rounded-lg border border-slate-800/80 bg-[#070d17] px-2.5 py-2 text-left hover:border-cyan-500"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: svc.primaryHex }}
                        />
                        {svc.name}
                      </span>
                      <span className="font-mono text-[9px] text-slate-400">
                        NO KEY
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {svc.roleLabel}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
        {!compact && <VillageCitizenDetails runtimeData={runtimeData} />}
        {!compact && <ActivityHistory title="Village activity" />}
      </div>
    </div>
  );
}

function VillageCitizenDetails({ runtimeData }: { runtimeData: RuntimeVillageDataState }) {
  const selected = useVillageStore((s) => s.selectedCitizenId);
  return selected ? <div className="sticky bottom-0 z-10 flex justify-center"><CitizenProfilePanel runtimeData={runtimeData} /></div> : null;
}
