"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { getLanternGlowTexture, getWallTexture } from "../../lib/procedural-textures";

interface BuildingVisualProps {
  highlighted: boolean;
  reducedMotion: boolean;
}

/**
 * Central Plaza Fountain & Murmur Beacon:
 * Layered dressed-stone octagonal basin ringed with mossy planters & flowers,
 * four animated cascading water jet arcs with falling droplet streams,
 * concentric shimmering water ripples, brass lanterns, and hovering emerald crystal.
 */
export function CentralPlazaFountain({
  highlighted,
  reducedMotion,
}: BuildingVisualProps) {
  const crystalRef = useRef<THREE.Group>(null);
  const rippleInnerRef = useRef<THREE.Mesh>(null);
  const rippleOuterRef = useRef<THREE.Mesh>(null);
  const dropRefs = useRef<Array<THREE.Mesh | null>>([]);

  const stoneTex = useMemo(() => getWallTexture("warm-stone", 3, 1), []);
  const glowTex = useMemo(() => getLanternGlowTexture("gold"), []);

  const jetAngles = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];

  useFrame((state, delta) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
    if (crystalRef.current) {
      crystalRef.current.rotation.y += delta * 0.52;
      crystalRef.current.position.y = 3.0 + Math.sin(t * 1.8) * 0.12;
    }
    if (rippleInnerRef.current) {
      const s = 0.72 + ((t * 0.42) % 0.82);
      rippleInnerRef.current.scale.set(s, s, 1);
    }
    if (rippleOuterRef.current) {
      const s = 0.72 + (((t * 0.42) + 0.41) % 0.82);
      rippleOuterRef.current.scale.set(s, s, 1);
    }

    // Animate 12 cascading water droplets arching from upper tier into lower basin
    dropRefs.current.forEach((drop, idx) => {
      if (!drop) return;
      const jetIdx = idx % 4;
      const offset = Math.floor(idx / 4) / 3;
      const p = (t * 1.15 + offset) % 1;
      const ang = jetAngles[jetIdx]!;
      const radius = 0.52 + p * 0.85;
      const y = 1.82 + Math.sin(p * Math.PI) * 0.44 - p * p * 0.98;
      drop.position.set(Math.cos(ang) * radius, y, Math.sin(ang) * radius);
      const scale = 0.75 + (1 - Math.abs(p - 0.5) * 1.4) * 0.45;
      drop.scale.setScalar(Math.max(0.45, scale));
    });
  });

  return (
    <group>
      {/* Broad stepped dressed-stone fountain plinth */}
      <mesh receiveShadow castShadow position={[0, 0.16, 0]}>
        <cylinderGeometry args={[2.65, 2.95, 0.32, 8]} />
        <meshStandardMaterial
          map={stoneTex}
          color="#b5afa4"
          roughness={0.82}
          metalness={0.06}
        />
      </mesh>
      <mesh receiveShadow castShadow position={[0, 0.46, 0]}>
        <cylinderGeometry args={[2.18, 2.42, 0.3, 8]} />
        <meshStandardMaterial
          map={stoneTex}
          color="#cbc4b8"
          roughness={0.74}
        />
      </mesh>

      {/* Fountain sculpted outer rim */}
      <mesh receiveShadow castShadow position={[0, 0.72, 0]}>
        <cylinderGeometry args={[1.98, 2.08, 0.28, 12]} />
        <meshStandardMaterial color="#dfd9ce" roughness={0.58} metalness={0.08} />
      </mesh>

      {/* Shimmering turquoise fountain pool */}
      <mesh position={[0, 0.78, 0]}>
        <cylinderGeometry args={[1.76, 1.76, 0.14, 20]} />
        <meshStandardMaterial
          color="#0ea5e9"
          emissive="#0284c7"
          emissiveIntensity={highlighted ? 0.65 : 0.42}
          roughness={0.14}
          metalness={0.22}
        />
      </mesh>

      {/* Animated water ripple rings */}
      <mesh ref={rippleInnerRef} position={[0, 0.87, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.55, 0.67, 24]} />
        <meshStandardMaterial
          color="#bae6fd"
          emissive="#38bdf8"
          emissiveIntensity={0.8}
          transparent
          opacity={0.72}
        />
      </mesh>
      <mesh ref={rippleOuterRef} position={[0, 0.87, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.92, 1.02, 24]} />
        <meshStandardMaterial
          color="#99f6e4"
          emissive="#2dd4bf"
          emissiveIntensity={0.68}
          transparent
          opacity={0.58}
        />
      </mesh>

      {/* Animated cascading water arcs & falling droplets */}
      {Array.from({ length: 12 }).map((_, idx) => (
        <mesh
          key={`drop-${idx}`}
          ref={(el: THREE.Mesh | null) => {
            dropRefs.current[idx] = el;
          }}
        >
          <sphereGeometry args={[0.1, 8, 8]} />
          <meshStandardMaterial
            color="#e0f2fe"
            emissive="#7dd3fc"
            emissiveIntensity={0.85}
            transparent
            opacity={0.88}
            roughness={0.1}
          />
        </mesh>
      ))}

      {/* Central tiered carved stone fountain pedestal & bowl */}
      <mesh castShadow receiveShadow position={[0, 1.2, 0]}>
        <cylinderGeometry args={[0.42, 0.72, 0.9, 10]} />
        <meshStandardMaterial color="#d4cec2" roughness={0.56} />
      </mesh>
      <mesh castShadow position={[0, 1.7, 0]}>
        <cylinderGeometry args={[0.98, 0.48, 0.24, 12]} />
        <meshStandardMaterial color="#e7e2d8" roughness={0.48} />
      </mesh>
      <mesh position={[0, 1.84, 0]}>
        <cylinderGeometry args={[0.8, 0.8, 0.08, 16]} />
        <meshStandardMaterial
          color="#38bdf8"
          emissive="#0ea5e9"
          emissiveIntensity={0.7}
          roughness={0.14}
        />
      </mesh>

      {/* Four mossy flower shrubs tucked around the fountain steps (like reference #1 & #2) */}
      {[Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4].map(
        (angle, idx) => (
          <group
            key={`planter-${idx}`}
            position={[Math.cos(angle) * 2.48, 0.28, Math.sin(angle) * 2.48]}
          >
            <mesh castShadow>
              <dodecahedronGeometry args={[0.38, 0]} />
              <meshStandardMaterial color="#2f6f3e" roughness={0.85} />
            </mesh>
            <mesh position={[0.1, 0.28, 0.06]}>
              <octahedronGeometry args={[0.14, 0]} />
              <meshStandardMaterial
                color={idx % 2 === 0 ? "#fde047" : "#fb7185"}
                emissive={idx % 2 === 0 ? "#f59e0b" : "#f43f5e"}
                emissiveIntensity={0.25}
              />
            </mesh>
          </group>
        ),
      )}

      {/* Four warm lantern bollards framing the fountain corners */}
      {jetAngles.map((angle, idx) => (
        <group
          key={idx}
          position={[Math.cos(angle) * 2.25, 0.35, Math.sin(angle) * 2.25]}
          rotation={[0, -angle, 0]}
        >
          <mesh castShadow position={[0, 0.56, 0]}>
            <boxGeometry args={[0.3, 1.12, 0.3]} />
            <meshStandardMaterial color="#948e84" roughness={0.68} />
          </mesh>
          <mesh position={[0, 1.24, 0]}>
            <octahedronGeometry args={[0.16, 0]} />
            <meshStandardMaterial
              color="#fffbeb"
              emissive="#fbbf24"
              emissiveIntensity={1.35}
            />
          </mesh>
          {glowTex ? (
            <sprite position={[0, 1.24, 0]} scale={[1.35, 1.35, 1]}>
              <spriteMaterial
                map={glowTex}
                transparent
                opacity={0.55}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
              />
            </sprite>
          ) : null}
        </group>
      ))}

      {/* Hovering Murmur Crystal Beacon */}
      <group ref={crystalRef} position={[0, 3.0, 0]}>
        <mesh castShadow>
          <octahedronGeometry args={[0.56, 0]} />
          <meshStandardMaterial
            color="#34d399"
            emissive="#10b981"
            emissiveIntensity={highlighted ? 1.1 : 0.72}
            roughness={0.18}
            metalness={0.35}
          />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.84, 0.042, 8, 24]} />
          <meshStandardMaterial
            color="#fbbf24"
            emissive="#f59e0b"
            emissiveIntensity={0.55}
            metalness={0.75}
            roughness={0.25}
          />
        </mesh>
      </group>
    </group>
  );
}
