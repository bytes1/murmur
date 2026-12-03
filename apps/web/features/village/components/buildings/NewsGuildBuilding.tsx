"use client";

import { useMemo, useRef } from "react";
import { GabledRoof } from "./Masonry";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import {
  getGlowingWindowTexture,
  getRoofShingleTexture,
  getWallTexture,
} from "../../lib/procedural-textures";
import {
  EntranceLantern,
  RisingChimneySmoke,
  StripedAwning,
  WavingBanner,
} from "./ArchitecturalProps";

interface BuildingVisualProps {
  highlighted: boolean;
  reducedMotion: boolean;
}

/**
 * News Guild (Research & Event Discovery Hall):
 * Storybook half-timbered press guildhall directly inspired by warm fantasy villages:
 * cream plaster & timber walls, stone chimney with rising hearth smoke, terracotta
 * shingled roof, dormer gable, striped market awning, glowing mullioned windows,
 * gazette noticeboard, rustic barrels, and rooftop sweeping signal dish.
 */
export function NewsGuildBuilding({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const dishRef = useRef<Group>(null);
  const timberTex = useMemo(() => getWallTexture("cream-timber", 2, 1), []);
  const stoneTex = useMemo(() => getWallTexture("warm-stone", 3, 1), []);
  const roofTex = useMemo(() => getRoofShingleTexture("terracotta", 4, 2), []);
  const winTex = useMemo(() => getGlowingWindowTexture("amber"), []);

  useFrame((state) => {
    if (reducedMotion || !dishRef.current) return;
    dishRef.current.rotation.y = Math.sin(state.clock.elapsedTime * 0.65) * 0.85;
  });

  const glow = highlighted ? 1.15 : 0.82;

  return (
    <group>
      {/* Stone terrace & front wooden steps */}
      <mesh receiveShadow castShadow position={[0, 0.16, 0]}>
        <boxGeometry args={[6.0, 0.32, 5.0]} />
        <meshStandardMaterial map={stoneTex} color="#9c968b" roughness={0.84} />
      </mesh>
      <mesh receiveShadow position={[0, 0.24, 2.55]}>
        <boxGeometry args={[2.1, 0.22, 0.55]} />
        <meshStandardMaterial color="#925b31" roughness={0.78} />
      </mesh>

      {/* Main half-timbered plaster press hall */}
      <mesh castShadow receiveShadow position={[0, 1.56, -0.25]}>
        <boxGeometry args={[4.65, 2.46, 3.25]} />
        <meshStandardMaterial map={timberTex} color="#f5ebd8" roughness={0.72} />
      </mesh>
      {/* Lower stonework foundation */}
      <mesh castShadow receiveShadow position={[0, 0.72, -0.25]}>
        <boxGeometry args={[4.8, 0.86, 3.38]} />
        <meshStandardMaterial map={stoneTex} color="#948a7e" roughness={0.86} />
      </mesh>

      {/* Steep pitched terracotta shingled roof */}
      <GabledRoof position={[0, 2.8, -0.13]} width={5.27} length={3.9} rise={1.77} color="#aa553a" />

      {/* Cozy stone chimney + animated rising hearth smoke */}
      <mesh castShadow position={[-1.45, 4.15, -0.85]}>
        <boxGeometry args={[0.72, 2.1, 0.72]} />
        <meshStandardMaterial map={stoneTex} color="#9e968b" roughness={0.85} />
      </mesh>
      <RisingChimneySmoke position={[-1.45, 5.3, -0.85]} reducedMotion={reducedMotion} />

      {/* Front attic dormer gable with glowing paned window */}
      <group position={[0, 3.18, 1.18]}>
        <mesh castShadow>
          <boxGeometry args={[1.36, 0.96, 1.02]} />
          <meshStandardMaterial map={timberTex} color="#f5ebd8" roughness={0.7} />
        </mesh>
        <mesh castShadow position={[0, 0.72, 0]} rotation={[0, Math.PI / 4, 0]}>
          <coneGeometry args={[1.15, 0.58, 4]} />
          <meshStandardMaterial map={roofTex} color="#b8522c" roughness={0.58} />
        </mesh>
        <mesh position={[0, 0.02, 0.54]}>
          <boxGeometry args={[0.84, 0.62, 0.08]} />
          <meshStandardMaterial
            map={winTex}
            color="#fef3c7"
            emissive="#f59e0b"
            emissiveIntensity={glow}
          />
        </mesh>
      </group>

      {/* Warm lit ground-floor mullioned newsroom windows (front + sides) */}
      {[-1.45, 1.45].map((x, idx) => (
        <mesh key={idx} position={[x, 1.65, 1.42]}>
          <boxGeometry args={[0.96, 0.88, 0.1]} />
          <meshStandardMaterial
            map={winTex}
            color="#fef3c7"
            emissive="#f59e0b"
            emissiveIntensity={glow * 0.85}
          />
        </mesh>
      ))}
      {[-2.36, 2.36].map((x, side) => (
        <mesh key={`nside-${side}`} position={[x, 1.65, -0.2]} rotation={[0, Math.PI / 2, 0]}>
          <boxGeometry args={[1.05, 0.88, 0.1]} />
          <meshStandardMaterial
            map={winTex}
            color="#fef3c7"
            emissive="#f59e0b"
            emissiveIntensity={glow * 0.82}
          />
        </mesh>
      ))}

      {[-1, 1].map((side) => (
        <group key={side} position={[side * 1.63, 2.15, 1.42]}>
          <mesh rotation-z={side * 0.64}>
            <boxGeometry args={[0.14, 0.85, 0.13]} />
            <meshStandardMaterial color="#765039" roughness={0.9} />
          </mesh>
          <mesh position={[0, -0.85, 0.19]} castShadow>
            <boxGeometry args={[0.97, 0.16, 0.39]} />
            <meshStandardMaterial color="#896048" roughness={0.8} />
          </mesh>
        </group>
      ))}
      <group position={[-2.22, 0.45, 2.13]}>
        <mesh position-y={0.7} castShadow>
          <boxGeometry args={[1.2, 0.11, 0.62]} />
          <meshStandardMaterial color="#956944" roughness={0.88} />
        </mesh>
        {[-0.46, 0.46].map((x) => <mesh key={x} position={[x, 0.34, 0]} castShadow>
          <boxGeometry args={[0.13, 0.68, 0.4]} />
          <meshStandardMaterial color="#785338" roughness={0.9} />
        </mesh>)}
        {[["#71383b", -0.23], ["#476a63", 0.16]].map(([cover, x]) => (
          <group key={cover} position={[Number(x), 0.82, 0]} rotation-y={Number(x) * 5}>
            <mesh><boxGeometry args={[0.32, 0.12, 0.39]} /><meshStandardMaterial color={cover} /></mesh>
            <mesh position={[0.023, 0.016, 0.007]}><boxGeometry args={[0.32, 0.065, 0.365]} /><meshStandardMaterial color="#e7d2ad" /></mesh>
          </group>
        ))}
      </group>
      {/* Timber doorway + striped warm red-and-cream shop awning + cozy porch lanterns */}
      <mesh position={[0, 1.16, 1.4]}>
        <boxGeometry args={[0.98, 1.38, 0.14]} />
        <meshStandardMaterial color="#5c2c12" roughness={0.72} />
      </mesh>
      <StripedAwning position={[0, 1.96, 1.76]} width={2.2} depth={0.85} colorA="#c2410c" />
      <EntranceLantern position={[-0.95, 1.56, 1.72]} tint="gold" />
      <EntranceLantern position={[0.95, 1.56, 1.72]} tint="gold" />

      {/* Street-front gazette noticeboard kiosk & wooden crate */}
      <group position={[-2.18, 0.32, 2.02]} rotation={[0, 0.25, 0]}>
        <mesh castShadow position={[0, 0.72, 0]}>
          <boxGeometry args={[1.12, 0.84, 0.14]} />
          <meshStandardMaterial color="#5c2d12" roughness={0.76} />
        </mesh>
        <mesh position={[0, 0.74, 0.09]}>
          <boxGeometry args={[0.94, 0.64, 0.04]} />
          <meshStandardMaterial color="#fef3c7" emissive="#f59e0b" emissiveIntensity={0.35} />
        </mesh>
      </group>
      <mesh castShadow position={[2.15, 0.62, 1.85]}>
        <boxGeometry args={[0.62, 0.6, 0.62]} />
        <meshStandardMaterial color="#9a5b2c" roughness={0.82} />
      </mesh>

      <WavingBanner
        position={[2.6, 0.32, 2.15]}
        color="#ea580c"
        reducedMotion={reducedMotion}
        phaseOffset={1.5}
      />

      {/* Rooftop Echo brass signal tower & sweeping receiver dish */}
      <group position={[1.55, 3.85, -0.55]}>
        <mesh castShadow position={[0, 0.8, 0]}>
          <cylinderGeometry args={[0.1, 0.18, 1.65, 6]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.65} roughness={0.35} />
        </mesh>
        <group ref={dishRef} position={[0, 1.72, 0]}>
          <mesh rotation={[0.6, 0, 0]}>
            <coneGeometry args={[0.65, 0.36, 10, 1, true]} />
            <meshStandardMaterial color="#f59e0b" metalness={0.65} roughness={0.3} side={2} />
          </mesh>
          <mesh position={[0, 0.22, 0.25]}>
            <sphereGeometry args={[0.14, 8, 8]} />
            <meshStandardMaterial color="#fb923c" emissive="#f97316" emissiveIntensity={glow} />
          </mesh>
        </group>
      </group>
    </group>
  );
}
