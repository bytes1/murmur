"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { walkHeight } from "../config/landscape";
import { clampCameraDistance, WORLD_CONFIG } from "../config/world-config";
import {
  useVillageStore,
  villageFrameState,
} from "../stores/use-village-store";

interface VillageCameraProps {
  compact: boolean;
  reducedMotion: boolean;
}

/**
 * Smooth isometric / angled third-person follow camera:
 * - Tracks the player smoothly with damped interpolation (or instant under reduced motion).
 * - Supports pointer drag to orbit horizontally & mouse wheel / pinch zoom.
 * - Syncs yaw & distance into `villageFrameState` so leaving and returning to `/village`
 *   restores the player's exact camera perspective.
 */
export function VillageCamera({ compact, reducedMotion }: VillageCameraProps) {
  const { camera, gl, size } = useThree();
  const teleportNonce = useVillageStore((s) => s.teleportNonce);

  const lookTarget = useRef(
    new THREE.Vector3(0, 5, 0),
  );
  const desiredPos = useRef(new THREE.Vector3());
  const desiredAim = useRef(new THREE.Vector3());
  const dragging = useRef(false);
  const lastPointerX = useRef(0);
  const lastPinchDist = useRef<number | null>(null);
  const previewOrbit = useRef<{ yaw: number; distance: number }>({
    yaw: WORLD_CONFIG.defaultSpawn.cameraYaw,
    distance: WORLD_CONFIG.camera.compactDistance,
  });
  const hasFramed = useRef(false);
  const slowTransition = useRef(0.9);

  useEffect(() => {
    slowTransition.current = 0.9;
  }, [teleportNonce]);

  useEffect(() => {
    const dom = gl.domElement;

    const onPointerDown = (e: PointerEvent) => {
      // Allow left-drag or right-drag to orbit camera
      if (e.button === 0 || e.button === 2) {
        dragging.current = true;
        lastPointerX.current = e.clientX;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging.current) return;
      const dx = e.clientX - lastPointerX.current;
      lastPointerX.current = e.clientX;
      if (compact) previewOrbit.current.yaw -= dx * 0.0065;
      else villageFrameState.cameraYaw -= dx * 0.0065;
    };

    const onPointerUp = () => {
      dragging.current = false;
    };

    const zoomBy = (amount: number) => {
      if (compact) previewOrbit.current.distance = clampCameraDistance(previewOrbit.current.distance + amount);
      else villageFrameState.cameraDistance = clampCameraDistance(villageFrameState.cameraDistance + amount);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomBy(e.deltaY * 0.015);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const t0 = e.touches[0]!;
        const t1 = e.touches[1]!;
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        if (lastPinchDist.current !== null) {
          const diff = lastPinchDist.current - dist;
          zoomBy(diff * 0.045);
        }
        lastPinchDist.current = dist;
      }
    };

    const onTouchEnd = () => {
      lastPinchDist.current = null;
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    dom.addEventListener("wheel", onWheel, { passive: false });
    dom.addEventListener("touchmove", onTouchMove, { passive: true });
    dom.addEventListener("touchend", onTouchEnd);
    dom.addEventListener("contextmenu", onContextMenu);

    return () => {
      dom.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      dom.removeEventListener("wheel", onWheel);
      dom.removeEventListener("touchmove", onTouchMove);
      dom.removeEventListener("touchend", onTouchEnd);
      dom.removeEventListener("contextmenu", onContextMenu);
    };
  }, [compact, gl]);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);

    if (compact && !reducedMotion && !dragging.current) {
      previewOrbit.current.yaw += delta * 0.08;
    }

    const zoom = compact
      ? previewOrbit.current.distance
      : villageFrameState.cameraDistance;
    const panorama = THREE.MathUtils.smoothstep(zoom, 35, 64);
    const followed = useVillageStore.getState().followedCitizenId;
    const citizen = !compact && followed ? villageFrameState.citizens.get(followed) : null;
    const focusX = (compact ? 0 : citizen?.x ?? villageFrameState.playerX) * (1 - panorama * 0.65);
    const focusZ = (compact ? 0 : citizen?.z ?? villageFrameState.playerZ) * (1 - panorama * 0.78) - panorama * 1.8;
    const distance = zoom * (1 + panorama * Math.max(0, 1 - size.width / size.height) * 0.38);
    const yaw = compact ? previewOrbit.current.yaw : villageFrameState.cameraYaw;
    const pitch = WORLD_CONFIG.camera.elevationAngle - (1 - panorama) * 0.17;

    const horizDist = Math.cos(pitch) * distance;
    const height = Math.sin(pitch) * distance;

    desiredPos.current.set(
      focusX + Math.sin(yaw) * horizDist,
      height + walkHeight(focusX, focusZ),
      focusZ + Math.cos(yaw) * horizDist,
    );

    slowTransition.current = Math.max(0, slowTransition.current - delta);
    const alpha = reducedMotion ? 1 : 1 - Math.exp(-delta * (slowTransition.current ? 3.2 : 7.5));
    desiredAim.current.set(focusX, walkHeight(focusX, focusZ) + 1.45 + panorama * 1.1, focusZ);
    if (!hasFramed.current) {
      hasFramed.current = true;
      lookTarget.current.copy(desiredAim.current);
    }

    camera.position.lerp(desiredPos.current, alpha);
    lookTarget.current.lerp(desiredAim.current, alpha);
    camera.lookAt(lookTarget.current);
  });

  return null;
}
