"use client";

import { useMemo, useRef } from "react";
import { GabledRoof, StonePortal } from "./Masonry";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import {
  getGlowingWindowTexture,
  getRoofShingleTexture,
  getWallTexture,
} from "../../lib/procedural-textures";
import { EntranceLantern, StripedAwning, WavingBanner } from "./ArchitecturalProps";

interface BuildingVisualProps {
  highlighted: boolean;
  reducedMotion: boolean;
}

/**
 * Crypto District Exchange:
 * Stylized neo-fantasy stone & steel twin exchange towers with shingled roofs,
 * glowing emerald mullioned windows, striped trading canopy awning, candlestick
 * marquee, waving emerald district flags, and floating prism beacon.
 */
export function CryptoDistrictBuilding({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const prismRef = useRef<Group>(null);
  const wallTex = useMemo(() => getWallTexture("slate-masonry", 2, 3), []);
  const roofTex = useMemo(() => getRoofShingleTexture("emerald", 3, 2), []);
  const winTex = useMemo(() => getGlowingWindowTexture("emerald"), []);

  useFrame((state, delta) => {
    if (reducedMotion || !prismRef.current) return;
    prismRef.current.rotation.y += delta * 0.72;
    prismRef.current.position.y = 6.55 + Math.sin(state.clock.elapsedTime * 2.1) * 0.14;
  });

  const glow = highlighted ? 1.15 : 0.82;

  return (
    <group>
      {/* Terraced dressed-stone plinth & entrance steps */}
      <mesh receiveShadow castShadow position={[0, 0.22, 0]}>
        <cylinderGeometry args={[3.95, 4.35, 0.44, 6]} />
        <meshStandardMaterial map={wallTex} color="#768599" roughness={0.78} />
      </mesh>
      <mesh receiveShadow position={[0, 0.48, 0]}>
        <boxGeometry args={[5.8, 0.14, 4.2]} />
        <meshStandardMaterial color="#475569" roughness={0.68} />
      </mesh>
      {/* Front stone stairs */}
      <mesh receiveShadow position={[0, 0.24, 2.35]}>
        <boxGeometry args={[2.3, 0.24, 0.65]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.75} />
      </mesh>

      {/* Main exchange podium */}
      <mesh castShadow receiveShadow position={[0, 1.25, 0.2]}>
        <boxGeometry args={[5.15, 1.5, 3.25]} />
        <meshStandardMaterial map={wallTex} color="#5e7994" roughness={0.58} metalness={0.14} />
      </mesh>

      {/* Framed arched lobby doorway + striped emerald awning + entrance lanterns */}
      <mesh position={[0, 1.12, 1.85]}>
        <boxGeometry args={[1.9, 1.25, 0.16]} />
        <meshStandardMaterial
          map={winTex}
          color="#a7f3d0"
          emissive="#10b981"
          emissiveIntensity={glow * 0.72}
        />
      </mesh>
      <StripedAwning position={[0, 1.84, 2.12]} width={2.4} depth={0.78} colorA="#059669" />
      <EntranceLantern position={[-1.28, 1.48, 1.94]} tint="emerald" />
      <EntranceLantern position={[1.28, 1.48, 1.94]} tint="emerald" />
      <StonePortal position={[0, 0.58, 1.97]} width={1.68} height={1.42} color="#cdb591" />
      <GabledRoof position={[0, 2.09, 1.36]} width={2.57} length={1.62} rise={0.95} color="#6b8869" />
      {[-2.28, 2.28].flatMap((x) => [-1.18, 0.62].map((z) => (
        <mesh key={`${x}-${z}`} position={[x, 2.91, z]} castShadow receiveShadow>
          <boxGeometry args={[0.17, 3.9, 0.17]} />
          <meshStandardMaterial color="#8a6043" roughness={0.86} />
        </mesh>
      )))}
      {[-1.53, 1.48].flatMap((x) => [2.27, 3.5, 4.7].map((y) => (
        <StonePortal key={`${x}-${y}`} position={[x, y, 0.82]} width={0.71} height={0.85} color="#a49170" />
      )))}

      {/* Left stepped exchange tower with emerald shingle cap */}
      <mesh castShadow receiveShadow position={[-1.5, 3.2, -0.35]}>
        <boxGeometry args={[1.95, 4.2, 2.05]} />
        <meshStandardMaterial map={wallTex} color="#4f6c88" roughness={0.55} metalness={0.14} />
      </mesh>
      <mesh castShadow position={[-1.5, 5.72, -0.35]} rotation={[0, Math.PI / 4, 0]}>
        <coneGeometry args={[1.55, 1.05, 4]} />
        <meshStandardMaterial map={roofTex} color="#4ea885" roughness={0.52} />
      </mesh>

      {/* Right taller exchange tower with emerald shingle spire */}
      <mesh castShadow receiveShadow position={[1.45, 3.7, -0.25]}>
        <boxGeometry args={[1.95, 5.1, 2.1]} />
        <meshStandardMaterial map={wallTex} color="#466380" roughness={0.54} metalness={0.14} />
      </mesh>
      <mesh castShadow position={[1.45, 6.82, -0.25]} rotation={[0, Math.PI / 4, 0]}>
        <coneGeometry args={[1.58, 1.32, 4]} />
        <meshStandardMaterial map={roofTex} color="#4ea885" roughness={0.5} />
      </mesh>

      {/* Glazed skybridge linking twin towers */}
      <mesh castShadow position={[0, 3.65, -0.25]}>
        <boxGeometry args={[1.4, 0.72, 1.1]} />
        <meshStandardMaterial
          map={winTex}
          color="#6ee7b7"
          emissive="#14b8a6"
          emissiveIntensity={0.62}
        />
      </mesh>

      {/* Glowing emerald ticker cornice */}
      <mesh position={[0, 2.02, 0.2]}>
        <boxGeometry args={[5.3, 0.2, 3.4]} />
        <meshStandardMaterial
          color="#34d399"
          emissive="#10b981"
          emissiveIntensity={glow}
          roughness={0.22}
        />
      </mesh>

      {/* Multi-sided glowing mullioned tower windows */}
      {[2.65, 3.6, 4.55].map((y, idx) => (
        <group key={idx}>
          <mesh position={[-1.5, y, -0.35]}>
            <boxGeometry args={[2.04, 0.42, 2.14]} />
            <meshStandardMaterial
              map={winTex}
              color="#d1fae5"
              emissive="#10b981"
              emissiveIntensity={0.75}
            />
          </mesh>
          <mesh position={[1.45, y + 0.48, -0.25]}>
            <boxGeometry args={[2.04, 0.42, 2.19]} />
            <meshStandardMaterial
              map={winTex}
              color="#ccfbf1"
              emissive="#14b8a6"
              emissiveIntensity={0.75}
            />
          </mesh>
        </group>
      ))}

      {/* Candlestick marquee bars on podium terrace */}
      {[
        { x: -1.85, h: 0.46, c: "#10b981" },
        { x: -1.42, h: 0.78, c: "#34d399" },
        { x: -0.98, h: 0.56, c: "#f43f5e" },
        { x: 0.98, h: 0.66, c: "#10b981" },
        { x: 1.42, h: 0.96, c: "#34d399" },
        { x: 1.85, h: 0.72, c: "#2dd4bf" },
      ].map((bar, i) => (
        <mesh key={i} position={[bar.x, 2.12 + bar.h / 2, 1.52]}>
          <boxGeometry args={[0.24, bar.h, 0.2]} />
          <meshStandardMaterial color={bar.c} emissive={bar.c} emissiveIntensity={0.92} />
        </mesh>
      ))}

      {/* Waving Crypto District banners flanking entrance */}
      <WavingBanner
        position={[-2.65, 0.44, 1.85]}
        color="#10b981"
        reducedMotion={reducedMotion}
        phaseOffset={0.4}
      />
      <WavingBanner
        position={[2.65, 0.44, 1.85]}
        color="#14b8a6"
        reducedMotion={reducedMotion}
        phaseOffset={1.9}
      />

      {/* Floating holographic crypto crystal */}
      <group ref={prismRef} position={[0, 6.55, -0.25]}>
        <mesh castShadow>
          <octahedronGeometry args={[0.52, 0]} />
          <meshStandardMaterial
            color="#34d399"
            emissive="#10b981"
            emissiveIntensity={glow}
            roughness={0.18}
            metalness={0.3}
          />
        </mesh>
        <mesh rotation={[Math.PI / 2.2, 0.3, 0]}>
          <torusGeometry args={[0.84, 0.04, 8, 24]} />
          <meshStandardMaterial color="#2dd4bf" emissive="#14b8a6" emissiveIntensity={0.85} />
        </mesh>
      </group>
    </group>
  );
}
