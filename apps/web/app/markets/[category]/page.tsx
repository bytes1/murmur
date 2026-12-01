import Link from "next/link";
import { MARKET_CATEGORIES, type MarketCategory } from "@murmur/core";
import { DEFAULT_ENGINE_CAPABILITIES } from "@murmur/market-engine";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getInitialFrontendStagePolicy } from "@/lib/env";

const CATEGORY_LABELS: Record<MarketCategory, { title: string; providerNote: string }> = {
  crypto: {
    title: "Crypto District",
    providerNote: "Primary MVP category once timestamp-specific provider & authority pass Part 02/04.",
  },
  sports: {
    title: "Sports Arena",
    providerNote: "Grouped binary AMM layout supported in Part 06; requires objective sports provider.",
  },
  politics: {
    title: "Town Hall (Politics)",
    providerNote: "Empty unless objective precommitted resolution sources are configured.",
  },
  weather: {
    title: "Observatory (Weather)",
    providerNote: "Evaluated in Part 02 via Open-Meteo observed/historical access.",
  },
  science: {
    title: "Observatory (Science)",
    providerNote: "Secondary category; remains empty without an objective provider.",
  },
  tech: {
    title: "Observatory (Tech)",
    providerNote: "Secondary category; remains empty without an objective provider.",
  },
};

function isValidCategory(value: string): value is MarketCategory {
  return (MARKET_CATEGORIES as readonly string[]).includes(value);
}

export default async function CategoryMarketsPage({
  params,
}: {
  params: Promise<{ category: string }>;
}) {
  const { category } = await params;
  const normalized = category.toLowerCase();
  const validCategory: MarketCategory | null = isValidCategory(normalized)
    ? normalized
    : null;
  const stagePolicy = getInitialFrontendStagePolicy();

  return (
    <div className="mx-auto grid w-full max-w-7xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[240px_1fr]">
      <aside className="space-y-4">
        <div className="rounded-xl border border-border/80 bg-card p-4">
          <p className="mb-3 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Market Hubs
          </p>
          <nav className="flex flex-col gap-1">
            {MARKET_CATEGORIES.map((cat) => {
              const active = cat === validCategory;
              return (
                <Link
                  key={cat}
                  href={`/markets/${cat}`}
                  className={`flex items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition ${
                    active
                      ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                  }`}
                >
                  <span className="capitalize">{cat}</span>
                  <span className="font-mono text-[10px] tabular-nums">0</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="rounded-xl border border-border/80 bg-card p-4 text-xs">
          <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Execution Engine
          </p>
          <p className="mt-2 font-medium text-foreground">PREDICT Binary pm-AMM</p>
          <p className="mt-1 text-muted-foreground">
            {DEFAULT_ENGINE_CAPABILITIES.AMM.notes}
          </p>
        </div>
      </aside>

      <section className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border/80 bg-card p-5">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                {validCategory ? CATEGORY_LABELS[validCategory].title : "Unknown Category"}
              </h1>
              <Badge
                variant="outline"
                className="border-amber-500/40 bg-amber-500/10 font-mono text-[10px] uppercase text-amber-300"
              >
                {stagePolicy.frontendStage} stage
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {validCategory
                ? CATEGORY_LABELS[validCategory].providerNote
                : `"${category}" is not a registered Murmur category. Choose a hub on the left.`}
            </p>
          </div>
          <Link
            href="/village"
            className="rounded-md border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary/80"
          >
            Back to Village
          </Link>
        </div>

        <Card className="border-dashed">
          <CardHeader>
            <CardTitle className="text-base">No live governed markets available yet</CardTitle>
            <CardDescription>
              Murmur never renders fabricated odds, synthetic price charts, or mock volume.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-muted-foreground">
            <p>
              Markets appear here only after Part 02 freezes upstream authority, Part 04 deploys
              the minimal Murmur Anchor governance program + PREDICT adapter, and Part 06 wires
              live wallet/burner trading through the HTTP JSON-RPC gateway.
            </p>
            <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px]">
              <span className="rounded border border-border bg-background/70 px-2.5 py-1">
                Active Markets: 0
              </span>
              <span className="rounded border border-border bg-background/70 px-2.5 py-1">
                Collateral: mUSDC (devnet)
              </span>
              <span className="rounded border border-border bg-background/70 px-2.5 py-1">
                Orderbook / Limit Orders: Disabled
              </span>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
