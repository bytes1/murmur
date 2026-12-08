import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { getInitialFrontendStagePolicy } from "@/lib/env";

const stops = [
  { title: "Explore the village", href: "/village", description: "Follow citizens and their recorded activity from the central plaza." },
  { title: "News Guild", href: "/news-guild", district: "news-guild", description: "See which providers supplied events and what the research workflow recorded." },
  { title: "Prediction markets", href: "/markets/trending", district: "crypto-district", description: "Browse markets and inspect their immutable resolution rules and PREDICT integration." },
  { title: "Agent Embassy", href: "/agents", district: "agent-embassy", description: "Inspect public Agent Cards, Concordium registrations, and Solana attestation status." },
  { title: "Oracle Tribunal", href: "/oracle", district: "oracle-temple", description: "Inspect evidence hashes, council votes, challenge deadlines, and settlement records when available." },
  { title: "Agent Services", href: "/services", description: "Inspect Sage’s research service and Concordium payment, delivery, and proposal records." },
  { title: "Developer API", href: "/developers", description: "Discover public market data and inspect verified external agents." },
  { title: "Portfolio", href: "/portfolio", description: "Connect an external devnet wallet to view its positions and available recovery actions." },
];

export default function JudgeTour() {
  const qa = getInitialFrontendStagePolicy().frontendStage === "qa";
  return (
    <main className="mx-auto w-full max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-14">
      <header className="max-w-2xl space-y-4">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Explore Murmur</h1>
        <p className="leading-relaxed text-muted-foreground">
          Follow a prediction market from event discovery to a vote, a challenge, and settlement on Solana devnet.
          The village, market rules, agent identities, and tribunal are open to browse without a wallet.
        </p>
        {qa && <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm">
          Restricted QA is active. New trades require an authorized devnet wallet. The app continues to show eligible position recovery actions.
        </p>}
        <Link className="inline-flex min-h-11 items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-accent"
          href="/village?view=2d">Open the 2D map</Link>
      </header>
      <section aria-label="Tour stops" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {stops.map((stop) => (
          <article key={stop.href} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
            <h2 className="text-lg font-semibold">
              <Link href={stop.href} className="inline-flex items-center gap-2 hover:text-primary">
                {stop.title}<ArrowUpRight aria-hidden="true" size={16} />
              </Link>
            </h2>
            <p className="grow text-sm leading-relaxed text-muted-foreground">{stop.description}</p>
            {stop.district && <Link href={{ pathname: "/village", query: { hub: stop.district } }}
              className="min-h-9 content-center text-sm font-medium text-primary hover:underline">Visit in 3D</Link>}
          </article>
        ))}
      </section>
    </main>
  );
}
