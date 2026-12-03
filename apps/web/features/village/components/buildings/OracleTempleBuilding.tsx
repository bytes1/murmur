"use client";

import { useMemo, useRef } from "react";
import { StonePortal } from "./Masonry";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import { Vector2 } from "three";
import {
  getRoofShingleTexture,
  getWallTexture,
} from "../../lib/procedural-textures";
import { EntranceLantern, WavingBanner } from "./ArchitecturalProps";

const STATUE_PROFILE = [[0.29, 0], [0.25, 0.15], [0.17, 0.45], [0.24, 0.77], [0.12, 0.88]].map(([x, y]) => new Vector2(x, y));

interface BuildingVisualProps {
  highlighted: boolean;
  reducedMotion: boolean;
}

/**
 * Oracle Temple (Council Tribunal):
 * Elevated dressed-marble amphitheater dais with crimson ceremonial carpet,
 * three council monument pillars crowned with glowing braziers, crimson shingled
 * temple canopy, waving tribunal banners, and oscillating golden balance scales.
 */
export function OracleTempleBuilding({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const beamRef = useRef<Group>(null);
  const orbRef = useRef<Group>(null);

  const marbleTex = useMemo(() => getWallTexture("marble", 3, 2), []);
  const roofTex = useMemo(() => getRoofShingleTexture("crimson", 4, 2), []);

  useFrame((state, delta) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
    if (beamRef.current) {
      beamRef.current.rotation.z = Math.sin(t * 1.15) * 0.14;
    }
    if (orbRef.current) {
      orbRef.current.rotation.y += delta * 0.5;
    }
  });

  const glow = highlighted ? 1.2 : 0.82;
  const councilAngles = [
    -Math.PI / 2,
    -Math.PI / 2 + (2 * Math.PI) / 3,
    -Math.PI / 2 + (4 * Math.PI) / 3,
  ];

  return (
    <group>
      {/* Three-tier stepped dressed-marble dais */}
      <mesh receiveShadow castShadow position={[0, 0.18, 0]}>
        <cylinderGeometry args={[4.28, 4.65, 0.36, 8]} />
        <meshStandardMaterial map={marbleTex} color="#9e8e97" roughness={0.78} />
      </mesh>
      <mesh receiveShadow castShadow position={[0, 0.52, 0]}>
        <cylinderGeometry args={[3.58, 3.88, 0.34, 8]} />
        <meshStandardMaterial map={marbleTex} color="#c4b8bf" roughness={0.7} />
      </mesh>
      <mesh receiveShadow castShadow position={[0, 0.84, 0]}>
        <cylinderGeometry args={[2.92, 3.15, 0.3, 8]} />
        <meshStandardMaterial map={marbleTex} color="#f1ece6" roughness={0.55} />
      </mesh>

      {/* Ceremonial crimson approach carpet on front stairs */}
      <mesh receiveShadow position={[0, 0.54, 3.45]} rotation={[0.28, 0, 0]}>
        <boxGeometry args={[1.4, 0.08, 2.3]} />
        <meshStandardMaterial color="#9f1239" roughness={0.72} />
      </mesh>

      {/* Luminous crimson tribunal floor seal */}
      <mesh position={[0, 1.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.45, 1.72, 24]} />
        <meshStandardMaterial color="#fb7185" emissive="#f43f5e" emissiveIntensity={glow} />
      </mesh>

      {/* Six slender colonnade pillars */}
      {[0, 1, 2, 3, 4, 5].map((idx) => {
        const angle = (idx / 6) * Math.PI * 2 + Math.PI / 6;
        return (
          <mesh
            key={idx}
            castShadow
            position={[Math.cos(angle) * 2.55, 2.55, Math.sin(angle) * 2.55]}
          >
            <cylinderGeometry args={[0.19, 0.24, 3.2, 8]} />
            <meshStandardMaterial color="#f5f1e8" roughness={0.48} />
          </mesh>
        );
      })}

      {/* Three monumental Oracle Council pillars with glowing braziers */}
      {councilAngles.map((angle, idx) => (
        <group
          key={idx}
          position={[Math.cos(angle) * 3.38, 0.65, Math.sin(angle) * 3.38]}
        >
          <mesh castShadow position={[0, 2.2, 0]}>
            <cylinderGeometry args={[0.26, 0.34, 4.4, 8]} />
            <meshStandardMaterial color="#e5ded4" roughness={0.46} />
          </mesh>
          <mesh position={[0, 4.55, 0]}>
            <cylinderGeometry args={[0.42, 0.25, 0.24, 8]} />
            <meshStandardMaterial color="#d97706" metalness={0.72} roughness={0.3} />
          </mesh>
          <EntranceLantern position={[0, 4.92, 0]} tint="rose" />
        </group>
      ))}

      {[0, 1, 2, 3, 4, 5].map((index) => {
        const angle = index * Math.PI / 3;
        return <StonePortal key={index} position={[Math.sin(angle) * 2.18, 1.04, Math.cos(angle) * 2.18]}
          width={1.75} height={2.88} color="#d7c19d" rotation={angle} />;
      })}
      {[-2.65, 2.65].map((x, index) => (
        <group key={x} position={[x, 0.32, 2.56]}>
          <mesh position-y={0.20} castShadow>
            <cylinderGeometry args={[0.51, 0.63, 0.31, 9]} />
            <meshStandardMaterial color="#a5978c" roughness={0.91} />
          </mesh>
          <mesh position-y={0.36}>
            <cylinderGeometry args={[0.47, 0.47, 0.049, 18]} />
            <meshStandardMaterial color="#657d91" metalness={0.28} roughness={0.3} />
          </mesh>
          <mesh position-y={0.91} castShadow>
            <latheGeometry args={[STATUE_PROFILE, 12]} />
            <meshStandardMaterial color={index ? "#d4c5a8" : "#c7b89c"} roughness={0.83} />
          </mesh>
          <mesh position-y={1.92} castShadow>
            <sphereGeometry args={[0.16, 10, 7]} />
            <meshStandardMaterial color="#d3c6ab" roughness={0.84} />
          </mesh>
          <mesh position={[0, 1.48, 0.22]} rotation-z={0.42 * (index ? 1 : -1)}>
            <octahedronGeometry args={[0.12]} />
            <meshStandardMaterial color="#ad92d9" emissive="#7d48d1" emissiveIntensity={0.72} />
          </mesh>
        </group>
      ))}
      {/* Upper octagonal entablature & crimson shingled temple roof */}
      <mesh castShadow position={[0, 4.28, 0]}>
        <cylinderGeometry args={[2.88, 2.98, 0.32, 8]} />
        <meshStandardMaterial color="#4a1d2e" roughness={0.48} />
      </mesh>
      <mesh castShadow position={[0, 5.14, 0]}>
        <coneGeometry args={[2.78, 1.44, 8]} />
        <meshStandardMaterial map={roofTex} color="#b83254" roughness={0.46} />
      </mesh>
      <mesh position={[0, 4.46, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.86, 0.08, 8, 24]} />
        <meshStandardMaterial color="#fbbf24" emissive="#f59e0b" emissiveIntensity={0.65} metalness={0.75} />
      </mesh>

      {/* Centerpiece golden balance scales */}
      <group position={[0, 1.0, 0]}>
        <mesh castShadow position={[0, 0.95, 0]}>
          <cylinderGeometry args={[0.14, 0.24, 1.9, 8]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.78} roughness={0.28} />
        </mesh>
        <group ref={beamRef} position={[0, 1.88, 0]}>
          <mesh>
            <boxGeometry args={[1.9, 0.1, 0.1]} />
            <meshStandardMaterial color="#fcd34d" metalness={0.82} roughness={0.22} />
          </mesh>
          <mesh position={[-0.86, -0.35, 0]}>
            <cylinderGeometry args={[0.32, 0.18, 0.14, 8]} />
            <meshStandardMaterial color="#34d399" emissive="#10b981" emissiveIntensity={0.75} />
          </mesh>
          <mesh position={[0.86, -0.35, 0]}>
            <cylinderGeometry args={[0.32, 0.18, 0.14, 8]} />
            <meshStandardMaterial color="#fb7185" emissive="#f43f5e" emissiveIntensity={0.75} />
          </mesh>
        </group>
      </group>

      {/* Twin waving tribunal banners & entrance braziers */}
      <WavingBanner
        position={[-2.25, 0.36, 3.35]}
        color="#e11d48"
        reducedMotion={reducedMotion}
        phaseOffset={0.3}
      />
      <WavingBanner
        position={[2.25, 0.36, 3.35]}
        color="#e11d48"
        reducedMotion={reducedMotion}
        phaseOffset={1.8}
      />

      {/* Rotating apex truth orb */}
      <group ref={orbRef} position={[0, 6.32, 0]}>
        <mesh>
          <octahedronGeometry args={[0.42, 0]} />
          <meshStandardMaterial color="#fda4af" emissive="#f43f5e" emissiveIntensity={glow} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.68, 0.04, 8, 20]} />
          <meshStandardMaterial color="#fcd34d" metalness={0.8} roughness={0.22} />
        </mesh>
      </group>
    </group>
  );
}
