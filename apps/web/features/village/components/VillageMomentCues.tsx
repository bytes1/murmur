"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import { WORLD_CONFIG } from "../config/world-config";
import { walkHeight } from "../config/landscape";
import { useVisibleVillageMoments } from "../hooks/use-visible-village-moments";
import { useVillageStore, villageFrameState } from "../stores/use-village-store";
import { WorldLabelSprite } from "./WorldLabelSprite";

const LIVE_COLOR = "#6ee7b7";
const REPLAY_COLOR = "#c4b5fd";

function CitizenCue({ citizenId, color, children }: { citizenId: string; color: string; children?: React.ReactNode }) {
  const root = useRef<Group>(null);
  useFrame(() => {
    const pose = villageFrameState.citizens.get(citizenId);
    if (pose && root.current) {
      root.current.position.set(pose.x, walkHeight(pose.x, pose.z), pose.z);
      root.current.visible = true;
    }
  });
  return <group ref={root} visible={false}>
    <mesh position={[0, 0.065, 0]} rotation-x={-Math.PI / 2} raycast={() => null}>
      <ringGeometry args={[0.58, 0.68, 24]} />
      <meshBasicMaterial color={color} transparent opacity={0.86} depthWrite={false} />
    </mesh>
    {children}
  </group>;
}

export function VillageMomentCues() {
  const { moments, replaying } = useVisibleVillageMoments();
  const inspect = useVillageStore((state) => state.inspectMoment);
  const streetView = useVillageStore((state) => state.playerPose.cameraDistance <
    (WORLD_CONFIG.camera.overviewDistance + WORLD_CONFIG.camera.streetDistance) / 2);
  const color = replaying ? REPLAY_COLOR : LIVE_COLOR;
  const visibleActors = new Set(moments.map(({ activity }) => activity.agentId));

  return <>{moments.map((moment) => {
    const actor = moment.activity.agentId;
    if (!actor) return null;
    const handoff = moment.handoff && `${moment.handoff.fromName} → ${moment.speaker}`;
    const text = handoff ? streetView ? `${handoff} · ${moment.label}` : handoff : moment.label;
    return <group key={moment.activity.id}>
      <CitizenCue citizenId={actor} color={color}>
        <WorldLabelSprite
          text={text} badge={replaying ? "Replay" : undefined}
          accentHex={color} highlighted speech position={[0, 3.05, 0]}
          scaleWidth={handoff && streetView ? 7.4 : 6.1} scaleHeight={1.25}
          onClick={(event) => { event.stopPropagation(); inspect(moment); }}
        />
      </CitizenCue>
      {moment.handoff && !visibleActors.has(moment.handoff.from) && <CitizenCue citizenId={moment.handoff.from} color={color} />}
    </group>;
  })}</>;
}
