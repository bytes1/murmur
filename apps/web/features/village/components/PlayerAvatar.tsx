"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group, Mesh } from "three";
import { walkHeight } from "../config/landscape";
import { villageFrameState } from "../stores/use-village-store";

interface PlayerAvatarProps {
  reducedMotion: boolean;
}

/**
 * Stylized humanoid village explorer with articulated legs & boots, belted
 * emerald traveler's coat, swaying cape tail, swinging arms with gloves,
 * leather compass satchel, warm face, and ranger hood.
 */
export function PlayerAvatar({ reducedMotion }: PlayerAvatarProps) {
  const rootRef = useRef<Group>(null);
  const torsoRef = useRef<Group>(null);
  const headRef = useRef<Group>(null);
  const leftLegRef = useRef<Group>(null);
  const rightLegRef = useRef<Group>(null);
  const leftArmRef = useRef<Group>(null);
  const rightArmRef = useRef<Group>(null);
  const capeRef = useRef<Mesh>(null);
  const walkPhase = useRef(0);

  useFrame((state, delta) => {
    if (!rootRef.current) return;

    rootRef.current.position.set(
      villageFrameState.playerX,
      walkHeight(villageFrameState.playerX, villageFrameState.playerZ) + 0.055,
      villageFrameState.playerZ,
    );
    rootRef.current.rotation.y = villageFrameState.playerYaw;

    if (reducedMotion) {
      if (torsoRef.current) torsoRef.current.position.y = 0;
      return;
    }

    const t = state.clock.elapsedTime;
    if (villageFrameState.isMoving) {
      walkPhase.current += delta * 11.5;
      const swing = Math.sin(walkPhase.current) * 0.62;
      const bob = Math.abs(Math.cos(walkPhase.current)) * 0.085;
      if (torsoRef.current) {
        torsoRef.current.position.y = bob;
        torsoRef.current.rotation.z = Math.sin(walkPhase.current) * 0.045;
      }
      if (leftLegRef.current) leftLegRef.current.rotation.x = swing;
      if (rightLegRef.current) rightLegRef.current.rotation.x = -swing;
      if (leftArmRef.current) leftArmRef.current.rotation.x = -swing * 0.78;
      if (rightArmRef.current) rightArmRef.current.rotation.x = swing * 0.78;
      if (capeRef.current) capeRef.current.rotation.x = 0.28 + Math.abs(swing) * 0.22;
      if (headRef.current) headRef.current.rotation.y *= 0.85;
    } else {
      const idle = Math.sin(t * 2.2) * 0.025;
      if (torsoRef.current) {
        torsoRef.current.position.y = idle;
        torsoRef.current.rotation.z *= 0.84;
      }
      if (leftLegRef.current) leftLegRef.current.rotation.x *= 0.82;
      if (rightLegRef.current) rightLegRef.current.rotation.x *= 0.82;
      if (leftArmRef.current) leftArmRef.current.rotation.x *= 0.82;
      if (rightArmRef.current) rightArmRef.current.rotation.x *= 0.82;
      if (capeRef.current) capeRef.current.rotation.x = 0.1 + Math.sin(t * 1.9) * 0.04;
      if (headRef.current) headRef.current.rotation.y = Math.sin(t * 0.75) * 0.14;
    }
  });

  return (
    <group
      ref={rootRef}
      position={[villageFrameState.playerX, 0.06, villageFrameState.playerZ]}
      rotation={[0, villageFrameState.playerYaw, 0]}
    >
      {/* Crisp subtle ground locator ring */}
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.48, 0.62, 24]} />
        <meshStandardMaterial
          color="#34d399"
          emissive="#10b981"
          emissiveIntensity={0.85}
          transparent
          opacity={0.78}
        />
      </mesh>

      <group ref={torsoRef}>
        {/* Articulated left leg + boot */}
        <group ref={leftLegRef} position={[-0.14, 0.62, 0]}>
          <mesh castShadow position={[0, -0.24, 0]}>
            <cylinderGeometry args={[0.09, 0.08, 0.48, 8]} />
            <meshStandardMaterial color="#273649" roughness={0.75} />
          </mesh>
          <mesh castShadow position={[0, -0.5, 0.04]}>
            <boxGeometry args={[0.16, 0.14, 0.24]} />
            <meshStandardMaterial color="#5c361c" roughness={0.82} />
          </mesh>
        </group>

        {/* Articulated right leg + boot */}
        <group ref={rightLegRef} position={[0.14, 0.62, 0]}>
          <mesh castShadow position={[0, -0.24, 0]}>
            <cylinderGeometry args={[0.09, 0.08, 0.48, 8]} />
            <meshStandardMaterial color="#273649" roughness={0.75} />
          </mesh>
          <mesh castShadow position={[0, -0.5, 0.04]}>
            <boxGeometry args={[0.16, 0.14, 0.24]} />
            <meshStandardMaterial color="#5c361c" roughness={0.82} />
          </mesh>
        </group>

        {/* Tailored explorer tunic + leather belt & gold buckle */}
        <mesh castShadow position={[0, 0.98, 0]}>
          <cylinderGeometry args={[0.23, 0.3, 0.72, 10]} />
          <meshStandardMaterial color="#0f766e" roughness={0.56} />
        </mesh>
        <mesh position={[0, 0.78, 0]}>
          <cylinderGeometry args={[0.275, 0.285, 0.1, 10]} />
          <meshStandardMaterial color="#6b3e1e" roughness={0.72} />
        </mesh>
        <mesh position={[0, 0.78, 0.27]}>
          <boxGeometry args={[0.12, 0.1, 0.05]} />
          <meshStandardMaterial color="#fbbf24" metalness={0.78} roughness={0.25} />
        </mesh>

        {/* Emerald shoulder mantle */}
        <mesh castShadow position={[0, 1.24, 0]}>
          <cylinderGeometry args={[0.29, 0.36, 0.22, 10]} />
          <meshStandardMaterial color="#10b981" roughness={0.48} />
        </mesh>

        {/* Flowing explorer cape */}
        <mesh ref={capeRef} castShadow position={[0, 0.96, -0.24]} rotation={[0.12, 0, 0]}>
          <boxGeometry args={[0.46, 0.68, 0.06]} />
          <meshStandardMaterial color="#065f46" roughness={0.65} />
        </mesh>

        {/* Articulated left arm + leather cuff & hand */}
        <group ref={leftArmRef} position={[-0.33, 1.22, 0]}>
          <mesh castShadow position={[0, -0.22, 0]}>
            <cylinderGeometry args={[0.075, 0.065, 0.44, 8]} />
            <meshStandardMaterial color="#115e59" roughness={0.62} />
          </mesh>
          <mesh position={[0, -0.46, 0]}>
            <sphereGeometry args={[0.075, 8, 8]} />
            <meshStandardMaterial color="#f5d0b5" roughness={0.6} />
          </mesh>
        </group>

        {/* Articulated right arm + glowing explorer lantern */}
        <group ref={rightArmRef} position={[0.33, 1.22, 0]}>
          <mesh castShadow position={[0, -0.22, 0]}>
            <cylinderGeometry args={[0.075, 0.065, 0.44, 8]} />
            <meshStandardMaterial color="#115e59" roughness={0.62} />
          </mesh>
          <mesh position={[0, -0.46, 0]}>
            <sphereGeometry args={[0.075, 8, 8]} />
            <meshStandardMaterial color="#f5d0b5" roughness={0.6} />
          </mesh>
        </group>

        {/* Leather adventure pack + glowing compass crystal */}
        <mesh castShadow position={[0, 1.02, -0.3]}>
          <boxGeometry args={[0.34, 0.42, 0.18]} />
          <meshStandardMaterial color="#854d0e" roughness={0.75} />
        </mesh>
        <mesh position={[0, 1.08, -0.41]}>
          <octahedronGeometry args={[0.09, 0]} />
          <meshStandardMaterial color="#6ee7b7" emissive="#10b981" emissiveIntensity={1.15} />
        </mesh>

        {/* Expressive humanoid head, face, scarf collar & traveler cap */}
        <group ref={headRef} position={[0, 1.54, 0]}>
          <mesh castShadow>
            <sphereGeometry args={[0.23, 12, 10]} />
            <meshStandardMaterial color="#f5d0b5" roughness={0.55} />
          </mesh>
          {/* Eyes */}
          <mesh position={[-0.075, 0.02, 0.2]}>
            <sphereGeometry args={[0.028, 6, 6]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
          <mesh position={[0.075, 0.02, 0.2]}>
            <sphereGeometry args={[0.028, 6, 6]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
          {/* Stylized explorer ranger hat / hood */}
          <mesh castShadow position={[0, 0.16, -0.02]}>
            <cylinderGeometry args={[0.24, 0.28, 0.1, 10]} />
            <meshStandardMaterial color="#047857" roughness={0.55} />
          </mesh>
          <mesh castShadow position={[0, 0.3, -0.05]} rotation={[-0.22, 0, 0]}>
            <coneGeometry args={[0.22, 0.28, 8]} />
            <meshStandardMaterial color="#059669" roughness={0.52} />
          </mesh>
        </group>
      </group>
    </group>
  );
}
