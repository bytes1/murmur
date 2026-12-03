"use client";

import { useMemo } from "react";
import {
  getGlowingWindowTexture,
  getWallTexture,
} from "../../lib/procedural-textures";
import { EntranceLantern, WavingBanner } from "./ArchitecturalProps";
import { GabledRoof, StonePortal } from "./Masonry";

interface BuildingVisualProps {
  highlighted: boolean;
  reducedMotion: boolean;
}

/**
 * Town Hall (Politics & Civic Governance):
 * Dressed marble & limestone civic rotunda with stepped grand portico, six columns,
 * warm glowing mullioned windows, shingled blue-slate roof, illuminated amber clock
 * cupola, warm portico lanterns, and twin waving amber civic banners.
 */
export function TownHallBuilding({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const glow = highlighted ? 1.1 : 0.78;
  const columnXs = [-2.15, -1.3, -0.45, 0.45, 1.3, 2.15];
  const marbleTex = useMemo(() => getWallTexture("marble", 3, 2), []);
  const winTex = useMemo(() => getGlowingWindowTexture("amber"), []);

  return (
    <group>
      {/* Broad stepped marble civic terrace */}
      <mesh receiveShadow castShadow position={[0, 0.16, 0]}>
        <boxGeometry args={[6.7, 0.32, 5.2]} />
        <meshStandardMaterial map={marbleTex} color="#9aa4b2" roughness={0.76} />
      </mesh>
      <mesh receiveShadow castShadow position={[0, 0.42, 0.1]}>
        <boxGeometry args={[6.0, 0.24, 4.55]} />
        <meshStandardMaterial map={marbleTex} color="#c2c8d1" roughness={0.68} />
      </mesh>
      {/* Grand front entry staircase */}
      <mesh receiveShadow position={[0, 0.22, 2.75]}>
        <boxGeometry args={[3.2, 0.22, 0.65]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.7} />
      </mesh>

      {/* Main neoclassical dressed-stone body */}
      <mesh castShadow receiveShadow position={[0, 1.85, -0.35]}>
        <boxGeometry args={[5.15, 2.65, 3.05]} />
        <meshStandardMaterial map={marbleTex} color="#ebe5da" roughness={0.6} />
      </mesh>

      {/* Warm glowing paned mullioned windows on front and side facades */}
      {[-1.7, -0.75, 0.75, 1.7].map((x, idx) => (
        <mesh key={idx} position={[x, 2.02, 1.2]}>
          <boxGeometry args={[0.62, 1.15, 0.1]} />
          <meshStandardMaterial
            map={winTex}
            color="#fef3c7"
            emissive="#f59e0b"
            emissiveIntensity={glow * 0.78}
          />
        </mesh>
      ))}
      {[-2.6, 2.6].map((x, side) =>
        [-0.9, 0.25].map((z, j) => (
          <mesh key={`side-${side}-${j}`} position={[x, 2.02, z]} rotation={[0, Math.PI / 2, 0]}>
            <boxGeometry args={[0.72, 1.1, 0.1]} />
            <meshStandardMaterial
              map={winTex}
              color="#fef3c7"
              emissive="#f59e0b"
              emissiveIntensity={glow * 0.72}
            />
          </mesh>
        )),
      )}

      {/* Carved double oak entrance doors + portico lanterns */}
      <mesh position={[0, 1.38, 1.22]}>
        <boxGeometry args={[1.05, 1.52, 0.14]} />
        <meshStandardMaterial color="#5c2d12" roughness={0.65} />
      </mesh>
      <EntranceLantern position={[-0.86, 1.85, 2.02]} tint="gold" />
      <EntranceLantern position={[0.86, 1.85, 2.02]} tint="gold" />

      {/* Six fluted portico columns */}
      {columnXs.map((x, idx) => (
        <group key={idx} position={[x, 1.82, 1.85]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.16, 0.19, 2.55, 8]} />
            <meshStandardMaterial color="#f5f1e8" roughness={0.48} />
          </mesh>
          <mesh position={[0, 1.3, 0]}>
            <boxGeometry args={[0.42, 0.14, 0.42]} />
            <meshStandardMaterial color="#faf7f2" roughness={0.45} />
          </mesh>
        </group>
      ))}

      {/* Entablature cornice */}
      <mesh castShadow position={[0, 3.3, 0.4]}>
        <boxGeometry args={[5.6, 0.34, 3.9]} />
        <meshStandardMaterial color="#f1ece3" roughness={0.5} />
      </mesh>

      <GabledRoof position={[0, 3.46, 0.26]} width={5.94} length={4.2} rise={1.42} color="#a85036" />
      <StonePortal position={[0, 3.56, 2.4]} width={0.9} height={0.96} inset="#754e32" />
      <StonePortal position={[0, 0.65, 1.34]} width={1.44} height={2.11} />
      <mesh position={[0, 3.58, 2.55]} castShadow>
        <boxGeometry args={[1.54, 0.16, 0.49]} />
        <meshStandardMaterial color="#846049" roughness={0.88} />
      </mesh>
      {[-0.65, -0.35, 0, 0.35, 0.65].map((x) => <mesh key={x} position={[x, 3.77, 2.74]} castShadow>
        <boxGeometry args={[0.075, 0.37, 0.072]} />
        <meshStandardMaterial color="#77533b" />
      </mesh>)}
      <mesh position={[0, 3.96, 2.74]} castShadow>
        <boxGeometry args={[1.48, 0.09, 0.085]} />
        <meshStandardMaterial color="#77533b" />
      </mesh>
      {[0, 1, 2].map((step) => <mesh key={step} position={[0, 0.05 + step * 0.082, 3.27 - step * 0.245]} receiveShadow>
        <boxGeometry args={[3.35 - step * 0.07, 0.12 + step * 0.16, 0.34]} />
        <meshStandardMaterial map={marbleTex} color="#c4b39a" roughness={0.87} />
      </mesh>)}

      {/* Illuminated clock tower cupola & gilded spire */}
      <mesh castShadow position={[0, 5.15, 0.15]}>
        <cylinderGeometry args={[0.78, 0.9, 1.25, 8]} />
        <meshStandardMaterial color="#f1ece3" roughness={0.48} />
      </mesh>
      <mesh position={[0, 5.2, 0.98]}>
        <circleGeometry args={[0.38, 16]} />
        <meshStandardMaterial color="#fffbeb" emissive="#fbbf24" emissiveIntensity={glow} />
      </mesh>
      <mesh position={[0, 5.2, 1.015]}>
        <torusGeometry args={[0.391, 0.049, 7, 20]} />
        <meshStandardMaterial color="#8f6239" metalness={0.45} roughness={0.55} />
      </mesh>
      {[[-0.48, 0.155], [0.68, 0.215]].map(([angle, length]) => (
        <group key={angle} position={[0, 5.2, 1.03]} rotation-z={angle}>
          <mesh position-y={length! / 2}>
            <boxGeometry args={[0.04, length!, 0.033]} />
            <meshStandardMaterial color="#5e4330" />
          </mesh>
        </group>
      ))}
      <mesh castShadow position={[0, 6.02, 0.15]}>
        <sphereGeometry args={[0.78, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color="#d97706" roughness={0.34} metalness={0.68} />
      </mesh>
      <mesh castShadow position={[0, 7.0, 0.15]}>
        <cylinderGeometry args={[0.04, 0.08, 0.72, 6]} />
        <meshStandardMaterial color="#fcd34d" emissive="#f59e0b" emissiveIntensity={0.6} metalness={0.78} />
      </mesh>

      {/* Twin waving amber civic banners flanking portico */}
      <WavingBanner
        position={[-2.95, 0.32, 2.25]}
        color="#f59e0b"
        reducedMotion={reducedMotion}
        phaseOffset={0.6}
      />
      <WavingBanner
        position={[2.95, 0.32, 2.25]}
        color="#f59e0b"
        reducedMotion={reducedMotion}
        phaseOffset={2.2}
      />
    </group>
  );
}
