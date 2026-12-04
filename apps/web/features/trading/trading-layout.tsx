"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Activity, CloudSun, Cpu, DollarSign, FlaskConical, Flame, Landmark, Trophy, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMarketEvents } from "./market-data";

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
  const item = (id: string) => cn(
    "flex min-w-0 items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium transition-colors",
    category === id ? "bg-primary/12 text-primary" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
  );
  return (
    <div className="bg-background">
      <div className="mx-auto grid min-h-[calc(100dvh-8rem)] max-w-[1560px] lg:grid-cols-[176px_minmax(0,1fr)]">
        <aside className="border-b lg:border-r lg:border-b-0">
          <nav aria-label="Market categories" className="grid grid-cols-4 gap-0.5 p-2 sm:grid-cols-8 lg:sticky lg:top-14 lg:flex lg:flex-col lg:p-3">
            {categories.map(({ id, label, icon: Icon }) => (
              <Link href={`/markets/${id}`} key={id} aria-current={category === id ? "page" : undefined} className={item(id)}>
                <Icon className="hidden size-4 shrink-0 lg:block" /><span className="truncate">{label}</span>
              </Link>
            ))}
            <Link href="/portfolio" aria-current={category === "portfolio" ? "page" : undefined} className={cn(item("portfolio"), "hidden border-t pt-3 lg:mt-2 lg:flex")}>
              <Wallet className="size-4" /> Portfolio
            </Link>
          </nav>
        </aside>
        <section className="min-w-0 px-3 py-4 sm:px-5 lg:py-5">{children}</section>
      </div>
    </div>
  );
}
