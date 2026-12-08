"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ActivityHistory } from "@/features/activity/history";
import { CommercePanel } from "@/features/commerce/CommercePanel";
import { listenToActivity } from "@/features/activity/stream";
import { useMarketEvents } from "@/features/trading/market-data";
import {
  ArrowUpRight,
  Check,
  Compass,
  Copy,
  ExternalLink,
  FileJson,
  KeyRound,
  RefreshCw,
  Shield,
} from "lucide-react";
import {
  AGENT_REGISTRATION_PRIORITY,
  BUNDLED_AGENT_CARDS_MANIFEST,
  EXECUTION_AGENTS,
  SUPPORTING_CITIZENS,
  buildAgentCardPublicPath,
  buildConcordiumContractExplorerUrl,
  buildSolanaExplorerAddressUrl,
  decodeCapabilityNames,
  type AgentCapabilityName,
  type CitizenKind,
  type PublicAgentTrustSummary,
} from "@murmur/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getPublicEnv } from "@/lib/env";
import { getCitizenConfigById } from "@/features/village/config/agent-registry";
import { getHubById } from "@/features/village/config/hub-registry";
import { AgentIdentityBadge } from "./agent-identity-badge";
import { ConcordiumOracleRecord } from "@/features/oracle/concordium-receipt";
import { TraderPerformance } from "./trader-performance";

interface RuntimeAgentRecord {
  readonly id: string;
  readonly name: string;
  readonly kind: CitizenKind;
  readonly roleLabel: string;
  readonly responsibility?: string;
  readonly homeHubId?: string;
  readonly capability: AgentCapabilityName | null;
  readonly capabilityMask: number;
  readonly derivationIndex: number | null;
  readonly solanaPublicKey: string | null;
  readonly concordiumStatus: string;
  readonly concordiumTokenId?: string | null;
  readonly concordiumVerifiedAt?: string | null;
  readonly cardUrl?: string | null;
  readonly cardSha256?: string | null;
  readonly active: boolean;
  readonly trust?: PublicAgentTrustSummary;
}

type EmbassyFilter = "all" | "verified" | "pending_unregistered" | "services";

function shortenMiddle(value: string, lead = 6, tail = 6): string {
  if (value.length <= lead + tail + 3) return value;
  return `${value.slice(0, lead)}…${value.slice(-tail)}`;
}

function CopyButton({
  value,
  label,
}: {
  readonly value: string;
  readonly label: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* ignore clipboard denial */
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={label}
      title={copied ? "Copied" : label}
      className="inline-flex items-center gap-1 rounded border border-border/70 bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
    >
      {copied ? (
        <>
          <Check className="h-2.5 w-2.5 text-emerald-400" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-2.5 w-2.5" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

function buildFallbackRecords(): RuntimeAgentRecord[] {
  const manifestById = new Map(
    BUNDLED_AGENT_CARDS_MANIFEST.entries.map((e) => [e.agentId, e]),
  );

  const priorityRank = new Map<string, number>(
    AGENT_REGISTRATION_PRIORITY.map((id, idx) => [id, idx]),
  );
  const orderedExecution = [...EXECUTION_AGENTS].sort(
    (a, b) => (priorityRank.get(a.id) ?? 99) - (priorityRank.get(b.id) ?? 99),
  );

  const executionRows: RuntimeAgentRecord[] = orderedExecution.map((agent) => {
    const entry = manifestById.get(agent.id);
    const wallet = entry?.solanaPublicKey ?? null;
    const relativeCardPath = buildAgentCardPublicPath(agent.id);
    return {
      id: agent.id,
      name: agent.name,
      kind: agent.kind,
      roleLabel: agent.roleLabel,
      responsibility: agent.responsibility,
      homeHubId: agent.homeHubId,
      capability: agent.capability,
      capabilityMask: agent.capabilityMask,
      derivationIndex: agent.derivationIndex,
      solanaPublicKey: wallet,
      concordiumStatus: "UNAVAILABLE",
      concordiumTokenId: null,
      concordiumVerifiedAt: null,
      cardUrl: relativeCardPath,
      cardSha256: entry?.sha256Hex ?? null,
      active: true,
      trust: {
        lifecycleState: "UNAVAILABLE",
        badgeStatus: "unavailable",
        concordiumNetwork: "testnet",
        registryContract: "<12802,0>",
        cis8Contract: "<12801,0>",
        tokenId: null,
        tokenAddress: null,
        concordiumRegTxHash: null,
        cis8BindingTxHash: null,
        externalKeyType: "solana-ed25519",
        cardUrl: relativeCardPath,
        cardSha256: entry?.sha256Hex ?? null,
        cardVersion: "v1",
        attestationPda: null,
        attestationRevision: null,
        attestationExpiresAtUtc: null,
        attestationTxSignature: null,
        lastVerifiedAtUtc: null,
        checkedAtUtc: null,
        revokedAtUtc: null,
        revocationReason: null,
        capabilities: decodeCapabilityNames(agent.capabilityMask),
        dimensions: {
          registryStatus: "UNAVAILABLE",
          ownerStatus: "UNCONFIGURED",
          cardStatus: "LOCAL_ONLY",
          keyBindingStatus: "UNAVAILABLE",
          capabilityStatus: "ASSIGNED",
          attestationStatus: "UNAVAILABLE",
          revocationSource: "NONE",
          revocationPropagation: "NONE",
          executionEligible: false,
          blockingReason: "RUNTIME_OFFLINE",
        },
        explorer: {
          solanaWalletUrl: wallet
            ? buildSolanaExplorerAddressUrl(wallet)
            : null,
          solanaAttestationUrl: null,
          solanaAttestationTxUrl: null,
          concordiumContractUrl: buildConcordiumContractExplorerUrl(12802, 0),
          concordiumRegistrationTxUrl: null,
          concordiumBindingTxUrl: null,
        },
      },
    };
  });

  const serviceRows: RuntimeAgentRecord[] = SUPPORTING_CITIZENS.map((svc) => ({
    id: svc.id,
    name: svc.name,
    kind: svc.kind,
    roleLabel: svc.roleLabel,
    responsibility: svc.responsibility,
    homeHubId: svc.homeHubId,
    capability: null,
    capabilityMask: 0,
    derivationIndex: null,
    solanaPublicKey: null,
    concordiumStatus: "NOT_APPLICABLE_SERVICE",
    active: true,
  }));

  return [...executionRows, ...serviceRows];
}

function AgentActivity({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(event) => setOpen(event.currentTarget.open)} className="rounded border p-2">
    <summary className="cursor-pointer font-medium">Activity history</summary>
    {open && <ActivityHistory agentId={id} title="Agent records" />}
  </details>;
}

export function AgentEmbassy() {
  useMarketEvents();
  const publicEnv = useMemo(() => getPublicEnv(), []);
  const runtimeBase = publicEnv.runtimeUrl.replace(/\/+$/, "");

  const [records, setRecords] = useState<RuntimeAgentRecord[]>(() =>
    buildFallbackRecords(),
  );
  const [connectionState, setConnectionState] = useState<
    "loading" | "connected" | "offline"
  >("loading");
  const [filter, setFilter] = useState<EmbassyFilter>("all");
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = listenToActivity((events) => {
      if (timer || !events.some((event) => /^(AGENT_|REVOCATION_|trust\.)/.test(event.type))) return;
      timer = setTimeout(() => { timer = undefined; setRefreshNonce((value) => value + 1); }, 2500);
    });
    return () => { stop(); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 6000);

    fetch(`${runtimeBase}/api/agents`, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as { agents?: RuntimeAgentRecord[] };
      })
      .then((payload) => {
        if (cancelled) return;
        if (Array.isArray(payload.agents) && payload.agents.length > 0) {
          const priorityRank = new Map<string, number>(
            AGENT_REGISTRATION_PRIORITY.map((id, idx) => [id, idx]),
          );
          const sorted = [...payload.agents].sort((a, b) => {
            if (a.kind !== b.kind) {
              return a.kind === "execution_agent" ? -1 : 1;
            }
            return (
              (priorityRank.get(a.id) ?? 99) - (priorityRank.get(b.id) ?? 99)
            );
          });
          setRecords(sorted);
        }
        setConnectionState("connected");
      })
      .catch(() => {
        if (cancelled) return;
        setRecords(buildFallbackRecords());
        setConnectionState("offline");
      })
      .finally(() => {
        window.clearTimeout(timeout);
      });

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [runtimeBase, refreshNonce]);

  const executionAgents = records.filter((r) => r.kind === "execution_agent");
  const supportingServices = records.filter(
    (r) => r.kind === "supporting_service",
  );

  const verifiedCount = executionAgents.filter(
    (r) => r.trust?.badgeStatus === "verified",
  ).length;
  const eligibleCount = executionAgents.filter(
    (r) => r.trust?.dimensions.executionEligible === true,
  ).length;

  const filteredExecution = executionAgents.filter((agent) => {
    if (filter === "services") return false;
    if (filter === "verified") return agent.trust?.badgeStatus === "verified";
    if (filter === "pending_unregistered") {
      return agent.trust?.badgeStatus !== "verified";
    }
    return true;
  });

  const showServices = filter === "all" || filter === "services";

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border/80 bg-card/70 p-4 sm:p-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              Agent Embassy
            </h1>
            <Badge
              variant="outline"
              className="border-cyan-500/40 bg-cyan-500/10 font-mono text-[10px] uppercase text-cyan-300"
            >
              Concordium TestNet CIS-8004 · CIS-8
            </Badge>
            <Badge
              variant="outline"
              className={
                connectionState === "connected"
                  ? "border-emerald-500/40 bg-emerald-500/10 font-mono text-[10px] uppercase text-emerald-300"
                  : "border-amber-500/40 bg-amber-500/10 font-mono text-[10px] uppercase text-amber-300"
              }
            >
              {connectionState === "connected"
                ? "Live Runtime Connected"
                : connectionState === "loading"
                  ? "Syncing Runtime…"
                  : "Runtime Offline · Local Manifest"}
            </Badge>
          </div>
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
            Murmur separates autonomous citizens into{" "}
            <strong className="text-foreground">
              7 execution agents with dedicated HD Solana devnet wallets
            </strong>{" "}
            and{" "}
            <strong className="text-foreground">
              5 non-signing supporting services
            </strong>
            . Execution privileges require finalized Concordium TestNet CIS-8004
            registration, CIS-8 external Ed25519 key binding, exact-byte v1
            Agent Card integrity, and a non-expired Solana{" "}
            <code className="text-foreground">AgentAttestation</code> PDA. All 7
            execution wallets derive from one operator master seed (role/context
            separation, not independent decentralized custody).
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
            <a
              href={buildConcordiumContractExplorerUrl(12802, 0)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
            >
              CIS-8004 Registry &lt;12802,0&gt;
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={buildConcordiumContractExplorerUrl(12801, 0)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
            >
              CIS-8 Key Registry &lt;12801,0&gt;
              <ExternalLink className="h-3 w-3" />
            </a>
            {publicEnv.murmurProgramId ? (
              <a
                href={buildSolanaExplorerAddressUrl(publicEnv.murmurProgramId)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-primary hover:underline"
              >
                Murmur Governance Program
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setConnectionState("loading");
              setRefreshNonce((n) => n + 1);
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Link
            href="/village"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/15 px-3 text-xs font-medium text-primary transition hover:bg-primary/25"
          >
            <Compass className="h-3.5 w-3.5" />
            Return to Village
          </Link>
        </div>
      </div>

      {/* Summary Metrics + Filters */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-border/70 bg-card/60 p-3">
          <div className="font-mono text-[10px] uppercase text-muted-foreground">
            Execution Agents
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {executionAgents.length}
          </div>
          <div className="text-[11px] text-muted-foreground">
            Dedicated Solana devnet keys
          </div>
        </div>
        <div className="rounded-lg border border-border/70 bg-card/60 p-3">
          <div className="font-mono text-[10px] uppercase text-muted-foreground">
            Concordium Verified
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-emerald-400">
            {verifiedCount} / {executionAgents.length}
          </div>
          <div className="text-[11px] text-muted-foreground">
            CIS-8004 + CIS-8 active
          </div>
        </div>
        <div className="rounded-lg border border-border/70 bg-card/60 p-3">
          <div className="font-mono text-[10px] uppercase text-muted-foreground">
            Execution Eligible
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-cyan-300">
            {eligibleCount} / {executionAgents.length}
          </div>
          <div className="text-[11px] text-muted-foreground">
            Active Solana attestation PDA
          </div>
        </div>
        <div className="rounded-lg border border-border/70 bg-card/60 p-3">
          <div className="font-mono text-[10px] uppercase text-muted-foreground">
            Supporting Services
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {supportingServices.length}
          </div>
          <div className="text-[11px] text-muted-foreground">
            Zero signing authority
          </div>
        </div>
      </div>

      <div
        aria-label="Filter citizens"
        className="flex flex-wrap items-center gap-1.5 border-b border-border/70 pb-3"
      >
        {(
          [
            ["all", `All Citizens (${records.length})`],
            ["verified", `Verified (${verifiedCount})`],
            [
              "pending_unregistered",
              `Unregistered / Pending (${executionAgents.length - verifiedCount})`,
            ],
            ["services", `Supporting Services (${supportingServices.length})`],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            size="xs"
            variant={filter === key ? "default" : "outline"}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {label}
          </Button>
        ))}
      </div>

      {/* Execution Agents */}
      {filter !== "services" && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              <Shield className="h-4 w-4 text-emerald-400" />
              Autonomous Execution Agents ({filteredExecution.length})
            </h2>
            <span className="font-mono text-[11px] text-muted-foreground">
              Priority order: Atlas → Mint → Oracles → Bull → Bear
            </span>
          </div>

          {filteredExecution.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
              No execution agents match the selected filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {filteredExecution.map((agent) => {
                const visual = getCitizenConfigById(agent.id);
                const homeHub = getHubById(
                  agent.homeHubId ?? visual?.homeHubId ?? "central-plaza",
                );
                const trust = agent.trust;
                const cardHref = buildAgentCardPublicPath(agent.id);
                const cardSha = trust?.cardSha256 ?? agent.cardSha256 ?? null;
                const wallet = agent.solanaPublicKey;
                const attestationPda = trust?.attestationPda ?? null;

                return (
                  <Card key={agent.id} id={`agent-${agent.id}`} className="scroll-mt-5 border-border/80">
                    <CardHeader className="pb-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 font-mono text-xs font-bold text-white shadow-sm"
                            style={{
                              backgroundColor: visual?.primaryHex ?? "#10b981",
                            }}
                          >
                            {agent.name.slice(0, 2).toUpperCase()}
                          </span>
                          <div>
                            <CardTitle className="text-base">
                              {agent.name}
                            </CardTitle>
                            <CardDescription className="text-xs">
                              {agent.roleLabel} ·{" "}
                              {homeHub?.name ?? "Central Plaza"}
                            </CardDescription>
                          </div>
                        </div>

                        <AgentIdentityBadge
                          kind="execution_agent"
                          state={trust?.lifecycleState ?? agent.concordiumStatus}
                          badgeStatus={trust?.badgeStatus}
                          active={agent.active}
                          capability={agent.capability}
                          executionEligible={
                            trust?.dimensions.executionEligible ?? false
                          }
                          showExecutionAuth
                          tokenId={trust?.tokenId ?? agent.concordiumTokenId}
                          attestationExpiresAtUtc={
                            trust?.attestationExpiresAtUtc
                          }
                          lastVerifiedAtUtc={trust?.lastVerifiedAtUtc}
                        />
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-3 text-xs">
                      <p className="leading-relaxed text-muted-foreground">
                        {agent.responsibility ?? visual?.responsibility}
                      </p>

                      {/* Core Cross-Chain Identity Table */}
                      <div className="space-y-2 rounded-lg border border-border/70 bg-background/60 p-3 font-mono text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            Capability & HD Path
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-foreground">
                            <KeyRound className="h-3 w-3 text-primary" />
                            <span className="text-primary">
                              {agent.capability}
                            </span>
                            <span className="text-muted-foreground">·</span>
                            <span className="tabular-nums">
                              m/44&apos;/501&apos;/{agent.derivationIndex}
                              &apos;/0&apos;
                            </span>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1.5">
                          <span className="text-muted-foreground">
                            Solana Devnet Wallet
                          </span>
                          {wallet ? (
                            <span className="inline-flex items-center gap-1.5">
                              <a
                                href={buildSolanaExplorerAddressUrl(wallet)}
                                target="_blank"
                                rel="noreferrer"
                                className="text-primary hover:underline"
                                title={wallet}
                              >
                                {shortenMiddle(wallet, 6, 6)}
                              </a>
                              <CopyButton
                                value={wallet}
                                label={`Copy ${agent.name} Solana wallet`}
                              />
                            </span>
                          ) : (
                            <span className="text-muted-foreground">
                              Not bootstrapped
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1.5">
                          <span className="text-muted-foreground">
                            Concordium CIS-8004
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span>
                              {trust?.dimensions.registryStatus ?? "UNREGISTERED"}
                            </span>
                            {trust?.tokenId ? (
                              <span className="text-emerald-300">
                                Token #{trust.tokenId}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">
                                (no token)
                              </span>
                            )}
                            {trust?.explorer.concordiumRegistrationTxUrl ? (
                              <a
                                href={trust.explorer.concordiumRegistrationTxUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center text-primary hover:underline"
                                title="View Concordium registration transaction"
                              >
                                Tx
                                <ArrowUpRight className="h-3 w-3" />
                              </a>
                            ) : null}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1.5">
                          <span className="text-muted-foreground">
                            CIS-8 Key Binding
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span>
                              {trust?.dimensions.keyBindingStatus ?? "UNBOUND"}
                            </span>
                            <span className="text-muted-foreground">
                              (solana-ed25519)
                            </span>
                            {trust?.explorer.concordiumBindingTxUrl ? (
                              <a
                                href={trust.explorer.concordiumBindingTxUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center text-primary hover:underline"
                                title="View CIS-8 key binding transaction"
                              >
                                Tx
                                <ArrowUpRight className="h-3 w-3" />
                              </a>
                            ) : null}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1.5">
                          <span className="text-muted-foreground">
                            Agent Card v1
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="text-muted-foreground">
                              {trust?.dimensions.cardStatus ?? "LOCAL_ONLY"}
                            </span>
                            <a
                              href={cardHref}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-0.5 text-primary hover:underline"
                            >
                              <FileJson className="h-3 w-3" />
                              JSON
                            </a>
                            {cardSha ? (
                              <CopyButton
                                value={cardSha}
                                label={`Copy ${agent.name} Agent Card SHA-256`}
                              />
                            ) : null}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1.5">
                          <span className="text-muted-foreground">
                            Solana Attestation PDA
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span>
                              {trust?.dimensions.attestationStatus ?? "MISSING"}
                            </span>
                            {trust?.attestationRevision !== null &&
                            trust?.attestationRevision !== undefined ? (
                              <span className="text-muted-foreground">
                                rev {trust.attestationRevision}
                              </span>
                            ) : null}
                            {attestationPda ? (
                              <a
                                href={buildSolanaExplorerAddressUrl(
                                  attestationPda,
                                )}
                                target="_blank"
                                rel="noreferrer"
                                className="text-primary hover:underline"
                                title={attestationPda}
                              >
                                {shortenMiddle(attestationPda, 4, 4)}
                              </a>
                            ) : null}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1.5">
                          <span className="text-muted-foreground">
                            Last Verification / Expiry
                          </span>
                          <span className="text-right text-muted-foreground">
                            {trust?.checkedAtUtc
                              ? new Date(trust.checkedAtUtc).toLocaleString()
                              : "Not yet checked"}
                            {trust?.attestationExpiresAtUtc
                              ? ` · exp ${new Date(trust.attestationExpiresAtUtc).toLocaleTimeString()}`
                              : ""}
                          </span>
                        </div>

                        {trust?.dimensions.blockingReason ? (
                          <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-1.5 text-trading-warn">
                            <span>Execution Gate</span>
                            <span>{trust.dimensions.blockingReason}</span>
                          </div>
                        ) : null}
                      </div>
                      {(agent.id === "bull" || agent.id === "bear") && <TraderPerformance agentId={agent.id} wallet={wallet} />}
                      {["oracle-alpha", "oracle-beta", "oracle-gamma"].includes(agent.id) && <ConcordiumOracleRecord agentId={agent.id} />}
                      <AgentActivity id={agent.id} />
                      {agent.id === "atlas" && <CommercePanel view="atlas" />}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Supporting Services */}
      {showServices && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Supporting Citizen Services ({supportingServices.length})
            </h2>
            <span className="font-mono text-[11px] text-muted-foreground">
              Deterministic services · Not registered as execution wallets on
              Concordium
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {supportingServices.map((service) => {
              const visual = getCitizenConfigById(service.id);
              const homeHub = getHubById(
                service.homeHubId ?? visual?.homeHubId ?? "central-plaza",
              );
              return (
                <Card key={service.id} id={`agent-${service.id}`} className="scroll-mt-5 border-border/70">
                  <CardHeader className="pb-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/15 font-mono text-[11px] font-bold text-white"
                          style={{
                            backgroundColor: visual?.primaryHex ?? "#64748b",
                          }}
                        >
                          {service.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div>
                          <CardTitle className="text-sm">
                            {service.name}
                          </CardTitle>
                          <CardDescription className="text-xs">
                            {service.roleLabel} · {homeHub?.shortName ?? "Village"}
                          </CardDescription>
                        </div>
                      </div>

                      <AgentIdentityBadge kind="supporting_service" compact />
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs text-muted-foreground">
                    <p>{service.responsibility ?? visual?.responsibility}</p>
                    <AgentActivity id={service.id} />
                    {service.id === "sage" && <CommercePanel view="sage" />}
                    <div className="rounded border border-border/60 bg-background/50 px-2.5 py-1.5 font-mono text-[10px]">
                      No Solana signing key · Zero on-chain capability bits ·
                      Enforced in deterministic server code
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
