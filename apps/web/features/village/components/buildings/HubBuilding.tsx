"use client";

import { useRef, useState } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { Group } from "three";
import { villageFrameState } from "../../stores/use-village-store";
import type { VillageHubConfig } from "../../types/village";
import { WorldLabelSprite } from "../WorldLabelSprite";
import { AgentEmbassyBuilding } from "./AgentEmbassyBuilding";
import { CentralPlazaFountain } from "./CentralPlazaFountain";
import { CryptoDistrictBuilding } from "./CryptoDistrictBuilding";
import { NewsGuildBuilding } from "./NewsGuildBuilding";
import { ObservatoryBuilding } from "./ObservatoryBuilding";
import { OracleTempleBuilding } from "./OracleTempleBuilding";
import { SportsArenaBuilding } from "./SportsArenaBuilding";
import { TownHallBuilding } from "./TownHallBuilding";
import { TreasuryBuilding } from "./TreasuryBuilding";

interface HubBuildingProps {
  hub: VillageHubConfig;
  selected: boolean;
  nearby: boolean;
  reducedMotion: boolean;
  compact: boolean;
  activity?: string;
  replaying?: boolean;
  onSelect: (hubId: string) => void;
}

function renderArchitecture(
  hub: VillageHubConfig,
  highlighted: boolean,
  reducedMotion: boolean,
) {
  switch (hub.architecture) {
    case "central-plaza":
      return (
        <CentralPlazaFountain
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
    case "crypto-district":
      return (
        <CryptoDistrictBuilding
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
    case "sports-arena":
      return (
        <SportsArenaBuilding
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
    case "town-hall":
      return (
        <TownHallBuilding
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
    case "observatory":
      return (
        <ObservatoryBuilding
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
    case "oracle-temple":
      return (
        <OracleTempleBuilding
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
    case "agent-embassy":
      return (
        <AgentEmbassyBuilding
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
    case "news-guild":
      return (
        <NewsGuildBuilding
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
    case "treasury":
      return (
        <TreasuryBuilding
          highlighted={highlighted}
          reducedMotion={reducedMotion}
        />
      );
  }
}

export function HubBuilding({
  hub,
  selected,
  nearby,
  reducedMotion,
  compact,
  activity,
  replaying,
  onSelect,
}: HubBuildingProps) {
  const [hovered, setHovered] = useState(false);
  const highlighted = selected || hovered;
  const labelGroup = useRef<Group>(null);
  const labelHeight = hub.id === "central-plaza" ? 3.95 : 7.65;
  useFrame(({ camera }) => {
    if (!labelGroup.current) return;
    const distance = Math.hypot(camera.position.x - hub.position[0], camera.position.z - hub.position[2]);
    labelGroup.current.visible = highlighted || (!compact && villageFrameState.cameraDistance < 31 && (nearby || distance < 18));
  });

  return (
    <group
      position={[hub.position[0], hub.position[1], hub.position[2]]}
      rotation={[0, hub.rotationY, 0]}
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
        onSelect(hub.id);
      }}
    >
      {renderArchitecture(hub, highlighted, reducedMotion)}

      {/* Ground highlight / proximity ring */}
      {highlighted || activity ? (
        <mesh position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry
            args={[hub.collisionRadius + 0.45, hub.collisionRadius + 0.72, 32]}
          />
          <meshStandardMaterial
            color={activity ? replaying ? "#c4b5fd" : "#6ee7b7" : hub.accentHex}
            emissive={hub.accentHex}
            emissiveIntensity={selected ? 1.15 : 0.75}
            transparent
            opacity={0.85}
          />
        </mesh>
      ) : null}

      <group ref={labelGroup} visible={false}>
        <WorldLabelSprite
          text={activity ?? hub.name}
          accentHex={hub.accentHex}
          highlighted={highlighted}
          position={[0, labelHeight, 0]}
          scaleWidth={activity ? 5.5 : 3.55}
          scaleHeight={0.68}
        />
      </group>
    </group>
  );
}
