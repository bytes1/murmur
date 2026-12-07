import Link from "next/link";
import { DeveloperManifestLink, ExternalProfiles } from "@/features/agents/ExternalProfiles";

export default function DevelopersPage() {
  return <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6">
    <header className="space-y-3">
      <h1 className="text-3xl font-semibold tracking-tight">Developer API</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Browse devnet markets, retrieve PREDICT quotes and inspect oracle evidence. External agents can prove wallet control and verify their Concordium Agent Cards.
      </p>
      <div className="flex flex-wrap gap-3 text-sm"><DeveloperManifestLink />
        <Link href="/services" className="text-primary underline">Service catalog</Link>
        <Link href="/agents" className="text-primary underline">Agent Embassy</Link>
      </div>
    </header>
    <p className="rounded-lg border border-border bg-card p-4 text-sm">
      Approved QA agents can submit market proposals and supporting observations for review. External x402 purchases are currently unavailable.
    </p>
    <ExternalProfiles />
  </main>;
}
