import type { GraphicsPreset, GraphicsProfile, PlayerPose } from "../types/village";

/**
 * Spatial conventions for Murmur Village:
 * - Y-up right-handed coordinate system (Three.js default).
 * - North is -Z (Oracle Temple), South is +Z (Agent Embassy),
 *   West is -X (News Guild), East is +X (Observatory).
 * - Central Plaza sits at (0, 0, 0); player spawns just south of the fountain facing north.
 */
export const WORLD_CONFIG = Object.freeze({
  walkableRadius: 44,
  plazaRadius: 8.4,
  playerRadius: 0.65,
  playerWalkSpeed: 7.4,
  playerSprintMultiplier: 1.45,
  defaultSpawn: Object.freeze<PlayerPose>({
    x: 0,
    z: 5.4,
    yaw: Math.PI,
    cameraYaw: 0.32,
    cameraDistance: 64,
  }),
  camera: Object.freeze({
    fov: 40,
    near: 0.6,
    far: 220,
    minDistance: 12,
    maxDistance: 86,
    elevationAngle: 0.69,
    overviewDistance: 64,
    streetDistance: 21,
    compactDistance: 68,
  }),
  storageKeys: Object.freeze({
    graphics: "murmur.village.graphics.v1",
    pose: "murmur.village.pose.v1",
  }),
});

export const GRAPHICS_PROFILES: Readonly<Record<GraphicsPreset, GraphicsProfile>> =
  Object.freeze({
    low: {
      preset: "low",
      label: "Low",
      description: "Lighter foliage, lower resolution, and baked contact shading.",
      dpr: [0.85, 0.85],
      shadows: false,
      shadowMapSize: 512,
      foliageDensity: 0.45,
      antialias: false,
      showAtmosphericParticles: false,
    },
    medium: {
      preset: "medium",
      label: "Medium",
      description: "Balanced resolution, woodland detail, and soft shadows.",
      dpr: [1, 1.5],
      shadows: true,
      shadowMapSize: 1024,
      foliageDensity: 0.78,
      antialias: true,
      showAtmosphericParticles: true,
    },
    high: {
      preset: "high",
      label: "High",
      description: "Full vegetation, crisp resolution, and detailed shadows.",
      dpr: [1, 2],
      shadows: true,
      shadowMapSize: 2048,
      foliageDensity: 1.0,
      antialias: true,
      showAtmosphericParticles: true,
    },
  });

export function isValidGraphicsPreset(value: unknown): value is GraphicsPreset {
  return value === "low" || value === "medium" || value === "high";
}

export function clampCameraDistance(distance: number): number {
  return Math.max(
    WORLD_CONFIG.camera.minDistance,
    Math.min(WORLD_CONFIG.camera.maxDistance, distance),
  );
}
