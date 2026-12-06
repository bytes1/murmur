"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ShieldAlert, CheckCircle2, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  explorer,
  useTradingClock,
  useTradingQuery,
  type MarketOracleState,
  type MarketRedemptionResponse,
  type MarketResolutionResponse,
} from "./market-data";
import { TransactionStatus, units } from "./trade-panel";
import { useWallet, useWalletFunds } from "./wallet-provider";

const formatDate = (iso: string) => new Date(iso).toLocaleString();

function formatLifecycleLabel(label: string): string {
  switch (label) {
    case "OPEN":
      return "Open";
    case "AWAITING_EVIDENCE":
      return "Awaiting observation";
    case "VOTING":
      return "Oracle voting";
    case "NO_QUORUM_DEADLINE_PASSED":
      return "No-quorum deadline passed";
    case "PROPOSED":
      return "Outcome proposed · Challenge window open";
    case "DISPUTED":
      return "Disputed · Under independent review";
    case "REVIEWED":
      return "Reviewed · Awaiting finalization";
    case "ESCALATED":
      return "Escalated · Awaiting authorized review";
    case "FINALIZED":
      return "Finalized · Awaiting upstream settlement";
    case "SETTLED":
      return "Settled";
    case "REDEMPTION_AVAILABLE":
      return "Settled · Redemption available";
    case "SETTLEMENT_MISMATCH":
      return "Critical: Settlement mismatch";
    default:
      return label.toLowerCase().replaceAll("_", " ");
  }
}

export function OracleLifecyclePanel({
  marketId,
  fallbackOracle,
}: {
  marketId: string;
  fallbackOracle?: MarketOracleState | null;
}) {
  const { connection, execute, busy } = useWallet();
  const walletFunds = useWalletFunds();
  const walletAddress = connection?.account.address ?? null;
  const devnet = connection?.account.chains.includes("solana:devnet") ?? false;
  const now = useTradingClock(1_000);

  const resolutionQuery = useTradingQuery<MarketResolutionResponse>(
    `/api/markets/${encodeURIComponent(marketId)}/resolution`,
  );
  const redemptionQuery = useTradingQuery<MarketRedemptionResponse>(
    walletAddress
      ? `/api/markets/${encodeURIComponent(marketId)}/redemption?wallet=${encodeURIComponent(walletAddress)}`
      : null,
  );

  const [explanation, setExplanation] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [reviewDecision, setReviewDecision] = useState<
    "UPHOLD_PROPOSAL" | "OVERTURN_PROPOSAL" | "NO_QUORUM_DECISION"
  >("UPHOLD_PROPOSAL");
  const [reviewOutcome, setReviewOutcome] = useState<"YES" | "NO">("YES");
  const [reviewRationale, setReviewRationale] = useState("");

  const res = resolutionQuery.data;
  const oracle = res?.oracle ?? fallbackOracle;
  if (!oracle) return null;

  const lifecycleLabel = res?.lifecycleLabel ?? oracle.status;
  const onchainStatus = oracle.onchainStatus ?? oracle.status;
  const challengeDeadlineMs = oracle.challengeDeadline
    ? Date.parse(oracle.challengeDeadline)
    : 0;
  const chainSample = oracle.clockAt ? Date.parse(oracle.clockAt) : NaN;
  const chainNow = Number.isFinite(chainSample) && resolutionQuery.receivedAt ? chainSample + Math.max(0, now - resolutionQuery.receivedAt) : null;
  const countdown = (deadline: string) => {
    if (chainNow === null) return null;
    const seconds = Math.max(0, Math.ceil((Date.parse(deadline) - chainNow) / 1000));
    return seconds === 0 ? "Deadline reached" : `${Math.floor(seconds / 60)}m ${seconds % 60}s remaining`;
  };
  const challengeOpen =
    onchainStatus === "PROPOSED" &&
    !oracle.challenge &&
    challengeDeadlineMs > 0 &&
    chainNow !== null && chainNow < challengeDeadlineMs;

  const isAppealReviewer =
    Boolean(walletAddress) && walletAddress === oracle.appealAuthority;
  const canReview =
    isAppealReviewer &&
    (onchainStatus === "DISPUTED" || onchainStatus === "ESCALATED");
  const isNoQuorumReview = canReview && !oracle.challenge;
  const bondEligible = Boolean(
    oracle.challenge?.bond.eligible && !oracle.challenge.bond.claimed,
  );
  const claimableMicro = BigInt(
    redemptionQuery.data?.walletPosition?.claimableMicro ?? "0",
  );
  const canRedeem =
    oracle.settlement === "VERIFIED" &&
    Boolean(walletAddress) &&
    claimableMicro > 0n;
  const availableBondFunds = walletFunds.data?.collateralMicro;


  return (
    <section className="space-y-3 rounded-md border bg-trading-surface p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Scale className="size-4 text-primary" />
          <h2 className="text-sm font-semibold">Oracle Resolution & Escrow</h2>
        </div>
        <span
          className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
            lifecycleLabel === "SETTLEMENT_MISMATCH"
              ? "border-destructive/50 bg-destructive/15 text-destructive"
              : oracle.settlement === "VERIFIED"
                ? "border-trading-yes/40 bg-trading-yes/10 text-trading-yes"
                : "border-border bg-background/60 text-muted-foreground"
          }`}
        >
          {formatLifecycleLabel(lifecycleLabel === "REDEMPTION_AVAILABLE" && !canRedeem ? "SETTLED" : lifecycleLabel)}
        </span>
      </div>

      <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Oracle council tally</dt>
          <dd className="mt-0.5 tabular-nums">
            {oracle.tallies.yes} YES · {oracle.tallies.no} NO ·{" "}
            {oracle.tallies.unknown} abstained (quorum {oracle.quorum}/
            {oracle.council.length})
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Challenge bond</dt>
          <dd className="mt-0.5 tabular-nums">
            {units(oracle.challengeBondMicro)} mUSDC
            {oracle.challenge &&
              ` · ${
                oracle.challenge.bond.claimed
                  ? "claimed"
                  : oracle.challenge.bond.disposition.toLowerCase().replaceAll("_", " ")
              }`}
          </dd>
        </div>
        {oracle.proposedOutcome && (
          <div>
            <dt className="text-muted-foreground">Proposed outcome</dt>
            <dd className="mt-0.5 font-medium">{oracle.proposedOutcome}</dd>
          </div>
        )}
        {oracle.finalOutcome && (
          <div>
            <dt className="text-muted-foreground">
              {oracle.settlement === "VERIFIED" ? "Settled outcome" : "Finalized outcome"}
            </dt>
            <dd className="mt-0.5 font-medium">
              {oracle.finalOutcome}
              {oracle.settlement === "VERIFIED" && (
                <span className="ml-1.5 text-trading-yes">(PREDICT verified)</span>
              )}
              {oracle.settlement === "MISMATCH" && (
                <span className="ml-1.5 text-destructive">(Upstream mismatch)</span>
              )}
            </dd>
          </div>
        )}
        {oracle.challengeDeadline && (
          <div>
            <dt className="text-muted-foreground">Challenge deadline</dt>
            <dd className="mt-0.5">{formatDate(oracle.challengeDeadline)}{countdown(oracle.challengeDeadline) && ` · ${countdown(oracle.challengeDeadline)}`}</dd>
          </div>
        )}
        {oracle.appealDeadline && (
          <div>
            <dt className="text-muted-foreground">Appeal deadline</dt>
            <dd className="mt-0.5">{formatDate(oracle.appealDeadline)}{countdown(oracle.appealDeadline) && ` · ${countdown(oracle.appealDeadline)}`}</dd>
          </div>
        )}
      </dl>

      {res?.vigilAudit && (
        <div
          className={`rounded border p-2.5 text-xs ${
            res.vigilAudit.settlementMismatch || res.vigilAudit.challengeRecommended
              ? "border-trading-warn/50 bg-trading-warn/10 text-foreground"
              : "border-border bg-background/50 text-muted-foreground"
          }`}
        >
          <p className="font-medium">Vigil Audit: {res.vigilAudit.summary}</p>
        </div>
      )}

      {res?.evidences && res.evidences.length > 0 && (
        <div className="space-y-1 text-xs">
          <p className="font-medium text-muted-foreground">
            Verifiable Evidence Commitments
          </p>
          {res.evidences.map((ev) => (
            <div
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background/50 px-2.5 py-1.5"
            >
              <span>
                {ev.agentId ?? ev.kind.toLowerCase().replaceAll("_", " ")} ·{" "}
                {ev.providerId}
                {ev.normalizedDecimalValue ? ` (${ev.normalizedDecimalValue})` : ""}
              </span>
              <Link
                href={`/oracle/evidence/${ev.evidenceHash}`}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
              >
                {ev.evidenceHash.slice(0, 12)}… ({ev.verified ? "verified" : "unverified"})
                <ArrowUpRight className="size-3" />
              </Link>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-3 text-xs">
        <a
          className="inline-flex items-center gap-1 text-primary hover:underline"
          href={explorer(`address/${oracle.marketRecord}`)}
          target="_blank"
          rel="noreferrer"
        >
          Oracle record <ArrowUpRight className="size-3" />
        </a>
        {oracle.challenge && (
          <a
            className="inline-flex items-center gap-1 text-primary hover:underline"
            href={explorer(`address/${oracle.challenge.address}`)}
            target="_blank"
            rel="noreferrer"
          >
            Challenge record <ArrowUpRight className="size-3" />
          </a>
        )}
        {res?.persistedResolution?.settleTxSignature && (
          <a
            className="inline-flex items-center gap-1 text-primary hover:underline"
            href={explorer(`tx/${res.persistedResolution.settleTxSignature}`)}
            target="_blank"
            rel="noreferrer"
          >
            Settlement tx <ArrowUpRight className="size-3" />
          </a>
        )}
      </div>

      {/* Minimal Human Challenge Submission (Section 25) */}
      {challengeOpen && (
        <div className="space-y-2 rounded border border-trading-warn/40 bg-background/60 p-3 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <ShieldAlert className="size-3.5 text-trading-warn" />
            Challenge Proposed Outcome ({oracle.proposedOutcome})
          </div>
          <p className="text-muted-foreground">
            Required escrow bond:{" "}
            <strong className="text-foreground">
              {units(oracle.challengeBondMicro)} mUSDC
            </strong>
            . If a timely independent review upholds the original proposal, your bond
            is forfeited to treasury. If overturned or the appeal times out, your full
            principal is refundable.
          </p>
          <textarea
            rows={2}
            aria-label="Challenge explanation"
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder="Explain why the proposed outcome contradicts the committed rules and observation (min 12 chars)…"
            className="w-full rounded border bg-background px-2.5 py-1.5 text-xs text-foreground"
          />
          <input
            type="url"
            aria-label="Public evidence link"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="Optional public HTTPS evidence reference URL"
            className="w-full rounded border bg-background px-2.5 py-1.5 text-xs text-foreground"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={
              busy ||
              !walletAddress ||
              !devnet ||
              (availableBondFunds !== undefined && BigInt(availableBondFunds) < BigInt(oracle.challengeBondMicro)) ||
              explanation.trim().length < 12
            }
            onClick={() =>
              void execute({
                kind: "submit_challenge",
                marketId,
                explanation: explanation.trim(),
                sourceReferences: sourceUrl.trim() ? [sourceUrl.trim()] : [],
              })
            }
          >
            {walletAddress
              ? `Sign & Escrow ${units(oracle.challengeBondMicro)} mUSDC Challenge`
              : "Connect Solana Devnet Wallet to Challenge"}
          </Button>
          {walletAddress && <p className="text-muted-foreground">{availableBondFunds === undefined ? "Wallet balance unavailable" : `Wallet balance ${units(availableBondFunds)} mUSDC`}</p>}
        </div>
      )}

      {/* Minimal Authorized Independent Reviewer Panel (Section 28) */}
      {canReview && (
        <div className="space-y-2 rounded border border-primary/40 bg-background/60 p-3 text-xs">
          <p className="font-semibold text-foreground">
            Authorized Appeal Authority Review
          </p>
          {isNoQuorumReview ? (
            <div className="flex gap-2">
              {(["YES", "NO"] as const).map((side) => (
                <Button
                  key={side}
                  size="xs"
                  variant={reviewOutcome === side ? "default" : "outline"}
                  onClick={() => {
                    setReviewDecision("NO_QUORUM_DECISION");
                    setReviewOutcome(side);
                  }}
                >
                  Resolve {side}
                </Button>
              ))}
            </div>
          ) : (
            <div className="flex gap-2">
              <Button
                size="xs"
                variant={
                  reviewDecision === "UPHOLD_PROPOSAL" ? "default" : "outline"
                }
                onClick={() => setReviewDecision("UPHOLD_PROPOSAL")}
              >
                Uphold {oracle.proposedOutcome}
              </Button>
              <Button
                size="xs"
                variant={
                  reviewDecision === "OVERTURN_PROPOSAL" ? "default" : "outline"
                }
                onClick={() => setReviewDecision("OVERTURN_PROPOSAL")}
              >
                Overturn to {oracle.proposedOutcome === "YES" ? "NO" : "YES"}
              </Button>
            </div>
          )}
          <textarea
            rows={2}
            value={reviewRationale}
            onChange={(e) => setReviewRationale(e.target.value)}
            placeholder="Record evidence-backed review rationale (min 12 chars)…"
            className="w-full rounded border bg-background px-2.5 py-1.5 text-xs text-foreground"
          />
          <Button
            size="sm"
            disabled={busy || !devnet || reviewRationale.trim().length < 12}
            onClick={() =>
              void execute({
                kind: "resolve_challenge",
                marketId,
                decision: isNoQuorumReview
                  ? "NO_QUORUM_DECISION"
                  : reviewDecision,
                explicitOutcome: isNoQuorumReview ? reviewOutcome : undefined,
                rationale: reviewRationale.trim(),
              })
            }
          >
            Sign Independent Review Transaction
          </Button>
        </div>
      )}

      {/* Post-Review / Post-Settlement Challenge Bond Recovery (Section 35) */}
      {bondEligible && oracle.challenge && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-trading-yes/40 bg-trading-yes/10 p-2.5 text-xs">
          <div>
            <p className="font-semibold text-foreground">
              Challenge Bond Ready ({units(oracle.challenge.bond.amountMicro)} mUSDC)
            </p>
            <p className="text-muted-foreground">
              Fixed destination:{" "}
              {oracle.challenge.bond.disposition.toLowerCase().replaceAll("_", " ")}
              {oracle.challenge.bond.beneficiary &&
                ` (${oracle.challenge.bond.beneficiary.slice(0, 6)}…${oracle.challenge.bond.beneficiary.slice(-4)})`}
            </p>
          </div>
          <Button
            size="xs"
            disabled={busy || !walletAddress || !devnet}
            onClick={() => void execute({ kind: "claim_bond", marketId })}
          >
            Claim Bond Payout
          </Button>
        </div>
      )}

      {/* Verified Upstream Winning Redemption (Section 36) */}
      {canRedeem && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-trading-yes/40 bg-trading-yes/10 p-2.5 text-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-trading-yes" />
            <div>
              <p className="font-semibold text-foreground">
                Winning {oracle.finalOutcome} Shares Redeemable
              </p>
              <p className="text-muted-foreground">
                Claimable collateral: {units(claimableMicro)} mUSDC
              </p>
            </div>
          </div>
          <Button
            size="xs"
            disabled={busy || !devnet}
            onClick={() => void execute({ kind: "claim", marketId })}
          >
            Redeem Winnings
          </Button>
        </div>
      )}

      <TransactionStatus />
    </section>
  );
}
