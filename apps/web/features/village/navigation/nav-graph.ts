import { ENABLED_HUBS, HUB_REGISTRY, OUTER_DISTRICT_HUBS } from "../config/hub-registry";
import { COTTAGE_LOTS, isWater, RIVER_BRIDGES, riverHalfWidth, riverX } from "../config/landscape";
import { WORLD_CONFIG } from "../config/world-config";
import type {
  CollisionCircle,
  NavWaypoint,
  Vector2Tuple,
  VillageHubConfig,
} from "../types/village";

/**
 * Radial collision obstacles derived from HUB_REGISTRY.
 * Every landmark plus the Central Plaza fountain is registered automatically.
 */
export const VILLAGE_COLLIDERS: readonly CollisionCircle[] = Object.freeze(
  [...ENABLED_HUBS.map((hub) => ({
    id: hub.id,
    x: hub.position[0],
    z: hub.position[2],
    radius: hub.collisionRadius,
  })), ...COTTAGE_LOTS.map(({ x, z, scale }, index) => ({
    id: `cottage-${index}`, x, z, radius: 1.55 * scale,
  }))],
);

interface NavGraphData {
  readonly nodes: readonly NavWaypoint[];
  readonly nodeById: ReadonlyMap<string, NavWaypoint>;
  readonly edges: ReadonlyMap<string, readonly string[]>;
  readonly streets: readonly [NavWaypoint, NavWaypoint][];
}

function buildNavGraph(): NavGraphData {
  const nodes: NavWaypoint[] = [];
  const edges = new Map<string, Set<string>>();
  const streets: [NavWaypoint, NavWaypoint][] = [];

  const addNode = (node: NavWaypoint) => {
    nodes.push(node);
    edges.set(node.id, new Set());
  };

  const connect = (a: string, b: string) => {
    const start = nodes.find((node) => node.id === a)!;
    const end = nodes.find((node) => node.id === b)!;
    if (!isLineClear(start.x, start.z, end.x, end.z)) return;
    edges.get(a)?.add(b);
    edges.get(b)?.add(a);
    streets.push([start, end]);
  };

  // Inner plaza promenade ring (8 waypoints circling the fountain at radius 5.4)
  const plazaRingAngles = [
    -Math.PI / 2, // N -> Oracle Temple
    -Math.PI / 4, // NE -> Sports Arena
    0, // E -> Observatory
    Math.PI / 4, // SE -> Treasury
    Math.PI / 2, // S -> Agent Embassy / Spawn
    (3 * Math.PI) / 4, // SW -> Town Hall
    Math.PI, // W -> News Guild
    (-3 * Math.PI) / 4, // NW -> Crypto District
  ];

  const plazaCorners = [[-0.8, -5], [3.9, -4.05], [5.9, -0.6], [4.3, 3.4], [0, 5.4], [-4.1, 4.2], [-5.8, 0.65], [-4.4, -3.05]];
  for (let i = 0; i < plazaRingAngles.length; i++) {
    const [x, z] = plazaCorners[i]!;
    addNode({
      id: `plaza-ring-${i}`,
      x: x!,
      z: z!,
      hubId: i === 4 ? "central-plaza" : undefined,
    });
  }
  for (let i = 0; i < plazaRingAngles.length; i++) {
    connect(`plaza-ring-${i}`, `plaza-ring-${(i + 1) % plazaRingAngles.length}`);
  }

  // Outer district entrances sorted clockwise around the village so adjacent
  // districts link cleanly along the outer village loop road.
  const sortedOuter = [...OUTER_DISTRICT_HUBS].sort((a, b) => {
    const angleA = Math.atan2(a.entrancePoint[1], a.entrancePoint[0]);
    const angleB = Math.atan2(b.entrancePoint[1], b.entrancePoint[0]);
    return angleA - angleB;
  });

  for (const hub of sortedOuter) {
    const entranceId = `hub-${hub.id}`;
    addNode({
      id: entranceId,
      x: hub.entrancePoint[0],
      z: hub.entrancePoint[1],
      hubId: hub.id,
    });

    // Mid-spoke waypoint between plaza ring and district entrance for natural road walking
    const hubAngle = Math.atan2(hub.entrancePoint[1], hub.entrancePoint[0]);
    const midId = `spoke-${hub.id}`;
    addNode({
      id: midId,
      x: hub.entrancePoint[0] * 0.62 + 0.7 * Math.cos(hubAngle * 3),
      z: hub.entrancePoint[1] * 0.62 + 1.45 * Math.sin(hubAngle * 2.5 + 0.7),
    });

    // Connect district entrance -> mid-spoke -> nearest plaza ring node
    connect(entranceId, midId);

    let closestRingId = "plaza-ring-0";
    let closestAngleDiff = Number.POSITIVE_INFINITY;
    for (let i = 0; i < plazaRingAngles.length; i++) {
      const diff = Math.abs(
        Math.atan2(
          Math.sin(hubAngle - plazaRingAngles[i]!),
          Math.cos(hubAngle - plazaRingAngles[i]!),
        ),
      );
      if (diff < closestAngleDiff) {
        closestAngleDiff = diff;
        closestRingId = `plaza-ring-${i}`;
      }
    }
    connect(midId, closestRingId);
  }

  // Connect neighboring streets through small courts with irregular setbacks.
  for (let i = 0; i < sortedOuter.length; i++) {
    const curr = sortedOuter[i]!;
    const next = sortedOuter[(i + 1) % sortedOuter.length]!;
    const midOuterId = `outer-arc-${i}`;
    const mx = curr.entrancePoint[0] * 0.43 + next.entrancePoint[0] * 0.49;
    const mz = curr.entrancePoint[1] * 0.43 + next.entrancePoint[1] * 0.49;
    addNode({
      id: midOuterId,
      x: Number(mx.toFixed(2)),
      z: Number(mz.toFixed(2)),
    });
    connect(`hub-${curr.id}`, midOuterId);
    connect(midOuterId, `hub-${next.id}`);
  }

  for (const z of RIVER_BRIDGES) {
    const west = `bridge-west-${z}`;
    const east = `bridge-east-${z}`;
    const span = riverHalfWidth(z) + 1.35;
    addNode({ id: west, x: riverX(z) - span, z });
    addNode({ id: east, x: riverX(z) + span, z });
    connect(west, east);
    const approach = `bridge-approach-${z}`;
    addNode({ id: approach, x: 23.5, z });
    connect(approach, west);
    connect(approach, z < 0 ? "hub-sports-arena" : "hub-treasury");
  }

  const nodeById = new Map<string, NavWaypoint>();
  for (const node of nodes) {
    nodeById.set(node.id, node);
  }

  const frozenEdges = new Map<string, readonly string[]>();
  for (const [k, v] of edges.entries()) {
    frozenEdges.set(k, Object.freeze([...v]));
  }

  return {
    nodes: Object.freeze(nodes),
    nodeById,
    edges: frozenEdges,
    streets: Object.freeze(streets),
  };
}

const graph = buildNavGraph();
export const VILLAGE_NAV_GRAPH: NavGraphData = graph;
export const VILLAGE_STREETS = graph.streets;

export function streetControlPoint(a: NavWaypoint, b: NavWaypoint, index: number): Vector2Tuple {
  const bend = index % 2 ? 0.14 : -0.14;
  return [(a.x + b.x) * 0.5 - (b.z - a.z) * bend, (a.z + b.z) * 0.5 + (b.x - a.x) * bend];
}

export function distance2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}

/**
 * Pushes an entity position outside all building collision circles and clamps
 * it within the circular walkable island boundary.
 */
export function resolveWorldCollisions(
  x: number,
  z: number,
  entityRadius: number = WORLD_CONFIG.playerRadius,
  colliders: readonly CollisionCircle[] = VILLAGE_COLLIDERS,
): Vector2Tuple {
  let rx = x;
  let rz = z;

  // Iterate twice so corner pushes between nearby circles settle cleanly.
  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) {
      const dx = rx - c.x;
      const dz = rz - c.z;
      const minDist = c.radius + entityRadius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        if (dist < 0.0001) {
          // Deterministic fallback push south if directly on center
          rz = c.z + minDist;
        } else {
          const push = (minDist - dist) / dist;
          rx += dx * push;
          rz += dz * push;
        }
      }
    }

    if (isWater(rx, rz, entityRadius)) {
      const center = riverX(rz);
      rx = center + (rx > center ? 1 : -1) * (riverHalfWidth(rz) + entityRadius + 0.025);
    }

    const maxR = WORLD_CONFIG.walkableRadius - entityRadius;
    const distFromOrigin = Math.hypot(rx, rz);
    if (distFromOrigin > maxR && distFromOrigin > 0.0001) {
      const scale = maxR / distFromOrigin;
      rx *= scale;
      rz *= scale;
    }
  }

  return [rx, rz];
}

export function isPointInsideCollider(
  x: number,
  z: number,
  padding: number = WORLD_CONFIG.playerRadius,
  colliders: readonly CollisionCircle[] = VILLAGE_COLLIDERS,
): boolean {
  for (const c of colliders) {
    if (distance2D(x, z, c.x, c.z) < c.radius + padding) {
      return true;
    }
  }
  return isWater(x, z, padding) || distance2D(x, z, 0, 0) > WORLD_CONFIG.walkableRadius - padding;
}

export function findNearestWaypoint(x: number, z: number): NavWaypoint {
  let best = VILLAGE_NAV_GRAPH.nodes[0]!;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const node of VILLAGE_NAV_GRAPH.nodes) {
    const d = distance2D(x, z, node.x, node.z);
    if (d < bestDist) {
      bestDist = d;
      best = node;
    }
  }
  return best;
}

export function getHubWaypointId(hubId: string): string {
  if (hubId === "central-plaza") {
    return "plaza-ring-4";
  }
  const candidate = `hub-${hubId}`;
  if (VILLAGE_NAV_GRAPH.nodeById.has(candidate)) {
    return candidate;
  }
  return "plaza-ring-4";
}

/**
 * A* shortest path over the village waypoint graph.
 * Returns ordered 2D coordinates from start to goal, avoiding building interiors.
 */
export function findWaypointPath(
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
): Vector2Tuple[] {
  const safeGoal = resolveWorldCollisions(goalX, goalZ);

  // If the straight line segment is short and unobstructed, walk directly.
  if (isLineClear(startX, startZ, safeGoal[0], safeGoal[1])) {
    return [safeGoal];
  }

  const goalId = "destination";
  const startId = "origin";
  const goalNode = { id: goalId, x: safeGoal[0], z: safeGoal[1] };
  const startNode = { id: startId, x: startX, z: startZ };
  const startLinks = VILLAGE_NAV_GRAPH.nodes.filter(({ x, z }) => isLineClear(startX, startZ, x, z));
  const goalLinks = new Set(VILLAGE_NAV_GRAPH.nodes.filter(({ x, z }) => isLineClear(x, z, goalNode.x, goalNode.z)).map(({ id }) => id));
  const nodes = new Map(VILLAGE_NAV_GRAPH.nodeById);
  nodes.set(startId, startNode);
  nodes.set(goalId, goalNode);

  const openSet = new Set<string>([startId]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>([[startNode.id, 0]]);
  const fScore = new Map<string, number>([
    [startNode.id, distance2D(startNode.x, startNode.z, goalNode.x, goalNode.z)],
  ]);

  while (openSet.size > 0) {
    let currentId: string | null = null;
    let lowestF = Number.POSITIVE_INFINITY;
    for (const id of openSet) {
      const f = fScore.get(id) ?? Number.POSITIVE_INFINITY;
      if (f < lowestF) {
        lowestF = f;
        currentId = id;
      }
    }

    if (!currentId) break;
    if (currentId === goalNode.id) {
      const reconstructed: Vector2Tuple[] = [];
      let cursor: string | undefined = currentId;
      while (cursor) {
        const node = nodes.get(cursor);
        if (node && cursor !== startId) {
          reconstructed.push([node.x, node.z]);
        }
        cursor = cameFrom.get(cursor);
      }
      reconstructed.reverse();
      return reconstructed;
    }

    openSet.delete(currentId);
    const currentNode = nodes.get(currentId)!;
    const neighbors = currentId === startId ? startLinks.map(({ id }) => id) : [...(VILLAGE_NAV_GRAPH.edges.get(currentId) ?? [])];
    if (goalLinks.has(currentId)) neighbors.push(goalId);

    for (const neighborId of neighbors) {
      const neighborNode = nodes.get(neighborId);
      if (!neighborNode) continue;
      const tentativeG =
        (gScore.get(currentId) ?? Number.POSITIVE_INFINITY) +
        distance2D(currentNode.x, currentNode.z, neighborNode.x, neighborNode.z);

      if (tentativeG < (gScore.get(neighborId) ?? Number.POSITIVE_INFINITY)) {
        cameFrom.set(neighborId, currentId);
        gScore.set(neighborId, tentativeG);
        fScore.set(
          neighborId,
          tentativeG +
            distance2D(neighborNode.x, neighborNode.z, goalNode.x, goalNode.z),
        );
        openSet.add(neighborId);
      }
    }
  }

  return [];
}

export function findPathBetweenHubs(
  fromHubId: string,
  toHubId: string,
): Vector2Tuple[] {
  const fromNode = VILLAGE_NAV_GRAPH.nodeById.get(getHubWaypointId(fromHubId));
  const toNode = VILLAGE_NAV_GRAPH.nodeById.get(getHubWaypointId(toHubId));
  if (!fromNode || !toNode) {
    return [[WORLD_CONFIG.defaultSpawn.x, WORLD_CONFIG.defaultSpawn.z]];
  }
  return findWaypointPath(fromNode.x, fromNode.z, toNode.x, toNode.z);
}

/**
 * Checks whether the straight segment between two points clears every
 * building collider using perpendicular point-to-segment distance.
 */
export function isLineClear(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  padding: number = WORLD_CONFIG.playerRadius,
): boolean {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 0.0001) return true;

  for (const c of VILLAGE_COLLIDERS) {
    const t = Math.max(
      0,
      Math.min(1, ((c.x - ax) * abx + (c.z - az) * abz) / lenSq),
    );
    const closestX = ax + t * abx;
    const closestZ = az + t * abz;
    if (distance2D(closestX, closestZ, c.x, c.z) < c.radius + padding * 0.9) {
      return false;
    }
  }
  const steps = Math.ceil(Math.sqrt(lenSq) / 0.55);
  for (let i = 0; i <= steps; i++) {
    if (isWater(ax + abx * i / steps, az + abz * i / steps, padding)) return false;
  }
  return true;
}

/**
 * Detects the closest hub whose interaction radius encompasses (x, z).
 */
export function detectNearbyHub(
  x: number,
  z: number,
  hubs: readonly VillageHubConfig[] = HUB_REGISTRY,
): VillageHubConfig | null {
  let closest: VillageHubConfig | null = null;
  let closestDist = Number.POSITIVE_INFINITY;

  for (const hub of hubs) {
    if (!hub.enabled) continue;
    const dist = distance2D(x, z, hub.position[0], hub.position[2]);
    if (dist <= hub.interactionRadius && dist < closestDist) {
      closest = hub;
      closestDist = dist;
    }
  }

  return closest;
}
