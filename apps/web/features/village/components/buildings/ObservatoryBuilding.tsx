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
 * Scientific Observatory (Weather, Science & Tech):
 * Dressed stone circular tower, warm arched study wing with shingled slate roof,
 * rotating copper-violet dome with brass telescope, orbiting armillary rings,
 * glowing mullioned viewports, and waving violet weather pennant.
 */
export function ObservatoryBuilding({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const domeRef = useRef<Group>(null);
  const armillaryRef = useRef<Group>(null);

  const stoneTex = useMemo(() => getWallTexture("warm-stone", 3, 2), []);
  const roofTex = useMemo(() => getRoofShingleTexture("slate-blue", 3, 2), []);
  const winTex = useMemo(() => getGlowingWindowTexture("violet"), []);
  const warmWinTex = useMemo(() => getGlowingWindowTexture("amber"), []);

  useFrame((state, delta) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
    if (domeRef.current) {
      domeRef.current.rotation.y = Math.sin(t * 0.35) * 0.65;
    }
    if (armillaryRef.current) {
      armillaryRef.current.rotation.y += delta * 0.55;
      armillaryRef.current.rotation.z += delta * 0.32;
    }
  });

  const glow = highlighted ? 1.15 : 0.78;

  return (
    <group>
      {/* Circular stepped stone foundation */}
      <mesh receiveShadow castShadow position={[0, 0.2, 0]}>
        <cylinderGeometry args={[3.8, 4.15, 0.4, 14]} />
        <meshStandardMaterial map={stoneTex} color="#8a8b9b" roughness={0.82} />
      </mesh>

      {/* Main cylindrical masonry drum */}
      <mesh castShadow receiveShadow position={[0, 1.75, 0]}>
        <cylinderGeometry args={[2.88, 3.08, 2.75, 14]} />
        <meshStandardMaterial map={stoneTex} color="#dcd6ca" roughness={0.64} />
      </mesh>

      {/* Cozy astronomical study wing with pitched tiled roof & warm glowing window */}
      <mesh castShadow receiveShadow position={[-2.45, 1.15, 0.9]}>
        <boxGeometry args={[1.7, 1.65, 1.95]} />
        <meshStandardMaterial map={stoneTex} color="#cfc8bb" roughness={0.66} />
      </mesh>
      <GabledRoof position={[-2.45, 1.99, 0.9]} width={2.05} length={2.2} rise={1.04} color="#537a91" />
      <mesh position={[-2.45, 1.25, 1.9]}>
        <boxGeometry args={[0.72, 0.78, 0.08]} />
        <meshStandardMaterial
          map={warmWinTex}
          color="#fef3c7"
          emissive="#f59e0b"
          emissiveIntensity={0.8}
        />
      </mesh>

      {/* Brass gallery railing around upper parapet */}
      <mesh position={[0, 3.16, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[2.98, 0.14, 8, 24]} />
        <meshStandardMaterial color="#d97706" roughness={0.35} metalness={0.72} />
      </mesh>

      {/* Glowing paned viewport windows around drum */}
      {[0, Math.PI / 3, (2 * Math.PI) / 3, Math.PI, (4 * Math.PI) / 3, (5 * Math.PI) / 3].map(
        (angle, idx) => (
          <mesh
            key={idx}
            position={[Math.cos(angle) * 2.97, 1.95, Math.sin(angle) * 2.97]}
            rotation={[0, -angle + Math.PI / 2, 0]}
          >
            <boxGeometry args={[0.62, 0.92, 0.12]} />
            <meshStandardMaterial
              map={idx % 2 === 0 ? warmWinTex : winTex}
              color={idx % 2 === 0 ? "#fef3c7" : "#ddd6fe"}
              emissive={idx % 2 === 0 ? "#f59e0b" : "#8b5cf6"}
              emissiveIntensity={glow * 0.75}
            />
          </mesh>
        ),
      )}

      {/* Stone portico entrance doorway with warm lanterns */}
      <group position={[0, 1.12, 3.05]}>
        <mesh castShadow>
          <boxGeometry args={[1.55, 1.68, 0.72]} />
          <meshStandardMaterial map={stoneTex} color="#a8a29e" roughness={0.62} />
        </mesh>
        <mesh position={[0, -0.05, 0.37]}>
          <boxGeometry args={[0.88, 1.18, 0.1]} />
          <meshStandardMaterial color="#451a03" roughness={0.7} />
        </mesh>
        <EntranceLantern position={[-0.78, 0.42, 0.42]} tint="gold" />
        <EntranceLantern position={[0.78, 0.42, 0.42]} tint="gold" />
        <StonePortal position={[0, -0.75, 0.42]} width={1.26} height={1.52} color="#d4b991" />
      </group>

      {/* Rotating slotted dome + brass refractor telescope */}
      <group ref={domeRef} position={[0, 3.22, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[2.76, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial map={roofTex} color="#9ec2c6" roughness={0.53} metalness={0.19} />
        </mesh>
        {Array.from({ length: 6 }, (_, index) => (
          <group key={index} rotation-y={index * Math.PI / 6}>
            <mesh>
              <torusGeometry args={[2.775, 0.043, 6, 22, Math.PI]} />
              <meshStandardMaterial color="#ad8354" metalness={0.32} roughness={0.55} />
            </mesh>
          </group>
        ))}
        <mesh position={[0, 1.48, 0.75]} rotation={[0.45, 0, 0]}>
          <boxGeometry args={[0.86, 2.2, 0.24]} />
          <meshStandardMaterial color="#1e1b4b" roughness={0.5} />
        </mesh>
        <group position={[0, 1.95, 2.11]} rotation={[0.82, 0, 0]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.24, 0.36, 2.75, 10]} />
            <meshStandardMaterial color="#cf9a57" roughness={0.39} metalness={0.43} />
          </mesh>
          <mesh position={[0, 1.42, 0]}>
            <cylinderGeometry args={[0.28, 0.28, 0.14, 12]} />
            <meshStandardMaterial color="#e9d5ff" emissive="#a78bfa" emissiveIntensity={glow} />
          </mesh>
        </group>
      </group>

      {/* Celestial armillary sculpture & weather pennant */}
      <group ref={armillaryRef} position={[-2.45, 3.55, 0.9]}>
        <mesh>
          <torusGeometry args={[0.62, 0.045, 8, 20]} />
          <meshStandardMaterial color="#fbbf24" emissive="#d97706" emissiveIntensity={0.5} metalness={0.78} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0.4, 0]}>
          <torusGeometry args={[0.46, 0.04, 8, 20]} />
          <meshStandardMaterial color="#c4b5fd" emissive="#8b5cf6" emissiveIntensity={0.65} />
        </mesh>
        <mesh>
          <octahedronGeometry args={[0.18, 0]} />
          <meshStandardMaterial color="#e9d5ff" emissive="#a78bfa" emissiveIntensity={glow} />
        </mesh>
      </group>

      <WavingBanner
        position={[2.75, 0.4, 2.15]}
        color="#8b5cf6"
        reducedMotion={reducedMotion}
        phaseOffset={1.1}
      />
    </group>
  );
}
