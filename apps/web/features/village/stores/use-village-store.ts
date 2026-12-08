"use client";

import { create } from "zustand";
import { VILLAGE_CITIZENS } from "../config/agent-registry";
import { getHubById } from "../config/hub-registry";
import {
  clampCameraDistance,
  isValidGraphicsPreset,
  WORLD_CONFIG,
} from "../config/world-config";
import { resolveWorldCollisions } from "../navigation/nav-graph";
import { shouldReplaceCommand } from "../activity/router";
import { nextMomentCues, type VillageMoment } from "../activity/moments";
import type {
  CitizenRuntimePose,
  GraphicsPreset,
  PlayerPose,
  Vector2Tuple,
  VillageCitizenEventCommand,
  VillageMarketFollow,
  VillageViewMode,
} from "../types/village";

/**
 * Mutable frame-rate state updated inside R3F `useFrame` loops without triggering
 * React re-renders. UI components read coarse snapshots synced from here at ~6 Hz.
 */
export interface MutableVillageFrameState {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  isMoving: boolean;
  cameraYaw: number;
  cameraDistance: number;
  movePath: Vector2Tuple[];
  destinationMarker: Vector2Tuple | null;
  virtualPad: { x: number; z: number };
  citizens: Map<string, CitizenRuntimePose>;
}

function createInitialCitizenMap(): Map<string, CitizenRuntimePose> {
  const map = new Map<string, CitizenRuntimePose>();
  VILLAGE_CITIZENS.forEach((citizen, index) => {
    const homeHub = getHubById(citizen.homeHubId);
    const angle = (index / VILLAGE_CITIZENS.length) * Math.PI * 2;
    const baseX = homeHub ? homeHub.entrancePoint[0] : 0;
    const baseZ = homeHub ? homeHub.entrancePoint[1] : 5.4;
    const offsetX = Math.cos(angle) * 1.4;
    const offsetZ = Math.sin(angle) * 1.4;
    const [safeX, safeZ] = resolveWorldCollisions(baseX + offsetX, baseZ + offsetZ, 0.55);

    map.set(citizen.id, {
      id: citizen.id,
      x: safeX,
      z: safeZ,
      yaw: angle,
      moving: false,
      currentHubId: citizen.homeHubId,
      targetHubId: citizen.patrolHubIds[1] ?? citizen.homeHubId,
      activityLabel: `Ambient patrol · ${homeHub?.shortName ?? "Plaza"}`,
      isLiveEvent: false,
    });
  });
  return map;
}

export const villageFrameState: MutableVillageFrameState = {
  playerX: WORLD_CONFIG.defaultSpawn.x,
  playerZ: WORLD_CONFIG.defaultSpawn.z,
  playerYaw: WORLD_CONFIG.defaultSpawn.yaw,
  isMoving: false,
  cameraYaw: WORLD_CONFIG.defaultSpawn.cameraYaw,
  cameraDistance: WORLD_CONFIG.defaultSpawn.cameraDistance,
  movePath: [],
  destinationMarker: null,
  virtualPad: { x: 0, z: 0 },
  citizens: createInitialCitizenMap(),
};

export function loadPersistedGraphicsSettings(): {
  preset: GraphicsPreset;
  reducedMotion: boolean;
} {
  if (typeof window === "undefined") {
    return { preset: "medium", reducedMotion: false };
  }
  try {
    const raw = window.localStorage.getItem(WORLD_CONFIG.storageKeys.graphics);
    const systemReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    if (!raw) {
      return { preset: "medium", reducedMotion: systemReduced };
    }
    const parsed = JSON.parse(raw) as { preset?: unknown; reducedMotion?: unknown };
    return {
      preset: isValidGraphicsPreset(parsed.preset) ? parsed.preset : "medium",
      reducedMotion:
        typeof parsed.reducedMotion === "boolean"
          ? parsed.reducedMotion
          : systemReduced,
    };
  } catch {
    return { preset: "medium", reducedMotion: false };
  }
}

export function savePersistedGraphicsSettings(
  preset: GraphicsPreset,
  reducedMotion: boolean,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      WORLD_CONFIG.storageKeys.graphics,
      JSON.stringify({ preset, reducedMotion }),
    );
  } catch {
    // Ignore storage quota or private browsing errors cleanly.
  }
}

export function loadPersistedPlayerPose(): PlayerPose | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(WORLD_CONFIG.storageKeys.pose);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerPose>;
    if (
      typeof parsed.x !== "number" ||
      typeof parsed.z !== "number" ||
      typeof parsed.yaw !== "number" ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.z) ||
      !Number.isFinite(parsed.yaw)
    ) {
      return null;
    }
    const [safeX, safeZ] = resolveWorldCollisions(parsed.x, parsed.z);
    return {
      x: safeX,
      z: safeZ,
      yaw: parsed.yaw,
      cameraYaw:
        typeof parsed.cameraYaw === "number" && Number.isFinite(parsed.cameraYaw)
          ? parsed.cameraYaw
          : WORLD_CONFIG.defaultSpawn.cameraYaw,
      cameraDistance: clampCameraDistance(
        typeof parsed.cameraDistance === "number" &&
          Number.isFinite(parsed.cameraDistance)
          ? parsed.cameraDistance
          : WORLD_CONFIG.defaultSpawn.cameraDistance,
      ),
    };
  } catch {
    return null;
  }
}

export function savePersistedPlayerPose(pose: PlayerPose): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      WORLD_CONFIG.storageKeys.pose,
      JSON.stringify({
        x: Number(pose.x.toFixed(2)),
        z: Number(pose.z.toFixed(2)),
        yaw: Number(pose.yaw.toFixed(3)),
        cameraYaw: Number(pose.cameraYaw.toFixed(3)),
        cameraDistance: Number(pose.cameraDistance.toFixed(2)),
      }),
    );
  } catch {
    // Ignore sessionStorage restrictions cleanly.
  }
}

export interface VillageStoreState {
  viewMode: VillageViewMode;
  graphicsPreset: GraphicsPreset;
  reducedMotion: boolean;
  hydratedPreferences: boolean;

  /** Coarse synced player pose for minimap, HUD coordinates & route persistence. */
  playerPose: PlayerPose;
  /** Hub the player is currently standing near (proximity trigger). */
  nearbyHubId: string | null;
  /** Hub explicitly clicked/inspected in the HUD or 2D map. */
  selectedHubId: string | null;
  /** Citizen currently inspected in CitizenProfilePanel. */
  selectedCitizenId: string | null;
  conversationAgentId: string | null;
  followedCitizenId: string | null;
  followedMarket: VillageMarketFollow | null;
  setFollowedMarket: (market: VillageMarketFollow | null) => void;
  setFollowedCitizenId: (id: string | null) => void;
  liveMoments: readonly VillageMoment[];
  replayMoment: VillageMoment | null;
  inspectedMoment: VillageMoment | null;
  workflowPanelOpen: boolean;
  watchNextMoment: boolean;
  showLiveMoment: (moment: VillageMoment) => void;
  expireMoment: (id: string) => void;
  setReplayMoment: (moment: VillageMoment | null) => void;
  inspectMoment: (moment: VillageMoment | null) => void;
  setWorkflowPanelOpen: (open: boolean) => void;
  setWatchNextMoment: (watch: boolean) => void;
  /** Optional target destination shown on minimap & ground ring. */
  activeDestination: Vector2Tuple | null;
  /** Coarse citizen snapshots for minimap dots & activity list. */
  citizenSnapshots: readonly CitizenRuntimePose[];
  /** Live event command overrides (populated by Part 12 SSE). */
  liveCitizenCommands: Readonly<Record<string, VillageCitizenEventCommand>>;

  /** UI panel visibility flags */
  settingsOpen: boolean;
  controlsHelpOpen: boolean;
  activityPanelOpen: boolean;
  districtDrawerOpen: boolean;
  webglError: string | null;

  /** Monotonic counter bumped on instant fast-travel so camera eases smoothly. */
  teleportNonce: number;

  hydrateFromBrowserStorage: () => void;
  setViewMode: (mode: VillageViewMode) => void;
  setGraphicsPreset: (preset: GraphicsPreset) => void;
  setReducedMotion: (reduced: boolean) => void;
  toggleReducedMotion: () => void;
  setSelectedHubId: (hubId: string | null) => void;
  setSelectedCitizenId: (citizenId: string | null) => void;
  setConversationAgentId: (citizenId: string | null) => void;
  setNearbyHubId: (hubId: string | null) => void;
  syncFrameSnapshot: (
    pose: PlayerPose,
    nearbyHubId: string | null,
    destination: Vector2Tuple | null,
    citizens: CitizenRuntimePose[],
  ) => void;
  walkToPoint: (target: Vector2Tuple, path: Vector2Tuple[]) => void;
  fastTravelToHub: (hubId: string) => void;
  resetToCentralPlaza: () => void;
  toggleCameraOverview: () => void;
  dispatchLiveCitizenCommand: (command: VillageCitizenEventCommand) => void;
  clearExpiredCitizenCommands: (nowMs: number) => void;
  setSettingsOpen: (open: boolean) => void;
  setControlsHelpOpen: (open: boolean) => void;
  setActivityPanelOpen: (open: boolean) => void;
  setDistrictDrawerOpen: (open: boolean) => void;
  setWebglError: (message: string | null) => void;
}

export const useVillageStore = create<VillageStoreState>((set, get) => ({
  viewMode: "3d",
  graphicsPreset: "medium",
  reducedMotion: false,
  hydratedPreferences: false,

  playerPose: WORLD_CONFIG.defaultSpawn,
  nearbyHubId: "central-plaza",
  selectedHubId: null,
  selectedCitizenId: null,
  conversationAgentId: null,
  followedMarket: null,
  liveMoments: [],
  replayMoment: null,
  inspectedMoment: null,
  workflowPanelOpen: false,
  watchNextMoment: false,
  activeDestination: null,
  citizenSnapshots: [...villageFrameState.citizens.values()],
  liveCitizenCommands: {},

  settingsOpen: false,
  controlsHelpOpen: false,
  activityPanelOpen: false,
  districtDrawerOpen: false,
  webglError: null,
  teleportNonce: 0,

  hydrateFromBrowserStorage: () => {
    if (get().hydratedPreferences) return;
    const gfx = loadPersistedGraphicsSettings();
    const persistedPose = loadPersistedPlayerPose();
    if (persistedPose) {
      villageFrameState.playerX = persistedPose.x;
      villageFrameState.playerZ = persistedPose.z;
      villageFrameState.playerYaw = persistedPose.yaw;
      villageFrameState.cameraYaw = persistedPose.cameraYaw;
      villageFrameState.cameraDistance = persistedPose.cameraDistance;
    }
    set({
      graphicsPreset: gfx.preset,
      reducedMotion: gfx.reducedMotion,
      playerPose: persistedPose ?? WORLD_CONFIG.defaultSpawn,
      hydratedPreferences: true,
    });
  },

  setViewMode: (viewMode) => set({ viewMode }),

  setGraphicsPreset: (graphicsPreset) => {
    savePersistedGraphicsSettings(graphicsPreset, get().reducedMotion);
    set({ graphicsPreset });
  },

  setReducedMotion: (reducedMotion) => {
    savePersistedGraphicsSettings(get().graphicsPreset, reducedMotion);
    set({ reducedMotion });
  },

  toggleReducedMotion: () => {
    const next = !get().reducedMotion;
    savePersistedGraphicsSettings(get().graphicsPreset, next);
    set({ reducedMotion: next });
  },

  setSelectedHubId: (selectedHubId) =>
    set({ selectedHubId, selectedCitizenId: null }),

  setSelectedCitizenId: (selectedCitizenId) =>
    set({ selectedCitizenId, selectedHubId: null }),
  setConversationAgentId: (conversationAgentId) => set({ conversationAgentId }),

  setFollowedMarket: (followedMarket) => set({ followedMarket, followedCitizenId: null }),
  showLiveMoment: (moment) => set((state) => ({ liveMoments: nextMomentCues(state.liveMoments, moment) })),
  expireMoment: (id) => set((state) => ({ liveMoments: state.liveMoments.filter((moment) => moment.activity.id !== id) })),
  setReplayMoment: (replayMoment) => set({ replayMoment }),
  inspectMoment: (inspectedMoment) => set({ inspectedMoment, workflowPanelOpen: true }),
  setWorkflowPanelOpen: (workflowPanelOpen) => set({ workflowPanelOpen }),
  setWatchNextMoment: (watchNextMoment) => set({ watchNextMoment }),

  setNearbyHubId: (nearbyHubId) => set({ nearbyHubId }),

  syncFrameSnapshot: (playerPose, nearbyHubId, activeDestination, citizens) => {
    savePersistedPlayerPose(playerPose);
    set({
      playerPose,
      nearbyHubId,
      activeDestination,
      citizenSnapshots: citizens,
    });
  },

  walkToPoint: (target, path) => {
    villageFrameState.movePath = [...path];
    villageFrameState.destinationMarker = path.length ? target : null;
    set({ activeDestination: villageFrameState.destinationMarker });
  },

  fastTravelToHub: (hubId) => {
    const hub = getHubById(hubId);
    if (!hub) return;
    const [safeX, safeZ] = resolveWorldCollisions(
      hub.entrancePoint[0],
      hub.entrancePoint[1],
    );
    const faceYaw = Math.atan2(
      hub.position[0] - safeX,
      hub.position[2] - safeZ,
    );
    // Position camera behind the player looking straight toward the landmark so
    // the full architecture frames cleanly above the bottom inspection card.
    const framedCameraYaw =
      hub.id === "central-plaza"
        ? WORLD_CONFIG.defaultSpawn.cameraYaw
        : Math.atan2(safeX - hub.position[0], safeZ - hub.position[2]) + 0.28;
    const framedDistance =
      hub.id === "central-plaza"
        ? WORLD_CONFIG.defaultSpawn.cameraDistance
        : 22.5;

    villageFrameState.playerX = safeX;
    villageFrameState.playerZ = safeZ;
    villageFrameState.playerYaw = faceYaw;
    villageFrameState.cameraYaw = framedCameraYaw;
    villageFrameState.cameraDistance = framedDistance;
    villageFrameState.movePath = [];
    villageFrameState.destinationMarker = null;

    const nextPose: PlayerPose = {
      x: safeX,
      z: safeZ,
      yaw: faceYaw,
      cameraYaw: framedCameraYaw,
      cameraDistance: framedDistance,
    };
    savePersistedPlayerPose(nextPose);

    set((state) => ({
      playerPose: nextPose,
      nearbyHubId: hub.id,
      selectedHubId: hub.id,
      selectedCitizenId: null,
      activeDestination: null,
      districtDrawerOpen: false,
      teleportNonce: state.teleportNonce + 1,
    }));
  },

  resetToCentralPlaza: () => {
    const spawn = WORLD_CONFIG.defaultSpawn;
    villageFrameState.playerX = spawn.x;
    villageFrameState.playerZ = spawn.z;
    villageFrameState.playerYaw = spawn.yaw;
    villageFrameState.cameraYaw = spawn.cameraYaw;
    villageFrameState.cameraDistance = spawn.cameraDistance;
    villageFrameState.movePath = [];
    villageFrameState.destinationMarker = null;
    savePersistedPlayerPose(spawn);

    set((state) => ({
      playerPose: spawn,
      nearbyHubId: "central-plaza",
      selectedHubId: null,
      selectedCitizenId: null,
      activeDestination: null,
      teleportNonce: state.teleportNonce + 1,
    }));
  },

  toggleCameraOverview: () => {
    const isFar =
      villageFrameState.cameraDistance >
      (WORLD_CONFIG.camera.overviewDistance + WORLD_CONFIG.camera.streetDistance) / 2;
    const nextDist = isFar
      ? WORLD_CONFIG.camera.streetDistance
      : WORLD_CONFIG.camera.overviewDistance;
    villageFrameState.cameraDistance = nextDist;
    const nextPose: PlayerPose = {
      x: villageFrameState.playerX,
      z: villageFrameState.playerZ,
      yaw: villageFrameState.playerYaw,
      cameraYaw: villageFrameState.cameraYaw,
      cameraDistance: nextDist,
    };
    savePersistedPlayerPose(nextPose);
    set({ playerPose: nextPose });
  },

  dispatchLiveCitizenCommand: (command) =>
    set((state) => !shouldReplaceCommand(state.liveCitizenCommands[command.agentId], command, Date.now()) ? state : ({
      liveCitizenCommands: {
        ...state.liveCitizenCommands,
        [command.agentId]: command,
      },
    })),

  followedCitizenId: null,
  setFollowedCitizenId: (followedCitizenId) => set({ followedCitizenId }),

  clearExpiredCitizenCommands: (nowMs) =>
    set((state) => {
      let changed = false;
      const next: Record<string, VillageCitizenEventCommand> = {};
      for (const [id, cmd] of Object.entries(state.liveCitizenCommands)) {
        if (cmd.expiresAtMs > nowMs) {
          next[id] = cmd;
        } else {
          changed = true;
        }
      }
      return changed ? { liveCitizenCommands: next } : state;
    }),

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setControlsHelpOpen: (controlsHelpOpen) => set({ controlsHelpOpen }),
  setActivityPanelOpen: (activityPanelOpen) => set({ activityPanelOpen }),
  setDistrictDrawerOpen: (districtDrawerOpen) => set({ districtDrawerOpen }),
  setWebglError: (webglError) => set({ webglError }),
}));
