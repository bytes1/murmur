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
import { EntranceLantern, WavingBanner } from "./ArchitecturalProps";

interface BuildingVisualProps {
  highlighted: boolean;
  reducedMotion: boolean;
}

/**
 * Agent Embassy (Concordium CIS-8004 Identity Hall):
 * Diplomatic limestone & glass pavilion flanked by tiled-roof wing halls,
 * glowing cyan paned windows, twin ceremonial banners, lantern colonnade,
 * and hovering verification seal crest.
 */
export function AgentEmbassyBuilding({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const sealRef = useRef<Group>(null);
  const marbleTex = useMemo(() => getWallTexture("marble", 3, 2), []);
  const roofTex = useMemo(() => getRoofShingleTexture("slate-blue", 3, 2), []);
  const cyanWinTex = useMemo(() => getGlowingWindowTexture("cyan"), []);

  useFrame((state, delta) => {
    if (reducedMotion || !sealRef.current) return;
    sealRef.current.rotation.y += delta * 0.65;
    sealRef.current.position.y = 4.75 + Math.sin(state.clock.elapsedTime * 1.9) * 0.12;
  });

  const glow = highlighted ? 1.15 : 0.78;

  return (
    <group>
      {/* Ceremonial stepped diplomatic podium */}
      <mesh receiveShadow castShadow position={[0, 0.18, 0]}>
        <cylinderGeometry args={[3.9, 4.25, 0.36, 10]} />
        <meshStandardMaterial map={marbleTex} color="#8c99ab" roughness={0.74} />
      </mesh>
      {/* Illuminated cyan ceremonial approach runner */}
      <mesh receiveShadow position={[0, 0.38, 1.9]}>
        <boxGeometry args={[1.6, 0.06, 2.4]} />
        <meshStandardMaterial color="#0e7490" emissive="#06b6d4" emissiveIntensity={0.48} />
      </mesh>

      {/* Central translucent cyan-glass rotunda atrium */}
      <mesh castShadow receiveShadow position={[0, 1.78, -0.15]}>
        <cylinderGeometry args={[2.05, 2.25, 2.8, 8]} />
        <meshStandardMaterial
          map={marbleTex}
          color="#d1c9ac"
          roughness={0.68}
        />
      </mesh>

      {/* Sweeping left & right stone diplomatic wing pavilions with tiled roofs */}
      {[-2.38, 2.38].map((x, idx) => (
        <group key={idx} position={[x, 1.28, 0.25]} rotation={[0, x < 0 ? 0.22 : -0.22, 0]}>
          <mesh castShadow receiveShadow>
            <boxGeometry args={[1.7, 1.92, 2.4]} />
            <meshStandardMaterial map={marbleTex} color="#e8e4dc" roughness={0.52} />
          </mesh>
          <GabledRoof position={[0, 0.96, 0.01]} width={2.03} length={2.7} rise={1.26} color="#4f787e" />
          <StonePortal position={[0, -0.42, 1.29]} width={1.17} height={1.36} color="#d3bc98" />
          <mesh position={[0, 0.12, 1.23]}>
            <boxGeometry args={[1.05, 1.05, 0.08]} />
            <meshStandardMaterial
              map={cyanWinTex}
              color="#cffafe"
              emissive="#22d3ee"
              emissiveIntensity={glow * 0.72}
            />
          </mesh>
        </group>
      ))}

      {/* Arched dome roof crown */}
      <mesh castShadow position={[0, 3.45, -0.15]}>
        <cylinderGeometry args={[1.25, 2.45, 0.78, 8]} />
        <meshStandardMaterial map={roofTex} color="#477a9c" roughness={0.42} />
      </mesh>
      <mesh position={[0, 3.22, -0.15]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.28, 0.075, 8, 24]} />
        <meshStandardMaterial color="#22d3ee" emissive="#06b6d4" emissiveIntensity={glow} />
      </mesh>

      {/* Twin entry pillars & cyan lanterns */}
      <StonePortal position={[0, 0.42, 2.23]} width={2.03} height={2.54} color="#ddc59d" inset="#33595c" />
      <mesh position={[0, 1.55, 2.27]} scale={[0.62, 0.89, 1]}>
        <ringGeometry args={[0.48, 0.56, 22]} />
        <meshStandardMaterial color="#82e1d6" emissive="#25b9b6" emissiveIntensity={0.72} />
      </mesh>
      {[-0.98, 0.98].map((x, idx) => (
        <group key={idx} position={[x, 0.36, 2.1]}>
          <mesh castShadow position={[0, 1.2, 0]}>
            <boxGeometry args={[0.28, 2.4, 0.28]} />
            <meshStandardMaterial color="#f1f5f9" roughness={0.42} />
          </mesh>
          <EntranceLantern position={[0, 2.52, 0]} tint="cyan" />
        </group>
      ))}

      {/* Twin waving cyan embassy flags */}
      <WavingBanner
        position={[-2.7, 0.36, 2.25]}
        color="#06b6d4"
        reducedMotion={reducedMotion}
        phaseOffset={0.9}
      />
      <WavingBanner
        position={[2.7, 0.36, 2.25]}
        color="#06b6d4"
        reducedMotion={reducedMotion}
        phaseOffset={2.5}
      />

      {/* Hovering Concordium verification crest */}
      <group ref={sealRef} position={[0, 4.75, -0.15]}>
        <mesh>
          <torusGeometry args={[0.74, 0.1, 10, 24]} />
          <meshStandardMaterial
            color="#67e8f9"
            emissive="#22d3ee"
            emissiveIntensity={glow}
            roughness={0.2}
          />
        </mesh>
        <mesh rotation={[0, Math.PI / 4, 0]}>
          <octahedronGeometry args={[0.36, 0]} />
          <meshStandardMaterial color="#f8fafc" emissive="#38bdf8" emissiveIntensity={0.85} />
        </mesh>
      </group>
    </group>
  );
}
