"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowRight, Compass, Eye, Grid2x2, Sparkles } from "lucide-react";
import { WORLD_HUBS } from "@/lib/world-hubs";
import { useVillageShellStore } from "@/hooks/use-village-shell-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const VillageScene3D = dynamic(
  () => import("./VillageScene3D").then((mod) => mod.VillageScene3D),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#070b12] text-xs text-muted-foreground">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-700 border-t-emerald-400" />
        <span className="font-mono uppercase tracking-widest">
          Initializing WebGL Village Plaza...
        </span>
      </div>
    ),
  },
);

export function VillageShellView({ compact = false }: { compact?: boolean }) {
  const {
    selectedHubId,
    viewMode,
    reducedMotion,
    setSelectedHubId,
    setViewMode,
    toggleReducedMotion,
  } = useVillageShellStore();

  const selectedHub =
    WORLD_HUBS.find((hub) => hub.id === selectedHubId) ?? WORLD_HUBS[0];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-card/80 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-medium text-foreground">
            Murmur Plaza · 6 Active Districts
          </span>
          <Badge variant="outline" className="font-mono text-[10px] text-muted-foreground">
            Part 01 Shell · Client-Only WebGL
          </Badge>
        </div>

        <div className="flex items-center gap-2">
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
            2D Accessible Map
          </Button>
          <Button
            type="button"
            variant={reducedMotion ? "secondary" : "outline"}
            size="xs"
            onClick={toggleReducedMotion}
          >
            <Eye className="h-3 w-3" />
            {reducedMotion ? "Motion Reduced" : "Reduced Motion"}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
        <div
          className={`relative overflow-hidden rounded-xl border border-border/80 bg-[#070b12] ${
            compact ? "h-[380px]" : "h-[520px]"
          }`}
        >
          {viewMode === "3d" ? (
            <VillageScene3D
              selectedHubId={selectedHubId}
              onSelectHub={setSelectedHubId}
              reducedMotion={reducedMotion}
            />
          ) : (
            <div className="grid h-full grid-cols-1 gap-3 overflow-y-auto p-5 sm:grid-cols-2">
              {WORLD_HUBS.map((hub) => {
                const active = hub.id === selectedHubId;
                return (
                  <button
                    key={hub.id}
                    type="button"
                    onClick={() => setSelectedHubId(hub.id)}
                    className={`flex flex-col items-start justify-between rounded-lg border p-4 text-left transition ${
                      active
                        ? "border-emerald-500/60 bg-emerald-500/10"
                        : "border-border/80 bg-card/70 hover:border-slate-600"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {hub.title}
                      </span>
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: hub.accentHex }}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {hub.subtitle}
                    </p>
                    <span className="mt-3 font-mono text-[11px] text-emerald-300">
                      {hub.route}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {viewMode === "3d" ? (
            <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-border/70 bg-[#070b12]/85 px-2.5 py-1 font-mono text-[10px] text-muted-foreground backdrop-blur">
              Drag to orbit · Scroll to zoom · Click a hub landmark to inspect
            </div>
          ) : null}
        </div>

        {selectedHub ? (
          <aside className="flex flex-col justify-between rounded-xl border border-border/80 bg-card p-5">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <Badge
                  variant="outline"
                  className="font-mono text-[10px] uppercase tracking-wider"
                >
                  {selectedHub.category}
                </Badge>
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: selectedHub.accentHex }}
                />
              </div>

              <div>
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  {selectedHub.title}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {selectedHub.subtitle}
                </p>
              </div>

              <div className="rounded-lg border border-border/70 bg-background/60 p-3 font-mono text-[11px] text-muted-foreground">
                <div className="flex justify-between">
                  <span>Coordinates</span>
                  <span className="text-foreground">
                    ({selectedHub.position[0]}, {selectedHub.position[2]})
                  </span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>Route</span>
                  <span className="text-emerald-300">{selectedHub.route}</span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>Live Data</span>
                  <span className="text-amber-300">Pending Parts 04–06</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Fast Travel Districts
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {WORLD_HUBS.map((hub) => (
                    <button
                      key={hub.id}
                      type="button"
                      onClick={() => setSelectedHubId(hub.id)}
                      className={`rounded-md border px-2 py-1.5 text-left text-[11px] transition ${
                        hub.id === selectedHub.id
                          ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-200"
                          : "border-border/70 bg-background/50 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {hub.title}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <Link
              href={selectedHub.route}
              className="mt-5 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              Open {selectedHub.title}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
