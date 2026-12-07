"use client";

import { useEffect, useMemo } from "react";
import { listenToActivity, useActivityStream } from "@/features/activity/stream";
import { tradingEnv, useMarketEvents, useTradingClock, useTradingQuery } from "@/features/trading/market-data";
import { routeActivity } from "../activity/router";
import { matchesMarketActivity } from "../activity/market-follow";
import { momentTarget, villageMoment } from "../activity/moments";
import { useVillageStore } from "../stores/use-village-store";
import type { RuntimeActivityItem, RuntimeAgentSnapshot, RuntimeConfigSnapshot, VillageMarketSnapshot } from "../types/village";

export interface RuntimeVillageDataState {
  readonly status: "loading" | "connected" | "recovering" | "offline";
  readonly runtimeUrl: string;
  readonly config: RuntimeConfigSnapshot | null;
  readonly agentsById: ReadonlyMap<string, RuntimeAgentSnapshot>;
  readonly activeMarketCountByCategory: Readonly<Record<string, number>>;
  readonly totalActiveMarkets: number;
  readonly recentActivity: readonly RuntimeActivityItem[];
  readonly markets: readonly VillageMarketSnapshot[];
}

export function useRuntimeVillageData(animate = false): RuntimeVillageDataState {
  const activity = useActivityStream();
  const now = useTradingClock(20_000);
  const config = useTradingQuery<RuntimeConfigSnapshot>("/api/config");
  const agents = useTradingQuery<{ agents: RuntimeAgentSnapshot[] }>("/api/agents");
  const markets = useTradingQuery<{ markets: VillageMarketSnapshot[] }>("/api/markets");
  const categories = useMemo(() => new Map((markets.data?.markets ?? []).map(({ id, category }) => [id, category])), [markets.data]);
  useMarketEvents();
  useEffect(() => {
    if (!animate) return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const unsubscribe = listenToActivity((events, live) => {
      if (!live) return;
      for (const event of events) {
        const moment = villageMoment(event);
        const age = Date.now() - Date.parse(event.createdAt);
        if (!moment || age > 30_000 || age < -10_000) continue;
        const state = useVillageStore.getState();
        state.showLiveMoment(moment);
        const timer = setTimeout(() => {
          timers.delete(timer);
          useVillageStore.getState().expireMoment(event.id);
        }, 10_000);
        timers.add(timer);
        if (state.watchNextMoment && !state.replayMoment) {
          state.setWatchNextMoment(false);
          state.inspectMoment(moment);
          const target = momentTarget(moment);
          if (target) state.setFollowedMarket(target);
          if (state.viewMode === "3d" && event.agentId) state.setFollowedCitizenId(event.agentId);
        }
      }
    });
    return () => {
      unsubscribe();
      timers.forEach(clearTimeout);
      useVillageStore.setState({ liveMoments: [], watchNextMoment: false });
    };
  }, [animate]);
  useEffect(() => {
    if (!animate) return;
    return listenToActivity((events, live) => {
      if (!live) return;
      for (const item of events) {
        const category = item.category ?? (item.marketId ? categories.get(item.marketId) ?? null : null);
        const command = routeActivity({ ...item, category }, Date.now());
        const state = useVillageStore.getState();
        const watched = state.followedMarket;
        if (watched && matchesMarketActivity(item, watched) &&
            ((!watched.marketId && item.marketId) || (!watched.workflowId && item.workflowId))) {
          state.setFollowedMarket({ ...watched, marketId: watched.marketId ?? item.marketId ?? undefined,
            workflowId: watched.workflowId ?? item.workflowId });
        }
        if (command && command.expiresAtMs > Date.now()) {
          state.dispatchLiveCitizenCommand(command);
          if (state.viewMode === "3d" && !state.replayMoment && watched && matchesMarketActivity(item, watched)) state.setFollowedCitizenId(command.agentId);
        }
      }
    });
  }, [animate, categories]);
  const counts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const market of markets.data?.markets ?? []) if (market.onchainStatus === "OPEN" && Date.parse(market.tradingEndAtUtc) > now) {
      result[market.category] = (result[market.category] ?? 0) + 1;
    }
    return result;
  }, [markets.data, now]);
  return { status: activity.status, runtimeUrl: tradingEnv.runtimeUrl, config: config.data?.runtimeStage === tradingEnv.appStage ? config.data : null,
    agentsById: new Map((agents.data?.agents ?? []).map((agent) => [agent.id, agent])), activeMarketCountByCategory: counts,
    totalActiveMarkets: Object.values(counts).reduce((a, b) => a + b, 0), recentActivity: activity.events,
    markets: markets.data?.markets ?? [] };
}
