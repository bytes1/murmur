"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { GRAPHICS_PROFILES, WORLD_CONFIG } from "../config/world-config";
import { useVillageStore } from "../stores/use-village-store";
import { VillageScene } from "./VillageScene";

interface WebGLErrorBoundaryProps {
  onError: (message: string) => void;
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface WebGLErrorBoundaryState {
  hasError: boolean;
}

class WebGLErrorBoundary extends React.Component<
  WebGLErrorBoundaryProps,
  WebGLErrorBoundaryState
> {
  constructor(props: WebGLErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): WebGLErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    this.props.onError(
      error.message || "WebGL renderer failed to initialize on this device.",
    );
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface VillageCanvasProps {
  compact?: boolean;
  onSwitchTo2D: () => void;
}

function WebGLContextWatcher({ onContextLost }: { onContextLost: () => void }) {
  const canvas = useThree((state) => state.gl.domElement);
  useEffect(() => {
    const handleContextLoss = (event: Event) => {
      event.preventDefault();
      onContextLost();
    };
    canvas.addEventListener("webglcontextlost", handleContextLoss);
    return () => canvas.removeEventListener("webglcontextlost", handleContextLoss);
  }, [canvas, onContextLost]);
  return null;
}

export function VillageCanvas({
  compact = false,
  onSwitchTo2D,
}: VillageCanvasProps) {
  const graphicsPreset = useVillageStore((s) => s.graphicsPreset);
  const setWebglError = useVillageStore((s) => s.setWebglError);
  const [contextLost, setContextLost] = useState(false);
  const handleContextLost = useCallback(() => {
    setContextLost(true);
    setWebglError("WebGL context lost.");
  }, [setWebglError]);

  const profile = GRAPHICS_PROFILES[graphicsPreset];

  const fallbackUi = (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#08101c] p-6 text-center">
      <p className="text-sm font-semibold text-foreground">
        3D WebGL view is unavailable on this browser session
      </p>
      <p className="max-w-md text-xs text-muted-foreground">
        Hardware acceleration or WebGL context initialization was interrupted. Switch to
        the interactive 2D Village Map to explore every district and citizen without WebGL.
      </p>
      <button
        type="button"
        onClick={onSwitchTo2D}
        className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
      >
        Open 2D Village Map
      </button>
    </div>
  );

  if (contextLost) {
    return fallbackUi;
  }

  return (
    <WebGLErrorBoundary
      onError={(msg) => setWebglError(msg)}
      fallback={fallbackUi}
    >
      <Canvas
        shadows={profile.shadows ? "percentage" : false}
        dpr={[profile.dpr[0], profile.dpr[1]]}
        gl={{
          antialias: profile.antialias,
          powerPreference: "high-performance",
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.03,
        }}
        camera={{
          position: [31, 51, 69],
          fov: WORLD_CONFIG.camera.fov,
          near: WORLD_CONFIG.camera.near,
          far: WORLD_CONFIG.camera.far,
        }}
        onCreated={() => setWebglError(null)}
        className="h-full w-full touch-none select-none"
      >
        <VillageScene compact={compact} />
        <WebGLContextWatcher onContextLost={handleContextLost} />
      </Canvas>
    </WebGLErrorBoundary>
  );
}
