"use client";

import type React from "react";
import { Compass, RotateCcw } from "lucide-react";
import { VILLAGE_CITIZENS } from "../config/agent-registry";
import { ENABLED_HUBS } from "../config/hub-registry";
import { WORLD_CONFIG } from "../config/world-config";
import { findWaypointPath, resolveWorldCollisions } from "../navigation/nav-graph";
import {
  useVillageStore,
  villageFrameState,
} from "../stores/use-village-store";

import { VillageMapLandscape } from "./VillageMapLandscape";
import { useVisibleVillageMoments } from "../hooks/use-visible-village-moments";

interface MinimapProps {
  className?: string;
}

const MAP_SIZE = 188;
const MAP_CENTER = MAP_SIZE / 2;
const WORLD_EXTENT = WORLD_CONFIG.walkableRadius + 2;
const SCALE = (MAP_SIZE / 2 - 12) / WORLD_EXTENT;

function worldToMap(x: number, z: number): { mx: number; my: number } {
  return {
    mx: MAP_CENTER + x * SCALE,
    my: MAP_CENTER + z * SCALE,
  };
}

function mapToWorld(mx: number, my: number): [number, number] {
  return [(mx - MAP_CENTER) / SCALE, (my - MAP_CENTER) / SCALE];
}

const CITIZEN_BY_ID = new Map(VILLAGE_CITIZENS.map((c) => [c.id, c]));

/**
 * Interactive registry-driven SVG minimap derived strictly from `HUB_REGISTRY`
 * and `WORLD_CONFIG`. Displays all 9 districts, player heading, all 12 live
 * citizens, active destination pin, and click-to-walk / click-hub-to-fast-travel.
 */
export function Minimap({ className }: MinimapProps) {
  const playerPose = useVillageStore((s) => s.playerPose);
  const nearbyHubId = useVillageStore((s) => s.nearbyHubId);
  const selectedHubId = useVillageStore((s) => s.selectedHubId);
  const activeDestination = useVillageStore((s) => s.activeDestination);
  const citizenSnapshots = useVillageStore((s) => s.citizenSnapshots);
  const fastTravelToHub = useVillageStore((s) => s.fastTravelToHub);
  const walkToPoint = useVillageStore((s) => s.walkToPoint);
  const resetToCentralPlaza = useVillageStore((s) => s.resetToCentralPlaza);
  const { moments, replaying, pulse } = useVisibleVillageMoments();

  const playerPoint = worldToMap(playerPose.x, playerPose.z);
  const destPoint = activeDestination
    ? worldToMap(activeDestination[0], activeDestination[1])
    : null;

  // Player yaw in Three.js: 0 faces +Z (down on minimap), PI faces -Z (up on minimap)
  const arrowAngleDeg = 180 - (playerPose.yaw * 180) / Math.PI;

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * MAP_SIZE;
    const sy = ((e.clientY - rect.top) / rect.height) * MAP_SIZE;
    const [wx, wz] = mapToWorld(sx, sy);
    const safeTarget = resolveWorldCollisions(wx, wz);
    const path = findWaypointPath(
      villageFrameState.playerX,
      villageFrameState.playerZ,
      safeTarget[0],
      safeTarget[1],
    );
    walkToPoint(safeTarget, path);
  };

  return (
    <div
      className={`overflow-hidden rounded-xl border border-slate-700/75 bg-[#08101c]/90 shadow-2xl backdrop-blur-md ${className ?? ""}`}
    >
      <div className="flex items-center justify-between border-b border-slate-800/90 px-2.5 py-1.5">
        <div className="flex items-center gap-1.5">
          <Compass className="h-3.5 w-3.5 text-emerald-400" />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-200">
            Village Map
          </span>
        </div>
        <button
          type="button"
          onClick={resetToCentralPlaza}
          title="Return to Central Plaza spawn"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[9px] text-slate-400 transition hover:bg-slate-800 hover:text-emerald-300"
        >
          <RotateCcw className="h-2.5 w-2.5" />
          Plaza
        </button>
      </div>

      <div className="relative p-1.5">
        <svg
          viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`}
          className="h-[182px] w-[182px] cursor-crosshair select-none"
          role="img"
          aria-label="Interactive Murmur Village Minimap"
          onClick={handleSvgClick}
        >
          <VillageMapLandscape center={MAP_CENTER} scale={SCALE} />

          {/* Cardinal N indicator */}
          <text
            x={MAP_CENTER}
            y={10}
            textAnchor="middle"
            className="fill-slate-400 font-mono text-[8px] font-bold"
          >
            N
          </text>

          {/* Active click-to-move destination marker */}
          {destPoint ? (
            <g>
              <line
                x1={playerPoint.mx}
                y1={playerPoint.my}
                x2={destPoint.mx}
                y2={destPoint.my}
                stroke="#34d399"
                strokeWidth={1}
                strokeDasharray="2 2"
                opacity={0.75}
              />
              <circle
                cx={destPoint.mx}
                cy={destPoint.my}
                r={3.5}
                fill="none"
                stroke="#34d399"
                strokeWidth={1.4}
              />
            </g>
          ) : null}

          {/* All 9 Registry Hubs — clicking a hub marker fast-travels straight there */}
          {ENABLED_HUBS.map((hub) => {
            const p = worldToMap(hub.position[0], hub.position[2]);
            const isHighlighted = hub.id === selectedHubId || hub.id === nearbyHubId;
            const activity = moments.find((moment) => moment.hubId === hub.id);
            return (
              <g
                key={`mm-hub-${hub.id}`}
                className="cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  fastTravelToHub(hub.id);
                }}
              >
                <title>{activity ? `${hub.name} · ${replaying ? "Replay · " : ""}${activity.label}` : `${hub.name} · Click to fast-travel`}</title>
                {activity && <circle cx={p.mx} cy={p.my} r={9} fill="none" stroke={replaying ? "#c4b5fd" : "#6ee7b7"}
                  strokeWidth={1.7} className={pulse ? "motion-safe:animate-pulse" : undefined} />}
                <circle
                  cx={p.mx}
                  cy={p.my}
                  r={isHighlighted ? 6.4 : 4.8}
                  fill={hub.accentHex}
                  fillOpacity={isHighlighted ? 0.95 : 0.78}
                  stroke={isHighlighted ? "#ffffff" : "#08101c"}
                  strokeWidth={isHighlighted ? 1.5 : 1}
                />
                <text
                  x={p.mx}
                  y={p.my + (hub.position[2] >= 0 ? 11.5 : -7.5)}
                  textAnchor="middle"
                  className="pointer-events-none fill-slate-300 font-sans text-[7px] font-medium"
                >
                  {hub.shortName}
                </text>
              </g>
            );
          })}

          {/* All 12 AI Citizens */}
          {citizenSnapshots.map((snap) => {
            const cfg = CITIZEN_BY_ID.get(snap.id);
            const p = worldToMap(snap.x, snap.z);
            const isExec = cfg?.kind === "execution_agent";
            return (
              <circle
                key={`mm-agent-${snap.id}`}
                cx={p.mx}
                cy={p.my}
                r={isExec ? 2.2 : 1.7}
                fill={cfg?.primaryHex ?? "#94a3b8"}
                stroke="#08101c"
                strokeWidth={0.6}
                opacity={0.95}
              >
                <title>{`${cfg?.name ?? snap.id}: ${snap.activityLabel}`}</title>
              </circle>
            );
          })}

          {/* Player marker & heading chevron */}
          <g transform={`translate(${playerPoint.mx}, ${playerPoint.my}) rotate(${arrowAngleDeg})`}>
            <polygon
              points="0,-5.5 3.6,4 0,1.8 -3.6,4"
              fill="#34d399"
              stroke="#03150f"
              strokeWidth={1}
            />
          </g>
        </svg>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 bg-[#060c15]/80 px-2.5 py-1 font-mono text-[9px] text-slate-400">
        <span>Map: walk</span>
        <span>Hub: travel</span>
      </div>
    </div>
  );
}
