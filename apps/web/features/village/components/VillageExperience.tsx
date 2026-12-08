"use client";

import { useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowRight, Compass, Grid2x2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ENABLED_HUBS, getHubById } from "../config/hub-registry";
import { useRuntimeVillageData } from "../hooks/use-runtime-village-data";
import { useVillageStore } from "../stores/use-village-store";
import { Village2DFallback } from "./Village2DFallback";
import { VillageHUD } from "./VillageHUD";
import { VillageConversationPanel } from "./VillageConversationPanel";
import { WelcomeGuide } from "./WelcomeGuide";
import { ActivityNotice } from "@/features/activity/notice";

const VillageCanvas = dynamic(
  () => import("./VillageCanvas").then((mod) => mod.VillageCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#08111e] text-xs text-slate-300">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-700 border-t-emerald-400" />
        <span className="font-mono uppercase tracking-widest text-slate-400">
          Loading 3D Murmur Village...
        </span>
      </div>
    ),
  },
);

export interface VillageExperienceProps {
  compact?: boolean;
  initialView?: "2d" | "3d";
  initialHub?: string;
}

/**
 * Top-level interactive village orchestrator:
 * - Full mode (`/village`): Full-viewport immersive 3D world + complete HUD,
 *   WASD/click-to-move, interactive minimap, citizen profiles, and 2D fallback.
 * - Compact mode (`/`): Framed interactive 3D diorama preview with quick
 *   district selector and CTA to enter the full village experience.
 */
export function VillageExperience({ compact = false, initialView, initialHub }: VillageExperienceProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewMode = useVillageStore((s) => s.viewMode);
  const selectedHubId = useVillageStore((s) => s.selectedHubId);
  const hydrateFromBrowserStorage = useVillageStore(
    (s) => s.hydrateFromBrowserStorage,
  );
  const setViewMode = useVillageStore((s) => s.setViewMode);
  const setSelectedHubId = useVillageStore((s) => s.setSelectedHubId);
  const fastTravelToHub = useVillageStore((s) => s.fastTravelToHub);

  const runtimeData = useRuntimeVillageData(!compact);

  useEffect(() => {
    hydrateFromBrowserStorage();
    if (initialView) setViewMode(initialView);
    if (initialHub && getHubById(initialHub)) {
      fastTravelToHub(initialHub);
      setSelectedHubId(initialHub);
    }
  }, [hydrateFromBrowserStorage, initialView, initialHub, fastTravelToHub, setViewMode, setSelectedHubId]);

  if (!compact) {
    return (
      <div
        ref={containerRef}
        className="relative h-[calc(100dvh-6.25rem)] min-h-[460px] w-full overflow-hidden bg-[#070d17] md:h-[calc(100dvh-3.5rem)]"
      >
        {viewMode === "3d" ? (
          <>
            <VillageCanvas
              compact={false}
              onSwitchTo2D={() => setViewMode("2d")}
            />
            <VillageHUD runtimeData={runtimeData} containerRef={containerRef} />
          </>
        ) : (
          <Village2DFallback runtimeData={runtimeData} />
        )}
        <WelcomeGuide />
        <ActivityNotice />
        <VillageConversationPanel />
      </div>
    );
  }

  // Compact interactive panorama card for `/` landing overview
  const activeHub =
    (selectedHubId ? getHubById(selectedHubId) : null) ??
    getHubById("crypto-district") ??
    ENABLED_HUBS[0]!;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-card/85 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-medium text-foreground">
            Murmur Village · {ENABLED_HUBS.length} Districts · 12 Autonomous Citizens
          </span>
          <Badge
            variant="outline"
            className="font-mono text-[10px] text-emerald-300"
          >
            Interactive 3D World
          </Badge>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant={viewMode === "3d" ? "default" : "outline"}
            size="xs"
            onClick={() => setViewMode("3d")}
          >
            <Sparkles className="h-3 w-3" />
            3D WebGL
          </Button>
          <Button
            type="button"
            variant={viewMode === "2d" ? "default" : "outline"}
            size="xs"
            onClick={() => setViewMode("2d")}
          >
            <Grid2x2 className="h-3 w-3" />
            2D Map
          </Button>
          <Link
            href="/village"
            className="inline-flex h-6 items-center gap-1 rounded-md bg-emerald-500 px-2.5 text-[11px] font-semibold text-zinc-950 transition hover:bg-emerald-400"
          >
            Explore Full World
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
        <div className="relative h-[410px] overflow-hidden rounded-xl border border-border/80 bg-[#08111e]">
          {viewMode === "3d" ? (
            <>
              <VillageCanvas
                compact
                onSwitchTo2D={() => setViewMode("2d")}
              />
              <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-slate-700/70 bg-[#08101c]/85 px-2.5 py-1 font-mono text-[10px] text-slate-300 backdrop-blur">
                Drag to orbit · Scroll to zoom · Click any district landmark
              </div>
            </>
          ) : (
            <Village2DFallback runtimeData={runtimeData} compact />
          )}
        </div>

        <aside className="flex flex-col justify-between rounded-xl border border-border/80 bg-card p-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Badge
                variant="outline"
                className="font-mono text-[10px] uppercase"
              >
                {activeHub.category}
              </Badge>
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: activeHub.accentHex }}
              />
            </div>

            <div>
              <h3 className="text-base font-semibold tracking-tight text-foreground">
                {activeHub.name}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {activeHub.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              {ENABLED_HUBS.map((hub) => (
                <button
                  key={hub.id}
                  type="button"
                  onClick={() => setSelectedHubId(hub.id)}
                  className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-[11px] transition ${
                    hub.id === activeHub.id
                      ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-200"
                      : "border-border/70 bg-background/50 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: hub.accentHex }}
                  />
                  <span className="truncate">{hub.shortName}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            <Link
              href={activeHub.route}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              Open {activeHub.name}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              href="/village"
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary px-3 text-xs font-medium text-secondary-foreground transition hover:bg-secondary/80"
            >
              Walk Around in 3D Village
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
