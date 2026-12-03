import { describe, expect, it } from "vitest";
import {
  ALL_MURMUR_CITIZENS,
  EXECUTION_AGENTS,
  SUPPORTING_CITIZENS,
} from "@murmur/core";
import {
  VILLAGE_CITIZENS,
  VILLAGE_EXECUTION_AGENTS,
  VILLAGE_SUPPORTING_SERVICES,
} from "../apps/web/features/village/config/agent-registry";
import {
  ENABLED_HUBS,
  getHubById,
  HUB_REGISTRY,
  OUTER_DISTRICT_HUBS,
  SPORTS_ARENA_CONCOURSE_RADIUS,
} from "../apps/web/features/village/config/hub-registry";
import {
  clampCameraDistance,
  GRAPHICS_PROFILES,
  isValidGraphicsPreset,
  WORLD_CONFIG,
} from "../apps/web/features/village/config/world-config";
import {
  detectNearbyHub,
  distance2D,
  findPathBetweenHubs,
  findWaypointPath,
  isPointInsideCollider,
  resolveWorldCollisions,
  VILLAGE_COLLIDERS,
  VILLAGE_NAV_GRAPH,
  isLineClear,
} from "../apps/web/features/village/navigation/nav-graph";
import { COTTAGE_LOTS, COTTAGE_MODELS, isWater, RIVER_BRIDGES, RIVER_LEVEL, riverHalfWidth, riverX, terrainHeight, walkHeight } from "../apps/web/features/village/config/landscape";

describe("Part 05 — Interactive 3D Murmur Village architecture & navigation", () => {
  it("registers all 9 required Murmur Village districts with unique IDs, coordinates, and valid footprints", () => {
    const expectedIds = [
      "central-plaza",
      "sports-arena",
      "crypto-district",
      "town-hall",
      "observatory",
      "oracle-temple",
      "agent-embassy",
      "news-guild",
      "treasury",
    ];

    expect(HUB_REGISTRY).toHaveLength(9);
    expect(ENABLED_HUBS).toHaveLength(9);
    expect(OUTER_DISTRICT_HUBS).toHaveLength(8);

    const ids = HUB_REGISTRY.map((h) => h.id);
    expect(new Set(ids).size).toBe(9);
    for (const id of expectedIds) {
      expect(getHubById(id), `Missing required hub ${id}`).toBeDefined();
    }

    // Verify no two hubs overlap their collision footprints and every entrance point is navigable
    for (let i = 0; i < HUB_REGISTRY.length; i++) {
      const a = HUB_REGISTRY[i]!;
      expect(a.route.startsWith("/")).toBe(true);
      expect(a.interactionRadius).toBeGreaterThan(a.collisionRadius);
      expect(
        isPointInsideCollider(a.entrancePoint[0], a.entrancePoint[1]),
        `${a.id} entrance point must lie outside building colliders`,
      ).toBe(false);

      for (let j = i + 1; j < HUB_REGISTRY.length; j++) {
        const b = HUB_REGISTRY[j]!;
        const sep = distance2D(
          a.position[0],
          a.position[2],
          b.position[0],
          b.position[2],
        );
        expect(
          sep,
          `${a.id} and ${b.id} collision radii overlap`,
        ).toBeGreaterThan(a.collisionRadius + b.collisionRadius + 2.0);
      }
    }
  });

  it("keeps the rendered cottage roofs clear of the arena concourse", () => {
    const arena = getHubById("sports-arena")!;
    for (const { x, z, style, scale } of COTTAGE_LOTS) {
      const model = COTTAGE_MODELS[style];
      const gap = distance2D(x, z, arena.position[0], arena.position[2])
        - SPORTS_ARENA_CONCOURSE_RADIUS - model.footprintRadius * scale;
      expect(gap, `${model.name} at (${x}, ${z})`).toBeGreaterThanOrEqual(0.75);
    }
  });

  it("aligns all 12 village citizens strictly with @murmur/core (7 execution agents vs 5 supporting services)", () => {
    expect(VILLAGE_CITIZENS).toHaveLength(ALL_MURMUR_CITIZENS.length);
    expect(VILLAGE_CITIZENS).toHaveLength(12);
    expect(VILLAGE_EXECUTION_AGENTS).toHaveLength(EXECUTION_AGENTS.length);
    expect(VILLAGE_EXECUTION_AGENTS).toHaveLength(7);
    expect(VILLAGE_SUPPORTING_SERVICES).toHaveLength(SUPPORTING_CITIZENS.length);
    expect(VILLAGE_SUPPORTING_SERVICES).toHaveLength(5);

    for (const agent of VILLAGE_EXECUTION_AGENTS) {
      expect(agent.capability).not.toBeNull();
      expect(agent.derivationIndex).not.toBeNull();
      expect(getHubById(agent.homeHubId)).toBeDefined();
      expect(agent.patrolHubIds.length).toBeGreaterThanOrEqual(2);
      for (const hubId of agent.patrolHubIds) {
        expect(getHubById(hubId)).toBeDefined();
      }
    }

    for (const svc of VILLAGE_SUPPORTING_SERVICES) {
      expect(svc.capability).toBeNull();
      expect(svc.derivationIndex).toBeNull();
      expect(getHubById(svc.homeHubId)).toBeDefined();
      for (const hubId of svc.patrolHubIds) {
        expect(getHubById(hubId)).toBeDefined();
      }
    }
  });

  it("prevents walking inside building footprints and clamps entities within the walkable world boundary", () => {
    // Player spawn must start safely outside Central Plaza fountain collider
    expect(
      isPointInsideCollider(
        WORLD_CONFIG.defaultSpawn.x,
        WORLD_CONFIG.defaultSpawn.z,
      ),
    ).toBe(false);

    // Attempting to stand directly inside any building center resolves outside its collision radius
    for (const collider of VILLAGE_COLLIDERS) {
      const [rx, rz] = resolveWorldCollisions(collider.x, collider.z);
      const dist = distance2D(rx, rz, collider.x, collider.z);
      expect(dist).toBeGreaterThanOrEqual(
        collider.radius + WORLD_CONFIG.playerRadius - 0.001,
      );
    }

    // Attempting to walk beyond island radius clamps cleanly inside walkableRadius
    const [clampedX, clampedZ] = resolveWorldCollisions(120, -90);
    expect(Math.hypot(clampedX, clampedZ)).toBeLessThanOrEqual(
      WORLD_CONFIG.walkableRadius - WORLD_CONFIG.playerRadius + 0.001,
    );
  });

  it("computes connected waypoint paths across districts without cutting through building interiors", () => {
    expect(VILLAGE_NAV_GRAPH.nodes.length).toBeGreaterThanOrEqual(24);

    // Cross-village route from Agent Embassy (south) to Oracle Temple (north) must route around Central Plaza fountain
    const path = findPathBetweenHubs("agent-embassy", "oracle-temple");
    expect(path.length).toBeGreaterThanOrEqual(2);

    for (const [wx, wz] of path) {
      expect(
        isPointInsideCollider(wx, wz, 0.25),
        `Waypoint (${wx}, ${wz}) entered a collider`,
      ).toBe(false);
    }

    // Direct click-to-move from spawn to Crypto District entrance
    const crypto = getHubById("crypto-district")!;
    const clickPath = findWaypointPath(
      WORLD_CONFIG.defaultSpawn.x,
      WORLD_CONFIG.defaultSpawn.z,
      crypto.entrancePoint[0],
      crypto.entrancePoint[1],
    );
    expect(clickPath.length).toBeGreaterThanOrEqual(1);
    const finalPoint = clickPath[clickPath.length - 1]!;
    expect(
      distance2D(
        finalPoint[0],
        finalPoint[1],
        crypto.entrancePoint[0],
        crypto.entrancePoint[1],
      ),
    ).toBeLessThan(0.5);
  });

  it("routes between every landmark using clear segments after the layout changes", () => {
    for (const start of ENABLED_HUBS) {
      for (const end of ENABLED_HUBS) {
        if (start.id === end.id) continue;
        const path = findPathBetweenHubs(start.id, end.id);
        expect(path.at(-1), `${start.id} to ${end.id}`).toEqual(end.entrancePoint);
        let [x, z] = start.entrancePoint;
        for (const [nextX, nextZ] of path) {
          expect(isLineClear(x, z, nextX, nextZ), `${start.id} to ${end.id}: ${x}, ${z} → ${nextX}, ${nextZ}`).toBe(true);
          [x, z] = [nextX, nextZ];
        }
      }
    }
  });

  it("keeps the stream solid at the banks and routes pedestrians across the raised bridges", () => {
    for (const bridgeZ of RIVER_BRIDGES) {
      const middle = riverX(bridgeZ);
      const span = riverHalfWidth(bridgeZ) + 1.35;
      expect(terrainHeight(middle, bridgeZ)).toBeLessThan(RIVER_LEVEL);
      expect(walkHeight(middle, bridgeZ)).toBeGreaterThan(RIVER_LEVEL);
      expect(isLineClear(middle - span, bridgeZ, middle + span, bridgeZ)).toBe(true);
      expect(isWater(middle, bridgeZ + 3, 0.4)).toBe(true);
      const [safeX, safeZ] = resolveWorldCollisions(middle, bridgeZ + 3);
      expect(isWater(safeX, safeZ, WORLD_CONFIG.playerRadius)).toBe(false);
    }
    const bridgeZ = RIVER_BRIDGES[0];
    const goalX = riverX(bridgeZ) + riverHalfWidth(bridgeZ) + 1.85;
    expect(findWaypointPath(17.6, 1.6, goalX, bridgeZ).at(-1)).toEqual([goalX, bridgeZ]);
  });

  it("detects hub proximity triggers accurately around every landmark entrance", () => {
    for (const hub of HUB_REGISTRY) {
      const detected = detectNearbyHub(
        hub.entrancePoint[0],
        hub.entrancePoint[1],
      );
      expect(detected?.id).toBe(hub.id);
    }

    // Far outer perimeter meadow has no active proximity hub
    expect(detectNearbyHub(31, 0)).toBeNull();
  });

  it("validates graphics presets and camera zoom bounds", () => {
    expect(isValidGraphicsPreset("low")).toBe(true);
    expect(isValidGraphicsPreset("medium")).toBe(true);
    expect(isValidGraphicsPreset("high")).toBe(true);
    expect(isValidGraphicsPreset("ultra")).toBe(false);

    expect(GRAPHICS_PROFILES.low.shadows).toBe(false);
    expect(GRAPHICS_PROFILES.medium.shadows).toBe(true);
    expect(GRAPHICS_PROFILES.high.shadowMapSize).toBeGreaterThan(
      GRAPHICS_PROFILES.medium.shadowMapSize,
    );

    expect(clampCameraDistance(1)).toBe(WORLD_CONFIG.camera.minDistance);
    expect(clampCameraDistance(999)).toBe(WORLD_CONFIG.camera.maxDistance);
  });
});
