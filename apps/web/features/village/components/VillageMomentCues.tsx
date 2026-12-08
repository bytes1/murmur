"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group, Mesh } from "three";
import { WORLD_CONFIG } from "../config/world-config";
import { walkHeight } from "../config/landscape";
import { useVisibleVillageMoments } from "../hooks/use-visible-village-moments";
import { useVillageStore, villageFrameState } from "../stores/use-village-store";
import { WorldLabelSprite } from "./WorldLabelSprite";

const LIVE_COLOR = "#6ee7b7";
const REPLAY_COLOR = "#c4b5fd";

function CitizenCue({ citizenId, color, working = false, children }: {
  citizenId: string; color: string; working?: boolean; children?: React.ReactNode;
}) {
  const root = useRef<Group>(null);
  const halo = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    const pose = villageFrameState.citizens.get(citizenId);
    if (pose && root.current) {
      root.current.position.set(pose.x, walkHeight(pose.x, pose.z), pose.z);
      root.current.visible = true;
    }
    halo.current?.scale.setScalar(working ? 1 + 0.12 * (1 + Math.sin(clock.elapsedTime * 5)) : 1);
  });
  return <group ref={root} visible={false}>
    <mesh ref={halo} position={[0, 0.065, 0]} rotation-x={-Math.PI / 2} raycast={() => null}>
      <ringGeometry args={[0.58, 0.68, 24]} />
      <meshBasicMaterial color={color} transparent opacity={0.86} depthWrite={false} />
    </mesh>
    {children}
  </group>;
}

export function VillageMomentCues() {
  const { moments, replaying, pulse } = useVisibleVillageMoments();
  const inspect = useVillageStore((state) => state.inspectMoment);
  const streetView = useVillageStore((state) => state.playerPose.cameraDistance <
    (WORLD_CONFIG.camera.overviewDistance + WORLD_CONFIG.camera.streetDistance) / 2);
  const color = replaying ? REPLAY_COLOR : LIVE_COLOR;
  const visibleActors = new Set(moments.map(({ activity }) => activity.agentId));

  return <>{moments.map((moment) => {
    const actor = moment.activity.agentId;
    if (!actor) return null;
    const handoff = moment.handoff && `${moment.handoff.fromName} → ${moment.speaker}`;
    const text = handoff && streetView ? `${handoff} · ${moment.label}` : moment.label;
    const model = moment.activity.model?.split("/").at(-1)?.slice(0, 26);
    return <group key={moment.activity.id}>
      <CitizenCue citizenId={actor} color={color} working={pulse && moment.activity.status === "started"}>
        <WorldLabelSprite
          text={text} badge={replaying ? "Replay" : model}
          accentHex={color} highlighted speech position={[0, 3.05, 0]}
          scaleWidth={handoff && streetView ? 7.4 : 6.1} scaleHeight={1.25}
          onClick={(event) => { event.stopPropagation(); inspect(moment); }}
        />
      </CitizenCue>
      {moment.handoff && !visibleActors.has(moment.handoff.from) && <CitizenCue citizenId={moment.handoff.from} color={color} />}
    </group>;
  })}</>;
}
