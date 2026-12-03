import Link from "next/link";
import { Compass } from "lucide-react";
import { EXECUTION_AGENTS, SUPPORTING_CITIZENS } from "@murmur/core";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function AgentEmbassyPage() {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Agent Embassy
            </h1>
            <Badge
              variant="outline"
              className="border-cyan-500/40 bg-cyan-500/10 font-mono text-[10px] uppercase text-cyan-300"
            >
              Concordium CIS-8004 · Verification Pending
            </Badge>
          </div>
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
            Each execution agent operates a deterministic HD Solana devnet wallet backed by a
            signed static v1 Agent Card. Concordium testnet CIS-8004 identity registration and
            on-chain attestation sync are pending final registry publication. All seven execution
            wallets share one operator root (execution separation, not decentralized custody).
          </p>
        </div>
        <Link
          href="/village"
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/25"
        >
          <Compass className="h-3.5 w-3.5" />
          Return to Village
        </Link>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
          Execution Agents ({EXECUTION_AGENTS.length})
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {EXECUTION_AGENTS.map((agent) => (
            <Card key={agent.id}>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-sm">{agent.name}</CardTitle>
                  <Badge
                    variant="outline"
                    className="border-amber-500/40 bg-amber-500/10 font-mono text-[10px] text-amber-300"
                  >
                    UNREGISTERED
                  </Badge>
                </div>
                <CardDescription>{agent.roleLabel}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <p className="text-muted-foreground">{agent.responsibility}</p>
                <div className="rounded-md border border-border/70 bg-background/60 p-2.5 font-mono text-[11px] text-muted-foreground">
                  <div className="flex justify-between">
                    <span>Capability</span>
                    <span className="text-emerald-300">{agent.capability}</span>
                  </div>
                  <div className="mt-1 flex justify-between">
                    <span>HD Derivation Index</span>
                    <span className="text-foreground tabular-nums">
                      {agent.derivationIndex}
                    </span>
                  </div>
                  <div className="mt-1 flex justify-between">
                    <span>Agent Card v1</span>
                    <span className="text-emerald-300">/agents/{agent.id}.v1.json</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
          Supporting Citizen Services ({SUPPORTING_CITIZENS.length})
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {SUPPORTING_CITIZENS.map((service) => (
            <Card key={service.id}>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-sm">{service.name}</CardTitle>
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    SERVICE (NO SIGNING KEY)
                  </Badge>
                </div>
                <CardDescription>{service.roleLabel}</CardDescription>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {service.responsibility}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
