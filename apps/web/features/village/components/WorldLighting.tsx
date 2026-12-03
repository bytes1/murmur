"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { GraphicsProfile } from "../types/village";

interface WorldLightingProps {
  profile: GraphicsProfile;
  reducedMotion: boolean;
}

/**
 * Warm golden-hour twilight illumination inspired by cozy stylized isometric dioramas:
 * - Deep dusk-indigo zenith blending into a soft golden-peach horizon glow
 * - Warm sunlit key directional light casting crisp yet soft-tinted shadows
 * - Lush sky-to-moss hemisphere fill and subtle floating golden sun-motes & fireflies
 */
export function WorldLighting({ profile, reducedMotion }: WorldLightingProps) {
  const firefliesRef = useRef<THREE.Points>(null);
  const driftRef = useRef<THREE.Points>(null);

  const skyGeometry = useMemo(() => {
    const radius = 180;
    const geo = new THREE.SphereGeometry(radius, 28, 18);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const zenith = new THREE.Color("#679dbb");
    const upperSky = new THREE.Color("#92bac7");
    const horizonCool = new THREE.Color("#c4d1c1");
    const horizonWarm = new THREE.Color("#f2c990");
    const below = new THREE.Color("#9daeb0");
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const y = vy / radius;
      // Warm sun glow concentrated in the NW/W horizon matching the key light
      const sunDot = Math.max(0, (-vx * 0.65 + vz * 0.45) / radius);

      if (y < 0) {
        c.copy(horizonCool).lerp(below, Math.min(1, -y * 3.2));
      } else if (y < 0.28) {
        const t = y / 0.28;
        c.copy(horizonCool).lerp(horizonWarm, Math.pow(sunDot, 1.8) * (1 - t * 0.75) * 0.8);
        c.lerp(upperSky, t);
      } else {
        c.copy(upperSky).lerp(zenith, (y - 0.28) / 0.72);
      }
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return geo;
  }, []);

  const { fireflyGeo, pollenGeo } = useMemo(() => {
    const createParticles = (count: number, minY: number, maxY: number, seedOffset: number) => {
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const s1 = Math.sin((i + seedOffset) * 12.9898) * 43758.5453;
        const s2 = Math.sin((i + seedOffset) * 78.233) * 43758.5453;
        const s3 = Math.sin((i + seedOffset) * 45.164) * 43758.5453;
        const r1 = s1 - Math.floor(s1);
        const r2 = s2 - Math.floor(s2);
        const r3 = s3 - Math.floor(s3);
        const angle = r1 * Math.PI * 2;
        const radius = 3.5 + r2 * 31;
        positions[i * 3] = Math.cos(angle) * radius;
        positions[i * 3 + 1] = minY + r3 * (maxY - minY);
        positions[i * 3 + 2] = Math.sin(angle) * radius;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      return geo;
    };

    return {
      fireflyGeo: createParticles(120, 1.0, 6.2, 1),
      pollenGeo: createParticles(70, 2.5, 11.0, 211),
    };
  }, []);

  useEffect(() => () => {
    skyGeometry.dispose();
    fireflyGeo.dispose();
    pollenGeo.dispose();
  }, [fireflyGeo, pollenGeo, skyGeometry]);

  useFrame((state, delta) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;
    if (firefliesRef.current) {
      firefliesRef.current.rotation.y += delta * 0.022;
      firefliesRef.current.position.y = Math.sin(t * 0.85) * 0.25;
    }
    if (driftRef.current) {
      driftRef.current.rotation.y -= delta * 0.015;
      driftRef.current.position.y = Math.cos(t * 0.6) * 0.35;
    }
  });

  return (
    <>
      <color attach="background" args={["#bfd2d3"]} />
      <fog attach="fog" args={["#a7c1c3", 53, 139]} />

      {/* Warm golden-dusk gradient sky dome */}
      <mesh geometry={skyGeometry}>
        <meshBasicMaterial vertexColors side={THREE.BackSide} depthWrite={false} fog={false} toneMapped={false} />
      </mesh>

      {/* Rich golden-hour sky-to-meadow bounce lighting */}
      <hemisphereLight args={["#fff1dc", "#678985", 1.62]} />
      <ambientLight intensity={0.11} color="#eef5df" />

      {/* Primary warm golden-hour key light */}
      <directionalLight
        castShadow={profile.shadows}
        position={[-36, 41, 29]}
        intensity={2.55}
        color="#ffe1ae"
        shadow-mapSize-width={profile.shadowMapSize}
        shadow-mapSize-height={profile.shadowMapSize}
        shadow-camera-left={-42}
        shadow-camera-right={42}
        shadow-camera-top={42}
        shadow-camera-bottom={-42}
        shadow-camera-near={4}
        shadow-camera-far={110}
        shadow-bias={-0.0004}
        shadow-normalBias={0.045}
        shadow-radius={profile.preset === "high" ? 3 : 2}
      />

      {/* Soft cool twilight rim fill from opposite horizon for crisp depth */}
      <directionalLight
        position={[28, 20, -26]}
        intensity={0.46}
        color="#b9ddff"
      />

      {/* Warm golden lantern heart glow in Central Plaza */}
      <pointLight
        position={[0, 5.2, 0]}
        intensity={2.8}
        distance={22}
        color="#fde68a"
      />

      {/* Ambient golden fireflies & drifting atmospheric sun-motes */}
      {profile.showAtmosphericParticles ? (
        <>
          <points ref={firefliesRef} geometry={fireflyGeo}>
            <pointsMaterial
              color="#fde68a"
              size={0.11}
              transparent
              opacity={0.44}
              sizeAttenuation
              depthWrite={false}
            />
          </points>
          <points ref={driftRef} geometry={pollenGeo}>
            <pointsMaterial
              color="#a7f3d0"
              size={0.08}
              transparent
              opacity={0.38}
              sizeAttenuation
              depthWrite={false}
            />
          </points>
        </>
      ) : null}
    </>
  );
}
