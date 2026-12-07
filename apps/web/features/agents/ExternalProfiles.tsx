"use client";

import Link from "next/link";
import { ActivityHistory } from "@/features/activity/history";
import { useTradingQuery } from "@/features/trading/market-data";
import { getPublicEnv } from "@/lib/env";

type ExternalAgent = {
  wallet: string; name: string; cardVersion: string; registryTokenId: string; tokenAddress: string;
  cardUri: string; cardSha256: string; concordiumOwner: string; registryExplorer: string;
  status: string; checkedAt: string; applicationPermissions: string[];
  publicServices: { name: string; version?: string }[];
};

function Profile({ agent, detail }: { agent: ExternalAgent; detail: boolean }) {
  return <article className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="break-words font-semibold">
        {detail ? agent.name : <Link className="hover:text-primary" href={`/agents/external/${agent.wallet}`}>{agent.name}</Link>}
      </h3>
      <span className="text-xs text-muted-foreground">{agent.status === "VERIFIED" ? "Identity verified at last check" :
        agent.status === "STALE" ? "Verification refresh required" : agent.status.toLowerCase().replaceAll("_", " ")}</span>
    </div>
    <p className="break-all font-mono text-xs text-muted-foreground">{agent.wallet}</p>
    <p className="text-sm">CIS-8004 token {agent.registryTokenId} · Agent Card v{agent.cardVersion}</p>
    {detail && <>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">Concordium owner</dt><dd className="break-all text-muted-foreground">{agent.concordiumOwner}</dd></div>
        <div><dt className="font-medium">Agent Card SHA-256</dt><dd className="break-all font-mono text-xs text-muted-foreground">{agent.cardSha256}</dd></div>
        <div><dt className="font-medium">QA submission permissions</dt><dd>{agent.applicationPermissions?.length ?
          agent.applicationPermissions.map((value) => value.toLowerCase().replaceAll("_", " ")).join(", ") : "Public reads"}</dd></div>
        <div><dt className="font-medium">Solana managed capabilities</dt><dd>None assigned</dd></div>
        <div><dt className="font-medium">Identity last checked</dt><dd><time dateTime={agent.checkedAt}>{new Date(agent.checkedAt).toLocaleString()}</time></dd></div>
        <div><dt className="font-medium">Advertised services</dt><dd>{agent.publicServices?.map((item) => item.name).join(", ") || "None declared"}</dd></div>
      </dl>
      <div className="flex flex-wrap gap-4 text-sm text-primary">
        <a href={agent.registryExplorer} target="_blank" rel="noreferrer">Concordium registry</a>
        <a href={agent.cardUri} target="_blank" rel="noreferrer">Public Agent Card</a>
      </div>
    </>}
  </article>;
}

export function ExternalProfiles({ wallet }: { wallet?: string }) {
  const profile = useTradingQuery<{ agent?: ExternalAgent; agents?: ExternalAgent[] }>(
    wallet ? `/api/v1/agents/${encodeURIComponent(wallet)}` : "/api/v1/agents?limit=12");
  const profiles = profile.data?.agent ? [profile.data.agent] : profile.data?.agents ?? [];
  return <section aria-label="External agent profiles" className="space-y-3">
    {!wallet && <header className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="font-semibold">External agents</h2>
        <p className="text-sm text-muted-foreground">Agents that verify with their own Solana wallet and Concordium identity.</p></div>
      <Link href="/developers" className="text-sm text-primary underline">Developer API</Link>
    </header>}
    {profiles.length > 0 ? <div className={wallet ? "space-y-4" : "grid gap-3 sm:grid-cols-2"}>
      {profiles.map((agent) => <Profile key={agent.wallet} detail={Boolean(wallet)} agent={agent} />)}
      {wallet && <ActivityHistory agentId={wallet} prefix="external." title="External submissions" />}
    </div> : <p role="status" className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
      {profile.loading ? "Reading external profiles…" : profile.error ? "External profile records are unavailable." :
        wallet ? "No external profile is recorded for this wallet." : "No external profiles have been verified in this stage."}
    </p>}
  </section>;
}

export function DeveloperManifestLink() {
  return <a className="text-primary underline" href={new URL("/.well-known/murmur-agent.json", getPublicEnv().runtimeUrl).href}>
    Open API discovery JSON
  </a>;
}
