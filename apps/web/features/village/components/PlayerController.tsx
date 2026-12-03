"use client";

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { WORLD_CONFIG } from "../config/world-config";
import {
  detectNearbyHub,
  distance2D,
  resolveWorldCollisions,
} from "../navigation/nav-graph";
import {
  useVillageStore,
  villageFrameState,
} from "../stores/use-village-store";
import { PlayerAvatar } from "./PlayerAvatar";

interface PlayerControllerProps {
  compact: boolean;
  reducedMotion: boolean;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

function lerpAngle(current: number, target: number, alpha: number): number {
  const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + diff * alpha;
}

/**
 * Handles player keyboard movement (WASD / Arrow keys + Shift sprint),
 * mobile virtual pad, click-to-move pathfollowing, collision resolution,
 * proximity hub detection, and throttled ~6 Hz UI state synchronization.
 */
export function PlayerController({
  compact,
  reducedMotion,
}: PlayerControllerProps) {
  const pressedKeys = useRef<Set<string>>(new Set());
  const syncTimer = useRef(0);
  const lastNearbyId = useRef<string | null>(
    useVillageStore.getState().nearbyHubId,
  );

  useEffect(() => {
    if (compact) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableElement(event.target)) return;
      const key = event.key.toLowerCase();
      if (
        key === "w" ||
        key === "a" ||
        key === "s" ||
        key === "d" ||
        key === "arrowup" ||
        key === "arrowdown" ||
        key === "arrowleft" ||
        key === "arrowright" ||
        key === "shift" ||
        key === "q" ||
        key === "e"
      ) {
        pressedKeys.current.add(key);
        if (key.startsWith("arrow")) {
          event.preventDefault();
        }
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      pressedKeys.current.delete(event.key.toLowerCase());
    };

    const onBlur = () => {
      pressedKeys.current.clear();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [compact]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const keys = pressedKeys.current;

    // Camera keyboard orbit via Q / E
    if (!compact) {
      if (keys.has("q")) {
        villageFrameState.cameraYaw += delta * 1.45;
      }
      if (keys.has("e")) {
        villageFrameState.cameraYaw -= delta * 1.45;
      }
    }

    // Collect directional input relative to camera yaw
    let inputForward = 0;
    let inputRight = 0;
    if (keys.has("w") || keys.has("arrowup")) inputForward += 1;
    if (keys.has("s") || keys.has("arrowdown")) inputForward -= 1;
    if (keys.has("d") || keys.has("arrowright")) inputRight += 1;
    if (keys.has("a") || keys.has("arrowleft")) inputRight -= 1;

    // Add mobile virtual pad input
    inputRight += villageFrameState.virtualPad.x;
    inputForward -= villageFrameState.virtualPad.z;

    const hasManualInput =
      Math.abs(inputForward) > 0.05 || Math.abs(inputRight) > 0.05;

    let moving = false;
    const speed =
      WORLD_CONFIG.playerWalkSpeed *
      (keys.has("shift") ? WORLD_CONFIG.playerSprintMultiplier : 1);

    if (hasManualInput) {
      // Manual WASD overrides click-to-move path
      villageFrameState.movePath = [];
      villageFrameState.destinationMarker = null;

      const mag = Math.hypot(inputForward, inputRight);
      const normF = inputForward / mag;
      const normR = inputRight / mag;

      // Camera forward vector in XZ plane (camera sits at +sin(yaw), +cos(yaw) looking toward player)
      const camYaw = villageFrameState.cameraYaw;
      const fwdX = -Math.sin(camYaw);
      const fwdZ = -Math.cos(camYaw);
      const rightX = Math.cos(camYaw);
      const rightZ = -Math.sin(camYaw);

      const moveX = (fwdX * normF + rightX * normR) * speed * delta;
      const moveZ = (fwdZ * normF + rightZ * normR) * speed * delta;

      const [nextX, nextZ] = resolveWorldCollisions(
        villageFrameState.playerX + moveX,
        villageFrameState.playerZ + moveZ,
      );

      const stepDist = distance2D(
        villageFrameState.playerX,
        villageFrameState.playerZ,
        nextX,
        nextZ,
      );

      if (stepDist > 0.0005) {
        const targetYaw = Math.atan2(
          nextX - villageFrameState.playerX,
          nextZ - villageFrameState.playerZ,
        );
        villageFrameState.playerYaw = lerpAngle(
          villageFrameState.playerYaw,
          targetYaw,
          Math.min(1, delta * 14),
        );
        villageFrameState.playerX = nextX;
        villageFrameState.playerZ = nextZ;
        moving = true;
      }
    } else if (villageFrameState.movePath.length > 0) {
      const target = villageFrameState.movePath[0]!;
      const dx = target[0] - villageFrameState.playerX;
      const dz = target[1] - villageFrameState.playerZ;
      const dist = Math.hypot(dx, dz);

      if (dist <= 0.35) {
        villageFrameState.movePath.shift();
        if (villageFrameState.movePath.length === 0) {
          villageFrameState.destinationMarker = null;
        }
      } else {
        const step = Math.min(dist, speed * delta);
        const [nextX, nextZ] = resolveWorldCollisions(
          villageFrameState.playerX + (dx / dist) * step,
          villageFrameState.playerZ + (dz / dist) * step,
        );
        const targetYaw = Math.atan2(dx, dz);
        villageFrameState.playerYaw = lerpAngle(
          villageFrameState.playerYaw,
          targetYaw,
          Math.min(1, delta * 14),
        );
        villageFrameState.playerX = nextX;
        villageFrameState.playerZ = nextZ;
        moving = true;
      }
    }

    villageFrameState.isMoving = moving;

    // Immediate proximity detection update when hub changes + coarse 6 Hz HUD sync
    syncTimer.current += delta;
    const nearbyHub = detectNearbyHub(
      villageFrameState.playerX,
      villageFrameState.playerZ,
    );
    const nearbyId = nearbyHub?.id ?? null;

    if (nearbyId !== lastNearbyId.current || syncTimer.current >= 0.16) {
      syncTimer.current = 0;
      lastNearbyId.current = nearbyId;

      useVillageStore.getState().syncFrameSnapshot(
        {
          x: villageFrameState.playerX,
          z: villageFrameState.playerZ,
          yaw: villageFrameState.playerYaw,
          cameraYaw: villageFrameState.cameraYaw,
          cameraDistance: villageFrameState.cameraDistance,
        },
        nearbyId,
        villageFrameState.destinationMarker,
        [...villageFrameState.citizens.values()],
      );
    }
  });

  return <PlayerAvatar reducedMotion={reducedMotion} />;
}
