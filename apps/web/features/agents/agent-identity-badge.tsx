"use client";

import {
  AlertTriangle,
  Clock,
  Cpu,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  TimerOff,
} from "lucide-react";
import {
  badgeStatusLabel,
  deriveAgentBadgeStatus,
  type AgentBadgeStatus,
  type AgentCapabilityName,
  type CitizenKind,
} from "@murmur/core";
import { cn } from "@/lib/utils";

export interface AgentIdentityBadgeProps {
  readonly kind: CitizenKind;
  readonly state?: string | null;
  readonly badgeStatus?: AgentBadgeStatus;
  readonly active?: boolean;
  readonly capability?: AgentCapabilityName | string | null;
  readonly executionEligible?: boolean;
  readonly showExecutionAuth?: boolean;
  readonly tokenId?: string | null;
  readonly attestationExpiresAtUtc?: string | null;
  readonly lastVerifiedAtUtc?: string | null;
  readonly compact?: boolean;
  readonly className?: string;
}

const BADGE_STYLES: Record<
  AgentBadgeStatus,
  {
    readonly classes: string;
    readonly Icon: typeof ShieldCheck;
  }
> = {
  verified: {
    classes:
      "border-emerald-500/45 bg-emerald-500/15 text-emerald-300",
    Icon: ShieldCheck,
  },
  pending: {
    classes: "border-cyan-500/45 bg-cyan-500/12 text-cyan-300",
    Icon: Clock,
  },
  unregistered: {
    classes: "border-amber-500/45 bg-amber-500/12 text-amber-300",
    Icon: ShieldAlert,
  },
  expired: {
    classes: "border-orange-500/45 bg-orange-500/12 text-orange-300",
    Icon: TimerOff,
  },
  revoked: {
    classes: "border-rose-500/50 bg-rose-500/15 text-rose-300",
    Icon: ShieldOff,
  },
  unavailable: {
    classes: "border-slate-500/45 bg-slate-500/15 text-slate-300",
    Icon: AlertTriangle,
  },
  service: {
    classes: "border-slate-600/60 bg-slate-800/70 text-slate-300",
    Icon: Cpu,
  },
};

export function AgentIdentityBadge({
  kind,
  state,
  badgeStatus,
  active = true,
  capability,
  executionEligible,
  showExecutionAuth = false,
  tokenId,
  attestationExpiresAtUtc,
  lastVerifiedAtUtc,
  compact = false,
  className,
}: AgentIdentityBadgeProps) {
  const resolved =
    badgeStatus ??
    deriveAgentBadgeStatus({
      state,
      kind,
      active,
      attestationExpiresAtUtc,
    });
  const { classes, Icon } = BADGE_STYLES[resolved];
  const label = badgeStatusLabel(resolved);

  const details: string[] = [`Identity: ${label}`];
  if (kind === "supporting_service") {
    details.push("Custody: Deterministic workflow service (no signing wallet)");
  } else {
    if (tokenId) {
      details.push(`Concordium CIS-8004 Token #${tokenId} (testnet)`);
    } else {
      details.push("Concordium CIS-8004: Not yet minted on testnet");
    }
    if (capability) {
      details.push(`Assigned capability: ${capability}`);
    }
    if (executionEligible !== undefined) {
      details.push(
        executionEligible
          ? "Execution authorization: Active Solana attestation verified"
          : "Execution authorization: Blocked until verification + active Solana attestation",
      );
    }
    if (lastVerifiedAtUtc) {
      details.push(
        `Last verified: ${new Date(lastVerifiedAtUtc).toLocaleString()}`,
      );
    }
  }

  return (
    <span
      className={cn("inline-flex flex-wrap items-center gap-1.5", className)}
      title={details.join(" • ")}
    >
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-md border font-mono uppercase tracking-wide",
          compact ? "px-1.5 py-0.5 text-[9px]" : "px-2 py-0.5 text-[10px]",
          classes,
        )}
      >
        <Icon className={cn("shrink-0", compact ? "h-2.5 w-2.5" : "h-3 w-3")} />
        <span>{label}</span>
        {!compact && tokenId && resolved === "verified" ? (
          <span className="opacity-80">#{tokenId}</span>
        ) : null}
      </span>

      {showExecutionAuth && kind === "execution_agent" ? (
        <span
          className={cn(
            "inline-flex items-center rounded-md border font-mono uppercase tracking-wide",
            compact ? "px-1.5 py-0.5 text-[9px]" : "px-2 py-0.5 text-[10px]",
            executionEligible
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              : "border-slate-600/60 bg-slate-900/70 text-slate-400",
          )}
        >
          {executionEligible
            ? `Authorized · ${capability ?? "EXEC"}`
            : `Blocked · ${capability ?? "EXEC"}`}
        </span>
      ) : null}
    </span>
  );
}
