"use client";

import { useMemo, useRef } from "react";
import { StonePortal } from "./Masonry";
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
 * Treasury (Mint Vault & Liquidity Reserve Hall):
 * Fortified dressed-stone vault hall with gilded pilasters, shingled charcoal dome,
 * rotating gold vault wheel doorway, warm side windows, lantern sconces, twin mUSDC
 * reserve obelisks, treasure chests, and waving golden treasury banners.
 */
export function TreasuryBuilding({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const wheelRef = useRef<Group>(null);
  const stoneTex = useMemo(() => getWallTexture("slate-masonry", 3, 2), []);
  const roofTex = useMemo(() => getRoofShingleTexture("charcoal", 3, 2), []);
  const winTex = useMemo(() => getGlowingWindowTexture("amber"), []);

  useFrame((_, delta) => {
    if (reducedMotion || !wheelRef.current) return;
    wheelRef.current.rotation.z += delta * 0.35;
  });

  const glow = highlighted ? 1.15 : 0.78;

  return (
    <group>
      {/* Fortified stepped foundation & grand vault stairs */}
      <mesh receiveShadow castShadow position={[0, 0.2, 0]}>
        <boxGeometry args={[6.2, 0.4, 5.0]} />
        <meshStandardMaterial map={stoneTex} color="#768499" roughness={0.76} />
      </mesh>
      <mesh receiveShadow position={[0, 0.22, 2.65]}>
        <boxGeometry args={[2.8, 0.24, 0.65]} />
        <meshStandardMaterial color="#94a3b8" roughness={0.72} />
      </mesh>

      {/* Armored dressed-stone vault hall */}
      <mesh castShadow receiveShadow position={[0, 1.75, -0.2]}>
        <boxGeometry args={[4.9, 2.75, 3.5]} />
        <meshStandardMaterial map={stoneTex} color="#c3ae8e" roughness={0.78} />
      </mesh>

      {/* Warm glowing barred treasury side windows */}
      {[-2.48, 2.48].map((x, side) => (
        <mesh key={`twin-${side}`} position={[x, 1.95, -0.2]} rotation={[0, Math.PI / 2, 0]}>
          <boxGeometry args={[1.15, 0.85, 0.1]} />
          <meshStandardMaterial
            map={winTex}
            color="#fef3c7"
            emissive="#f59e0b"
            emissiveIntensity={0.8}
          />
        </mesh>
      ))}

      {/* Gold-trimmed corner pilasters */}
      {[
        [-2.38, 1.75, 1.56],
        [2.38, 1.75, 1.56],
        [-2.38, 1.75, -1.96],
        [2.38, 1.75, -1.96],
      ].map(([x, y, z], idx) => (
        <mesh key={idx} castShadow position={[x, y, z]}>
          <boxGeometry args={[0.38, 2.86, 0.38]} />
          <meshStandardMaterial color="#ac8753" roughness={0.62} metalness={0.22} />
        </mesh>
      ))}

      {/* Gilded roof cornice & shingled octagonal vault dome */}
      <mesh castShadow position={[0, 3.28, -0.2]}>
        <boxGeometry args={[5.3, 0.34, 3.9]} />
        <meshStandardMaterial color="#af884d" roughness={0.66} metalness={0.25} />
      </mesh>
      <mesh castShadow position={[0, 3.95, -0.2]}>
        <cylinderGeometry args={[1.62, 2.32, 1.02, 8]} />
        <meshStandardMaterial map={roofTex} color="#d1a37b" roughness={0.62} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 2.12, 0.38, -1.5]}>
          <mesh position-y={1.94} castShadow receiveShadow>
            <cylinderGeometry args={[0.61, 0.83, 3.94, 10]} />
            <meshStandardMaterial map={stoneTex} color="#cfbd9e" roughness={0.84} />
          </mesh>
          <mesh position-y={3.58} castShadow>
            <cylinderGeometry args={[0.79, 0.66, 0.25, 10]} />
            <meshStandardMaterial color="#a78752" roughness={0.7} />
          </mesh>
          <mesh position-y={4.27} castShadow>
            <coneGeometry args={[0.86, 1.18, 10]} />
            <meshStandardMaterial color="#92603d" roughness={0.76} />
          </mesh>
        </group>
      ))}
      <StonePortal position={[0, 0.47, 1.64]} width={2.52} height={2.71} color="#cabb99" />
      <mesh position={[0, 4.66, -0.2]}>
        <octahedronGeometry args={[0.45, 0]} />
        <meshStandardMaterial color="#fde047" emissive="#eab308" emissiveIntensity={glow} metalness={0.55} />
      </mesh>

      {/* Monumental circular vault door emblem + warm entrance sconces */}
      <group position={[0, 1.65, 1.6]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[1.08, 1.15, 0.22, 16]} />
          <meshStandardMaterial color="#64748b" roughness={0.38} metalness={0.65} />
        </mesh>
        <mesh position={[0, 0, 0.12]}>
          <torusGeometry args={[0.92, 0.08, 8, 20]} />
          <meshStandardMaterial color="#facc15" emissive="#ca8a04" emissiveIntensity={glow * 0.65} metalness={0.78} />
        </mesh>
        <group ref={wheelRef} position={[0, 0, 0.18]}>
          {[0, Math.PI / 3, (2 * Math.PI) / 3].map((angle, idx) => (
            <mesh key={idx} rotation={[0, 0, angle]}>
              <boxGeometry args={[1.38, 0.1, 0.08]} />
              <meshStandardMaterial color="#fde047" metalness={0.82} roughness={0.22} />
            </mesh>
          ))}
          <mesh>
            <cylinderGeometry args={[0.24, 0.24, 0.14, 10]} />
            <meshStandardMaterial color="#34d399" emissive="#10b981" emissiveIntensity={0.85} />
          </mesh>
        </group>
      </group>
      <EntranceLantern position={[-1.45, 1.95, 1.72]} tint="gold" />
      <EntranceLantern position={[1.45, 1.95, 1.72]} tint="gold" />

      {/* Twin emerald-and-gold mUSDC reserve obelisks + gilded reserve chests */}
      {[-2.35, 2.35].map((x, idx) => (
        <group key={idx} position={[x, 0.4, 2.15]}>
          <mesh castShadow position={[0, 0.9, 0]}>
            <cylinderGeometry args={[0.2, 0.34, 1.8, 4]} />
            <meshStandardMaterial color="#475569" roughness={0.5} />
          </mesh>
          <mesh position={[0, 2.02, 0]}>
            <octahedronGeometry args={[0.24, 0]} />
            <meshStandardMaterial color="#fde047" emissive="#eab308" emissiveIntensity={glow * 0.85} />
          </mesh>
        </group>
      ))}
      <mesh castShadow position={[-1.65, 0.62, 2.1]}>
        <boxGeometry args={[0.72, 0.44, 0.48]} />
        <meshStandardMaterial color="#92400e" roughness={0.7} />
      </mesh>
      <mesh position={[-1.65, 0.84, 2.1]}>
        <boxGeometry args={[0.76, 0.08, 0.52]} />
        <meshStandardMaterial color="#eab308" metalness={0.75} roughness={0.3} />
      </mesh>

      <WavingBanner
        position={[-2.9, 0.4, 1.85]}
        color="#eab308"
        reducedMotion={reducedMotion}
        phaseOffset={0.7}
      />
      <WavingBanner
        position={[2.9, 0.4, 1.85]}
        color="#eab308"
        reducedMotion={reducedMotion}
        phaseOffset={2.3}
      />
    </group>
  );
}
