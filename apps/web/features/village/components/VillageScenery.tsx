"use client";

import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { COTTAGE_LOTS, COTTAGE_MODELS, riverHalfWidth, riverX, seededUnit, terrainHeight } from "../config/landscape";
import { plazaContains, streetDistance } from "../lib/landscape-geometry";
import { isPointInsideCollider } from "../navigation/nav-graph";
import type { GraphicsProfile } from "../types/village";
import { EntranceLantern, RisingChimneySmoke } from "./buildings/ArchitecturalProps";

const MODEL_ROOT = "/models/village/";
const FOREST_MODELS = ["PineTree_2", "CommonTree_3", "BirchTree_3"] as const;
const FARM_X = 5.6;
const FARM_Z = 16.4;
const PLAZA_BEDS = [[-5.6, 1.8, 0.8], [5.6, 1.65, -0.65], [-2.72, -5.35, 0.12], [2.4, 6.55, 0.24]] as const;

interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: [number, number, number];
  tint?: string;
}

interface SceneryProps {
  profile: GraphicsProfile;
  reducedMotion: boolean;
}

function packModel(scene: THREE.Object3D, name: string): THREE.BufferGeometry {
  scene.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const material = object.material as THREE.MeshStandardMaterial;
    const part = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone();
    part.applyMatrix4(object.matrixWorld);
    const colors = new Float32Array(part.attributes.position.count * 3);
    const glow = new Float32Array(part.attributes.position.count);
    const color = material.color.clone();
    if (material.name === "RoofTiles" && name === "House_1") color.set("#a75d40");
    if (material.name === "RoofTiles" && name === "House_2") color.set("#527779");
    if (material.name === "Green" && name.startsWith("PineTree")) color.set("#527352");
    if (material.name === "Green" && name.startsWith("CommonTree")) color.set("#729147");
    if (material.name === "DarkGreen") color.lerp(new THREE.Color("#526f42"), 0.65);
    if (material.name === "Windows") {
      color.set("#d49e54");
      glow.fill(0.24);
    }
    for (let vertex = 0; vertex < part.attributes.position.count; vertex++) color.toArray(colors, vertex * 3);
    for (const attribute of Object.keys(part.attributes)) {
      if (attribute !== "position" && attribute !== "normal") part.deleteAttribute(attribute);
    }
    part.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    part.setAttribute("windowGlow", new THREE.BufferAttribute(glow, 1));
    parts.push(part);
  });
  const packed = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  packed.computeBoundingBox();
  const bounds = packed.boundingBox!;
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  packed.translate(-center.x, -bounds.min.y, -center.z);
  packed.scale(1 / size.y, 1 / size.y, 1 / size.y);
  packed.computeBoundingSphere();
  return packed;
}

function makeWindMaterial(wind: number, vertexColors: boolean) {
  const time = { value: 0 };
  const material = new THREE.MeshStandardMaterial({ vertexColors, roughness: 0.87, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uVillageWindTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uVillageWindTime;")
      .replace("#include <begin_vertex>", `
        #include <begin_vertex>
        vec3 origin = instanceMatrix[3].xyz;
        float rooted = min(1., max(0., position.y));
        transformed.x += sin(uVillageWindTime * 1.2 + origin.x * .49 + origin.z * .31) * rooted * rooted * ${wind.toFixed(3)};
        transformed.z += sin(uVillageWindTime * .78 + origin.z * .24) * rooted * ${(wind * 0.55).toFixed(3)};
      `);
  };
  material.customProgramCacheKey = () => `village-wind-${wind}`;
  return { material, setWindTime: (value: number) => { time.value = value; } };
}

function PropBatch({ geometry, positions, material, shadows = false }: {
  geometry: THREE.BufferGeometry;
  positions: readonly Placement[];
  material: THREE.Material;
  shadows?: boolean;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const batch = ref.current;
    if (!batch) return;
    const transform = new THREE.Object3D();
    const color = new THREE.Color();
    positions.forEach(({ x, y, z, yaw, scale, tint }, index) => {
      transform.position.set(x, y, z);
      transform.rotation.y = yaw;
      transform.scale.set(...scale);
      transform.updateMatrix();
      batch.setMatrixAt(index, transform.matrix);
      if (tint) batch.setColorAt(index, color.set(tint));
    });
    batch.instanceMatrix.needsUpdate = true;
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    batch.computeBoundingSphere();
  }, [positions]);
  return positions.length ? <instancedMesh ref={ref} args={[geometry, material, positions.length]} castShadow={shadows} receiveShadow /> : null;
}

function AssetBatch({ name, positions, wind = 0, reducedMotion = false, shadows = false }: {
  name: string;
  positions: readonly Placement[];
  wind?: number;
  reducedMotion?: boolean;
  shadows?: boolean;
}) {
  const { scene } = useLoader(GLTFLoader, MODEL_ROOT + name + ".glb");
  const geometry = useMemo(() => packModel(scene, name), [scene, name]);
  const { material, setWindTime } = useMemo(() => {
    if (wind) return makeWindMaterial(wind, true);
    const surface = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    surface.onBeforeCompile = (shader) => {
      shader.vertexShader = "attribute float windowGlow; varying float vWindowGlow;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\nvWindowGlow = windowGlow;",
      );
      shader.fragmentShader = "varying float vWindowGlow;\n" + shader.fragmentShader.replace(
        "#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1., .52, .14) * vWindowGlow;",
      );
    };
    return { material: surface, setWindTime: undefined };
  }, [wind]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock }) => { setWindTime?.(reducedMotion ? 0 : clock.elapsedTime); });
  return <PropBatch geometry={geometry} positions={positions} material={material} shadows={shadows} />;
}

function clearField(x: number, z: number): boolean {
  const shore = Math.abs(x - riverX(z)) - riverHalfWidth(z);
  return shore > 0.55 && !plazaContains(x, z) && streetDistance(x, z) > 0.25
    && Math.hypot((x - FARM_X) * 0.72, z - FARM_Z) > 3.5;
}

function VillageAssets({ profile, reducedMotion }: SceneryProps) {
  const foliage = useMemo(() => {
    const plots: Placement[][] = [[], [], [], [], [], []];
    for (let i = 0; i < 2860; i++) {
      const seed = i * 13 + 801;
      const x = (seededUnit(seed) - 0.5) * 167;
      const z = (seededUnit(seed + 1) - 0.5) * 156;
      const distance = Math.hypot(x * 0.88, z * 1.13);
      const woodlandEdge = 28.5 + 4 * Math.cos(x * 0.21) - 3.5 * Math.sin(z * 0.25);
      if (distance < woodlandEdge || !clearField(x, z) || seededUnit(seed + 2) > profile.foliageDensity * 0.78) continue;
      if (Math.hypot(x, z) < 39 && isPointInsideCollider(x, z, 2.35)) continue;
      if (Math.abs(x - riverX(z)) < riverHalfWidth(z) + 2.8) continue;
      const distant = distance > 53;
      const height = 3.6 + seededUnit(seed + 3) ** 0.7 * 6.4;
      const type = distant || seededUnit(seed + 5) < 0.68 ? 0 : seededUnit(seed + 6) < 0.55 ? 1 : 2;
      plots[type + (distant ? 3 : 0)]!.push({
        x, y: terrainHeight(x, z) - 0.06, z,
        scale: [height * (0.82 + seededUnit(seed + 8) * 0.22), height, height],
        yaw: seed * 0.71,
        tint: ["#b6bb95", "#b2c5ad", "#c8c5aa", "#ccd2b5", "#a6c3b2"][i % 5],
      });
    }
    const landmarkTrees = [[-25, 9], [-12, 23], [5, 24], [19, 19], [18, -24], [8, -20], [-5.6, -24], [-25, -5], [-27, 16], [-18.4, 22], [25.8, 8.8], [17, 24], [3, 29], [14, 32], [-9, -22], [10, -6]];
    landmarkTrees.forEach(([x, z], index) => {
      const height = 3.6 + seededUnit(index + 400) * 2.4;
      plots[index % 3]!.push({
        x: x!, y: terrainHeight(x!, z!), z: z!, scale: [height, height, height],
        yaw: index * 1.78, tint: index % 3 === 0 ? "#c1c9a2" : "#e3deb0",
      });
    });
    return plots;
  }, [profile.foliageDensity]);

  const distantGeometry = useMemo(() => makeDistantPine(), []);
  const distantMaterial = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), []);
  useEffect(() => () => { distantGeometry.dispose(); distantMaterial.dispose(); }, [distantGeometry, distantMaterial]);
  const cottages = useMemo(() => COTTAGE_MODELS.map((model, style) => COTTAGE_LOTS.filter((lot) => lot.style === style).map(
    ({ x, z, yaw, scale }) => {
      const height = scale * model.height;
      return { x, z, y: terrainHeight(x, z) - 0.18, yaw, scale: [height, height, height] as [number, number, number] };
    },
  )), []);
  const stalls = useMemo(() => [
    [-5.5, -4.65, 0.64], [4.9, -5.45, -0.48], [-6.1, 4.65, 1.92], [5.4, 5.45, -2.08], [-12.9, 0.8, 1.45],
  ].map(([x, z, yaw]): Placement => ({ x: x!, z: z!, y: terrainHeight(x!, z!), scale: [1.8, 1.8, 1.8], yaw: yaw! })), []);
  const mill = useMemo<Placement[]>(() => [{ x: 25.2, z: 26.1, y: terrainHeight(25.2, 26.1), scale: [8.7, 8.7, 8.7], yaw: -0.57 }], []);

  return (
    <>
      <PropBatch geometry={distantGeometry} positions={foliage[3]!} material={distantMaterial} />
      {FOREST_MODELS.map((name, index) => <AssetBatch key={name} name={name} positions={foliage[index]!} wind={0.038} reducedMotion={reducedMotion} shadows={profile.shadows} />)}
      {COTTAGE_MODELS.map(({ name }, index) => <AssetBatch key={name} name={name} positions={cottages[index]!} shadows={profile.shadows} />)}
      <AssetBatch name="MarketStand_1" positions={stalls} shadows={profile.shadows} />
      <AssetBatch name="Mill" positions={mill} shadows={profile.shadows} />
      {COTTAGE_LOTS.filter((lot) => lot.style === 0).map(({ x, z, scale }) => (
        <RisingChimneySmoke key={x} position={[x + 0.46, terrainHeight(x, z) + scale * 4.9, z - 0.11]} reducedMotion={reducedMotion} />
      ))}
    </>
  );
}

function makeDistantPine() {
  const branches = Array.from({ length: 4 }, (_, tier) => {
    const tree = new THREE.ConeGeometry(0.26 - tier * 0.049, 0.48 - tier * 0.025, 7, 1);
    tree.translate(0.025 * Math.sin(tier * 2), 0.34 + tier * 0.156, 0);
    const color = new THREE.Color(["#365f42", "#42724e", "#4b7850", "#5f8958"][tier]);
    const colors = new Float32Array(tree.attributes.position.count * 3);
    for (let index = 0; index < tree.attributes.position.count; index++) color.toArray(colors, index * 3);
    tree.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return tree;
  });
  const geometry = mergeGeometries(branches);
  branches.forEach((branch) => branch.dispose());
  return geometry;
}

function makeBlades() {
  const vertices: number[] = [];
  for (let blade = 0; blade < 7; blade++) {
    const turn = blade * 2.39996;
    const dx = Math.cos(turn);
    const dz = Math.sin(turn);
    const length = 0.28 + seededUnit(blade + 10) * 0.45;
    vertices.push(-dz * 0.07 + dx * 0.04, 0, dx * 0.07 + dz * 0.04,
      dz * 0.07 + dx * 0.04, 0, -dx * 0.07 + dz * 0.04,
      dx * 0.23, length, dz * 0.23);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function Meadow({ profile, reducedMotion }: SceneryProps) {
  const blades = useMemo(() => makeBlades(), []);
  const { material, setWindTime } = useMemo(() => makeWindMaterial(0.32, false), []);
  useFrame(({ clock }) => { setWindTime(reducedMotion ? 0 : clock.elapsedTime); });
  useEffect(() => () => { blades.dispose(); material.dispose(); }, [blades, material]);
  const { grass, flowers, rocks } = useMemo(() => {
    const grass: Placement[] = [];
    const flowers: Placement[] = [];
    const rocks: Placement[] = [];
    const greens = ["#6a7f35", "#768b41", "#849952", "#a1a455", "#5a763d"];
    const petals = ["#dbc6ef", "#a39ad9", "#edb494", "#efca6d", "#f0e4bc", "#8c86c1"];
    for (let i = 0; i < 8700 * profile.foliageDensity; i++) {
      const seed = i * 9 + 32;
      const x = (seededUnit(seed) - 0.5) * 86;
      const z = (seededUnit(seed + 1) - 0.5) * 80;
      if (!clearField(x, z) || (Math.hypot(x, z) < 39 && isPointInsideCollider(x, z, 0.05))) continue;
      const height = 0.42 + seededUnit(seed + 2) * 0.77;
      const patch = Math.sin(x * 1.45 + Math.sin(z * 0.49) * 3.4) + Math.sin(z * 0.9);
      if (patch + seededUnit(seed + 3) > -0.65) {
        grass.push({ x, y: terrainHeight(x, z) - 0.022, z, scale: [height, height, height], yaw: seed, tint: greens[i % greens.length] });
      }
      if (patch > 1.32 && seededUnit(seed + 4) > 0.55) {
        flowers.push({ x, y: terrainHeight(x, z) + 0.14, z, scale: [0.21, 0.26, 0.21], yaw: seed, tint: petals[Math.floor((patch - 1.32) * 8) % petals.length] });
      }
      if (patch < -1.45 && i % 12 === 0) {
        const scale = 0.24 + seededUnit(seed + 6) ** 3;
        rocks.push({ x, y: terrainHeight(x, z) + scale * 0.12, z, scale: [scale, scale * 0.65, scale * 0.93], yaw: seed, tint: i % 3 ? "#847f6a" : "#697663" });
      }
    }
    return { grass, flowers, rocks };
  }, [profile.foliageDensity]);
  const rockGeometry = useMemo(() => new THREE.IcosahedronGeometry(0.7, 1), []);
  const flowersGeometry = useMemo(() => makeFlowers(), []);
  const rockMaterial = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.96 }), []);
  const flowerMaterial = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.95, vertexColors: true }), []);
  useEffect(() => () => {
    rockGeometry.dispose();
    flowersGeometry.dispose();
    rockMaterial.dispose();
    flowerMaterial.dispose();
  }, [flowersGeometry, flowerMaterial, rockGeometry, rockMaterial]);
  return (
    <>
      <PropBatch geometry={blades} positions={grass} material={material} />
      <PropBatch geometry={flowersGeometry} positions={flowers} material={flowerMaterial} />
      <PropBatch geometry={rockGeometry} positions={rocks} material={rockMaterial} />
    </>
  );
}

function makeFlowers() {
  const parts: THREE.BufferGeometry[] = Array.from({ length: 5 }, (_, petal) => {
    const geo = new THREE.SphereGeometry(0.31, 5, 3);
    geo.scale(1.05, 0.28, 0.84);
    geo.translate(Math.cos(petal * 1.2566) * 0.34, 0.92, Math.sin(petal * 1.2566) * 0.34);
    return geo;
  });
  const stem = new THREE.CylinderGeometry(0.045, 0.07, 1, 4, 1);
  stem.translate(0, 0.4, 0);
  parts.push(stem);
  parts.forEach((part, index) => {
    const colors = new Float32Array(part.attributes.position.count * 3);
    const color = new THREE.Color(index === 5 ? "#65864c" : "#fff5d9");
    for (let vertex = 0; vertex < part.attributes.position.count; vertex++) color.toArray(colors, vertex * 3);
    part.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  });
  const geometry = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  return geometry;
}

function WoodlandUnderstory() {
  const bush = useMemo(() => new THREE.IcosahedronGeometry(1, 1), []);
  const cap = useMemo(() => new THREE.SphereGeometry(1, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.56), []);
  const stem = useMemo(() => new THREE.CylinderGeometry(0.26, 0.38, 1, 6), []);
  const surface = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.92 }), []);
  useEffect(() => () => { bush.dispose(); cap.dispose(); stem.dispose(); surface.dispose(); }, [bush, cap, stem, surface]);
  const { hedges, caps, stems } = useMemo(() => {
    const hedges: Placement[] = [];
    const caps: Placement[] = [];
    const stems: Placement[] = [];
    for (let index = 0; index < 390; index++) {
      const seed = index * 17 + 50;
      const x = (seededUnit(seed) - 0.5) * 72;
      const z = (seededUnit(seed + 1) - 0.5) * 69;
      if (!clearField(x, z) || Math.hypot(x, z) > 36 || isPointInsideCollider(x, z, 0.75)) continue;
      const y = terrainHeight(x, z);
      const s = 0.33 + seededUnit(seed + 4) * 0.57;
      if (index % 3 !== 0) {
        for (let lobe = 0; lobe < 3; lobe++) {
          hedges.push({ x: x + (lobe - 1) * s * 0.56, z: z + Math.sin(lobe * 4) * s * 0.46,
            y: y + s * (0.39 + lobe * 0.07), yaw: seed + lobe,
            scale: [s * 0.65, s * (0.6 + lobe * 0.03), s * 0.66],
            tint: ["#657f41", "#819145", "#799458", "#566f44"][seed % 4],
          });
        }
      } else {
        for (let sprout = 0; sprout < 3; sprout++) {
          const size = s * (0.19 + 0.066 * sprout);
          const offset = { x: x + sprout * 0.22, z: z + Math.sin(seed + sprout) * 0.23, yaw: 0 };
          stems.push({ ...offset, y: y + size * 0.48, scale: [size, size * 0.93, size], tint: "#d9c2a0" });
          caps.push({ ...offset, y: y + size * 0.91, scale: [size, size * 0.62, size], tint: index % 2 ? "#b1654e" : "#b28d5d" });
        }
      }
    }
    return { hedges, caps, stems };
  }, []);
  return (
    <>
      <PropBatch geometry={bush} positions={hedges} material={surface} />
      <PropBatch geometry={cap} positions={caps} material={surface} />
      <PropBatch geometry={stem} positions={stems} material={surface} />
    </>
  );
}

function PumpkinGarden() {
  const geometry = useMemo(() => {
    const pumpkin = new THREE.SphereGeometry(1, 16, 10);
    const positions = pumpkin.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const angle = Math.atan2(positions.getZ(i), positions.getX(i));
      const rib = 1 + Math.cos(angle * 8) * 0.09;
      positions.setXYZ(i, positions.getX(i) * rib, positions.getY(i) * 0.75, positions.getZ(i) * rib);
    }
    pumpkin.computeVertexNormals();
    return pumpkin;
  }, []);
  const material = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.73 }), []);
  const stems = useMemo(() => new THREE.CylinderGeometry(0.035, 0.053, 0.15, 5).rotateZ(0.32), []);
  const leaves = useMemo(() => new THREE.SphereGeometry(1, 6, 4), []);
  const soilGeometry = useMemo(() => new THREE.SphereGeometry(1, 7, 4), []);
  const fence = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  useEffect(() => () => {
    geometry.dispose();
    stems.dispose();
    leaves.dispose();
    soilGeometry.dispose();
    fence.dispose();
    material.dispose();
  }, [fence, geometry, stems, leaves, material, soilGeometry]);
  const pumpkins = useMemo<Placement[]>(() => Array.from({ length: 40 }, (_, i) => {
    const x = FARM_X + (i % 10 - 4.5) * 1.03 + seededUnit(i + 13) * 0.29;
    const z = FARM_Z + (Math.floor(i / 10) - 1.5) * 1.1 + seededUnit(i + 900) * 0.35;
    const scale = 0.21 + seededUnit(i + 70) * 0.32;
    return { x, y: terrainHeight(x, z) + scale * 0.58, z, scale: [scale, scale, scale], yaw: i, tint: i % 4 === 0 ? "#eac35b" : i % 2 === 0 ? "#c87831" : "#df983a" };
  }), []);
  const roots = useMemo<Placement[]>(() => pumpkins.map(({ x, y, z, scale, yaw }) => ({
    x, z, y: y + scale[0] * 0.74, yaw, scale: [1, 1, 1], tint: "#596134",
  })), [pumpkins]);
  const greens = useMemo<Placement[]>(() => pumpkins.map(({ x, y, z, scale }, index) => ({
    x: x + Math.cos(index * 1.7) * scale[0] * 0.88,
    z: z - Math.sin(index * 1.7) * scale[0] * 0.88,
    y: y + scale[0] * 0.54,
    yaw: index * 1.7, scale: [scale[0] * 0.63, 0.04, scale[0] * 0.43],
    tint: index % 2 ? "#789046" : "#657e3e",
  })), [pumpkins]);
  const rows = useMemo<Placement[]>(() => Array.from({ length: 48 }, (_, index) => {
    const z = FARM_Z + (Math.floor(index / 12) - 1.5) * 1.1;
    const x = FARM_X + (index % 12 - 5.5) * 0.88;
    return { x, z, y: terrainHeight(x, z) + 0.015, yaw: 0, scale: [0.59, 0.07, 0.43], tint: index % 2 ? "#76513c" : "#805840" };
  }), []);
  const fenceParts = useMemo<Placement[]>(() => {
    const posts: Placement[] = [];
    for (const side of [-1, 1]) {
      for (let index = 0; index < 8; index++) {
        const x = FARM_X + (index - 3.5) * 1.22;
        const z = FARM_Z + 2.34 * side + (index - 3.5) * 0.075;
        const y = terrainHeight(x, z);
        posts.push({ x, z, y: y + 0.31, yaw: 0, scale: [0.14, 0.66, 0.15], tint: "#896344" });
        if (index < 7 && !(side === -1 && index === 3)) {
          for (const beamHeight of [0.22, 0.46]) posts.push({
            x: x + 0.61, z: z + 0.038, y: y + beamHeight, yaw: -0.06,
            scale: [1.22, 0.09, 0.11], tint: "#a77b50",
          });
        }
      }
    }
    return posts;
  }, []);
  return (
    <>
      <PropBatch geometry={soilGeometry} positions={rows} material={material} />
      <PropBatch geometry={geometry} positions={pumpkins} material={material} shadows />
      <PropBatch geometry={stems} positions={roots} material={material} />
      <PropBatch geometry={leaves} positions={greens} material={material} />
      <PropBatch geometry={fence} positions={fenceParts} material={material} shadows />
    </>
  );
}

function PlazaFurniture() {
  const stone = useMemo(() => new THREE.MeshStandardMaterial({ color: "#a49176", roughness: 0.89 }), []);
  const wood = useMemo(() => new THREE.MeshStandardMaterial({ color: "#916441", roughness: 0.85 }), []);
  const soil = useMemo(() => new THREE.MeshStandardMaterial({ color: "#624e3b", roughness: 1 }), []);
  const flowers = useMemo(() => makeFlowers(), []);
  const petals = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), []);
  const blooms = useMemo<Placement[]>(() => {
    return PLAZA_BEDS.flatMap(([x, z, yaw], bed) => Array.from({ length: 19 }, (_, i) => {
      const dx = (seededUnit(i + bed * 31) - 0.5) * 1.66;
      const dz = (seededUnit(i + bed * 31 + 908) - 0.5) * 0.64;
      const height = 0.23 + seededUnit(i * 12 + bed + 5) * 0.35;
      return {
        x: x! + Math.cos(yaw!) * dx + Math.sin(yaw!) * dz,
        z: z! - Math.sin(yaw!) * dx + Math.cos(yaw!) * dz,
        y: terrainHeight(x!, z!) + 0.27,
        yaw: i * 0.68, scale: [0.22, height, 0.22],
        tint: ["#db9e88", "#d2a9df", "#f0c462", "#dac4e9", "#efd5b2"][i % 5],
      };
    }));
  }, []);
  useEffect(() => () => {
    stone.dispose();
    wood.dispose();
    soil.dispose();
    flowers.dispose();
    petals.dispose();
  }, [flowers, petals, soil, stone, wood]);
  return (
    <>
      {PLAZA_BEDS.map(([x, z, yaw]) => (
        <group key={x} position={[x!, terrainHeight(x!, z!) + 0.03, z!]} rotation-y={yaw}>
          <mesh castShadow receiveShadow position-y={0.13} material={stone}>
            <boxGeometry args={[2.05, 0.29, 0.97]} />
          </mesh>
          <mesh position-y={0.29} material={soil}>
            <boxGeometry args={[1.83, 0.04, 0.73]} />
          </mesh>
          <group position-z={0.89}>
            {[-0.72, 0.72].map((post) => (
              <mesh key={post} position={[post, 0.18, 0]} material={stone} castShadow>
                <boxGeometry args={[0.21, 0.36, 0.47]} />
              </mesh>
            ))}
            {[-0.14, 0, 0.14].map((slat) => (
              <mesh key={slat} position={[0, 0.39, slat]} material={wood} castShadow>
                <boxGeometry args={[1.78, 0.08, 0.13]} />
              </mesh>
            ))}
          </group>
        </group>
      ))}
      <PropBatch geometry={flowers} positions={blooms} material={petals} />
    </>
  );
}

function Swallows() {
  const flock = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const group = flock.current;
    if (!group) return;
    const time = clock.elapsedTime;
    const angle = time * 0.18;
    group.position.set(10 + Math.sin(angle) * 19, 10.9 + Math.sin(angle * 3) * 0.6, -13 + Math.cos(angle) * 13);
    group.rotation.y = Math.atan2(Math.cos(angle) * 19, -Math.sin(angle) * 13);
    group.children.forEach((bird, index) => bird.children.forEach((wing, side) => {
      wing.rotation.z = (side ? 1 : -1) * (0.21 + Math.sin(time * 8.2 + index) * 0.55);
    }));
  });
  return (
    <group ref={flock}>
      {[0, 1, 2].map((index) => (
        <group key={index} position={[index % 2 ? -1.12 : index * 0.55, index * 0.31, -index * 1.08]}>
          {[-1, 1].map((side) => (
            <group key={side}>
              <mesh position-x={side * 0.19} rotation-y={side * 0.37} scale={[0.44, 0.031, 0.17]}>
                <sphereGeometry args={[1, 5, 3]} />
                <meshStandardMaterial color="#46505c" roughness={0.88} />
              </mesh>
            </group>
          ))}
        </group>
      ))}
    </group>
  );
}

export function VillageScenery({ profile, reducedMotion }: SceneryProps) {
  return (
    <>
      <Meadow profile={profile} reducedMotion={reducedMotion} />
      <WoodlandUnderstory />
      <PumpkinGarden />
      <PlazaFurniture />
      {profile.showAtmosphericParticles && !reducedMotion && <Swallows />}
      <Suspense fallback={null}>
        <VillageAssets profile={profile} reducedMotion={reducedMotion} />
      </Suspense>
      {[[-7.2, -3.2], [4.2, -6.7], [-3.6, 7.5], [6.6, 5.7], [9, -6.5], [-10, 7.6]].map(([x, z]) => (
        <group key={x} position={[x!, terrainHeight(x!, z!), z!]}>
          <mesh position-y={0.75} castShadow>
            <cylinderGeometry args={[0.055, 0.11, 1.5, 8]} />
            <meshStandardMaterial color="#5a4737" roughness={0.7} />
          </mesh>
          <EntranceLantern position={[0, 1.63, 0]} tint="gold" />
        </group>
      ))}
    </>
  );
}
