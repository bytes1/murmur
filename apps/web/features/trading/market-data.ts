"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { AppStage } from "@murmur/core";
import type { OutcomeSide, TradeAction } from "@murmur/market-engine";
import { getPublicEnv } from "@/lib/env";
import { listenToActivity } from "@/features/activity/stream";

export const tradingEnv = getPublicEnv();

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function tradingRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const runtime = getPublicEnv().runtimeUrl.replace(/\/+$/, "");
  const timeout = AbortSignal.timeout(18_000);
  const response = await fetch(runtime + path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? { Accept: "application/json" } : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: "no-store",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(typeof data?.error === "string" ? data.error : "The trading service is unavailable.", response.status);
  return data as T;
}

type Snapshot<T> = { data?: T; error?: string; loading: boolean; receivedAt?: number };
const idle: Snapshot<never> = { loading: true };
const entries = new Map<string, {
  value: Snapshot<unknown>; subscribers: Set<() => void>; request?: Promise<void>; updatedAt: number;
}>();

function getEntry(path: string) {
  let entry = entries.get(path);
  if (!entry) {
    entry = { value: idle, subscribers: new Set(), updatedAt: 0 };
    entries.set(path, entry);
  }
  return entry;
}

async function load(path: string) {
  const entry = getEntry(path);
  if (entry.request) return entry.request;
  entry.request = tradingRequest(path).then(
    (data) => { entry.value = { data, loading: false, receivedAt: Date.now() }; },
    (error: Error) => { entry.value = { data: entry.value.data, receivedAt: entry.value.receivedAt, error: error instanceof ApiError ? error.message : "Unable to reach the devnet runtime.", loading: false }; },
  ).finally(() => {
    entry.updatedAt = Date.now();
    entry.request = undefined;
    entry.subscribers.forEach((notify) => notify());
  });
  return entry.request;
}

export function refreshTradingData() {
  for (const [path, entry] of entries) {
    entry.updatedAt = 0;
    if (entry.subscribers.size) void load(path);
  }
}

export function useMarketEvents() {
  useEffect(() => {
    let timer: number | undefined;
    const unsubscribe = listenToActivity((events, live) => {
      if ((!live && events.length === 0) || timer !== undefined) return;
      timer = window.setTimeout(() => { timer = undefined; refreshTradingData(); }, 5000);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, []);
}

export function useTradingQuery<T>(path: string | null) {
  const snapshot = useSyncExternalStore(
    (notify) => {
      if (!path) return () => undefined;
      const entry = getEntry(path);
      entry.subscribers.add(notify);
      return () => { entry.subscribers.delete(notify); };
    },
    () => path ? (entries.get(path)?.value as Snapshot<T> | undefined) ?? idle : idle,
    () => idle,
  );
  useEffect(() => {
    if (!path) return;
    const refresh = () => {
      if (document.visibilityState === "visible" && Date.now() - getEntry(path).updatedAt >= 20_000) void load(path);
    };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [path]);
  return { ...snapshot, retry: () => { if (path) void load(path); } };
}

export function useTradingClock(interval = 5000) {
  const [clock, setClock] = useState(0);
  useEffect(() => {
    const update = () => setClock(Date.now());
    const initial = window.setTimeout(update, 0);
    const timer = window.setInterval(update, interval);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [interval]);
  return clock;
}

export type PriceSample = { yesPriceBps: number; noPriceBps: number; capturedAtUtc: string };
export type Creator = {
  id?: string;
  name: string;
  kind?: "execution_agent" | "supporting_service";
  capability?: string | null;
  solanaPublicKey: string | null;
  concordiumStatus?: string;
  concordiumVerifiedAt?: string | null;
  concordiumTokenId?: string | null;
  cardUrl?: string | null;
  active?: boolean;
};
export type MarketOverview = {
  id: string; title: string; category: string; chainAddress: string; authorityMode: string;
  tradingEndAtUtc: string; observationAtUtc: string; createdAt: string; publishedAt: string | null;
  stage: AppStage; onchainStatus: string; winningSide: number; liquidityMicro: string;
  indexedVolumeMicro?: string | null; indexedVolume24hMicro?: string | null;
  proposal: { sourceEventId: string | null; sourceEvent?: { title: string } | null; description: string; selectedMechanism: string; proposerAgent: Creator };
  snapshot: PriceSample | null;
};

export function marketWinningOutcome(market: { winningSide: number }): OutcomeSide | null {
  return market.winningSide === 1 ? "YES" : market.winningSide === 2 ? "NO" : null;
}

export function isMarketResolved(market: { onchainStatus: string; winningSide: number }): boolean {
  return market.winningSide === 1 || market.winningSide === 2 || market.onchainStatus === "SETTLED";
}

export function isMarketActive(
  market: { onchainStatus: string; winningSide: number; tradingEndAtUtc: string },
  now: number,
): boolean {
  if (isMarketResolved(market) || market.onchainStatus !== "OPEN") return false;
  return now === 0 || Date.parse(market.tradingEndAtUtc) > now;
}

export function isMarketEndingSoon(
  market: { onchainStatus: string; winningSide: number; tradingEndAtUtc: string },
  now: number,
): boolean {
  return now > 0 && isMarketActive(market, now) && Date.parse(market.tradingEndAtUtc) - now <= 24 * 60 * 60 * 1000;
}

export function isMarketSettling(
  market: { onchainStatus: string; winningSide: number; tradingEndAtUtc: string },
  now: number,
): boolean {
  return !isMarketResolved(market) && !isMarketActive(market, now);
}

export function visibleInCategory(
  market: { category: string; title: string; proposal: { description: string } },
  category: string,
): boolean {
  if (category === "trending") return true;
  if (category === "economics") {
    return market.category === "politics" && /\b(economy|economic|inflation|gdp|rates|unemployment|cpi)\b/i.test(`${market.title} ${market.proposal.description}`);
  }
  return market.category === category;
}
export type MarketDetail = Omit<MarketOverview, "proposal" | "snapshot"> & {
  sourceEvent?: { providerId: string; title: string } | null;
  paidResearchRequestId?: string | null;
  initialPrice?: { yesPriceBps: number; noPriceBps: number } | null;
  description: string; proposer: Creator & { concordiumStatus: string; concordiumVerifiedAt: string | null }; rulesHash: string; canonicalRulesText: string; mechanism: string;
  marketRecordPda?: string | null;
  resolutionRules: unknown; collateralMint: string; authorityAddress: string;
  history: PriceSample[];
  live: null | { yesPriceBps: number; noPriceBps: number; resolvedOutcome: OutcomeSide | null; liquidityMicro: string; tradingEndAtUnix: number; slot: number };
  trades: Array<{ signature: string; instructionIndex: number; innerInstructionIndex?: number; direction: string;
    amountInMicro: string; amountOutMicro: string; executedAtUtc: string; actorClass?: string; agentId?: string | null; feeMicro?: string }>;
};
export type MarketOracleState = {
  status: string;
  onchainStatus?: string;
  clockAt?: string | null;
  marketRecord: string;
  upstreamMarket?: string;
  settlement: "PENDING" | "VERIFIED" | "MISMATCH";
  settledAt?: string | null;
  finalOutcome: OutcomeSide | null;
  upstreamOutcome?: OutcomeSide | null;
  quorum: number;
  council: string[];
  tallies: { yes: number; no: number; unknown: number };
  votes?: Array<{
    address: string;
    voter: string;
    outcome: string | null;
    evidenceHash: string;
    submittedAt: string | null;
  }>;
  proposedOutcome: OutcomeSide | null;
  proposedAt: string | null;
  observationAt?: string | null;
  challengeDeadline: string | null;
  initialVoteDeadline: string | null;
  appealAuthority: string;
  appealDeadline: string | null;
  challengeBondMicro: string;
  challenge: {
    address: string;
    challenger?: string;
    evidenceHash?: string;
    reviewOutcome: string | null;
    reviewEvidenceHash?: string | null;
    bond: {
      vault?: string;
      amountMicro: string;
      disposition: string;
      beneficiary?: string | null;
      eligible: boolean;
      claimed: boolean;
      claimedAt?: string | null;
    };
  } | null;
};

export type MarketResolutionResponse = {
  marketId: string;
  stage: string;
  lifecycleLabel: string;
  redemptionAvailable: boolean;
  oracle: MarketOracleState;
  persistedResolution: null | {
    status: string;
    finalizeTxSignature: string | null;
    settleTxSignature: string | null;
  };
  evidences: Array<{
    id: string;
    kind: string;
    evidenceHash: string;
    verified: boolean;
    providerId: string;
    agentId: string | null;
    wallet: string | null;
    normalizedDecimalValue: string | null;
    observedAtUtc: string;
  }>;
  vigilAudit: null | {
    summary: string;
    challengeRecommended: boolean;
    settlementMismatch: boolean;
    anomalies: string[];
  };
};

export type MarketRedemptionResponse = {
  marketId: string;
  settlement: "PENDING" | "VERIFIED" | "MISMATCH";
  winningOutcome: OutcomeSide | null;
  redemptionAvailable: boolean;
  walletPosition: null | {
    wallet: string;
    yesSharesMicro: string;
    noSharesMicro: string;
    claimableMicro: string;
  };
};
export type Quote = {
  side: OutcomeSide; action: TradeAction; amountInMicro: string; expectedOutMicro: string;
  minOutMicro: string; feeMicro: string; priceBeforeBps: number; priceAfterBps: number;
  priceImpactBps: number; quotedAtUnix: number;
};
export type WalletFunds = {
  solLamports: string; collateralMicro: string; hasCollateralAccount: boolean; network: "devnet"; retryAt: number | null; qaEligible: boolean; openQaTrading?: boolean;
};
export type PositionSummary = {
  id: string; title: string; category: string; stage: AppStage; tradingEndAtUtc: string;
  onchainStatus: string;
  yesSharesMicro: string; noSharesMicro: string; claimableMicro: string;
  lastPrice: { yesPriceBps: number; noPriceBps: number } | null;
};

export function explorer(path: string) {
  return `https://explorer.solana.com/${path}?cluster=devnet`;
}
