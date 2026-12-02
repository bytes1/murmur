"use client";

import { useRef } from "react";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import type { Group, Mesh } from "three";
import { WORLD_HUBS, type WorldHubEntry } from "@/lib/world-hubs";

function CentralPlazaBeacon({ reducedMotion }: { reducedMotion: boolean }) {
  const crystalRef = useRef<Mesh>(null);

  useFrame((_, delta) => {
    if (!crystalRef.current || reducedMotion) return;
    crystalRef.current.rotation.y += delta * 0.55;
  });

  return (
    <group position={[0, 0, 0]}>
      <mesh receiveShadow position={[0, 0.08, 0]}>
        <cylinderGeometry args={[2.3, 2.6, 0.16, 8]} />
        <meshStandardMaterial color="#162132" roughness={0.8} metalness={0.15} />
      </mesh>
      <mesh position={[0, 0.18, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.65, 1.85, 32]} />
        <meshStandardMaterial
          color="#10b981"
          emissive="#10b981"
          emissiveIntensity={0.65}
        />
      </mesh>
      <mesh ref={crystalRef} castShadow position={[0, 1.25, 0]}>
        <octahedronGeometry args={[0.55, 0]} />
        <meshStandardMaterial
          color="#34d399"
          emissive="#10b981"
          emissiveIntensity={0.45}
          roughness={0.25}
          metalness={0.35}
        />
      </mesh>
    </group>
  );
}

function HubLandmark({
  hub,
  selected,
  onSelect,
  reducedMotion,
}: {
  hub: WorldHubEntry;
  selected: boolean;
  onSelect: (hubId: string) => void;
  reducedMotion: boolean;
}) {
  const groupRef = useRef<Group>(null);
  const beaconRef = useRef<Mesh>(null);

  useFrame((_, delta) => {
    if (!beaconRef.current || reducedMotion) return;
    beaconRef.current.rotation.y += delta * (selected ? 1.4 : 0.45);
  });

  return (
    <group
      ref={groupRef}
      position={[hub.position[0], hub.position[1], hub.position[2]]}
      rotation={[0, hub.rotationY, 0]}
      onClick={(event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation();
        onSelect(hub.id);
      }}
    >
      <mesh receiveShadow position={[0, 0.12, 0]}>
        <cylinderGeometry args={[1.55, 1.75, 0.24, 6]} />
        <meshStandardMaterial
          color={selected ? "#1e293b" : "#111827"}
          roughness={0.85}
        />
      </mesh>

      <mesh castShadow receiveShadow position={[0, 0.95, 0]}>
        <boxGeometry args={[1.6, 1.4, 1.6]} />
        <meshStandardMaterial
          color={selected ? "#1e2a3b" : "#141d2b"}
          roughness={0.65}
          metalness={0.2}
        />
      </mesh>

      <mesh castShadow position={[0, 1.95, 0]}>
        <coneGeometry args={[1.25, 0.75, 4]} />
        <meshStandardMaterial
          color={hub.accentHex}
          emissive={hub.accentHex}
          emissiveIntensity={selected ? 0.55 : 0.2}
          roughness={0.4}
        />
      </mesh>

      <mesh ref={beaconRef} position={[0, 2.7, 0]}>
        <octahedronGeometry args={[0.22, 0]} />
        <meshStandardMaterial
          color={hub.accentHex}
          emissive={hub.accentHex}
          emissiveIntensity={selected ? 0.9 : 0.35}
        />
      </mesh>

      <Html position={[0, 3.2, 0]} center distanceFactor={16}>
        <button
          type="button"
          onClick={() => onSelect(hub.id)}
          className={`whitespace-nowrap rounded border px-2 py-0.5 font-mono text-[10px] font-medium transition ${
            selected
              ? "border-emerald-400/80 bg-[#0b1320]/95 text-emerald-200 shadow-lg"
              : "border-slate-700/80 bg-[#090e17]/85 text-slate-300 hover:border-slate-500"
          }`}
        >
          {hub.title}
        </button>
      </Html>
    </group>
  );
}

const ROAD_SEGMENTS: ReadonlyArray<{
  key: string;
  position: [number, number, number];
  rotationY: number;
  length: number;
}> = WORLD_HUBS.map((hub) => {
  const [x, , z] = hub.position;
  const length = Math.hypot(x, z);
  const rotationY = Math.atan2(x, z);
  return {
    key: `road-${hub.id}`,
    position: [x / 2, 0.02, z / 2],
    rotationY,
    length,
  };
});

export function VillageScene3D({
  selectedHubId,
  onSelectHub,
  reducedMotion,
}: {
  selectedHubId: string;
  onSelectHub: (hubId: string) => void;
  reducedMotion: boolean;
}) {
  return (
    <Canvas
      shadows
      dpr={[1, 1.5]}
      camera={{ position: [12, 11, 12], fov: 40, near: 0.1, far: 120 }}
      className="h-full w-full"
    >
      <color attach="background" args={["#070b12"]} />
      <fog attach="fog" args={["#070b12", 18, 42]} />

      <ambientLight intensity={0.55} />
      <directionalLight
        castShadow
        position={[10, 16, 8]}
        intensity={1.25}
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
      />
      <pointLight position={[0, 5, 0]} intensity={1.4} color="#34d399" distance={14} />

      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow position={[0, 0, 0]}>
        <circleGeometry args={[18, 48]} />
        <meshStandardMaterial color="#0b111b" roughness={0.95} />
      </mesh>

      <gridHelper args={[32, 32, "#1e293b", "#101826"]} position={[0, 0.01, 0]} />

      {ROAD_SEGMENTS.map((road) => (
        <mesh
          key={road.key}
          position={road.position}
          rotation={[0, road.rotationY, 0]}
          receiveShadow
        >
          <boxGeometry args={[0.7, 0.04, road.length]} />
          <meshStandardMaterial color="#172031" roughness={0.9} />
        </mesh>
      ))}

      <CentralPlazaBeacon reducedMotion={reducedMotion} />

      {WORLD_HUBS.map((hub) => (
        <HubLandmark
          key={hub.id}
          hub={hub}
          selected={hub.id === selectedHubId}
          onSelect={onSelectHub}
          reducedMotion={reducedMotion}
        />
      ))}

      <OrbitControls
        makeDefault
        enablePan={false}
        minDistance={8}
        maxDistance={26}
        maxPolarAngle={Math.PI / 2.25}
        minPolarAngle={Math.PI / 6}
        enableDamping={!reducedMotion}
      />
    </Canvas>
  );
}
