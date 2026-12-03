import * as THREE from "three";
import { COTTAGE_LOTS, PLAZA_OUTLINE, riverHalfWidth, riverX, seededUnit, smoothstep, terrainHeight } from "../config/landscape";
import { ENABLED_HUBS } from "../config/hub-registry";
import { streetControlPoint, VILLAGE_STREETS } from "../navigation/nav-graph";

export const GROUND_EXTENT = 116;

export function plazaContains(x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = PLAZA_OUTLINE.length - 1; i < PLAZA_OUTLINE.length; j = i++) {
    const [ax, az] = PLAZA_OUTLINE[i]!;
    const [bx, bz] = PLAZA_OUTLINE[j]!;
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

export const STREET_CURVES = VILLAGE_STREETS
  .flatMap(([a, b], index) => {
    if ([a, b].every(({ id }) => id.startsWith("plaza-ring"))) return [];
    if (a.id.startsWith("bridge-west") && b.id.startsWith("bridge-east")) return [];
    const curve = new THREE.QuadraticBezierCurve(
      new THREE.Vector2(a.x, a.z),
      new THREE.Vector2(...streetControlPoint(a, b, index)),
      new THREE.Vector2(b.x, b.z),
    );
    return [{ curve, points: curve.getPoints(7), width: a.id.startsWith("plaza") || b.id.startsWith("plaza") ? 1.4 : 1.09 }];
  });

export function streetDistance(x: number, z: number): number {
  let distance = Infinity;
  for (const street of STREET_CURVES) {
    for (let i = 1; i < street.points.length; i++) {
      const a = street.points[i - 1]!;
      const b = street.points[i]!;
      const dx = b.x - a.x;
      const dz = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz)));
      distance = Math.min(distance, Math.hypot(x - a.x - dx * t, z - a.y - dz * t) - street.width);
    }
  }
  return distance;
}

export function makeLandscape(): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(GROUND_EXTENT * 2, GROUND_EXTENT * 2, 246, 246);
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.attributes.position;
  const colors = new Float32Array(positions.count * 3);
  const meadow = new THREE.Color("#637a38");
  const moss = new THREE.Color("#8e9647");
  const woodland = new THREE.Color("#384f36");
  const dirt = new THREE.Color("#a2855c");
  const paving = new THREE.Color("#8b7962");
  const bank = new THREE.Color("#77765c");
  const color = new THREE.Color();
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    positions.setY(i, terrainHeight(x, z));
    const noise = Math.sin(x * 0.33 + Math.sin(z * 0.22) * 2) * Math.cos(z * 0.26) * 0.28
      + Math.sin(z * 0.66 - x * 0.7) * 0.13 + seededUnit(i) * 0.2 + 0.33;
    color.copy(meadow).lerp(moss, noise).lerp(woodland, smoothstep(24, 61, Math.hypot(x, z)) * 0.78);
    const shore = Math.abs(x - riverX(z)) - riverHalfWidth(z);
    color.lerp(bank, 1 - smoothstep(-0.2, 1.4, shore));
    if (Math.abs(x) < 32 && Math.abs(z) < 31) {
      const distance = streetDistance(x, z);
      color.lerp(dirt, 1 - smoothstep(-0.22, 0.78 + noise * 0.34, distance));
      if (plazaContains(x, z)) color.lerp(paving, 0.95);
      let contactShade = 0;
      for (const hub of ENABLED_HUBS) {
        const distance = Math.hypot(x - hub.position[0], z - hub.position[2]);
        contactShade = Math.max(contactShade, 1 - smoothstep(hub.collisionRadius - 0.45, hub.collisionRadius + 1.18, distance));
      }
      for (const lot of COTTAGE_LOTS) {
        const distance = Math.hypot(x - lot.x, z - lot.z);
        contactShade = Math.max(contactShade, 1 - smoothstep(lot.scale * 1.15, lot.scale * 2.85, distance));
      }
      color.multiplyScalar(1 - contactShade * 0.17);
    }
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function makeRiver(): THREE.BufferGeometry {
  const steps = 240;
  const positions: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const z = (i / steps * 2 - 1) * GROUND_EXTENT;
    const center = riverX(z);
    const width = riverHalfWidth(z) + 0.36;
    positions.push(center - width, 0, z, center + width, 0, z);
    uv.push(0, z, 1, z);
    if (i < steps) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
