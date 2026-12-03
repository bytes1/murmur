"use client";

import { useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { walkHeight } from "../config/landscape";
import { MathUtils, Vector2, type Group } from "three";
import { villageFrameState } from "../stores/use-village-store";
import type { VillageCitizenConfig } from "../types/village";
import { WorldLabelSprite } from "./WorldLabelSprite";

interface AgentAvatarProps {
  citizen: VillageCitizenConfig;
  selected: boolean;
  reducedMotion: boolean;
  compact: boolean;
  isLiveEvent: boolean;
  onSelect: (citizenId: string) => void;
}

const SKIN_TONES = ["#f5d0b5", "#e8b896", "#d49c76", "#f2c6a5", "#c88d67"];
const COAT_PROFILE = [[0.26, 0], [0.30, 0.07], [0.245, 0.37], [0.292, 0.58], [0.241, 0.69], [0.13, 0.74]].map(([x, y]) => new Vector2(x, y));
const ROBE_PROFILE = [[0.37, 0], [0.365, 0.08], [0.28, 0.32], [0.245, 0.56], [0.30, 0.75], [0.13, 0.90]].map(([x, y]) => new Vector2(x, y));

function CitizenProfessionOutfit({ citizen }: { citizen: VillageCitizenConfig }) {
  switch (citizen.accessory) {
    case "architect-crest":
      // Atlas: Architect circlet crest + rolled blueprint scroll in right hand
      return (
        <>
          <mesh position={[0, 1.88, 0]} rotation={[0, Math.PI / 4, 0]}>
            <octahedronGeometry args={[0.14, 0]} />
            <meshStandardMaterial color={citizen.accentHex} emissive={citizen.primaryHex} emissiveIntensity={0.85} />
          </mesh>
          <mesh castShadow position={[0.38, 0.82, 0.16]} rotation={[0.4, 0, 0.2]}>
            <cylinderGeometry args={[0.055, 0.055, 0.44, 8]} />
            <meshStandardMaterial color="#e0f2fe" roughness={0.6} />
          </mesh>
        </>
      );
    case "treasury-crown":
      // Mint: Gilded merchant circlet + gold coin satchel
      return (
        <>
          <mesh position={[0, 1.78, 0]}>
            <cylinderGeometry args={[0.21, 0.18, 0.14, 8]} />
            <meshStandardMaterial color="#facc15" emissive="#eab308" emissiveIntensity={0.55} metalness={0.8} />
          </mesh>
          <mesh castShadow position={[0.36, 0.78, 0.12]}>
            <sphereGeometry args={[0.12, 8, 8]} />
            <meshStandardMaterial color="#eab308" metalness={0.65} roughness={0.35} />
          </mesh>
        </>
      );
    case "bull-horns":
      // Bull: Stylized trading helm w/ white horns + glowing momentum baton
      return (
        <>
          <group position={[0, 1.72, 0]}>
            <mesh castShadow position={[0, -0.02, 0]}>
              <sphereGeometry args={[0.23, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
              <meshStandardMaterial color="#15803d" roughness={0.45} />
            </mesh>
            <mesh position={[-0.22, 0.08, 0.04]} rotation={[0, 0, 0.65]}>
              <coneGeometry args={[0.06, 0.26, 6]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.38} />
            </mesh>
            <mesh position={[0.22, 0.08, 0.04]} rotation={[0, 0, -0.65]}>
              <coneGeometry args={[0.06, 0.26, 6]} />
              <meshStandardMaterial color="#f8fafc" roughness={0.38} />
            </mesh>
          </group>
          <mesh position={[0.36, 0.96, 0.14]} rotation={[0.35, 0, 0]}>
            <cylinderGeometry args={[0.03, 0.03, 0.56, 6]} />
            <meshStandardMaterial color="#4ade80" emissive="#22c55e" emissiveIntensity={0.8} />
          </mesh>
        </>
      );
    case "bear-ears":
      // Bear: Fur-trimmed hood with bear ears + warm contrarian lantern
      return (
        <>
          <group position={[0, 1.74, 0]}>
            <mesh castShadow position={[0, -0.02, 0]}>
              <sphereGeometry args={[0.23, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
              <meshStandardMaterial color="#9a3412" roughness={0.68} />
            </mesh>
            <mesh position={[-0.17, 0.06, 0]}>
              <sphereGeometry args={[0.085, 8, 8]} />
              <meshStandardMaterial color="#c2410c" roughness={0.65} />
            </mesh>
            <mesh position={[0.17, 0.06, 0]}>
              <sphereGeometry args={[0.085, 8, 8]} />
              <meshStandardMaterial color="#c2410c" roughness={0.65} />
            </mesh>
          </group>
          <mesh position={[0.36, 0.78, 0.16]}>
            <octahedronGeometry args={[0.095, 0]} />
            <meshStandardMaterial color="#fde68a" emissive="#f97316" emissiveIntensity={1.1} />
          </mesh>
        </>
      );
    case "oracle-halo":
      // Oracles Alpha/Beta/Gamma: Floating council halo + tall golden tribunal staff
      return (
        <>
          <mesh position={[0, 1.92, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.26, 0.038, 8, 18]} />
            <meshStandardMaterial color={citizen.accentHex} emissive={citizen.primaryHex} emissiveIntensity={0.95} />
          </mesh>
          <group position={[0.38, 0.96, 0.1]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.028, 0.032, 1.48, 6]} />
              <meshStandardMaterial color="#d97706" metalness={0.75} roughness={0.3} />
            </mesh>
            <mesh position={[0, 0.78, 0]}>
              <octahedronGeometry args={[0.1, 0]} />
              <meshStandardMaterial color={citizen.accentHex} emissive={citizen.primaryHex} emissiveIntensity={1.0} />
            </mesh>
          </group>
        </>
      );
    case "scout-antenna":
      // Echo: Messenger cap w/ brass antenna + leather scout satchel
      return (
        <>
          <group position={[0, 1.72, 0]}>
            <mesh castShadow position={[0, -0.02, 0]}>
              <cylinderGeometry args={[0.2, 0.24, 0.12, 8]} />
              <meshStandardMaterial color="#c2410c" roughness={0.6} />
            </mesh>
            <mesh position={[0, 0.16, 0]}>
              <cylinderGeometry args={[0.02, 0.03, 0.3, 6]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.65} />
            </mesh>
            <mesh position={[0, 0.33, 0]}>
              <sphereGeometry args={[0.065, 8, 8]} />
              <meshStandardMaterial color="#ffedd5" emissive="#fb923c" emissiveIntensity={0.9} />
            </mesh>
          </group>
          <mesh castShadow position={[0, 0.96, -0.28]}>
            <boxGeometry args={[0.3, 0.32, 0.15]} />
            <meshStandardMaterial color="#92400e" roughness={0.78} />
          </mesh>
        </>
      );
    case "sage-visor":
      // Sage: Scholar's wizard-hood hat + glowing violet research tome
      return (
        <>
          <mesh castShadow position={[0, 1.82, -0.02]} rotation={[-0.15, 0, 0]}>
            <coneGeometry args={[0.26, 0.38, 8]} />
            <meshStandardMaterial color="#5b21b6" roughness={0.58} />
          </mesh>
          <mesh castShadow position={[0.35, 0.86, 0.16]} rotation={[0.4, -0.25, 0]}>
            <boxGeometry args={[0.24, 0.3, 0.08]} />
            <meshStandardMaterial color="#ddd6fe" emissive="#8b5cf6" emissiveIntensity={0.55} />
          </mesh>
        </>
      );
    case "sentinel-shield":
      // Sentinel: Civic guard helmet crest + octagonal policy shield
      return (
        <>
          <mesh castShadow position={[0, 1.74, 0]}>
            <sphereGeometry args={[0.23, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshStandardMaterial color="#b45309" metalness={0.55} roughness={0.38} />
          </mesh>
          <mesh castShadow position={[0.38, 0.92, 0.14]} rotation={[0, -0.35, 0]}>
            <cylinderGeometry args={[0.24, 0.16, 0.08, 6]} />
            <meshStandardMaterial color="#f59e0b" emissive="#d97706" emissiveIntensity={0.45} metalness={0.68} />
          </mesh>
        </>
      );
    case "keeper-ring":
      // Keeper: Diplomatic cyan-trimmed cap + hovering verification ring
      return (
        <>
          <mesh castShadow position={[0, 1.74, 0]}>
            <cylinderGeometry args={[0.2, 0.24, 0.12, 8]} />
            <meshStandardMaterial color="#0e7490" roughness={0.48} />
          </mesh>
          <mesh position={[0, 1.18, -0.32]}>
            <torusGeometry args={[0.22, 0.036, 8, 16]} />
            <meshStandardMaterial color="#67e8f9" emissive="#22d3ee" emissiveIntensity={0.9} />
          </mesh>
        </>
      );
    case "vigil-lens":
      // Vigil: Investigator beret + glowing spyglass lens
      return (
        <>
          <mesh castShadow position={[0, 1.75, 0]}>
            <cylinderGeometry args={[0.24, 0.21, 0.1, 10]} />
            <meshStandardMaterial color="#1d4ed8" roughness={0.55} />
          </mesh>
          <mesh position={[0.09, 1.56, 0.22]}>
            <torusGeometry args={[0.065, 0.02, 8, 12]} />
            <meshStandardMaterial color="#7dd3fc" emissive="#38bdf8" emissiveIntensity={0.95} />
          </mesh>
        </>
      );
  }
}

export function AgentAvatar({
  citizen,
  selected,
  reducedMotion,
  compact,
  isLiveEvent,
  onSelect,
}: AgentAvatarProps) {
  const [hovered, setHovered] = useState(false);
  const rootRef = useRef<Group>(null);
  const bodyRef = useRef<Group>(null);
  const headRef = useRef<Group>(null);
  const leftLegRef = useRef<Group>(null);
  const rightLegRef = useRef<Group>(null);
  const leftArmRef = useRef<Group>(null);
  const rightArmRef = useRef<Group>(null);
  const phaseRef = useRef(citizen.name.length * 0.9);
  const strideRef = useRef(0);

  const skinColor = SKIN_TONES[citizen.name.charCodeAt(0) % SKIN_TONES.length]!;

  useFrame((state, delta) => {
    const t = villageFrameState.citizens.get(citizen.id);
    if (!rootRef.current || !t) return;

    rootRef.current.position.set(t.x, walkHeight(t.x, t.z) + 0.05, t.z);
    rootRef.current.rotation.y = t.yaw;

    const dt = Math.min(delta, 0.085);
    const time = reducedMotion ? 0 : state.clock.elapsedTime;
    const stride = reducedMotion ? 0 : MathUtils.damp(strideRef.current, t.moving ? 1 : 0, 8, dt);
    strideRef.current = stride;
    phaseRef.current += dt * (6.4 + citizen.walkSpeed) * stride;
    const phase = phaseRef.current;
    const swing = Math.sin(phase) * 0.58 * stride;
    const idle = reducedMotion ? 0 : Math.sin(time * 1.85 + citizen.name.length) * (1 - stride);
    const gesture = (hovered || selected) && !reducedMotion ? 0.12 * Math.sin(time * 3.3) : 0;
    if (bodyRef.current) {
      bodyRef.current.position.y = Math.abs(Math.cos(phase)) * 0.068 * stride + idle * 0.021;
      bodyRef.current.rotation.z = swing * 0.076 + idle * 0.014;
    }
    if (headRef.current) {
      headRef.current.rotation.y = idle * 0.16;
      headRef.current.rotation.x = gesture * 0.52 + swing * 0.05;
    }
    if (leftLegRef.current) leftLegRef.current.rotation.x = swing;
    if (rightLegRef.current) rightLegRef.current.rotation.x = -swing;
    if (leftArmRef.current) leftArmRef.current.rotation.x = -swing * 0.72 + gesture;
    if (rightArmRef.current) rightArmRef.current.rotation.x = swing * 0.48 - idle * 0.04;
  });

  const isExecution = citizen.kind === "execution_agent";
  const showLabel = selected || hovered;
  const robe = citizen.accessory === "oracle-halo" || citizen.accessory === "sage-visor";
  const hair = ["#4a3228", "#724735", "#3d3132", "#a26b42", "#564237"][citizen.name.length % 5]!;

  return (
    <group
      ref={rootRef}
      scale={[citizen.heightScale, citizen.heightScale, citizen.heightScale]}
      onPointerOver={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        setHovered(true);
        if (typeof document !== "undefined") {
          document.body.style.cursor = "pointer";
        }
      }}
      onPointerOut={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        setHovered(false);
        if (typeof document !== "undefined") {
          document.body.style.cursor = "auto";
        }
      }}
      onClick={(event: ThreeEvent<MouseEvent>) => {
        event.stopPropagation();
        onSelect(citizen.id);
      }}
    >
      {/* Subtle ground ring indicating Execution Agent vs Supporting Service */}
      {(selected || hovered || isLiveEvent) && <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.36, selected || hovered ? 0.5 : 0.45, 20]} />
        <meshStandardMaterial
          color={citizen.primaryHex}
          emissive={citizen.primaryHex}
          emissiveIntensity={selected || isLiveEvent ? 1.05 : isExecution ? 0.48 : 0.22}
          transparent
          opacity={selected || hovered ? 0.92 : 0.58}
        />
      </mesh>}

      <group ref={bodyRef}>
        {/* Articulated left & right legs + boots */}
        <group ref={leftLegRef} position={[-0.12, 0.56, 0]}>
          <mesh castShadow position={[0, -0.22, 0]}>
            <cylinderGeometry args={[0.075, 0.068, 0.42, 8]} />
            <meshStandardMaterial color="#1e293b" roughness={0.78} />
          </mesh>
          <mesh castShadow position={[0, -0.45, 0.03]}>
            <boxGeometry args={[0.14, 0.12, 0.2]} />
            <meshStandardMaterial color="#451a03" roughness={0.82} />
          </mesh>
        </group>
        <group ref={rightLegRef} position={[0.12, 0.56, 0]}>
          <mesh castShadow position={[0, -0.22, 0]}>
            <cylinderGeometry args={[0.075, 0.068, 0.42, 8]} />
            <meshStandardMaterial color="#1e293b" roughness={0.78} />
          </mesh>
          <mesh castShadow position={[0, -0.45, 0.03]}>
            <boxGeometry args={[0.14, 0.12, 0.2]} />
            <meshStandardMaterial color="#451a03" roughness={0.82} />
          </mesh>
        </group>

        {/* Belted profession robe / coat */}
        <mesh castShadow position={[0, robe ? 0.37 : 0.51, 0]} scale-z={0.79}>
          <latheGeometry args={[robe ? ROBE_PROFILE : COAT_PROFILE, 14]} />
          <meshStandardMaterial color={citizen.cloakHex} roughness={0.62} />
        </mesh>
        <mesh position={[0, 0.79, 0.211]} castShadow>
          <boxGeometry args={[0.137, 0.11, 0.065]} />
          <meshStandardMaterial color={citizen.accentHex} metalness={0.18} roughness={0.72} />
        </mesh>
        <mesh position={[0, 1.03, 0.204]} rotation-z={-0.19}>
          <boxGeometry args={[0.064, 0.36, 0.041]} />
          <meshStandardMaterial color={citizen.primaryHex} roughness={0.92} />
        </mesh>
        <mesh position={[0, 0.76, 0]}>
          <cylinderGeometry args={[0.25, 0.26, 0.09, 10]} />
          <meshStandardMaterial color={citizen.primaryHex} roughness={0.48} />
        </mesh>

        {/* Shoulder collar / profession trim */}
        <mesh castShadow position={[0, 1.18, 0]}>
          <cylinderGeometry args={[0.27, 0.32, 0.2, 10]} />
          <meshStandardMaterial
            color={citizen.primaryHex}
            emissive={citizen.primaryHex}
            emissiveIntensity={selected ? 0.42 : 0.14}
            roughness={0.46}
          />
        </mesh>

        {/* Articulated swinging left & right arms */}
        <group ref={leftArmRef} position={[-0.3, 1.15, 0]}>
          <mesh castShadow position={[0, -0.2, 0]}>
            <cylinderGeometry args={[0.065, 0.058, 0.4, 8]} />
            <meshStandardMaterial color={citizen.cloakHex} roughness={0.65} />
          </mesh>
          <mesh position={[0, -0.42, 0]}>
            <sphereGeometry args={[0.065, 8, 8]} />
            <meshStandardMaterial color={skinColor} roughness={0.58} />
          </mesh>
        </group>
        <group ref={rightArmRef} position={[0.3, 1.15, 0]}>
          <mesh castShadow position={[0, -0.2, 0]}>
            <cylinderGeometry args={[0.065, 0.058, 0.4, 8]} />
            <meshStandardMaterial color={citizen.cloakHex} roughness={0.65} />
          </mesh>
          <mesh position={[0, -0.42, 0]}>
            <sphereGeometry args={[0.065, 8, 8]} />
            <meshStandardMaterial color={skinColor} roughness={0.58} />
          </mesh>
        </group>

        <group position={[0, 1.535, 0]} ref={headRef}>
          <mesh castShadow scale={[1.07, 0.94, 0.95]}>
            <sphereGeometry args={[0.234, 16, 12]} />
            <meshStandardMaterial color={skinColor} roughness={0.75} />
          </mesh>
          <mesh castShadow position={[0, 0.052, -0.047]} scale={[1.08, 0.83, 1.06]} rotation-x={-0.38}>
            <sphereGeometry args={[0.23, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.61]} />
            <meshStandardMaterial color={robe ? citizen.cloakHex : hair} roughness={0.85} />
          </mesh>
          {[-1, 1].map((side) => (
            <group key={side}>
              <mesh position={[side * 0.228, -0.022, 0.009]} scale={[0.58, 1, 0.73]}>
                <sphereGeometry args={[0.067, 8, 7]} />
                <meshStandardMaterial color={skinColor} roughness={0.76} />
              </mesh>
              <mesh position={[side * 0.079, 0.023, 0.201]} scale={[1, 1.2, 0.49]}>
                <sphereGeometry args={[0.027, 8, 6]} />
                <meshStandardMaterial color="#302622" roughness={0.72} />
              </mesh>
              <mesh position={[side * 0.078, 0.067, 0.205]} rotation-z={side * -0.15}>
                <capsuleGeometry args={[0.011, 0.031, 3, 5]} />
                <meshStandardMaterial color={hair} />
              </mesh>
            </group>
          ))}
          <mesh position={[0, -0.024, 0.22]} scale={[0.84, 0.88, 0.78]}>
            <sphereGeometry args={[0.044, 9, 7]} />
            <meshStandardMaterial color={skinColor} roughness={0.75} />
          </mesh>
          <mesh position={[0, -0.084, 0.206]} scale={[1, 0.26, 0.24]}>
            <sphereGeometry args={[0.046, 8, 6]} />
            <meshStandardMaterial color="#a56655" />
          </mesh>
        </group>

        <CitizenProfessionOutfit citizen={citizen} />
      </group>

      {/* Compact unobtrusive citizen nameplate */}
      {showLabel ? (
        <WorldLabelSprite
          text={citizen.name}
          badge={!compact && isLiveEvent ? "Live" : undefined}
          accentHex={citizen.primaryHex}
          highlighted={selected || hovered}
          position={[0, 2.38, 0]}
          scaleWidth={selected || hovered ? 2.45 : 2.05}
          scaleHeight={selected || hovered ? 0.52 : 0.44}
        />
      ) : null}
    </group>
  );
}
