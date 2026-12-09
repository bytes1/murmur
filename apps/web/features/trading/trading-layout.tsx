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

const categoryColors: Record<string, string> = {
  sports: "text-sky-700 bg-sky-500/12 dark:text-sky-300",
  crypto: "text-amber-800 bg-amber-500/14 dark:text-amber-300",
  politics: "text-violet-800 bg-violet-500/12 dark:text-violet-300",
  economics: "text-teal-800 bg-teal-500/12 dark:text-teal-300",
  weather: "text-cyan-800 bg-cyan-500/12 dark:text-cyan-300",
  science: "text-indigo-800 bg-indigo-500/12 dark:text-indigo-300",
  tech: "text-fuchsia-800 bg-fuchsia-500/12 dark:text-fuchsia-300",
};

export function MarketCategoryIcon({ category, className }: { category: string; className?: string }) {
  const Icon = categories.find(({ id }) => id === category)?.icon ?? Activity;
  return <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", categoryColors[category] ?? "bg-primary/12 text-primary", className)}>
    <Icon className="size-4.5" aria-hidden="true" />
  </span>;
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
    "flex shrink-0 items-center justify-between gap-2 rounded-xl border border-transparent px-3 py-2.5 text-sm font-medium transition-colors",
    category === id ? "border-primary/20 bg-primary/10 text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
  );
  return (
    <div className="bg-background">
      <div className="mx-auto grid min-h-[calc(100dvh-8rem)] max-w-[1536px] lg:grid-cols-[168px_minmax(0,1fr)] xl:grid-cols-[184px_minmax(0,1fr)]">
        <aside className="min-w-0 border-b lg:border-r lg:border-b-0">
          <nav aria-label="Market categories" className="flex gap-1 overflow-x-auto px-3 py-2 lg:sticky lg:top-14 lg:flex-col lg:overflow-visible lg:px-3 lg:py-7">
            {categories.map(({ id, label, icon: Icon }) => {
              const count = counts.get(id) ?? 0;
              return (
                <Link href={`/markets/${id}`} key={id} aria-current={category === id ? "page" : undefined} className={item(id)}>
                  <span className="flex min-w-0 items-center gap-2">
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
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
        <section className="min-w-0 px-4 py-5 sm:px-6 lg:px-7 lg:py-7">{children}</section>
      </div>
    </div>
  );
}
