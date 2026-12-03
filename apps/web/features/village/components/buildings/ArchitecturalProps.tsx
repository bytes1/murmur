"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { getLanternGlowTexture } from "../../lib/procedural-textures";

interface WavingBannerProps {
  position: readonly [number, number, number];
  rotationY?: number;
  color: string;
  trimColor?: string;
  poleHeight?: number;
  reducedMotion: boolean;
  phaseOffset?: number;
}

/**
 * Animated two-segment waving district flag/banner mounted on a gilded mast.
 */
export function WavingBanner({
  position,
  rotationY = 0,
  color,
  trimColor = "#fbbf24",
  poleHeight = 2.4,
  reducedMotion,
  phaseOffset = 0,
}: WavingBannerProps) {
  const seg1Ref = useRef<THREE.Group>(null);
  const seg2Ref = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime * 3.1 + phaseOffset;
    if (seg1Ref.current) {
      seg1Ref.current.rotation.y = Math.sin(t) * 0.22;
    }
    if (seg2Ref.current) {
      seg2Ref.current.rotation.y = Math.sin(t - 0.85) * 0.3;
    }
  });

  return (
    <group position={[position[0], position[1], position[2]]} rotation={[0, rotationY, 0]}>
      <mesh castShadow position={[0, poleHeight / 2, 0]}>
        <cylinderGeometry args={[0.045, 0.065, poleHeight, 6]} />
        <meshStandardMaterial color="#64748b" metalness={0.62} roughness={0.38} />
      </mesh>
      <mesh position={[0, poleHeight + 0.08, 0]}>
        <sphereGeometry args={[0.09, 8, 8]} />
        <meshStandardMaterial color={trimColor} metalness={0.78} roughness={0.25} />
      </mesh>
      <group ref={seg1Ref} position={[0.04, poleHeight - 0.36, 0]}>
        <mesh position={[0.26, 0, 0]} castShadow>
          <boxGeometry args={[0.52, 0.44, 0.045]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={0.22}
            roughness={0.55}
          />
        </mesh>
        <mesh ref={seg2Ref} position={[0.68, -0.02, 0]} castShadow>
          <boxGeometry args={[0.38, 0.36, 0.04]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={0.18}
            roughness={0.58}
          />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Cozy striped canvas awning overhanging shop / guild entrances.
 */
export function StripedAwning({
  position,
  width = 2.0,
  depth = 0.88,
  colorA,
  colorB = "#f8fafc",
}: {
  position: readonly [number, number, number];
  width?: number;
  depth?: number;
  colorA: string;
  colorB?: string;
}) {
  const stripes = 5;
  const sw = width / stripes;

  return (
    <group position={[position[0], position[1], position[2]]} rotation={[0.32, 0, 0]}>
      {Array.from({ length: stripes }).map((_, i) => (
        <mesh
          key={i}
          castShadow
          position={[-width / 2 + sw * (i + 0.5), 0, 0]}
        >
          <boxGeometry args={[sw - 0.01, 0.08, depth]} />
          <meshStandardMaterial
            color={i % 2 === 0 ? colorA : colorB}
            roughness={0.65}
          />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Warm wall-mounted entrance sconce lantern with soft golden halo sprite.
 */
export function EntranceLantern({
  position,
  tint = "gold",
}: {
  position: readonly [number, number, number];
  tint?: "gold" | "emerald" | "rose" | "cyan";
}) {
  const glowTex = useMemo(() => getLanternGlowTexture(tint), [tint]);
  const bulbColor =
    tint === "emerald"
      ? "#34d399"
      : tint === "rose"
        ? "#fb7185"
        : tint === "cyan"
          ? "#22d3ee"
          : "#fbbf24";

  return (
    <group position={[position[0], position[1], position[2]]}>
      <mesh position={[0, 0.14, 0]}>
        <coneGeometry args={[0.14, 0.14, 6]} />
        <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.4} />
      </mesh>
      <mesh>
        <octahedronGeometry args={[0.12, 0]} />
        <meshStandardMaterial
          color="#fffbeb"
          emissive={bulbColor}
          emissiveIntensity={1.6}
        />
      </mesh>
      {glowTex ? (
        <sprite scale={[1.45, 1.45, 1]}>
          <spriteMaterial
            map={glowTex}
            transparent
            opacity={0.68}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </sprite>
      ) : null}
    </group>
  );
}

/**
 * Soft rising hearth chimney smoke puffs for storybook warmth.
 */
export function RisingChimneySmoke({
  position,
  reducedMotion,
}: {
  position: readonly [number, number, number];
  reducedMotion: boolean;
}) {
  const puffRefs = useRef<Array<THREE.Mesh | null>>([]);

  useFrame((state) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
    puffRefs.current.forEach((mesh, idx) => {
      if (!mesh) return;
      const cycle = (t * 0.42 + idx * 0.33) % 1;
      mesh.position.y = cycle * 1.9;
      mesh.position.x = Math.sin(t * 1.2 + idx) * 0.18 * cycle;
      const scale = 0.22 + cycle * 0.45;
      mesh.scale.setScalar(scale);
      const mat = mesh.material as THREE.MeshStandardMaterial;
      mat.opacity = (1 - cycle) * 0.42;
    });
  });

  return (
    <group position={[position[0], position[1], position[2]]}>
      {[0, 1, 2].map((idx) => (
        <mesh
          key={idx}
          ref={(el: THREE.Mesh | null) => {
            puffRefs.current[idx] = el;
          }}
        >
          <dodecahedronGeometry args={[0.38, 0]} />
          <meshStandardMaterial
            color="#e2e8f0"
            transparent
            opacity={0.32}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  );
}
