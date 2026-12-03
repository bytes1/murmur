"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import { BRIDGE_HALF_WIDTH, RIVER_BRIDGES, RIVER_LEVEL, riverHalfWidth, riverX, seededUnit, terrainHeight, walkHeight } from "../config/landscape";
import { makeLandscape, makeRiver, plazaContains, STREET_CURVES } from "../lib/landscape-geometry";
import { villageFrameState } from "../stores/use-village-store";
import type { GraphicsProfile } from "../types/village";
import { VillageScenery } from "./VillageScenery";

interface WorldTerrainProps {
  profile: GraphicsProfile;
  reducedMotion: boolean;
  onGroundClick: (x: number, z: number) => void;
}

const STONE_COLORS = ["#948575", "#a49683", "#9a8a77", "#a99b88", "#918474", "#9b8e83"];
type Stone = { x: number; z: number; width: number; length: number; hue: string; yaw: number; size: number };

function makeStones(): Stone[] {
  const stones: Stone[] = [];
  const taken = new Set<string>();
  function place(x: number, z: number, width: number, length: number, yaw: number, size: number) {
    const key = `${Math.round(x * 2.25)},${Math.round(z * 2.25)}`;
    if (taken.has(key)) return;
    taken.add(key);
    stones.push({
      x, z, width, length, yaw, size,
      hue: STONE_COLORS[Math.floor(seededUnit(stones.length + 23) * STONE_COLORS.length)]!,
    });
  }
  for (let row = -13; row <= 15; row++) {
    for (let col = -17; col <= 17; col++) {
      const seed = row * 89 + col;
      const x = col * 0.49 + (row % 2) * 0.22 + seededUnit(seed) * 0.09;
      const z = row * 0.48 + seededUnit(seed + 327) * 0.085;
      if (plazaContains(x, z) && Math.hypot(x, z) > 1.95) place(x, z, 0.55, 0.52, seededUnit(seed + 12) * 0.18, 0.09);
    }
  }
  for (const { curve, width } of STREET_CURVES) {
    const steps = Math.ceil(curve.getLength() / 0.46);
    for (let row = 0; row <= steps; row++) {
      const t = row / steps;
      const center = curve.getPointAt(t);
      const direction = curve.getTangentAt(t);
      for (let col = -2; col <= 2; col++) {
        const seed = stones.length + row * 6 + col;
        const offset = col * width * 0.43 + (seededUnit(seed) - 0.5) * 0.22;
        if (Math.abs(col) === 2 && seededUnit(seed + 408) < 0.18) continue;
        const x = center.x - direction.y * offset;
        const z = center.y + direction.x * offset;
        if (!plazaContains(x, z)) place(x, z, 0.42, 0.46, Math.atan2(direction.x, direction.y) + seededUnit(seed) * 0.4, 0.078);
      }
    }
  }
  for (let i = 0; i < 370; i++) {
    const z = (seededUnit(i * 5 + 290) - 0.5) * 145;
    const x = riverX(z) + (i % 2 ? -1 : 1) * (riverHalfWidth(z) + seededUnit(i + 7) * 1.18);
    const scale = 0.16 + seededUnit(i + 103) ** 2 * 0.87;
    place(x, z, scale * 1.3, scale, i * 1.4, scale * 0.8);
  }
  return stones;
}

function Cobblestones() {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const stones = useMemo(() => makeStones(), []);
  useLayoutEffect(() => {
    const batch = mesh.current;
    if (!batch) return;
    const transform = new THREE.Object3D();
    const color = new THREE.Color();
    stones.forEach(({ x, z, width, length, hue, yaw, size }, i) => {
      transform.position.set(x, terrainHeight(x, z) + size * 0.18, z);
      transform.scale.set(width, size, length);
      transform.rotation.set(0, yaw, 0);
      transform.updateMatrix();
      batch.setMatrixAt(i, transform.matrix);
      batch.setColorAt(i, color.set(hue));
    });
    batch.instanceMatrix.needsUpdate = true;
    batch.computeBoundingSphere();
  }, [stones]);
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, stones.length]} receiveShadow>
      <dodecahedronGeometry args={[0.6, 0]} />
      <meshStandardMaterial roughness={0.94} />
    </instancedMesh>
  );
}

function Stream({ reducedMotion, onGroundClick }: Pick<WorldTerrainProps, "reducedMotion" | "onGroundClick">) {
  const geometry = useMemo(() => makeRiver(), []);
  const water = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({ ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: { value: 0 } }), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(({ clock }) => {
    if (water.current) water.current.uniforms.uTime!.value = reducedMotion ? 0 : clock.elapsedTime;
  });
  return (
    <>
      <mesh geometry={geometry} position-y={RIVER_LEVEL}>
        <shaderMaterial
          ref={water}
          fog
          uniforms={uniforms}
          vertexShader={STREAM_VERTEX}
          fragmentShader={STREAM_FRAGMENT}
        />
      </mesh>
      {RIVER_BRIDGES.map((z) => <Footbridge key={z} z={z} onGroundClick={onGroundClick} />)}
    </>
  );
}

const STREAM_VERTEX = `
  varying vec2 channel;
  #include <fog_pars_vertex>
  void main() {
    channel = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const STREAM_FRAGMENT = `
  uniform float uTime;
  varying vec2 channel;
  #include <fog_pars_fragment>
  void main() {
    float x = channel.x;
    float z = channel.y;
    float flow = z - uTime * 1.2;
    float ripples = sin(flow * 4.1 + sin(x * 13. + z * .43) * .8) * .5 + .5;
    float shimmer = pow(ripples, 17.) * pow(sin(flow * 1.29 - x * 23.) * .5 + .5, 3.);
    float bank = abs(x * 2. - 1.);
    vec3 deep = vec3(.037, .215, .235);
    vec3 shallow = vec3(.19, .39, .28);
    vec3 color = mix(deep, shallow, smoothstep(.47, 1., bank));
    color += vec3(.51, .62, .53) * shimmer * .13;
    color += vec3(.025, .04, .047) * sin(flow * 1.2 + sin(x * 8. + z * .3));
    color += vec3(.20, .27, .20) * smoothstep(.78, .95, bank) * (shimmer + .13);
    gl_FragColor = vec4(color, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

function Footbridge({ z, onGroundClick }: { z: number; onGroundClick: (x: number, z: number) => void }) {
  const center = riverX(z);
  const span = riverHalfWidth(z) + 1.45;
  const planks = Array.from({ length: 21 }, (_, index) => {
    const x = center + (index / 20 * 2 - 1) * (span - 0.05);
    return [x, walkHeight(x, z)] as const;
  });
  return (
    <group onClick={(event: ThreeEvent<MouseEvent>) => {
      if (event.delta > 5) return;
      const point = event.intersections[0]?.point;
      if (point) {
        event.stopPropagation();
        onGroundClick(point.x, point.z);
      }
    }}>
      {planks.map(([x, y], index) => (
        <mesh key={x} castShadow receiveShadow position={[x, y - 0.08, z]}>
          <boxGeometry args={[span / 10 - 0.012, 0.16, BRIDGE_HALF_WIDTH * 2]} />
          <meshStandardMaterial color={index % 3 === 1 ? "#ae8053" : "#875f40"} roughness={0.92} />
        </mesh>
      ))}
      {[-1, 1].flatMap((side) => planks.filter((_, index) => index % 5 === 0).map(([x, y], index, posts) => (
        <group key={`${side}-${x}`} position={[x, y, z + side * 1.26]}>
          <mesh castShadow position={[0, 0.28, 0]}>
            <boxGeometry args={[0.16, 0.78, 0.16]} />
            <meshStandardMaterial color="#694c35" roughness={0.78} />
          </mesh>
          {index < posts.length - 1 && (() => {
            const [nextX, nextY] = posts[index + 1]!;
            return <mesh position={[(nextX - x) / 2, 0.52 + (nextY - y) / 2, 0]} rotation-z={Math.atan2(nextY - y, nextX - x)} castShadow>
              <boxGeometry args={[Math.hypot(nextX - x, nextY - y), 0.11, 0.12]} />
              <meshStandardMaterial color="#795538" roughness={0.83} />
            </mesh>;
          })()}
        </group>
      )))}
    </group>
  );
}

function DestinationBeacon({ reducedMotion }: { reducedMotion: boolean }) {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const marker = villageFrameState.destinationMarker;
    const beacon = group.current;
    if (!beacon) return;
    beacon.visible = Boolean(marker);
    if (!marker) return;
    beacon.position.set(marker[0], walkHeight(marker[0], marker[1]) + 0.14, marker[1]);
    beacon.scale.setScalar(reducedMotion ? 1 : 1 + 0.12 * Math.sin(clock.elapsedTime * 5));
  });
  return (
    <group ref={group} visible={false}>
      <mesh rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.4, 0.52, 24]} />
        <meshBasicMaterial color="#ffe7a8" transparent opacity={0.85} />
      </mesh>
    </group>
  );
}

export function WorldTerrain({ profile, reducedMotion, onGroundClick }: WorldTerrainProps) {
  const geometry = useMemo(() => makeLandscape(), []);
  const material = useMemo(() => {
    const surface = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 });
    surface.onBeforeCompile = (shader) => {
      shader.vertexShader = "varying vec2 groundPosition;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\ngroundPosition = position.xz;",
      );
      shader.fragmentShader = `
        varying vec2 groundPosition;
        float terrainHash(vec2 cell) {
          vec3 v = fract(vec3(cell.xyx) * .1031);
          v += dot(v, v.yzx + 33.33);
          return fract((v.x + v.y) * v.z);
        }
        float terrainNoise(vec2 point) {
          vec2 cell = floor(point);
          vec2 f = fract(point);
          f = f * f * (3. - 2. * f);
          return mix(
            mix(terrainHash(cell), terrainHash(cell + vec2(1., 0.)), f.x),
            mix(terrainHash(cell + vec2(0., 1.)), terrainHash(cell + vec2(1.)), f.x),
            f.y
          );
        }
      ` + shader.fragmentShader.replace(
        "#include <color_fragment>", `
          #include <color_fragment>
          float tuft = terrainNoise(groundPosition * 12.) - .5;
          float grit = terrainNoise(groundPosition * 43. + vec2(27., -10.)) - .5;
          float fade = 1. - smoothstep(.1, 1., length(fwidth(groundPosition)) * 10.);
          diffuseColor.rgb *= 1. + (tuft * .22 + grit * .12) * fade;
        `,
      );
    };
    return surface;
  }, []);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  return (
    <>
      <mesh
        geometry={geometry}
        material={material}
        receiveShadow
        onClick={(event) => {
          if (event.delta > 5) return;
          const point = event.intersections[0]?.point;
          if (point) onGroundClick(point.x, point.z);
        }}
      />
      <Cobblestones />
      <Stream reducedMotion={reducedMotion} onGroundClick={onGroundClick} />
      <VillageScenery profile={profile} reducedMotion={reducedMotion} />
      <DestinationBeacon reducedMotion={reducedMotion} />
    </>
  );
}
