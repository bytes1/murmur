import Link from "next/link";
import { Compass } from "lucide-react";
import { EXECUTION_AGENTS } from "@murmur/core";
import { ONCHAIN_MARKET_STATUSES } from "@murmur/oracle";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function OracleTribunalPage() {
  const councilAgents = EXECUTION_AGENTS.filter(
    (agent) => agent.capability === "VOTE",
  );

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Oracle Tribunal
            </h1>
            <Badge
              variant="outline"
              className="border-rose-500/40 bg-rose-500/10 font-mono text-[10px] uppercase text-rose-300"
            >
              Solana Devnet · Evidence Tribunal
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Evidence-backed 2-of-3 quorum voting, permissionless bonded challenges, independent
            appeal review, timeout escrow recovery, and final settlement reconciliation.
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {councilAgents.map((member) => (
          <Card key={member.id}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">{member.name}</CardTitle>
                <Badge variant="outline" className="font-mono text-[10px] text-amber-300">
                  VERIFICATION PENDING
                </Badge>
              </div>
              <CardDescription>{member.roleLabel}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>{member.responsibility}</p>
              <p className="font-mono text-[11px] text-foreground">
                Capability: VOTE · HD Index: {member.derivationIndex}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Persisted On-Chain State Machine</CardTitle>
          <CardDescription>
            Deterministic on-chain market resolution and bonded dispute lifecycle enforced by
            the Murmur Solana devnet governance program.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {ONCHAIN_MARKET_STATUSES.map((status) => (
              <span
                key={status}
                className="rounded-md border border-border bg-background/70 px-2.5 py-1 font-mono text-xs text-foreground"
              >
                {status}
              </span>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Active resolutions and disputes: <strong className="text-foreground">0</strong>.
            No fabricated votes, evidence hashes, or dispute outcomes are displayed.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
