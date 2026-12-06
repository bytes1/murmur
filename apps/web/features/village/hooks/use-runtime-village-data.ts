"use client";

import { useEffect, useMemo } from "react";
import { listenToActivity, useActivityStream } from "@/features/activity/stream";
import { tradingEnv, useMarketEvents, useTradingClock, useTradingQuery } from "@/features/trading/market-data";
import { routeActivity } from "../activity/router";
import { useVillageStore } from "../stores/use-village-store";
import type { RuntimeActivityItem, RuntimeAgentSnapshot, RuntimeConfigSnapshot } from "../types/village";

export interface RuntimeVillageDataState {
  readonly status: "loading" | "connected" | "recovering" | "offline";
  readonly runtimeUrl: string;
  readonly config: RuntimeConfigSnapshot | null;
  readonly agentsById: ReadonlyMap<string, RuntimeAgentSnapshot>;
  readonly activeMarketCountByCategory: Readonly<Record<string, number>>;
  readonly totalActiveMarkets: number;
  readonly recentActivity: readonly RuntimeActivityItem[];
}

export function useRuntimeVillageData(animate = false): RuntimeVillageDataState {
  const activity = useActivityStream();
  const now = useTradingClock(20_000);
  const config = useTradingQuery<RuntimeConfigSnapshot>("/api/config");
  const agents = useTradingQuery<{ agents: RuntimeAgentSnapshot[] }>("/api/agents");
  const markets = useTradingQuery<{ markets: { id: string; category: string; tradingEndAtUtc: string; onchainStatus: string }[] }>("/api/markets");
  const categories = useMemo(() => new Map((markets.data?.markets ?? []).map(({ id, category }) => [id, category])), [markets.data]);
  useMarketEvents();
  useEffect(() => {
    if (!animate) return;
    return listenToActivity((events, live) => {
      if (!live) return;
      for (const item of events) {
        const category = item.category ?? (item.marketId ? categories.get(item.marketId) ?? null : null);
        const command = routeActivity({ ...item, category }, Date.now());
        if (command && command.expiresAtMs > Date.now()) useVillageStore.getState().dispatchLiveCitizenCommand(command);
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
    totalActiveMarkets: Object.values(counts).reduce((a, b) => a + b, 0), recentActivity: activity.events };
}
