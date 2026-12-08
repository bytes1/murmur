"use client";

import { useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { getHubById } from "../config/hub-registry";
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
  initialView?: "2d" | "3d";
  initialHub?: string;
}

export function VillageExperience({ initialView, initialHub }: VillageExperienceProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewMode = useVillageStore((s) => s.viewMode);
  const hydrateFromBrowserStorage = useVillageStore(
    (s) => s.hydrateFromBrowserStorage,
  );
  const setViewMode = useVillageStore((s) => s.setViewMode);
  const setSelectedHubId = useVillageStore((s) => s.setSelectedHubId);
  const fastTravelToHub = useVillageStore((s) => s.fastTravelToHub);

  const runtimeData = useRuntimeVillageData(true);

  useEffect(() => {
    hydrateFromBrowserStorage();
    if (initialView) setViewMode(initialView);
    if (initialHub && getHubById(initialHub)) {
      fastTravelToHub(initialHub);
      setSelectedHubId(initialHub);
    }
  }, [hydrateFromBrowserStorage, initialView, initialHub, fastTravelToHub, setViewMode, setSelectedHubId]);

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
