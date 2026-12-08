"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  Cpu,
  Footprints,
  KeyRound,
  MessageCircle,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgentIdentityBadge } from "@/features/agents";
import { ActivityLinks } from "@/features/activity/history";
import { mergeActivity, normalizeActivity } from "@/features/activity/activity";
import { tradingEnv, useTradingQuery } from "@/features/trading/market-data";
import { VillageTrustReceipts } from "./VillageMarketBoard";
import { getCitizenConfigById } from "../config/agent-registry";
import { getHubById } from "../config/hub-registry";
import type { RuntimeVillageDataState } from "../hooks/use-runtime-village-data";
import { findWaypointPath, resolveWorldCollisions } from "../navigation/nav-graph";
import {
  useVillageStore,
  villageFrameState,
} from "../stores/use-village-store";

interface CitizenProfilePanelProps {
  runtimeData: RuntimeVillageDataState;
}

/**
 * Interactive citizen profile card distinguishing Murmur's 7 autonomous execution
 * agents (with deterministic Solana devnet wallets & future Concordium CIS-8004
 * verification) from the 5 non-signing supporting workflow services.
 */
export function CitizenProfilePanel({ runtimeData }: CitizenProfilePanelProps) {
  const selectedCitizenId = useVillageStore((s) => s.selectedCitizenId);
  const citizenSnapshots = useVillageStore((s) => s.citizenSnapshots);
  const setSelectedCitizenId = useVillageStore((s) => s.setSelectedCitizenId);
  const openConversation = useVillageStore((s) => s.setConversationAgentId);
  const walkToPoint = useVillageStore((s) => s.walkToPoint);
  const followedCitizenId = useVillageStore((s) => s.followedCitizenId);
  const follow = useVillageStore((s) => s.setFollowedCitizenId);
  const viewMode = useVillageStore((s) => s.viewMode);
  const history = useTradingQuery<{ events: unknown[] }>(selectedCitizenId
    ? `/api/activity?limit=30&agentId=${encodeURIComponent(selectedCitizenId)}` : null);

  if (!selectedCitizenId) return null;

  const citizen = getCitizenConfigById(selectedCitizenId);
  if (!citizen) return null;

  const liveRuntime = runtimeData.agentsById.get(citizen.id);
  const pose = citizenSnapshots.find((c) => c.id === citizen.id);
  const homeHub = getHubById(citizen.homeHubId);
  const currentHub = pose ? getHubById(pose.currentHubId) : homeHub;
  const isExecution = citizen.kind === "execution_agent";
  const recorded = (history.data?.events ?? []).flatMap((raw) => {
    const event = normalizeActivity(raw, tradingEnv.appStage);
    return event?.agentId === citizen.id ? [event] : [];
  });
  const activity = mergeActivity(recorded, runtimeData.recentActivity.filter((event) => event.agentId === citizen.id)).events;
  const latestActivity = activity[0];
  const latestEvidence = activity.find((event) => event.evidenceHash);

  const handleWalkToCitizen = () => {
    const livePos = villageFrameState.citizens.get(citizen.id);
    if (!livePos) return;
    const safe = resolveWorldCollisions(livePos.x, livePos.z + 1.2);
    const path = findWaypointPath(
      villageFrameState.playerX,
      villageFrameState.playerZ,
      safe[0],
      safe[1],
    );
    walkToPoint(safe, path);
    setSelectedCitizenId(null);
  };

  return (
    <div className="pointer-events-auto max-h-[68dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-slate-700/85 bg-[#08101c]/92 p-3.5 shadow-2xl backdrop-blur-md">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="h-3 w-3 rounded-full ring-2 ring-white/20"
              style={{ backgroundColor: citizen.primaryHex }}
            />
            <h2 className="text-base font-semibold tracking-tight text-white">
              {citizen.name}
            </h2>
            <AgentIdentityBadge
              kind={citizen.kind}
              state={
                liveRuntime?.trust?.lifecycleState ??
                liveRuntime?.concordiumStatus ??
                (runtimeData.status === "offline"
                  ? "UNAVAILABLE"
                  : "UNREGISTERED")
              }
              badgeStatus={liveRuntime?.trust?.badgeStatus}
              active={liveRuntime?.active ?? true}
              capability={citizen.capability}
              executionEligible={
                liveRuntime?.trust?.dimensions.executionEligible ?? false
              }
              showExecutionAuth={isExecution}
              tokenId={liveRuntime?.trust?.tokenId}
              attestationExpiresAtUtc={
                liveRuntime?.trust?.attestationExpiresAtUtc
              }
              lastVerifiedAtUtc={liveRuntime?.trust?.lastVerifiedAtUtc}
              compact
            />
          </div>
          <p className="text-xs text-slate-300">{citizen.roleLabel}</p>
        </div>
        <button
          type="button"
          onClick={() => setSelectedCitizenId(null)}
          aria-label="Close citizen profile"
          className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <p className="mt-2.5 text-xs leading-relaxed text-slate-400">
        {citizen.responsibility}
      </p>

      <div className="mt-3 space-y-2 rounded-lg border border-slate-800 bg-[#050a12]/85 p-3 font-mono text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">Current Activity</span>
          <span
            className={
              pose?.isLiveEvent ? "text-emerald-300" : "text-slate-300"
            }
          >
            {pose?.activityLabel ?? `Ambient patrol · ${homeHub?.shortName ?? "Plaza"}`}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">Home / Nearest District</span>
          <span className="text-slate-200">
            {homeHub?.name ?? citizen.homeHubId}
            {currentHub && currentHub.id !== homeHub?.id
              ? ` (near ${currentHub.shortName})`
              : ""}
          </span>
        </div>

        {isExecution ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-slate-500">
                <KeyRound className="h-3 w-3" />
                HD Derivation
              </span>
              <span className="text-slate-200 tabular-nums">
                m/44&apos;/501&apos;/{citizen.derivationIndex}&apos;/0&apos;
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-slate-500">
                <ShieldCheck className="h-3 w-3" />
                Concordium CIS-8004
              </span>
              <span className="text-amber-300">
                {liveRuntime?.trust?.tokenId
                  ? `${liveRuntime.trust.lifecycleState} · #${liveRuntime.trust.tokenId}`
                  : liveRuntime?.concordiumStatus ?? "UNREGISTERED"}
              </span>
            </div>
            <div className="border-t border-slate-800/80 pt-2">
              <span className="block text-[9px] uppercase text-slate-500">
                Solana Devnet Public Key
              </span>
              <span className="break-all text-[10px] text-slate-300">
                {liveRuntime?.solanaPublicKey
                  ? liveRuntime.solanaPublicKey
                  : runtimeData.status === "offline"
                    ? "Runtime offline — connect to inspect live public key"
                    : "Pending runtime sync"}
              </span>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2">
            <span className="inline-flex items-center gap-1 text-slate-500">
              <Cpu className="h-3 w-3" />
              Custody Model
            </span>
            <span className="text-slate-300">
              Deterministic workflow pipeline only
            </span>
          </div>
        )}
      </div>

      <div className="mt-2 space-y-1 text-xs text-slate-200">
        <details className="rounded border border-slate-700 p-2">
          <summary className="cursor-pointer font-medium">What are you doing?</summary>
          <p className="mt-1">{latestActivity ? `Last recorded activity · ${latestActivity.summary} · ${latestActivity.status}`
            : history.loading ? "Reading recorded activity…" : history.error ? "Activity is unavailable." : "No recent work recorded."}</p>
          {latestActivity?.detail && <p>{latestActivity.detail}</p>}
          {latestActivity?.model && <p className="mt-1 font-mono text-[10px] text-slate-400">{latestActivity.model}</p>}
          {latestActivity && <ActivityLinks item={latestActivity} />}
        </details>
        <details className="rounded border border-slate-700 p-2">
          <summary className="cursor-pointer font-medium">Show your evidence</summary>
          {latestEvidence ? <ActivityLinks item={latestEvidence} /> : <p className="mt-1">No evidence in this agent’s recent activity.</p>}
          <VillageTrustReceipts agent={liveRuntime} />
        </details>
      </div>
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        {!citizen.id.startsWith("oracle-") && (
          <Button type="button" size="sm" onClick={() => openConversation(citizen.id)}>
            <MessageCircle className="h-3.5 w-3.5" />
            Chat with {citizen.name}
          </Button>
        )}
        {viewMode === "3d" && <Button
          type="button"
          variant="outline"
          size="sm"
          className="flex-1"
          onClick={handleWalkToCitizen}
        >
          <Footprints className="h-3.5 w-3.5" />
          Walk to {citizen.name}
        </Button>}
        {viewMode === "3d" && <Button variant="outline" size="sm" onClick={() => follow(followedCitizenId === citizen.id ? null : citizen.id)}>
          {followedCitizenId === citizen.id ? "Stop following" : `Follow ${citizen.name}`}
        </Button>}
        <Link
          href={`/agents#agent-${citizen.id}`}
          className="inline-flex h-7 items-center justify-center gap-1 rounded-lg bg-cyan-500/20 px-3 text-xs font-medium text-cyan-200 ring-1 ring-cyan-500/40 transition hover:bg-cyan-500/30"
        >
          Agent Embassy
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
