"use client";

import { useEffect, useState } from "react";
import type {
  RuntimeActivityItem,
  RuntimeAgentSnapshot,
  RuntimeConfigSnapshot,
} from "../types/village";

export interface RuntimeVillageDataState {
  readonly status: "loading" | "connected" | "offline";
  readonly runtimeUrl: string;
  readonly config: RuntimeConfigSnapshot | null;
  readonly agentsById: ReadonlyMap<string, RuntimeAgentSnapshot>;
  readonly activeMarketCountByCategory: Readonly<Record<string, number>>;
  readonly totalActiveMarkets: number;
  readonly recentActivity: readonly RuntimeActivityItem[];
}

const DEFAULT_RUNTIME_URL =
  process.env.NEXT_PUBLIC_RUNTIME_URL?.trim() || "http://localhost:4000";

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 2500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Queries the persistent Part 03 runtime APIs when reachable so the village HUD,
 * Citizen Profile modal, and Activity Panel display genuine NeonDB agent keys,
 * market counts, and public activity. When offline, returns an explicit honest
 * disconnected state with zero fabricated entries.
 */
export function useRuntimeVillageData(): RuntimeVillageDataState {
  const [state, setState] = useState<RuntimeVillageDataState>({
    status: "loading",
    runtimeUrl: DEFAULT_RUNTIME_URL,
    config: null,
    agentsById: new Map(),
    activeMarketCountByCategory: {},
    totalActiveMarkets: 0,
    recentActivity: [],
  });

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const base = DEFAULT_RUNTIME_URL.replace(/\/+$/, "");
      const [configRes, agentsRes, marketsRes, activityRes] = await Promise.all([
        fetchJsonWithTimeout<RuntimeConfigSnapshot>(`${base}/api/config`),
        fetchJsonWithTimeout<{ agents?: RuntimeAgentSnapshot[] }>(`${base}/api/agents`),
        fetchJsonWithTimeout<{ markets?: Array<{ category?: string }> }>(
          `${base}/api/markets`,
        ),
        fetchJsonWithTimeout<{ events?: RuntimeActivityItem[] }>(
          `${base}/api/activity?limit=15`,
        ),
      ]);

      if (cancelled) return;

      if (!configRes && !agentsRes) {
        setState((prev) => ({
          ...prev,
          status: "offline",
        }));
        return;
      }

      const agentsById = new Map<string, RuntimeAgentSnapshot>();
      for (const agent of agentsRes?.agents ?? []) {
        agentsById.set(agent.id, agent);
      }

      const marketCounts: Record<string, number> = {};
      const markets = marketsRes?.markets ?? [];
      for (const m of markets) {
        const cat = (m.category ?? "").toLowerCase();
        if (cat) {
          marketCounts[cat] = (marketCounts[cat] ?? 0) + 1;
        }
      }

      setState({
        status: "connected",
        runtimeUrl: base,
        config: configRes,
        agentsById,
        activeMarketCountByCategory: marketCounts,
        totalActiveMarkets: markets.length,
        recentActivity: activityRes?.events ?? [],
      });
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
