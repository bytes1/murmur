"use client";

import { useMemo } from "react";
import { SPORTS_ARENA_CONCOURSE_RADIUS } from "../../config/hub-registry";
import { StonePortal } from "./Masonry";
import { getWallTexture } from "../../lib/procedural-textures";
import { EntranceLantern, StripedAwning, WavingBanner } from "./ArchitecturalProps";

interface BuildingVisualProps {
  highlighted: boolean;
  reducedMotion: boolean;
}

/**
 * Sports Arena:
 * Textured stone amphitheater bowl with 12 structural ribs, lush marked emerald
 * pitch, sapphire rim illumination, striped stadium ticket awning, warm entrance
 * lanterns, floodlight pylons, and 4 smoothly waving arena banners.
 */
export function SportsArenaBuilding({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const stoneTex = useMemo(() => getWallTexture("warm-stone", 4, 2), []);

  const ribCount = 12;
  const floodlightAngles = [
    Math.PI / 4,
    (3 * Math.PI) / 4,
    (5 * Math.PI) / 4,
    (7 * Math.PI) / 4,
  ];
  const glow = highlighted ? 1.15 : 0.78;

  return (
    <group>
      {/* Broad circular dressed-stone concourse */}
      <mesh receiveShadow castShadow position={[0, 0.18, 0]}>
        <cylinderGeometry args={[4.48, SPORTS_ARENA_CONCOURSE_RADIUS, 0.36, 16]} />
        <meshStandardMaterial map={stoneTex} color="#cabc9f" roughness={0.85} />
      </mesh>

      {/* Outer sloped amphitheater bowl wall */}
      <mesh castShadow receiveShadow position={[0, 1.35, 0]}>
        <cylinderGeometry args={[3.95, 3.45, 2.05, 16, 1, true]} />
        <meshStandardMaterial map={stoneTex} color="#bdab90" roughness={0.82} side={2} />
      </mesh>

      {/* Inner tiered seating steps */}
      {[0, 1, 2, 3].map((tier) => (
        <mesh key={tier} receiveShadow position={[0, 0.75 + tier * 0.36, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[2.75 + tier * 0.25, 3.04 + tier * 0.25, 32]} />
          <meshStandardMaterial map={stoneTex} color={tier % 2 ? "#b9a88c" : "#9c8e78"} roughness={0.84} side={2} />
        </mesh>
      ))}
      {Array.from({ length: 12 }, (_, index) => {
        const angle = (index + 0.48) * Math.PI / 6;
        return <StonePortal key={index} position={[Math.sin(angle) * 3.67, 0.44, Math.cos(angle) * 3.67]}
          width={1.09} height={1.6} color="#d9c6a4" inset="#584d42" rotation={angle} />;
      })}

      {/* Upper limestone bowl collar */}
      <mesh position={[0, 2.38, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.88, 0.28, 8, 24]} />
        <meshStandardMaterial color="#d2bea0" roughness={0.8} />
      </mesh>

      {/* Illuminated sapphire stadium crown strip */}
      <mesh position={[0, 2.66, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.92, 0.085, 8, 24]} />
        <meshStandardMaterial
          color="#446985"
          emissive="#20374a"
          emissiveIntensity={glow * 0.26}
          roughness={0.2}
        />
      </mesh>

      {/* Lush illuminated sports pitch with crisp chalk markings */}
      <mesh receiveShadow position={[0, 0.45, 0]}>
        <cylinderGeometry args={[2.95, 2.95, 0.14, 16]} />
        <meshStandardMaterial color="#2f8545" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.54, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.72, 0.82, 20]} />
        <meshStandardMaterial color="#f8fafc" emissive="#e2e8f0" emissiveIntensity={0.35} />
      </mesh>
      <mesh position={[0, 0.54, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[5.4, 0.1]} />
        <meshStandardMaterial color="#f8fafc" emissive="#e2e8f0" emissiveIntensity={0.3} />
      </mesh>

      {/* Radial angled structural buttresses */}
      {Array.from({ length: ribCount }).map((_, idx) => {
        const angle = (idx / ribCount) * Math.PI * 2;
        return (
          <group
            key={idx}
            position={[Math.cos(angle) * 3.82, 1.4, Math.sin(angle) * 3.82]}
            rotation={[0, -angle, 0]}
          >
            <mesh castShadow rotation={[0, 0, -0.18]}>
              <boxGeometry args={[0.26, 2.3, 0.34]} />
              <meshStandardMaterial color="#dfd9ce" roughness={0.5} />
            </mesh>
          </group>
        );
      })}

      {/* Grand entrance archway with striped canopy awning & warm lanterns */}
      <group position={[0, 1.25, 3.72]}>
        <mesh castShadow>
          <boxGeometry args={[2.45, 2.0, 0.78]} />
          <meshStandardMaterial map={stoneTex} color="#cbd5e1" roughness={0.55} />
        </mesh>
        <StonePortal position={[0, -0.98, 0.41]} width={1.72} height={1.83} color="#e1caa3" inset="#4c392d" />
        <StripedAwning position={[0, 0.72, 0.68]} width={2.3} depth={0.75} colorA="#0284c7" />
        <EntranceLantern position={[-1.08, 0.35, 0.48]} tint="gold" />
        <EntranceLantern position={[1.08, 0.35, 0.48]} tint="gold" />
      </group>

      {/* Four stadium floodlight masts & animated waving banners */}
      {floodlightAngles.map((angle, idx) => (
        <group
          key={idx}
          position={[Math.cos(angle) * 4.05, 0.36, Math.sin(angle) * 4.05]}
          rotation={[0, -angle, 0]}
        >
          <mesh castShadow position={[0, 2.35, 0]} rotation={[0, 0, 0.12]}>
            <cylinderGeometry args={[0.09, 0.14, 4.7, 6]} />
            <meshStandardMaterial color="#77543b" roughness={0.84} />
          </mesh>
          <mesh position={[-0.36, 4.68, 0]} rotation={[0, 0, -0.35]}>
            <boxGeometry args={[0.22, 0.56, 1.05]} />
            <meshStandardMaterial
              color="#fffbeb"
              emissive="#fde68a"
              emissiveIntensity={1.35}
              roughness={0.15}
            />
          </mesh>
          <WavingBanner
            position={[0.18, 2.3, 0]}
            color={idx % 2 === 0 ? "#0284c7" : "#f59e0b"}
            poleHeight={1.6}
            reducedMotion={reducedMotion}
            phaseOffset={idx * 1.3}
          />
        </group>
      ))}
    </group>
  );
}
