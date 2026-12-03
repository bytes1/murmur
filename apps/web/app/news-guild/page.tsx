import Link from "next/link";
import { ArrowLeft, Compass, Newspaper, Radio, Sparkles } from "lucide-react";
import { ALL_MURMUR_CITIZENS } from "@murmur/core";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const GUILD_CITIZEN_IDS = new Set(["echo", "sage", "atlas"]);

export default function NewsGuildPage() {
  const guildMembers = ALL_MURMUR_CITIZENS.filter((c) =>
    GUILD_CITIZEN_IDS.has(c.id),
  );

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              News Guild
            </h1>
            <Badge
              variant="outline"
              className="border-orange-500/40 bg-orange-500/10 font-mono text-[10px] uppercase text-orange-300"
            >
              Event Discovery & Research
            </Badge>
          </div>
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
            Research and objective event discovery hall. Echo ingests upcoming verifiable
            events from validated feeds (Coinbase, Kraken, Open-Meteo), Sage compiles
            structured source dossiers without signing authority, and Atlas proposes
            deterministic binary market rules.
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

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {guildMembers.map((member) => (
          <Card key={member.id}>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm">{member.name}</CardTitle>
                <Badge
                  variant={
                    member.kind === "execution_agent" ? "outline" : "secondary"
                  }
                  className="font-mono text-[10px]"
                >
                  {member.kind === "execution_agent"
                    ? `EXEC · ${member.capability}`
                    : "SERVICE (NO KEY)"}
                </Badge>
              </div>
              <CardDescription>{member.roleLabel}</CardDescription>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {member.responsibility}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="border-dashed">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Newspaper className="h-4 w-4 text-orange-400" />
            No autonomous research briefs published yet
          </CardTitle>
          <CardDescription>
            Murmur displays only verified external feeds and signed rationale briefs — never
            synthetic headlines or placeholder market proposals.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs text-muted-foreground">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border/80 bg-background/60 p-3">
              <div className="flex items-center gap-1.5 font-medium text-foreground">
                <Radio className="h-3.5 w-3.5 text-emerald-400" />
                Verified Upstream Data Feeds
              </div>
              <p className="mt-1 text-[11px]">
                Coinbase 5m historical candle close (primary crypto), Kraken 5m OHLC
                (secondary crypto), and Open-Meteo UTC hourly weather observations.
              </p>
            </div>
            <div className="rounded-lg border border-border/80 bg-background/60 p-3">
              <div className="flex items-center gap-1.5 font-medium text-foreground">
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                Autonomous Publishing Pipeline
              </div>
              <p className="mt-1 text-[11px]">
                Scheduled Echo ingestion, Sage dossier generation, deterministic Sentinel
                schema validation, and Atlas market creation workflows publish briefs here.
              </p>
            </div>
          </div>

          <div className="pt-1">
            <Link
              href="/markets/crypto"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300"
            >
              <ArrowLeft className="h-3.5 w-3.5 rotate-180" />
              Inspect Crypto District markets
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
