"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Compass,
  Footprints,
  Navigation,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getCitizenConfigById } from "../config/agent-registry";
import { getHubById } from "../config/hub-registry";
import type { RuntimeVillageDataState } from "../hooks/use-runtime-village-data";
import { useVisibleVillageMoments } from "../hooks/use-visible-village-moments";
import { VillageMarketBoard, VillageOraclePreview, VillageTrustReceipts } from "./VillageMarketBoard";
import { findWaypointPath } from "../navigation/nav-graph";
import {
  useVillageStore,
  villageFrameState,
} from "../stores/use-village-store";

interface BuildingInteractionProps {
  runtimeData: RuntimeVillageDataState;
  hidePassivePrompt?: boolean;
}

/**
 * Displays:
 * 1. A subtle proximity prompt when the player approaches any landmark.
 * 2. A detailed architectural inspection card when a hub is clicked or opened,
 *    with direct navigation into the district route and honest market/runtime info.
 */
export function BuildingInteraction({
  runtimeData,
  hidePassivePrompt = false,
}: BuildingInteractionProps) {
  const router = useRouter();
  const nearbyHubId = useVillageStore((s) => s.nearbyHubId);
  const selectedHubId = useVillageStore((s) => s.selectedHubId);
  const selectedCitizenId = useVillageStore((s) => s.selectedCitizenId);
  const setSelectedHubId = useVillageStore((s) => s.setSelectedHubId);
  const setSelectedCitizenId = useVillageStore((s) => s.setSelectedCitizenId);
  const fastTravelToHub = useVillageStore((s) => s.fastTravelToHub);
  const walkToPoint = useVillageStore((s) => s.walkToPoint);
  const commands = useVillageStore((s) => s.liveCitizenCommands);
  const inspectMoment = useVillageStore((s) => s.inspectMoment);
  const { moments, replaying } = useVisibleVillageMoments();

  const selectedHub = selectedHubId ? getHubById(selectedHubId) : null;
  const nearbyHub = nearbyHubId ? getHubById(nearbyHubId) : null;

  // Press Enter while standing near a building to inspect or enter it
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selectedHubId) {
        setSelectedHubId(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "BUTTON" ||
          target.tagName === "A")
      ) {
        return;
      }
      if (e.key === "Enter" && nearbyHub) {
        if (selectedHub?.id === nearbyHub.id && nearbyHub.route !== "/village") {
          router.push(nearbyHub.route);
        } else {
          setSelectedHubId(nearbyHub.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [nearbyHub, router, selectedHub, selectedHubId, setSelectedHubId]);

  const handleWalkToHub = (hubId: string) => {
    const hub = getHubById(hubId);
    if (!hub) return;
    const path = findWaypointPath(
      villageFrameState.playerX,
      villageFrameState.playerZ,
      hub.entrancePoint[0],
      hub.entrancePoint[1],
    );
    walkToPoint(hub.entrancePoint, path);
    setSelectedHubId(null);
  };

  if (selectedHub) {
    const liveCount =
      runtimeData.activeMarketCountByCategory[selectedHub.category] ?? 0;
    const activeCitizens = Object.values(commands).filter((command) => command.targetHubId === selectedHub.id);
    const moment = moments.find((item) => item.hubId === selectedHub.id);

    return (
      <div className="pointer-events-auto max-h-[64dvh] w-full max-w-xs overflow-y-auto rounded-xl border border-slate-700/80 bg-[#08101c]/92 p-3 shadow-2xl backdrop-blur-md motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: selectedHub.accentHex }}
              />
              <h2 className="text-base font-semibold tracking-tight text-white">
                {selectedHub.name}
              </h2>
              <Badge
                variant="outline"
                className="border-slate-600/80 font-mono text-[10px] uppercase text-slate-300"
              >
                {selectedHub.category}
              </Badge>
            </div>
            {selectedHub.isMarketHub && runtimeData.status === "connected" && (
              <p className="text-xs text-slate-300">{liveCount} active markets</p>
            )}
            {activeCitizens.length > 0 && <p className="text-xs text-emerald-200">{activeCitizens.length} citizens with live activity</p>}
            {moment && <button type="button" onClick={() => inspectMoment(moment)} className={`text-left text-xs underline ${replaying ? "text-violet-200" : "text-emerald-200"}`}>
              {replaying && "Replay · "}{moment.speaker} · {moment.label}
            </button>}
          </div>
          <button
            type="button"
            onClick={() => setSelectedHubId(null)}
            aria-label="Close district panel"
            className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2.5 text-xs leading-relaxed text-slate-400">
          {selectedHub.description}
        </p>
        {selectedHub.id === "town-hall" && <div className="mt-3"><VillageMarketBoard runtimeData={runtimeData} /></div>}
        {selectedHub.id === "oracle-temple" && <VillageOraclePreview runtimeData={runtimeData} />}
        {selectedHub.id === "agent-embassy" && <VillageTrustReceipts agent={runtimeData.agentsById.get("atlas")} />}

        {selectedHub.associatedAgentIds.length > 0 ? (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-400">
              <Users className="h-3 w-3" />
              Associated Citizens
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedHub.associatedAgentIds.map((agentId) => {
                const citizen = getCitizenConfigById(agentId);
                if (!citizen) return null;
                return (
                  <button
                    key={citizen.id}
                    type="button"
                    onClick={() => setSelectedCitizenId(citizen.id)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/90 px-2 py-0.5 text-[11px] text-slate-200 transition hover:border-emerald-400/60 hover:text-white"
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: citizen.primaryHex }}
                    />
                    {citizen.name}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {selectedHub.id !== "central-plaza" ? (
            <Link
              href={selectedHub.route}
              aria-label={`Enter ${selectedHub.name}`}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              Enter
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          ) : (
            <Link
              href="/portfolio"
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              <Wallet className="h-3.5 w-3.5" />
              Wallet & Treasury
            </Link>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handleWalkToHub(selectedHub.id)}
          >
            <Footprints className="h-3.5 w-3.5" />
            Walk
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => fastTravelToHub(selectedHub.id)}
          >
            <Navigation className="h-3.5 w-3.5" />
            Travel
          </Button>
        </div>
      </div>
    );
  }

  // Subtle proximity bar when approaching a landmark without an open modal or citizen card
  if (nearbyHub && !selectedCitizenId && !hidePassivePrompt) {
    return (
      <div className="pointer-events-auto flex self-end items-center justify-center gap-1.5 rounded-full border border-emerald-500/45 bg-[#07111d]/92 px-3 py-1.5 shadow-xl backdrop-blur-md sm:gap-2 sm:px-3.5 sm:py-2">
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: nearbyHub.accentHex }}
        />
        <span className="max-w-[100px] truncate text-xs font-semibold text-white sm:max-w-none">
          {nearbyHub.shortName}
        </span>
        <span className="hidden text-xs text-slate-400 md:inline">
          · {nearbyHub.shortName === "Plaza" ? "Spawn Square" : "District Entrance"}
        </span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-label={`Inspect ${nearbyHub.name}`}
          onClick={() => setSelectedHubId(nearbyHub.id)}
        >
          <Compass className="h-3 w-3" />
          <span className="hidden sm:inline">Inspect</span>
        </Button>
        {nearbyHub.route !== "/village" ? (
          <Link
            href={nearbyHub.route}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-emerald-500 px-2 text-[11px] font-semibold text-zinc-950 transition hover:bg-emerald-400 sm:px-2.5"
          >
            Enter
            <ArrowRight className="h-3 w-3" />
          </Link>
        ) : null}
      </div>
    );
  }

  return null;
}
