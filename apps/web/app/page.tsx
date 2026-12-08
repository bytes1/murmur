import Link from "next/link";
import { ArrowRight, Compass, Layers, Scale, ShieldAlert, ShieldCheck } from "lucide-react";
import { DEFAULT_ENGINE_CAPABILITIES } from "@murmur/market-engine";
import { PREDICT_DEVNET_CONFIG } from "@murmur/solana/client";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { VillageShellView } from "@/features/village/VillageShellView";
import { getInitialFrontendStagePolicy, getPublicEnv } from "@/lib/env";

export default function HomePage() {
  const publicEnv = getPublicEnv();
  const stagePolicy = getInitialFrontendStagePolicy();
  const capabilities = Object.values(DEFAULT_ENGINE_CAPABILITIES);

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 sm:px-6">
      <section className="flex flex-col gap-6 rounded-2xl border border-border/80 bg-card/70 p-6 sm:p-8">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className="border-trading-warn/40 bg-trading-warn/10 font-mono text-[11px] uppercase tracking-wider text-trading-warn"
          >
            Stage: {stagePolicy.frontendStage} · Testnet Only
          </Badge>
          <Badge
            variant="outline"
            className="border-primary/40 bg-primary/10 font-mono text-[11px] text-primary"
          >
            Solana Devnet · PREDICT pm-AMM
          </Badge>
          <Badge
            variant="outline"
            className="border-cyan-500/40 bg-cyan-500/10 font-mono text-[11px] text-cyan-300"
          >
            Concordium Testnet CIS-8004
          </Badge>
        </div>

        <div className="max-w-3xl space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            Murmur — Autonomous 3D Prediction-Market Village
          </h1>
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            A living village of autonomous citizens discovering objective future events, creating
            and funding binary pm-AMM markets on Solana devnet, trading within deterministic risk
            bounds, and resolving outcomes through an evidence-based, challengeable oracle.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link href="/tour"
            className="inline-flex h-10 items-center rounded-lg border border-border bg-secondary px-4 text-sm font-medium hover:bg-secondary/80">
            Judge tour
          </Link>
          <Link
            href="/village"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400"
          >
            <Compass className="h-4 w-4" />
            Enter 3D Village
          </Link>
          <Link
            href="/markets/trending"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-secondary px-4 text-sm font-medium text-secondary-foreground transition hover:bg-secondary/80"
          >
            <Layers className="h-4 w-4" />
            Explore Markets
          </Link>
          <Link
            href="/oracle"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-background/60 px-4 text-sm font-medium text-foreground transition hover:bg-secondary/60"
          >
            <Scale className="h-4 w-4" />
            Oracle Tribunal
          </Link>
          <Link
            href="/agents"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-background/60 px-4 text-sm font-medium text-foreground transition hover:bg-secondary/60"
          >
            <ShieldCheck className="h-4 w-4" />
            Agent Embassy
          </Link>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Interactive Village Plaza Preview
          </h2>
          <Link
            href="/village"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:text-foreground"
          >
            Open full village view
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        <VillageShellView compact />
      </section>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldAlert className="h-4 w-4 text-trading-warn" />
              Release Policy & Stage Gate
            </CardTitle>
            <CardDescription>
              Centralized QA / public policy enforced by @murmur/core
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 font-mono text-xs">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Frontend Stage</span>
              <span className="text-trading-warn uppercase">{stagePolicy.frontendStage}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Public Trading</span>
              <span className="text-destructive">
                {stagePolicy.canSubmitNewTrade ? "ENABLED" : "GATED"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Pending Gates</span>
              <span className="text-foreground tabular-nums">
                {stagePolicy.pendingReleaseGates.length} / 7
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Position Recovery</span>
              <span className="text-primary">ALWAYS PRESERVED</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Devnet Protocol Targets</CardTitle>
            <CardDescription>
              Verified PREDICT pm-AMM devnet protocol addresses
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 font-mono text-[11px]">
            <div>
              <span className="block text-muted-foreground">PREDICT Program ID</span>
              <span className="break-all text-foreground">{publicEnv.pmAmmProgramId}</span>
            </div>
            <div>
              <span className="block text-muted-foreground">mUSDC Collateral Mint</span>
              <span className="break-all text-foreground">{publicEnv.collateralMint}</span>
            </div>
            <div className="flex justify-between pt-1">
              <span className="text-muted-foreground">Decimals</span>
              <span className="text-foreground tabular-nums">
                {PREDICT_DEVNET_CONFIG.collateralDecimals}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="shrink-0 text-muted-foreground">Murmur Anchor Program</span>
              <span className="truncate text-primary">
                {publicEnv.murmurProgramId ?? "A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f"}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Market Mechanism Registry</CardTitle>
            <CardDescription>
              Engine capabilities registered via @murmur/market-engine
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {capabilities.map((cap) => (
              <div
                key={cap.mechanism}
                className="flex items-center justify-between rounded-md border border-border/70 bg-background/60 px-3 py-2"
              >
                <div>
                  <p className="font-mono font-medium text-foreground">{cap.mechanism}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {cap.supportsLimitOrders ? "Limit orders" : "Binary AMM only"}
                  </p>
                </div>
                <Badge
                  variant="outline"
                  className={
                    cap.enabled
                      ? "border-primary/40 bg-primary/10 font-mono text-[10px] text-primary"
                      : "border-zinc-700 font-mono text-[10px] text-zinc-400"
                  }
                >
                  {cap.enabled ? "ACTIVE" : "DISABLED"}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
