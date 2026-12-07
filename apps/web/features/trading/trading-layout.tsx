"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Activity, CloudSun, Cpu, DollarSign, FlaskConical, Flame, Landmark, Trophy, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  isMarketActive,
  useMarketEvents,
  useTradingClock,
  useTradingQuery,
  visibleInCategory,
  type MarketOverview,
} from "./market-data";

export const categories = [
  { id: "trending", label: "Trending", icon: Flame },
  { id: "sports", label: "Sports", icon: Trophy },
  { id: "crypto", label: "Crypto", icon: Activity },
  { id: "politics", label: "Politics", icon: Landmark },
  { id: "economics", label: "Economics", icon: DollarSign },
  { id: "weather", label: "Weather", icon: CloudSun },
  { id: "science", label: "Science", icon: FlaskConical },
  { id: "tech", label: "Technology", icon: Cpu },
] as const;

export function categoryLabel(id: string) {
  return categories.find((category) => category.id === id)?.label ?? id;
}

export function TradingLayout({ category, children }: { category: string; children: ReactNode }) {
  useMarketEvents();
  const marketsQuery = useTradingQuery<{ markets: MarketOverview[] }>("/api/markets");
  const now = useTradingClock();
  const activeMarkets = (marketsQuery.data?.markets ?? []).filter((market) => isMarketActive(market, now));
  const counts = new Map<string, number>(
    categories.map(({ id }) => [id, activeMarkets.filter((market) => visibleInCategory(market, id)).length]),
  );

  const item = (id: string) => cn(
    "flex min-w-0 items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs font-medium transition-colors",
    category === id ? "bg-primary/12 text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
  );
  return (
    <div className="bg-background">
      <div className="mx-auto grid min-h-[calc(100dvh-8rem)] max-w-[1560px] lg:grid-cols-[192px_minmax(0,1fr)]">
        <aside className="border-b lg:border-r lg:border-b-0">
          <nav aria-label="Market categories" className="grid grid-cols-4 gap-0.5 p-2 sm:grid-cols-8 lg:sticky lg:top-14 lg:flex lg:flex-col lg:p-3">
            {categories.map(({ id, label, icon: Icon }) => {
              const count = counts.get(id) ?? 0;
              return (
                <Link href={`/markets/${id}`} key={id} aria-current={category === id ? "page" : undefined} className={item(id)}>
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon className="hidden size-4 shrink-0 lg:block" />
                    <span className="truncate">{label}</span>
                  </span>
                  {marketsQuery.data && (
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
                        category === id
                          ? "bg-primary/15 text-primary"
                          : count > 0
                            ? "bg-secondary text-foreground"
                            : "bg-secondary/60 text-muted-foreground",
                      )}
                    >
                      {count}
                    </span>
                  )}
                </Link>
              );
            })}
            <Link href="/portfolio" aria-current={category === "portfolio" ? "page" : undefined} className={cn(item("portfolio"), "hidden justify-start border-t pt-3 lg:mt-2 lg:flex")}>
              <Wallet className="size-4" /> Portfolio
            </Link>
          </nav>
        </aside>
        <section className="min-w-0 px-3 py-4 sm:px-5 lg:py-5">{children}</section>
      </div>
    </div>
  );
}
