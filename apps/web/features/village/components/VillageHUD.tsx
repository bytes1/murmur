"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  Grid2x2,
  HelpCircle,
  MapPin,
  Maximize2,
  MessageCircle,
  Minimize2,
  Navigation,
  Settings2,
  Wallet,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { getPublicEnv } from "@/lib/env";
import { Button } from "@/components/ui/button";
import { ENABLED_HUBS, getHubById } from "../config/hub-registry";
import { GRAPHICS_PROFILES, WORLD_CONFIG } from "../config/world-config";
import type { RuntimeVillageDataState } from "../hooks/use-runtime-village-data";
import {
  useVillageStore,
  villageFrameState,
} from "../stores/use-village-store";
import type { GraphicsPreset } from "../types/village";
import { ActivityPanel } from "./ActivityPanel";
import { BuildingInteraction } from "./BuildingInteraction";
import { CitizenProfilePanel } from "./CitizenProfilePanel";
import { Minimap } from "./Minimap";
import { VillageWorkflowPanel } from "./VillageWorkflowPanel";
import { VillageMarketBoard } from "./VillageMarketBoard";

interface VillageHUDProps {
  runtimeData: RuntimeVillageDataState;
  containerRef: React.RefObject<HTMLDivElement | null>;
}

const ACTIVE_HUD_BUTTON_CLASS =
  "border-emerald-400 bg-emerald-500 text-zinc-950 hover:bg-emerald-400 hover:text-zinc-950 dark:border-emerald-400 dark:bg-emerald-500 dark:text-zinc-950 dark:hover:bg-emerald-400";
const INACTIVE_HUD_BUTTON_CLASS =
  "bg-[#08101c]/90 text-slate-200 backdrop-blur-md dark:bg-[#08101c]/90 dark:text-slate-200";

const PRESETS: readonly GraphicsPreset[] = ["low", "medium", "high"];
const VILLAGE_NETWORK_LABEL = getPublicEnv().appStage === "qa" ? "Devnet · QA" : "Devnet";

function MobileNavigationPad() {
  const setPad = (x: number, z: number) => {
    villageFrameState.virtualPad.x = x;
    villageFrameState.virtualPad.z = z;
  };

  return (
    <div
      className="pointer-events-auto grid shrink-0 grid-cols-3 gap-1 rounded-xl border border-slate-700/75 bg-[#08101c]/90 p-1.5 backdrop-blur-md md:hidden"
      aria-label="On-screen directional navigation controls"
    >
      <div className="h-8 w-8" />
      <button
        type="button"
        aria-label="Move forward"
        onPointerDown={() => setPad(0, -1)}
        onPointerUp={() => setPad(0, 0)}
        onPointerLeave={() => setPad(0, 0)}
        onPointerCancel={() => setPad(0, 0)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800/90 text-slate-200 active:bg-emerald-500 active:text-zinc-950"
      >
        <ChevronUp className="h-4 w-4" />
      </button>
      <div className="h-8 w-8" />
      <button
        type="button"
        aria-label="Move left"
        onPointerDown={() => setPad(-1, 0)}
        onPointerUp={() => setPad(0, 0)}
        onPointerLeave={() => setPad(0, 0)}
        onPointerCancel={() => setPad(0, 0)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800/90 text-slate-200 active:bg-emerald-500 active:text-zinc-950"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label="Move backward"
        onPointerDown={() => setPad(0, 1)}
        onPointerUp={() => setPad(0, 0)}
        onPointerLeave={() => setPad(0, 0)}
        onPointerCancel={() => setPad(0, 0)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800/90 text-slate-200 active:bg-emerald-500 active:text-zinc-950"
      >
        <ChevronDown className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label="Move right"
        onPointerDown={() => setPad(1, 0)}
        onPointerUp={() => setPad(0, 0)}
        onPointerLeave={() => setPad(0, 0)}
        onPointerCancel={() => setPad(0, 0)}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800/90 text-slate-200 active:bg-emerald-500 active:text-zinc-950"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}

export function VillageHUD({ runtimeData, containerRef }: VillageHUDProps) {
  const playerPose = useVillageStore((s) => s.playerPose);
  const nearbyHubId = useVillageStore((s) => s.nearbyHubId);
  const graphicsPreset = useVillageStore((s) => s.graphicsPreset);
  const reducedMotion = useVillageStore((s) => s.reducedMotion);
  const settingsOpen = useVillageStore((s) => s.settingsOpen);
  const controlsHelpOpen = useVillageStore((s) => s.controlsHelpOpen);
  const activityPanelOpen = useVillageStore((s) => s.activityPanelOpen);
  const districtDrawerOpen = useVillageStore((s) => s.districtDrawerOpen);

  const setGraphicsPreset = useVillageStore((s) => s.setGraphicsPreset);
  const toggleReducedMotion = useVillageStore((s) => s.toggleReducedMotion);
  const setViewMode = useVillageStore((s) => s.setViewMode);
  const setSettingsOpen = useVillageStore((s) => s.setSettingsOpen);
  const setControlsHelpOpen = useVillageStore((s) => s.setControlsHelpOpen);
  const followedCitizenId = useVillageStore((s) => s.followedCitizenId);
  const stopFollowing = useVillageStore((s) => s.setFollowedCitizenId);
  const followMarket = useVillageStore((s) => s.setFollowedMarket);
  const setActivityPanelOpen = useVillageStore((s) => s.setActivityPanelOpen);
  const setDistrictDrawerOpen = useVillageStore((s) => s.setDistrictDrawerOpen);
  const openConversation = useVillageStore((s) => s.setConversationAgentId);
  const fastTravelToHub = useVillageStore((s) => s.fastTravelToHub);
  const toggleCameraOverview = useVillageStore((s) => s.toggleCameraOverview);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [minimapOpenMobile, setMinimapOpenMobile] = useState(false);
  const [marketBoardOpen, setMarketBoardOpen] = useState(false);
  const workflowPanelOpen = useVillageStore((s) => s.workflowPanelOpen);
  const setWorkflowPanelOpen = useVillageStore((s) => s.setWorkflowPanelOpen);
  const liveMoments = useVillageStore((s) => s.liveMoments);

  const isOverviewZoom =
    playerPose.cameraDistance >
    (WORLD_CONFIG.camera.overviewDistance + WORLD_CONFIG.camera.streetDistance) / 2;

  const nearbyHub = nearbyHubId ? getHubById(nearbyHubId) : null;
  const currentLocationName = nearbyHub ? nearbyHub.name : "Village Pathways";

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "?") {
        setControlsHelpOpen(!useVillageStore.getState().controlsHelpOpen);
      }
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, [setControlsHelpOpen]);

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial on unsupported mobile browsers
    }
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-2.5 sm:p-4">
      {/* Top Bar: Location & Stage Badge (left) + Utility Controls (right) */}
      <div className="flex items-start justify-between gap-2">
        <div className="pointer-events-auto relative flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-nowrap items-center gap-2 rounded-xl border border-slate-700/75 bg-[#08101c]/90 px-2.5 py-1.5 shadow-xl backdrop-blur-md sm:px-3 sm:py-2">
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-white">
                  {currentLocationName}
                </span>
                <Badge
                  variant="outline"
                  className="border-amber-500/45 bg-amber-500/10 font-mono text-[9px] uppercase text-amber-300"
                >
                  {VILLAGE_NETWORK_LABEL}
                </Badge>
              </div>
            </div>
          </div>

          {/* Floating Fast-Travel Districts Drawer */}
          {districtDrawerOpen ? (
            <div className="absolute top-full left-0 z-30 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-700/80 bg-[#08101c]/95 p-2.5 shadow-2xl backdrop-blur-md">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  Fast Travel Districts
                </span>
                <button
                  type="button"
                  onClick={() => setDistrictDrawerOpen(false)}
                  className="rounded p-0.5 text-slate-400 hover:text-white"
                  aria-label="Close district menu"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1">
                {ENABLED_HUBS.map((hub) => (
                  <button
                    key={hub.id}
                    type="button"
                    onClick={() => fastTravelToHub(hub.id)}
                    className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                      nearbyHubId === hub.id
                        ? "bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40"
                        : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: hub.accentHex }}
                      />
                      {hub.name}
                    </span>
                    <span className="font-mono text-[9px] uppercase text-slate-500">
                      {hub.category}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Top-Right HUD Controls */}
        <div className="pointer-events-auto flex shrink-0 flex-wrap items-center justify-end gap-1 sm:gap-1.5">
          <Button type="button" variant="outline" size="sm" className={INACTIVE_HUD_BUTTON_CLASS}
            aria-label="Chat with agents or suggest a market" onClick={() => openConversation("atlas")}>
            <MessageCircle className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Chat</span>
          </Button>
          {followedCitizenId && <Button variant="outline" size="xs" onClick={() => { stopFollowing(null); followMarket(null); }}>Stop following</Button>}
          <Button variant="outline" size="sm" className={INACTIVE_HUD_BUTTON_CLASS} aria-expanded={marketBoardOpen && !workflowPanelOpen}
            onClick={() => { setMarketBoardOpen(!marketBoardOpen || workflowPanelOpen); setWorkflowPanelOpen(false); }}>Markets</Button>
          <Button variant="outline" size="sm" className={workflowPanelOpen ? ACTIVE_HUD_BUTTON_CLASS : INACTIVE_HUD_BUTTON_CLASS}
            aria-label="Village live activity" aria-expanded={workflowPanelOpen}
            onClick={() => { setWorkflowPanelOpen(!workflowPanelOpen); setMarketBoardOpen(false); }}>
            <span className={`size-1.5 rounded-full ${liveMoments.length ? "bg-emerald-400" : "bg-slate-400"} ${liveMoments.length && !reducedMotion ? "motion-safe:animate-pulse" : ""}`} />
            {runtimeData.status === "connected" ? "Live" : runtimeData.status === "offline" ? "Offline" : "Activity"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            title={isOverviewZoom ? "Zoom in to street-level explorer view" : "Zoom out to full village overview"}
            aria-label={isOverviewZoom ? "Switch to street view" : "Switch to village overview"}
            onClick={toggleCameraOverview}
            className={`hidden sm:inline-flex ${
              isOverviewZoom ? ACTIVE_HUD_BUTTON_CLASS : INACTIVE_HUD_BUTTON_CLASS
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">
              {isOverviewZoom ? "Overview" : "Street"}
            </span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Fast travel districts"
            onClick={() => setDistrictDrawerOpen(!districtDrawerOpen)}
            className={
              districtDrawerOpen
                ? ACTIVE_HUD_BUTTON_CLASS
                : INACTIVE_HUD_BUTTON_CLASS
            }
          >
            <Navigation className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Districts</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Citizens and activity"
            onClick={() => {
              setActivityPanelOpen(!activityPanelOpen);
              setSettingsOpen(false);
              setControlsHelpOpen(false);
            }}
            className={
              activityPanelOpen
                ? ACTIVE_HUD_BUTTON_CLASS
                : INACTIVE_HUD_BUTTON_CLASS
            }
          >
            <Activity className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Citizens</span>
          </Button>

          <Link
            href="/portfolio"
            aria-label="Wallet and treasury portfolio"
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#08101c]/90 px-2 text-xs font-medium text-slate-200 backdrop-blur-md transition hover:border-emerald-500/60 hover:text-white sm:px-2.5"
          >
            <Wallet className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden md:inline">Wallet</span>
          </Link>

          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            title="Graphics & Accessibility Settings"
            aria-label="Graphics & Accessibility Settings"
            onClick={() => {
              setSettingsOpen(!settingsOpen);
              setControlsHelpOpen(false);
              setActivityPanelOpen(false);
            }}
            className={
              settingsOpen ? ACTIVE_HUD_BUTTON_CLASS : INACTIVE_HUD_BUTTON_CLASS
            }
          >
            <Settings2 className="h-3.5 w-3.5" />
          </Button>

          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            title="Controls Help (?)"
            aria-label="Controls Help"
            onClick={() => {
              setControlsHelpOpen(!controlsHelpOpen);
              setSettingsOpen(false);
              setActivityPanelOpen(false);
            }}
            className={
              controlsHelpOpen
                ? ACTIVE_HUD_BUTTON_CLASS
                : INACTIVE_HUD_BUTTON_CLASS
            }
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            title="Switch to 2D Accessible Village Map"
            aria-label="Switch to 2D Accessible Village Map"
            onClick={() => setViewMode("2d")}
            className="bg-[#08101c]/90 text-slate-200 backdrop-blur-md"
          >
            <Grid2x2 className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">2D Map</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            title={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            aria-label={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            onClick={toggleFullscreen}
            className="hidden bg-[#08101c]/90 text-slate-200 backdrop-blur-md sm:inline-flex"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </Button>
        </div>
      </div>

      {/* Middle Floating Layer (strictly bounded, overlays never push bottom HUD) */}
      <div className="relative min-h-0 flex-1">
        <ActivityPanel runtimeData={runtimeData} />
        {marketBoardOpen && !workflowPanelOpen && <div className="pointer-events-auto absolute top-16 left-0 z-30 w-[min(26rem,calc(100vw-1.75rem))]">
          <VillageMarketBoard runtimeData={runtimeData} onClose={() => setMarketBoardOpen(false)} />
        </div>}
        {workflowPanelOpen && <div className="pointer-events-auto absolute top-24 right-0 z-30 max-h-[58dvh] w-[min(25rem,calc(100vw-1.75rem))] overflow-y-auto rounded-xl sm:top-14">
          <VillageWorkflowPanel runtimeData={runtimeData} onClose={() => setWorkflowPanelOpen(false)} />
        </div>}

        {/* Graphics Settings Popover */}
        {settingsOpen ? (
          <div className="pointer-events-auto absolute top-1 right-0 z-30 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-700/85 bg-[#08101c]/96 p-4 shadow-2xl backdrop-blur-md">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                Graphics & Motion Settings
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-white"
                aria-label="Close graphics settings"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="mt-1 text-[11px] text-slate-400">
              Preferences persist automatically in local browser storage.
            </p>

            <div className="mt-3 grid grid-cols-3 gap-1.5">
              {PRESETS.map((preset) => {
                const prof = GRAPHICS_PROFILES[preset];
                const active = graphicsPreset === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setGraphicsPreset(preset)}
                    className={`rounded-lg border px-2 py-2 text-center text-xs font-medium transition ${
                      active
                        ? "border-emerald-400 bg-emerald-500/15 text-emerald-200"
                        : "border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600"
                    }`}
                  >
                    {prof.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 rounded-lg border border-slate-800 bg-[#050a12]/80 p-2.5 text-[11px] text-slate-400">
              <p className="text-slate-200">
                {GRAPHICS_PROFILES[graphicsPreset].description}
              </p>
              <p className="mt-1 font-mono text-[10px] text-slate-500">
                DPR {GRAPHICS_PROFILES[graphicsPreset].dpr[0]}–
                {GRAPHICS_PROFILES[graphicsPreset].dpr[1]}x · Shadows{" "}
                {GRAPHICS_PROFILES[graphicsPreset].shadows
                  ? `${GRAPHICS_PROFILES[graphicsPreset].shadowMapSize}px`
                  : "Off"}
              </p>
            </div>

            <div className="mt-3 flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2">
              <div>
                <p className="text-xs font-medium text-slate-200">
                  Reduced Motion
                </p>
                <p className="text-[10px] text-slate-400">
                  Pauses ambient bobbing & instant camera follow
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={reducedMotion}
                onClick={toggleReducedMotion}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition ${
                  reducedMotion ? "bg-emerald-500" : "bg-slate-700"
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
                    reducedMotion ? "translate-x-4.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>
          </div>
        ) : null}

        {/* Controls Help Popover */}
        {controlsHelpOpen ? (
          <div className="pointer-events-auto absolute top-1 right-0 z-30 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-700/85 bg-[#08101c]/96 p-4 shadow-2xl backdrop-blur-md">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                Village Navigation Controls
              </span>
              <button
                type="button"
                onClick={() => setControlsHelpOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-white"
                aria-label="Close controls help"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <dl className="mt-3 space-y-2 text-xs">
              {[
                ["WASD / Arrows", "Walk around the village (Hold Shift to sprint)"],
                ["Click Ground", "Auto-walk around obstacles to destination"],
                ["Drag / Q & E", "Orbit camera around explorer"],
                ["Scroll / Pinch", "Zoom camera in or out"],
                ["Click Building", "Inspect landmark & enter district"],
                ["Click Citizen", "View Agent / Service profile"],
                ["Enter / Esc", "Open nearby hub / close active card"],
                ["Minimap Click", "Click map to walk, hub dot to fast-travel"],
              ].map(([keyLabel, desc]) => (
                <div
                  key={keyLabel}
                  className="flex items-start justify-between gap-3 border-b border-slate-800/70 pb-1.5 last:border-b-0 last:pb-0"
                >
                  <dt className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                    {keyLabel}
                  </dt>
                  <dd className="text-right text-[11px] text-slate-300">
                    {desc}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}

        {/* Floating Mobile Minimap Popover (anchored cleanly above the bottom bar) */}
        {minimapOpenMobile ? (
          <div className="pointer-events-auto absolute right-0 bottom-2 z-30 md:hidden">
            <Minimap />
          </div>
        ) : null}
      </div>

      {/* Bottom Bar: Mobile Pad / Hint (left), Building or Citizen Card (center), Minimap (right) */}
      <div className="flex items-end justify-between gap-2 sm:gap-3">
        <div className="flex shrink-0 flex-col items-start gap-2">
          <MobileNavigationPad />
          <div className="hidden rounded-lg border border-slate-800/80 bg-[#08101c]/82 px-2.5 py-1.5 font-mono text-[10px] text-slate-400 backdrop-blur-md md:block">
            WASD Move · Click Ground · Drag Orbit · Scroll Zoom ·{" "}
            <button
              type="button"
              onClick={() => setControlsHelpOpen(true)}
              className="pointer-events-auto text-emerald-300 underline-offset-2 hover:underline"
            >
              ? Help
            </button>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 items-end justify-center">
          <CitizenProfilePanel runtimeData={runtimeData} />
          <BuildingInteraction
            runtimeData={runtimeData}
            hidePassivePrompt={minimapOpenMobile}
          />
        </div>

        <div className="pointer-events-auto flex shrink-0 flex-col items-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={minimapOpenMobile ? "Hide minimap" : "Show minimap"}
            onClick={() => setMinimapOpenMobile((v) => !v)}
            className={
              minimapOpenMobile
                ? `${ACTIVE_HUD_BUTTON_CLASS} md:hidden`
                : `${INACTIVE_HUD_BUTTON_CLASS} md:hidden`
            }
          >
            <MapPin className="h-3.5 w-3.5" />
            {minimapOpenMobile ? "Close" : "Map"}
          </Button>

          <div className="hidden md:block">
            <Minimap />
          </div>
        </div>
      </div>
    </div>
  );
}
