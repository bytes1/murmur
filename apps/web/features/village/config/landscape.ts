import { ENABLED_HUBS } from "./hub-registry";
import type { Vector2Tuple } from "../types/village";

export const RIVER_LEVEL = -0.64;
export const RIVER_BRIDGES = [-7, 19] as const;
export const BRIDGE_HALF_WIDTH = 1.35;

export const PLAZA_OUTLINE: readonly Vector2Tuple[] = [
  [-7.3, -3.9], [-3.7, -6.5], [2.6, -6.6], [7.1, -4.5],
  [8.1, 0.1], [6.4, 5.4], [2.7, 7.7], [-3.6, 7.2], [-7.2, 4.3],
];

// The radius encloses the imported model's X/Z bounds at the listed render height.
export const COTTAGE_MODELS = [
  { name: "House_1", height: 5.05, footprintRadius: 2.55 },
  { name: "House_2", height: 5.05, footprintRadius: 3.17 },
  { name: "House_4", height: 3.65, footprintRadius: 4.89 },
] as const;

export const COTTAGE_LOTS = [
  { x: -10.6, z: -13.8, yaw: 0.2, scale: 0.86, style: 0 },
  { x: -7.1, z: -16.2, yaw: 0.3, scale: 0.79, style: 1 },
  { x: 6.25, z: -16.35, yaw: -0.22, scale: 0.86, style: 2 },
  { x: -10.7, z: 5, yaw: 1.65, scale: 0.78, style: 2 },
  { x: -8.5, z: 17, yaw: 2.7, scale: 0.86, style: 0 },
  { x: -7.6, z: 21.9, yaw: 2.7, scale: 0.87, style: 1 },
  { x: 9.1, z: 20.1, yaw: -2.5, scale: 0.85, style: 1 },
  { x: 12.6, z: 20.6, yaw: -2.3, scale: 0.78, style: 0 },
  { x: 21.6, z: -5.3, yaw: -1.22, scale: 0.81, style: 0 },
  { x: 20.6, z: 16.4, yaw: -1.85, scale: 0.73, style: 2 },
  { x: 6.1, z: -27.5, yaw: 0.2, scale: 0.83, style: 2 },
  { x: -23.2, z: -21.8, yaw: 0.55, scale: 0.94, style: 1 },
  { x: -17.8, z: -4.75, yaw: 1.32, scale: 0.76, style: 0 },
  { x: -21.8, z: -6.25, yaw: 1.27, scale: 0.69, style: 1 },
  { x: -8.25, z: -20.95, yaw: 0.88, scale: 0.74, style: 0 },
  { x: 22.1, z: -21.9, yaw: -0.67, scale: 0.71, style: 1 },
  { x: 19.4, z: 20.9, yaw: -1.84, scale: 0.73, style: 0 },
] as const;

export function riverX(z: number): number {
  return 30.5 + 3.6 * Math.sin(z * 0.077 + 0.46) + 1.25 * Math.sin(z * 0.166 - 0.6);
}

export function riverHalfWidth(z: number): number {
  return 2.25 + 0.32 * Math.sin(z * 0.14);
}

export function isWater(x: number, z: number, padding = 0): boolean {
  const onBridge = RIVER_BRIDGES.some((bridgeZ) => Math.abs(z - bridgeZ) < BRIDGE_HALF_WIDTH - padding * 0.4);
  return !onBridge && Math.abs(x - riverX(z)) < riverHalfWidth(z) + padding;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function terrainHeight(x: number, z: number): number {
  const outer = smoothstep(21, 57, Math.hypot(x, z));
  const broadHills = 3.6 + 2.8 * Math.sin(x * 0.064 + z * 0.041) ** 2 + 2.5 * Math.cos(z * 0.09 - x * 0.037);
  let height = 0.32 + 0.35 * Math.sin(x * 0.151 + z * 0.12) + 0.27 * Math.cos(z * 0.205 - x * 0.06) + broadHills * outer;

  for (const hub of ENABLED_HUBS) {
    const distance = Math.hypot(x - hub.position[0], z - hub.position[2]);
    const apron = 1 - smoothstep(hub.collisionRadius + 0.9, hub.collisionRadius + 5, distance);
    height += (hub.position[1] - height) * apron;
  }

  const bank = Math.abs(x - riverX(z)) - riverHalfWidth(z);
  return -1.35 + (height + 1.35) * smoothstep(-0.72, 1.65, bank);
}

export function walkHeight(x: number, z: number): number {
  const bridge = RIVER_BRIDGES.find((bridgeZ) => Math.abs(z - bridgeZ) <= BRIDGE_HALF_WIDTH + 0.12);
  if (bridge === undefined) return terrainHeight(x, z);
  const span = riverHalfWidth(bridge) + 1.45;
  const normalizedX = Math.abs(x - riverX(bridge)) / span;
  if (normalizedX >= 1) return terrainHeight(x, z);

  const left = terrainHeight(riverX(bridge) - span, bridge) + 0.08;
  const right = terrainHeight(riverX(bridge) + span, bridge) + 0.08;
  const progress = (x - riverX(bridge) + span) / (span * 2);
  const deck = left + (right - left) * progress + Math.sin(progress * Math.PI) * 0.68;
  return Math.max(terrainHeight(x, z), deck);
}

export function seededUnit(seed: number): number {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}
