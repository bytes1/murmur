"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { VILLAGE_CITIZENS } from "../config/agent-registry";
import { getHubById } from "../config/hub-registry";
import {
  findWaypointPath,
  resolveWorldCollisions,
} from "../navigation/nav-graph";
import {
  useVillageStore,
  villageFrameState,
} from "../stores/use-village-store";
import type { Vector2Tuple, VillageCitizenConfig } from "../types/village";
import { AgentAvatar } from "./AgentAvatar";

interface AgentControllerProps {
  compact: boolean;
  reducedMotion: boolean;
}

interface CitizenRuntimeControllerState {
  citizen: VillageCitizenConfig;
  x: number;
  z: number;
  yaw: number;
  moving: boolean;
  path: Vector2Tuple[];
  patrolIndex: number;
  currentHubId: string;
  targetHubId: string;
  pauseRemaining: number;
  activeCommandId: string | null;
  activityLabel: string;
  isLiveEvent: boolean;
}

function lerpAngle(current: number, target: number, alpha: number): number {
  const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + diff * alpha;
}

function createInitialSimulationStates(): CitizenRuntimeControllerState[] {
  return VILLAGE_CITIZENS.map((citizen, idx) => {
    const initial = villageFrameState.citizens.get(citizen.id);
    const startX = initial?.x ?? 0;
    const startZ = initial?.z ?? 5.4;
    const startYaw = initial?.yaw ?? 0;
    const nextHub = citizen.patrolHubIds[1] ?? citizen.homeHubId;
    const homeName = getHubById(citizen.homeHubId)?.shortName ?? "Plaza";

    return {
      citizen,
      x: startX,
      z: startZ,
      yaw: startYaw,
      moving: false,
      path: [],
      patrolIndex: 0,
      currentHubId: citizen.homeHubId,
      targetHubId: nextHub,
      pauseRemaining: 0.8 + (idx % 5) * 0.95,
      activeCommandId: null,
      activityLabel: `Ambient patrol · ${homeName}`,
      isLiveEvent: false,
    };
  });
}

/**
 * Animates all 12 Murmur citizens smoothly across the village waypoint graph.
 * - Defaults to deterministic ambient patrol routes around each citizen's real districts.
 * - Accepts live `VillageCitizenEventCommand` overrides from `useVillageStore` so Part 12
 *   SSE events can dispatch citizens to specific buildings with live activity labels.
 */
export function AgentController({
  compact,
  reducedMotion,
}: AgentControllerProps) {
  const selectedCitizenId = useVillageStore((s) => s.selectedCitizenId);
  const liveCommands = useVillageStore((s) => s.liveCitizenCommands);
  const setSelectedCitizenId = useVillageStore((s) => s.setSelectedCitizenId);

  const simStatesRef = useRef<CitizenRuntimeControllerState[] | null>(null);
  const cleanupTimer = useRef(0);

  useFrame((_, rawDelta) => {
    if (simStatesRef.current === null) {
      simStatesRef.current = createInitialSimulationStates();
    }
    const states = simStatesRef.current;
    const delta = Math.min(rawDelta, 0.05);
    const nowMs = Date.now();
    const commands = useVillageStore.getState().liveCitizenCommands;

    cleanupTimer.current += delta;
    if (cleanupTimer.current >= 2.0) {
      cleanupTimer.current = 0;
      useVillageStore.getState().clearExpiredCitizenCommands(nowMs);
    }

    for (let i = 0; i < states.length; i++) {
      const st = states[i]!;
      const liveCmd = commands[st.citizen.id];

      if (liveCmd && liveCmd.expiresAtMs > nowMs) {
        if (st.activeCommandId !== liveCmd.id) {
          st.activeCommandId = liveCmd.id;
          st.targetHubId = liveCmd.targetHubId;
          st.activityLabel = liveCmd.activityLabel;
          st.isLiveEvent = true;
          st.pauseRemaining = 0;
          const destHub = getHubById(liveCmd.targetHubId);
          if (destHub) {
            st.path = findWaypointPath(
              st.x,
              st.z,
              destHub.entrancePoint[0],
              destHub.entrancePoint[1],
            );
          }
        }
      } else if (st.activeCommandId !== null) {
        st.activeCommandId = null;
        st.path = [];
        st.isLiveEvent = false;
        const hubName = getHubById(st.currentHubId)?.shortName ?? "Plaza";
        st.activityLabel = `Ambient patrol · ${hubName}`;
      }

      if (reducedMotion) {
        st.moving = false;
      } else if (st.pauseRemaining > 0) {
        st.pauseRemaining -= delta;
        st.moving = false;
      } else if (st.path.length === 0) {
        if (!st.isLiveEvent) {
          st.patrolIndex = (st.patrolIndex + 1) % st.citizen.patrolHubIds.length;
          const nextHubId =
            st.citizen.patrolHubIds[st.patrolIndex] ?? st.citizen.homeHubId;
          const nextHub = getHubById(nextHubId);
          if (nextHub) {
            st.targetHubId = nextHub.id;
            const spreadAngle = (i / states.length) * Math.PI * 2;
            const [goalX, goalZ] = resolveWorldCollisions(
              nextHub.entrancePoint[0] + Math.cos(spreadAngle) * 1.45,
              nextHub.entrancePoint[1] + Math.sin(spreadAngle) * 1.45,
              0.55,
            );
            st.path = findWaypointPath(st.x, st.z, goalX, goalZ);
            st.activityLabel = `Ambient patrol → ${nextHub.shortName}`;
          }
        } else {
          st.moving = false;
        }
      } else {
        const waypoint = st.path[0]!;
        const dx = waypoint[0] - st.x;
        const dz = waypoint[1] - st.z;
        const dist = Math.hypot(dx, dz);

        if (dist <= 0.35) {
          st.path.shift();
          if (st.path.length === 0) {
            st.currentHubId = st.targetHubId;
            st.moving = false;
            if (!st.isLiveEvent) {
              const hubName = getHubById(st.currentHubId)?.shortName ?? "Plaza";
              st.activityLabel = `Ambient patrol · ${hubName}`;
              st.pauseRemaining = 3.2 + (i % 4) * 1.1;
            }
          }
        } else {
          const speed = st.citizen.walkSpeed * (st.isLiveEvent ? 1.35 : 1);
          const step = Math.min(dist, speed * delta);
          const [nextX, nextZ] = resolveWorldCollisions(
            st.x + (dx / dist) * step,
            st.z + (dz / dist) * step,
            0.55,
          );
          st.x = nextX;
          st.z = nextZ;
          st.yaw = lerpAngle(st.yaw, Math.atan2(dx, dz), Math.min(1, delta * 9));
          st.moving = true;
        }
      }

      villageFrameState.citizens.set(st.citizen.id, {
        id: st.citizen.id,
        x: st.x,
        z: st.z,
        yaw: st.yaw,
        moving: st.moving,
        currentHubId: st.currentHubId,
        targetHubId: st.targetHubId,
        activityLabel: st.activityLabel,
        isLiveEvent: st.isLiveEvent,
      });
    }
  });

  return (
    <group>
      {VILLAGE_CITIZENS.map((citizen) => (
        <AgentAvatar
          key={citizen.id}
          citizen={citizen}
          selected={selectedCitizenId === citizen.id}
          reducedMotion={reducedMotion}
          compact={compact}
          isLiveEvent={Boolean(liveCommands[citizen.id])}
          onSelect={(id) => setSelectedCitizenId(id)}
        />
      ))}
    </group>
  );
}
