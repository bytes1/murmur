"use client";

import { useCallback } from "react";
import { ENABLED_HUBS } from "../config/hub-registry";
import { GRAPHICS_PROFILES } from "../config/world-config";
import { findWaypointPath, resolveWorldCollisions } from "../navigation/nav-graph";
import { useVisibleVillageMoments } from "../hooks/use-visible-village-moments";
import {
  useVillageStore,
  villageFrameState,
} from "../stores/use-village-store";
import { AgentController } from "./AgentController";
import { HubBuilding } from "./buildings/HubBuilding";
import { PlayerController } from "./PlayerController";
import { VillageCamera } from "./VillageCamera";
import { WorldLighting } from "./WorldLighting";
import { WorldTerrain } from "./WorldTerrain";
import { VillageMomentCues } from "./VillageMomentCues";

interface VillageSceneProps {
  compact: boolean;
}

export function VillageScene({ compact }: VillageSceneProps) {
  const graphicsPreset = useVillageStore((s) => s.graphicsPreset);
  const reducedMotion = useVillageStore((s) => s.reducedMotion);
  const selectedHubId = useVillageStore((s) => s.selectedHubId);
  const nearbyHubId = useVillageStore((s) => s.nearbyHubId);
  const setSelectedHubId = useVillageStore((s) => s.setSelectedHubId);
  const walkToPoint = useVillageStore((s) => s.walkToPoint);
  const { moments, replaying } = useVisibleVillageMoments();

  const profile = GRAPHICS_PROFILES[graphicsPreset];

  const handleGroundClick = useCallback(
    (x: number, z: number) => {
      if (compact) return;
      const safeTarget = resolveWorldCollisions(x, z);
      const path = findWaypointPath(
        villageFrameState.playerX,
        villageFrameState.playerZ,
        safeTarget[0],
        safeTarget[1],
      );
      walkToPoint(safeTarget, path);
    },
    [compact, walkToPoint],
  );

  return (
    <>
      <WorldLighting profile={profile} reducedMotion={reducedMotion} />

      <WorldTerrain
        profile={profile}
        reducedMotion={reducedMotion}
        onGroundClick={handleGroundClick}
      />

      {ENABLED_HUBS.map((hub) => (
        <HubBuilding
          key={hub.id}
          hub={hub}
          selected={selectedHubId === hub.id}
          nearby={!compact && nearbyHubId === hub.id}
          reducedMotion={reducedMotion}
          compact={compact}
          activity={compact ? undefined : moments.find((moment) => moment.hubId === hub.id)?.label}
          replaying={replaying}
          onSelect={(hubId) => setSelectedHubId(hubId)}
        />
      ))}

      <PlayerController compact={compact} reducedMotion={reducedMotion} />
      <AgentController compact={compact} reducedMotion={reducedMotion} />
      {!compact && <VillageMomentCues />}
      <VillageCamera compact={compact} reducedMotion={reducedMotion} />
    </>
  );
}
