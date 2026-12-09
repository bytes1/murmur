import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { TrustFault } from "@murmur/concordium";
import { EXECUTION_AGENTS, hashCanonicalJson } from "@murmur/core";
import { readPublicActivityEventsAfter } from "@murmur/database";
import { ESPN_SPORTS_MAX_DELAY_SECONDS } from "@murmur/data-providers";
import { deriveSolanaKeypairFromMasterSeed } from "@murmur/solana/server";
import type { BootAssertionResult } from "../apps/runtime/src/agents/boot-assertions";
import type { Keeper } from "../apps/runtime/src/agents/keeper";
import type { RuntimeConfig } from "../apps/runtime/src/config";
import type { MurmurDurableScheduler } from "../apps/runtime/src/scheduler/boss";
import {
  AccountAddress,
  AUTH_HEADER,
  assertBudget,
  CCD_ASSET_IDENTIFIER,
  CommerceError,
  CONCORDIUM_TESTNET_CAIP2,
  ConcordiumServerScheme as ServerScheme,
  createCommerceIdentity,
  createCommerceReadApi,
  createCommerceRepository,
  createCommerceService,
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
  encodePaymentSignatureHeader,
  parseCommerceConfig,
  purchaseConfig,
  SAGE_CARD_SCHEMA,
  SAGE_SERVICE,
  sha256,
  USDR_TOKEN_ID,
  type CommerceChain,
  type PaymentPayload,
  type PaymentRequirements,
} from "../apps/runtime/src/commerce";
import { createMarketWorkflow } from "../apps/runtime/src/workflows/index";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { questionTemplates, WorkflowBlocked } from "../apps/runtime/src/workflows/proposals";
import { normalizeActivity } from "../apps/web/features/activity/activity";
import { routeActivity } from "../apps/web/features/village/activity/router";

const TEST_SEED_BASE64 = Buffer.alloc(64, 0x3b).toString("base64");
const ATLAS_ADDR = AccountAddress.fromBuffer(Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toString();
const SAGE_ADDR = AccountAddress.fromBuffer(Uint8Array.from({ length: 32 }, (_, i) => i + 41)).toString();
const SPONSOR_ADDR = AccountAddress.fromBuffer(Uint8Array.from({ length: 32 }, (_, i) => i + 81)).toString();
const SAMPLE_TX_HASH = "a".repeat(64);
const SAMPLE_NONCE = "7";
const ORIGIN = "https://murmur-qa.example.com";

function makeSageCard(receivingAccount = SAGE_ADDR) {
  const raw = JSON.stringify({
    schema: SAGE_CARD_SCHEMA,
    agentId: "sage",
    network: CONCORDIUM_TESTNET_CAIP2,
    receivingAccount,
    service: SAGE_SERVICE.id,
    version: SAGE_SERVICE.version,
    capability: "SERVICE_PROVIDE",
    endpoint: SAGE_SERVICE.endpoint,
  });
  return { raw, sha256: createHash("sha256").update(raw, "utf8").digest("hex") };
}

function makeRuntimeConfig(overrides: Partial<RuntimeConfig> = {}): RuntimeConfig {
  return {
    port: 4000,
    appStage: "qa",
    appOrigin: ORIGIN,
    allowedOrigin: ORIGIN,
    orbitflareRpcUrl: "https://devnet.rpc.orbitflare.com?api_key=test",
    orbitflareWsUrl: null,
    solanaDevnetGenesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    database: {
      pooledUrl: "postgresql://test",
      directUrl: "postgresql://test",
      pgBossSchema: "pgboss",
    },
    autonomousExecutionEnabled: false,
    qaAllowlist: [],
    agentMasterSeedBase64: TEST_SEED_BASE64,
    agentDerivationVersion: 1,
    ...overrides,
  };
}

function makeBootAssertion(): BootAssertionResult {
  const atlas = EXECUTION_AGENTS.find((a) => a.id === "atlas")!;
  const wallet = deriveSolanaKeypairFromMasterSeed(TEST_SEED_BASE64, atlas.derivationIndex!, 1).keypair.publicKey.toBase58();
  return {
    mode: "verified_ready",
    checkedAtUtc: new Date().toISOString(),
    derivationVersion: 1,
    schedulingEnabled: true,
    verifiedAgents: 7,
    missingDbAgents: [],
    mismatches: [],
    derivedWallets: { atlas: wallet },
  };
}

function makeEnv(cardHash: string, overrides: Record<string, string | undefined> = {}) {
  return {
    AGENT_RESEARCH_MODE: "paid",
    ENABLE_AGENT_SERVICE_PAYMENTS: "true",
    CONCORDIUM_NETWORK: "testnet",
    X402_PAYMENT_NETWORK: CONCORDIUM_TESTNET_CAIP2,
    X402_PAYMENT_ASSET: USDR_TOKEN_ID,
    X402_RESOURCE_ORIGIN: ORIGIN,
    ATLAS_CONCORDIUM_PAYMENT_ACCOUNT: ATLAS_ADDR,
    SAGE_CONCORDIUM_RECEIVING_ACCOUNT: SAGE_ADDR,
    X402_SPONSOR_ACCOUNT: SPONSOR_ADDR,
    ATLAS_CONCORDIUM_WALLET_EXPORT_JSON: '{"placeholder":"server-only-fixture"}',
    X402_SPONSOR_WALLET_EXPORT_JSON: '{"placeholder":"server-only-fixture"}',
    SAGE_CONCORDIUM_REGISTRY_TOKEN_ID: "42",
    SAGE_COMMERCE_CARD_SHA256: cardHash,
    SAGE_RESEARCH_SERVICE_PRICE_ATOMIC: "10000",
    MAX_AGENT_SERVICE_PAYMENT_ATOMIC: "100000",
    MAX_AGENT_DAILY_SERVICE_SPEND_ATOMIC: "2000000",
    MAX_COMMERCE_SPONSOR_FEE_MICROCCD: "250000",
    MAX_DAILY_COMMERCE_SPONSOR_FEE_MICROCCD: "5000000",
    ...overrides,
  };
}

async function makeFutureEvent() {
  const now = Date.now();
  const observationMs = Math.ceil((now + 450_000) / 900_000) * 900_000;
  const tradingEndMs = observationMs - 60_000;
  const observation = new Date(observationMs).toISOString();
  const tradingEnd = new Date(tradingEndMs).toISOString();
  const refTime = new Date(now - 60_000).toISOString();
  const histTime = new Date(now - 5 * 60_000).toISOString();
  const event = {
    eventId: `crypto:BTC/USD:${observationMs / 1000}`,
    providerId: "coinbase-exchange" as const,
    category: "crypto" as const,
    title: "BTC/USD 5m close test event",
    sourceIdentifier: "BTC-USD",
    subject: "BTC/USD",
    observationTimestampUtc: observation,
    tradingEndAtUtc: tradingEnd,
    observationSelection: "EXACT_CANDLE_CLOSE" as const,
    maxObservationDelaySeconds: 0,
    referenceKind: "observed" as const,
    reference: {
      sourceUrl: "https://api.exchange.coinbase.com/products/BTC-USD/candles",
      value: "46473.87",
      unit: "USD" as const,
      observedAtUtc: refTime,
      rawBytesSha256: "1".repeat(64),
    },
    historicalCheck: {
      sourceUrl: "https://api.exchange.coinbase.com/products/BTC-USD/candles",
      value: "46390.10",
      unit: "USD" as const,
      observedAtUtc: histTime,
      rawBytesSha256: "2".repeat(64),
    },
  };
  const hash = (await hashCanonicalJson(event)).sha256;
  const sourceEventId = `source:${hash}`;
  return { event, hash, sourceEventId };
}

async function makeFutureSportsEvent() {
  const now = Date.now();
  const kickoff = now + 86_400_000;
  const scoreboard = "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard";
  const event = {
    eventId: "sports:epl:401937103",
    providerId: "espn-scoreboard" as const,
    category: "sports" as const,
    title: "EPL: Fulham vs Brentford",
    sourceIdentifier: "soccer/eng.1:401937103:1",
    subject: "Fulham vs Brentford",
    observationTimestampUtc: new Date(kickoff + 3 * 3_600_000).toISOString(),
    tradingEndAtUtc: new Date(kickoff - 300_000).toISOString(),
    observationSelection: "MATCH_FINAL_RESULT" as const,
    maxObservationDelaySeconds: ESPN_SPORTS_MAX_DELAY_SECONDS,
    referenceKind: "forecast" as const,
    reference: { sourceUrl: scoreboard + "/401937103", value: "0.5", unit: "WIN",
      observedAtUtc: new Date(kickoff).toISOString(), rawBytesSha256: "1".repeat(64) },
    historicalCheck: { sourceUrl: scoreboard, value: "0", unit: "WIN",
      observedAtUtc: new Date(now).toISOString(), rawBytesSha256: "2".repeat(64) },
  };
  const hash = (await hashCanonicalJson(event)).sha256;
  return { event, hash, sourceEventId: `source:${hash}` };
}

function createFakeDb(seed: {
  sourceEvent: { id: string; rawPayloadJson: unknown; rawPayloadSha256: string; title: string; providerId: string; observationAtUtc: Date; tradingEndAtUtc: Date };
  task: Record<string, unknown>;
  advisoryLocked?: boolean;
}) {
  const commerceRows = new Map<string, Record<string, unknown>>();
  const nonces = new Set<string>();
  const tasks = new Map<string, Record<string, unknown>>([[String(seed.task.id), { ...seed.task }]]);
  const proposals = new Map<string, Record<string, unknown>>();
  const activities = new Map<string, Record<string, unknown>>();
  let seq = 0n;
  let clockTick = 1;
  let advisoryLocked = seed.advisoryLocked ?? true;

  function matchesWhere(row: Record<string, unknown>, where: Record<string, unknown> = {}): boolean {
    for (const [key, cond] of Object.entries(where)) {
      if (key === "OR" && Array.isArray(cond)) {
        if (!cond.some((sub) => matchesWhere(row, sub as Record<string, unknown>))) return false;
        continue;
      }
      const value = row[key];
      if (cond === null || typeof cond !== "object" || cond instanceof Date) {
        if (value instanceof Date && cond instanceof Date) {
          if (value.getTime() !== cond.getTime()) return false;
        } else if (value !== cond) {
          return false;
        }
        continue;
      }
      const ops = cond as Record<string, unknown>;
      if ("not" in ops) {
        if (ops.not === null ? value === null || value === undefined : value === ops.not) return false;
      }
      if ("in" in ops && Array.isArray(ops.in) && !ops.in.includes(value)) return false;
      if ("gt" in ops && ops.gt instanceof Date) {
        if (!(value instanceof Date) || value.getTime() <= ops.gt.getTime()) return false;
      }
      if ("gte" in ops && ops.gte instanceof Date) {
        if (!(value instanceof Date) || value.getTime() < ops.gte.getTime()) return false;
      }
      if ("lte" in ops && ops.lte instanceof Date) {
        if (!(value instanceof Date) || value.getTime() > ops.lte.getTime()) return false;
      }
    }
    return true;
  }

  function applyData(row: Record<string, unknown>, data: Record<string, unknown>) {
    const next = { ...row };
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === "object" && "increment" in v) {
        next[k] = Number(next[k] ?? 0) + Number((v as { increment: number }).increment);
      } else if (v && typeof v === "symbol") {
        next[k] = null;
      } else if (v !== undefined) {
        next[k] = v;
      }
    }
    next.updatedAt = new Date(Date.now() + clockTick++);
    return next;
  }

  const prisma = {
    $queryRaw: async () => [{ locked: advisoryLocked }],
    $transaction: async <T>(fn: (tx: typeof prisma) => Promise<T>) => fn(prisma),
    sourceEvent: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === seed.sourceEvent.id ? seed.sourceEvent : null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        if (where.id !== seed.sourceEvent.id) throw new Error(`Missing sourceEvent ${where.id}`);
        return seed.sourceEvent;
      },
      findMany: async ({ where }: { where: { id?: { in?: string[] } } }) =>
        !where.id?.in || where.id.in.includes(seed.sourceEvent.id) ? [seed.sourceEvent] : [],
    },
    agentTask: {
      findUnique: async ({ where }: { where: { id?: string; idempotencyKey?: string } }) => {
        for (const t of tasks.values()) {
          if (where.id && t.id === where.id) return { ...t };
          if (where.idempotencyKey && t.idempotencyKey === where.idempotencyKey) return { ...t };
        }
        return null;
      },
      findMany: async () => [...tasks.values()].map((t) => ({ ...t })),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = tasks.get(where.id);
        if (!existing) throw new Error(`Missing agentTask ${where.id}`);
        const updated = applyData(existing, data);
        tasks.set(where.id, updated);
        return { ...updated };
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, row] of tasks) {
          if (matchesWhere(row, where)) {
            tasks.set(id, applyData(row, data));
            count += 1;
          }
        }
        return { count };
      },
    },
    commerceRequest: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const found = commerceRows.get(where.id);
        return found ? { ...found } : null;
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const found = commerceRows.get(where.id);
        if (!found) throw new Error(`Missing commerceRequest ${where.id}`);
        return { ...found };
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        for (const row of commerceRows.values()) {
          if (matchesWhere(row, where)) {
            const prop = [...proposals.values()].find((p) => p.paidResearchRequestId === row.id) ?? null;
            return { ...row, sourceEvent: seed.sourceEvent, proposal: prop ? { id: prop.id, title: prop.title, market: null } : null };
          }
        }
        return null;
      },
      findMany: async ({ where, take }: { where?: Record<string, unknown>; take?: number }) => {
        const out = [...commerceRows.values()]
          .filter((row) => matchesWhere(row, where))
          .map((row) => {
            const prop = [...proposals.values()].find((p) => p.paidResearchRequestId === row.id) ?? null;
            return { ...row, sourceEvent: seed.sourceEvent, proposal: prop ? { id: prop.id, title: prop.title, market: null } : null };
          });
        return take ? out.slice(0, take) : out;
      },
      upsert: async ({ where, create }: { where: { id: string }; update: Record<string, unknown>; create: Record<string, unknown> }) => {
        const existing = commerceRows.get(where.id);
        if (existing) return { ...existing };
        const now = new Date(Date.now() + clockTick++);
        const created = {
          status: "REQUESTED",
          fundingAuthorizedUntil: null,
          quoteExpiresAt: null,
          reservedAt: null,
          signedPayment: null,
          signedPaymentHash: null,
          transactionHash: null,
          transactionExpiresAt: null,
          senderNonce: null,
          finalizedAt: null,
          sponsorFeeAtomic: null,
          reportJson: null,
          reportHash: null,
          deliveredAt: null,
          attempts: 0,
          nextAttemptAt: null,
          reason: null,
          createdAt: now,
          updatedAt: now,
          ...create,
        };
        commerceRows.set(where.id, created);
        return { ...created };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = tasks.get(where.id);
        if (!existing) throw new Error(`Missing agentTask ${where.id}`);
        const updated = applyData(existing, data);
        tasks.set(where.id, updated);
        return { ...updated };
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, row] of commerceRows) {
          if (matchesWhere(row, where)) {
            commerceRows.set(id, applyData(row, data));
            count += 1;
          }
        }
        return { count };
      },
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        [...commerceRows.values()].filter((row) => matchesWhere(row, where)).length,
      aggregate: async ({ where, _sum }: { where?: Record<string, unknown>; _sum: { amountAtomic?: boolean; sponsorFeeAtomic?: boolean } }) => {
        const matching = [...commerceRows.values()].filter((row) => matchesWhere(row, where));
        return {
          _sum: {
            amountAtomic: _sum.amountAtomic ? matching.reduce((acc, r) => acc + ((r.amountAtomic as bigint | null) ?? 0n), 0n) : null,
            sponsorFeeAtomic: _sum.sponsorFeeAtomic ? matching.reduce((acc, r) => acc + ((r.sponsorFeeAtomic as bigint | null) ?? 0n), 0n) : null,
          },
        };
      },
      groupBy: async ({ by, where }: { by: string[]; where?: Record<string, unknown> }) => {
        const matching = [...commerceRows.values()].filter((row) => matchesWhere(row, where));
        const groups = new Map<string, { key: Record<string, unknown>; rows: Record<string, unknown>[] }>();
        for (const row of matching) {
          const k = JSON.stringify(by.map((f) => row[f]));
          const entry = groups.get(k) ?? { key: Object.fromEntries(by.map((f) => [f, row[f]])), rows: [] };
          entry.rows.push(row);
          groups.set(k, entry);
        }
        return [...groups.values()].map(({ key, rows }) => ({
          ...key,
          _sum: { amountAtomic: rows.reduce((acc, r) => acc + ((r.amountAtomic as bigint | null) ?? 0n), 0n) },
          _count: { _all: rows.length },
        }));
      },
    },
    commerceRequestNonce: {
      createMany: async ({ data }: { data: Array<{ hash: string; expiresAt: Date }> }) => {
        let count = 0;
        for (const item of data) {
          if (!nonces.has(item.hash)) {
            nonces.add(item.hash);
            count += 1;
          }
        }
        return { count };
      },
      deleteMany: async () => ({ count: 0 }),
    },
    marketProposal: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        [...proposals.values()].find((p) => matchesWhere(p, where)) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = `prop_${proposals.size + 1}`;
        const row = { id, ...data };
        proposals.set(id, row);
        return row;
      },
    },
    agentDecision: {
      create: async ({ data }: { data: Record<string, unknown> }) => data,
    },
    activityEvent: {
      upsert: async ({ where, create }: { where: { eventId: string }; create: Record<string, unknown> }) => {
        if (!activities.has(where.eventId)) {
          seq += 1n;
          activities.set(where.eventId, { id: `act_${seq}`, sequence: seq, createdAt: new Date(), txSignature: null, marketId: null, ...create });
        }
        return activities.get(where.eventId);
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        seq += 1n;
        const row = { id: `act_${seq}`, sequence: seq, createdAt: new Date(), txSignature: null, marketId: null, ...data };
        activities.set(String(data.eventId), row);
        return row;
      },
      findMany: async () => [...activities.values()],
    },
  };

  return {
    db: { prisma } as unknown as import("@murmur/database").MurmurDatabase,
    commerceRows,
    tasks,
    proposals,
    activities,
    nonces,
    setAdvisoryLocked(next: boolean) {
      advisoryLocked = next;
    },
  };
}

function makeFakeChain(opts: {
  asset?: string;
  decimals?: number;
  payerBalance?: bigint;
  settleBehavior?: "confirm" | "timeout_after_submit" | "reject_before_submit" | "expired_after_submit";
  receiptOverride?: () => Promise<
    | { status: "finalized"; success: boolean; sponsorFee: bigint; finalizedAt: Date }
    | { status: "expired" }
    | { status: "pending" }
  >;
} = {}) {
  const server = new ServerScheme();
  let signCalls = 0;
  let settleCalls = 0;
  let currentReceiptStatus: "finalized" | "pending" | "expired" =
    opts.settleBehavior === "timeout_after_submit" ? "pending" :
      opts.settleBehavior === "expired_after_submit" ? "expired" : "finalized";

  const chain: CommerceChain = {
    assertTestnet: vi.fn(async () => ({ protocolVersion: 10n }) as never),
    account: vi.fn(async () => ({}) as never),
    balance: vi.fn(async () => opts.payerBalance ?? 1_000_000n),
    decimals: vi.fn(async () => opts.decimals ?? 6),
    checkParticipants: vi.fn(async () => ({ precision: opts.decimals ?? 6, payerBalance: opts.payerBalance ?? 1_000_000n })),
    requirements: vi.fn(async (input) => {
      const price = await server.parsePrice({ amount: input.amountAtomic.toString(), asset: input.asset }, CONCORDIUM_TESTNET_CAIP2);
      return server.enhancePaymentRequirements(
        {
          scheme: SAGE_SERVICE.scheme,
          network: SAGE_SERVICE.network,
          asset: price.asset,
          amount: price.amount,
          payTo: input.recipientAccount,
          maxTimeoutSeconds: 90,
          extra: { requestId: input.id, requestHash: input.requestHash, expiresAt: input.quoteExpiresAt?.toISOString() },
        },
        { x402Version: 2, scheme: SAGE_SERVICE.scheme, network: SAGE_SERVICE.network, extra: { feePayer: input.sponsorAccount } },
        [],
      );
    }),
    sign: vi.fn(async (requirements: PaymentRequirements) => {
      signCalls += 1;
      const expiryUnix = Math.floor(Date.now() / 1000) + 60;
      return {
        payload: {
          x402Version: 2,
          payload: {
            signedTransaction: {
              version: 1,
              header: {
                sender: ATLAS_ADDR,
                sponsor: { address: requirements.extra?.feePayer },
                nonce: Number(SAMPLE_NONCE),
                expiry: expiryUnix,
              },
            },
          },
        } as unknown as Pick<PaymentPayload, "x402Version" | "payload">,
        nonce: SAMPLE_NONCE,
        expiry: new Date(expiryUnix * 1000),
      };
    }),
    settle: vi.fn(async (_payload, _accepted, beforeSubmit) => {
      settleCalls += 1;
      if (opts.settleBehavior === "reject_before_submit") {
        throw new CommerceError("PAYMENT_VERIFICATION_FAILED");
      }
      await beforeSubmit(SAMPLE_TX_HASH, 42_000n);
      if (opts.settleBehavior === "timeout_after_submit" || opts.settleBehavior === "expired_after_submit") {
        throw new Error("FACILITATOR_RPC_TIMEOUT");
      }
      return {
        success: true,
        network: CONCORDIUM_TESTNET_CAIP2,
        transaction: SAMPLE_TX_HASH,
        payer: ATLAS_ADDR,
      };
    }),
    receipt: vi.fn(async () => {
      if (opts.receiptOverride) return opts.receiptOverride();
      if (currentReceiptStatus === "pending") return { status: "pending" as const };
      if (currentReceiptStatus === "expired") return { status: "expired" as const };
      return { status: "finalized" as const, success: true, sponsorFee: 31_500n, finalizedAt: new Date() };
    }),
  };

  return {
    chain,
    getSignCalls: () => signCalls,
    getSettleCalls: () => settleCalls,
    setReceiptStatus(next: "finalized" | "pending" | "expired") {
      currentReceiptStatus = next;
    },
  };
}

function makeFakeScheduler(): MurmurDurableScheduler {
  const enqueued: Array<{ queue: string; key: string; payload: unknown }> = [];
  return {
    enqueueDeduplicated: vi.fn(async (queue: string, key: string, payload: unknown) => {
      enqueued.push({ queue, key, payload });
      return `job:${queue}:${key}`;
    }),
    registerWorker: vi.fn(async () => undefined),
    boss: { schedule: vi.fn(async () => undefined) },
  } as unknown as MurmurDurableScheduler;
}

describe("Part 14: Concordium x402 agent commerce & service economy", () => {
  it("validates testnet-only commerce config, distinct accounts, supported assets, and budget hierarchy", () => {
    const card = makeSageCard();
    const parsed = parseCommerceConfig(makeEnv(card.sha256), ORIGIN);
    const active = purchaseConfig(parsed);
    expect(active.asset).toBe(USDR_TOKEN_ID);
    expect(active.payer).toBe(ATLAS_ADDR);
    expect(active.recipient).toBe(SAGE_ADDR);
    expect(active.sponsor).toBe(SPONSOR_ADDR);
    expect(active.price).toBe(10_000n);

    const ccdParsed = parseCommerceConfig(makeEnv(card.sha256, { X402_PAYMENT_ASSET: CCD_ASSET_IDENTIFIER }), ORIGIN);
    expect(ccdParsed.asset).toBe("CCD");

    expect(() => parseCommerceConfig(makeEnv(card.sha256, { CONCORDIUM_NETWORK: "mainnet" }), ORIGIN))
      .toThrowError("CONCORDIUM_TESTNET_REQUIRED");
    expect(() => parseCommerceConfig(makeEnv(card.sha256, { X402_PAYMENT_ASSET: "FAKEUSD" }), ORIGIN))
      .toThrowError("UNSUPPORTED_COMMERCE_ASSET");
    expect(() => parseCommerceConfig(makeEnv(card.sha256, { X402_FACILITATOR_URL: "https://evil.example" }), ORIGIN))
      .toThrowError("COMMERCE_REQUIRES_LOCAL_FACILITATOR");
    expect(() => parseCommerceConfig(makeEnv(card.sha256, { SAGE_CONCORDIUM_RECEIVING_ACCOUNT: ATLAS_ADDR }), ORIGIN))
      .toThrowError("COMMERCE_ACCOUNTS_MUST_BE_DISTINCT");
    expect(() => parseCommerceConfig(makeEnv(card.sha256, { SAGE_RESEARCH_SERVICE_PRICE_ATOMIC: "500000" }), ORIGIN))
      .toThrowError("INVALID_COMMERCE_BUDGET");
  });

  it("enforces deterministic spending limits, single-active-payment locking, and sponsor daily fee cap", async () => {
    expect(() => assertBudget(100_001n, 1_000_000n, 0n, 100_000n, 2_000_000n)).toThrowError("SERVICE_PAYMENT_LIMIT");
    expect(() => assertBudget(50_000n, 1_000_000n, 1_960_000n, 100_000n, 2_000_000n)).toThrowError("SERVICE_DAILY_LIMIT");
    expect(() => assertBudget(50_000n, 10_000n, 0n, 100_000n, 2_000_000n)).toThrowError("INSUFFICIENT_SERVICE_BALANCE");

    const card = makeSageCard();
    const config = parseCommerceConfig(makeEnv(card.sha256), ORIGIN);
    const ev = await makeFutureEvent();
    const fake = createFakeDb({
      sourceEvent: { id: ev.sourceEventId, rawPayloadJson: ev.event, rawPayloadSha256: ev.hash, title: ev.event.title, providerId: ev.event.providerId, observationAtUtc: new Date(ev.event.observationTimestampUtc), tradingEndAtUtc: new Date(ev.event.tradingEndAtUtc) },
      task: { id: "t1", jobName: "murmur.market.pipeline", idempotencyKey: `market:workflow:${ev.sourceEventId}`, status: "DISCOVERED", payloadJson: { stage: "qa", sourceEventId: ev.sourceEventId }, resultJson: {} },
    });
    const repo = createCommerceRepository(fake.db.prisma, config);
    const now = new Date();
    const baseRow = {
      id: "1".repeat(64),
      stage: "qa",
      sourceEventId: ev.sourceEventId,
      serviceId: SAGE_SERVICE.id,
      serviceVersion: SAGE_SERVICE.version,
      buyerAgentId: "atlas",
      providerAgentId: "sage",
      requestHash: "2".repeat(64),
      eventHash: ev.hash,
      network: CONCORDIUM_TESTNET_CAIP2,
      scheme: "exact",
      asset: USDR_TOKEN_ID,
      decimals: 6,
      amountAtomic: 10_000n,
      payerAccount: ATLAS_ADDR,
      recipientAccount: SAGE_ADDR,
      sponsorAccount: SPONSOR_ADDR,
      status: "PAYMENT_REQUIRED",
      fundingAuthorizedUntil: new Date(now.getTime() + 60_000),
      quoteExpiresAt: new Date(now.getTime() + 60_000),
      updatedAt: now,
    };
    fake.commerceRows.set(baseRow.id, baseRow);
    // Advisory lock busy rejects immediately
    fake.setAdvisoryLocked(false);
    await expect(repo.reserve(baseRow as never, 1_000_000n, now)).rejects.toThrowError("COMMERCE_RESERVATION_BUSY");

    // Existing active payment on same payer rejects concurrent reservation
    fake.setAdvisoryLocked(true);
    fake.commerceRows.set("9".repeat(64), { ...baseRow, id: "9".repeat(64), status: "SETTLEMENT_PENDING" });
    await expect(repo.reserve(baseRow as never, 1_000_000n, now)).rejects.toThrowError("COMMERCE_ACCOUNT_ALREADY_RESERVED");

    // Sponsor daily fee cap rejects beforeSubmit
    fake.commerceRows.delete("9".repeat(64));
    fake.commerceRows.set("8".repeat(64), { ...baseRow, id: "8".repeat(64), status: "PAYMENT_FINALIZED", finalizedAt: now, sponsorFeeAtomic: 4_900_000n });
    const verifying = { ...baseRow, status: "PAYMENT_VERIFYING", transactionHash: null, transactionExpiresAt: new Date(now.getTime() + 60_000) };
    fake.commerceRows.set(baseRow.id, verifying);
    await expect(repo.beforeSubmit(verifying as never, SAMPLE_TX_HASH, 200_000n, now)).rejects.toThrowError("SPONSOR_DAILY_FEE_LIMIT");
  });

  it.each(["crypto", "sports"])("executes the full x402 and proposal lifecycle for %s and blocks replay", async (category) => {
    const card = makeSageCard();
    const config = parseCommerceConfig(makeEnv(card.sha256), ORIGIN);
    const runtime = makeRuntimeConfig();
    const boot = makeBootAssertion();
    const ev = category === "sports" ? await makeFutureSportsEvent() : await makeFutureEvent();
    const task = {
      id: "task_1",
      jobName: "murmur.market.pipeline",
      idempotencyKey: `market:workflow:${ev.sourceEventId}`,
      agentId: "sage",
      status: "RESEARCHING",
      stage: "qa",
      payloadJson: { stage: "qa", sourceEventId: ev.sourceEventId },
      resultJson: {},
      attempts: 0,
      scheduledFor: null,
      updatedAt: new Date(),
    };
    const fake = createFakeDb({
      sourceEvent: { id: ev.sourceEventId, rawPayloadJson: ev.event, rawPayloadSha256: ev.hash, title: ev.event.title, providerId: ev.event.providerId, observationAtUtc: new Date(ev.event.observationTimestampUtc), tradingEndAtUtc: new Date(ev.event.tradingEndAtUtc) },
      task,
    });
    const { chain, getSignCalls, getSettleCalls } = makeFakeChain();
    const identity = createCommerceIdentity(config, runtime, { config: { owner: ATLAS_ADDR } } as unknown as Keeper, boot);
    const participantTokens = { atlasToken: "11", sageToken: "42" };
    const verifiedIdentity = {
      ...identity,
      verifyParticipants: vi.fn(async () => participantTokens)
        .mockResolvedValueOnce(participantTokens)
        .mockResolvedValueOnce(participantTokens)
        .mockRejectedValueOnce(new TrustFault("REGISTRY_REQUEST_FAILED")),
    };
    const model = {
      id: "google/gemini-test-fixture",
      research: vi.fn(async () => ({
        summary: "A future result is unavailable.",
        uncertainties: ["Fixture model mistakes future data for unavailable evidence."],
        confidenceBps: 7200,
        suitable: false,
      })),
      propose: vi.fn(async () => ({
        question: questionTemplates(ev.event).GT,
        comparison: "GT" as const,
        initialProbabilityBps: 5200,
        liquidityMicro: "50000000",
        preferredMechanism: "AMM" as const,
        mechanismReason: "Binary pm-AMM is the supported mechanism.",
        confidenceBps: 7200,
      })),
    };
    const scheduler = makeFakeScheduler();
    const workflowCfg = parseWorkflowConfig({ ENABLE_EVENT_DISCOVERY: "true" });
    const service = createCommerceService({
      db: fake.db,
      runtime,
      config,
      chain,
      identity: verifiedIdentity,
      workflow: workflowCfg,
      model,
      scheduler,
    });

    // Paid mode must NOT silently fall back before report is delivered
    await expect(service.consume(ev.sourceEventId)).rejects.toBeInstanceOf(WorkflowBlocked);

    // 1. Authorize purchase
    const auth = await service.authorize(ev.sourceEventId);
    expect(auth.status).toBe("REQUESTED");

    // 2. Run full x402 payment & delivery workflow
    await service.run(auth.requestId);
    const delivered = fake.commerceRows.get(auth.requestId)!;
    expect(delivered.status).toBe("SERVICE_DELIVERED");
    expect(delivered.quoteExpiresAt).toEqual(delivered.fundingAuthorizedUntil);
    expect(delivered.transactionHash).toBe(SAMPLE_TX_HASH);
    expect(delivered.sponsorFeeAtomic).toBe(31_500n);
    expect(typeof delivered.reportHash).toBe("string");
    expect(verifiedIdentity.verifyParticipants).toHaveBeenCalledTimes(4);
    expect(getSignCalls()).toBe(1);
    expect(getSettleCalls()).toBe(1);

    // 3. Re-requesting already purchased report recovers HTTP 200 + PAYMENT-RESPONSE without re-charging
    const body = { requestId: auth.requestId, sourceEventId: ev.sourceEventId };
    const rawBody = JSON.stringify(body);
    const freshProof = verifiedIdentity.sign(body, rawBody, null);
    const recoveryRes = await service.routes.request(config.resourceUrl, {
      method: "POST",
      body: rawBody,
      headers: { "Content-Type": "application/json", [AUTH_HEADER]: freshProof },
    });
    expect(recoveryRes.status).toBe(200);
    const responseHeader = recoveryRes.headers.get("PAYMENT-RESPONSE");
    expect(responseHeader).toBeTruthy();
    const decodedReceipt = decodePaymentResponseHeader(responseHeader!);
    expect(decodedReceipt.success).toBe(true);
    expect(decodedReceipt.transaction).toBe(SAMPLE_TX_HASH);
    expect(decodedReceipt.network).toBe(CONCORDIUM_TESTNET_CAIP2);
    const recoveredJson = await recoveryRes.json() as { reportHash: string };
    expect(recoveredJson.reportHash).toBe(delivered.reportHash);
    expect(getSettleCalls()).toBe(1);

    // 4. Replaying the exact same proof nonce is rejected with 409 SERVICE_PROOF_REPLAYED
    const replayRes = await service.routes.request(config.resourceUrl, {
      method: "POST",
      body: rawBody,
      headers: { "Content-Type": "application/json", [AUTH_HEADER]: freshProof },
    });
    expect(replayRes.status).toBe(409);
    expect(await replayRes.json()).toEqual({ error: "SERVICE_PROOF_REPLAYED" });

    // 5. Tampered payment header against an already delivered purchase is rejected (409)
    const bogusPayment = encodePaymentSignatureHeader({
      x402Version: 2,
      payload: { tampered: true },
      resource: { url: config.resourceUrl, description: SAGE_SERVICE.name, mimeType: "application/json" },
      accepted: { scheme: "exact", network: CONCORDIUM_TESTNET_CAIP2, asset: USDR_TOKEN_ID, amount: "1", payTo: SAGE_ADDR, maxTimeoutSeconds: 90, extra: {} },
    });
    const tamperedRes = await service.routes.request(config.resourceUrl, {
      method: "POST",
      body: rawBody,
      headers: {
        "Content-Type": "application/json",
        [AUTH_HEADER]: verifiedIdentity.sign(body, rawBody, bogusPayment),
        "PAYMENT-SIGNATURE": bogusPayment,
      },
    });
    expect(tamperedRes.status).toBe(409);

    // 6. Duplicate authorize call returns existing purchased request without re-enqueueing
    const dupAuth = await service.authorize(ev.sourceEventId);
    expect(dupAuth.status).toBe("SERVICE_DELIVERED");
    expect(dupAuth.jobId).toBeNull();

    // 7. Part 07 market workflow consumes paid report, links paidResearchRequestId on proposal, and marks SERVICE_CONSUMED
    const marketWorkflow = createMarketWorkflow({
      db: fake.db,
      config: workflowCfg,
      stage: "qa",
      model,
      paidResearch: service.consume,
      finance: {
        authorize: vi.fn(async () => { throw new WorkflowBlocked("TEST_STOP_AFTER_APPROVAL"); }),
      } as never,
    });
    await marketWorkflow.run(task.id);
    const consumedRow = fake.commerceRows.get(auth.requestId)!;
    expect(consumedRow.status).toBe("SERVICE_CONSUMED");
    const createdProposal = [...fake.proposals.values()][0]!;
    expect(createdProposal.paidResearchRequestId).toBe(auth.requestId);
    expect(model.research).not.toHaveBeenCalled();
    expect(fake.activities.has(`commerce:${auth.requestId}:report_consumed`)).toBe(true);

    // 8. Public read APIs expose service catalog, request/payment receipts, agent profiles & separate Concordium treasury accounting
    const readApi = createCommerceReadApi(fake.db, config, "qa", chain);
    const servicesRes = await readApi.app.request("/api/services");
    expect(servicesRes.status).toBe(200);
    const servicesJson = await servicesRes.json() as { services: Array<{ id: string; asset: string; priceAtomic: string; capabilities: string[] }> };
    expect(servicesJson.services[0]?.id).toBe("sage-research");
    expect(servicesJson.services[0]?.asset).toBe("USDR");
    expect(servicesJson.services[0]?.capabilities).toEqual(["SERVICE_PROVIDE"]);

    const sageServicesRes = await readApi.app.request("/api/agents/sage/services");
    expect(sageServicesRes.status).toBe(200);
    const reqDetailRes = await readApi.app.request(`/api/commerce/requests/${auth.requestId}`);
    expect(reqDetailRes.status).toBe(200);
    const reqDetail = await reqDetailRes.json() as { request: { transactionHash: string; paymentFinalized: boolean; proposalId: string; attribution: string } };
    expect(reqDetail.request.transactionHash).toBe(SAMPLE_TX_HASH);
    expect(reqDetail.request.paymentFinalized).toBe(true);
    expect(reqDetail.request.proposalId).toBe(createdProposal.id);
    expect(reqDetail.request.attribution).toBe("first_party");

    const treasuryRes = await readApi.app.request("/api/treasury/commerce");
    expect(treasuryRes.status).toBe(200);
    const treasuryJson = await treasuryRes.json() as { ledger: { internalTransfers: Array<{ asset: string; amountAtomic: string }>; sponsorFeeMicroCcd: string }; payerBalance: { amountAtomic: string } };
    expect(treasuryJson.ledger.internalTransfers).toEqual([{ asset: "USDR", decimals: 6, amountAtomic: "10000" }]);
    expect(treasuryJson.ledger.sponsorFeeMicroCcd).toBe("31500");
    expect(treasuryJson.payerBalance.amountAtomic).toBe("1000000");
  });

  it("returns genuine x402 v2 HTTP 402 requirements and recovers safely across facilitator timeout, finalization, and expired tx without double charging", async () => {
    const card = makeSageCard();
    const config = parseCommerceConfig(makeEnv(card.sha256, { X402_PAYMENT_ASSET: CCD_ASSET_IDENTIFIER }), ORIGIN);
    const runtime = makeRuntimeConfig();
    const boot = makeBootAssertion();
    const ev = await makeFutureEvent();
    const task = {
      id: "task_2",
      jobName: "murmur.inngest.market-cycle",
      idempotencyKey: "inngest:fixture:qa:crypto",
      status: "DISCOVERED",
      stage: "qa",
      payloadJson: { stage: "qa", sourceEventId: ev.sourceEventId },
      resultJson: { stage: "qa", sourceEventId: ev.sourceEventId },
      attempts: 0,
      updatedAt: new Date(),
    };
    const fake = createFakeDb({
      sourceEvent: { id: ev.sourceEventId, rawPayloadJson: ev.event, rawPayloadSha256: ev.hash, title: ev.event.title, providerId: ev.event.providerId, observationAtUtc: new Date(ev.event.observationTimestampUtc), tradingEndAtUtc: new Date(ev.event.tradingEndAtUtc) },
      task,
    });
    const { chain, getSignCalls, getSettleCalls, setReceiptStatus } = makeFakeChain({
      asset: CCD_ASSET_IDENTIFIER,
      settleBehavior: "timeout_after_submit",
    });
    const identity = {
      ...createCommerceIdentity(config, runtime, { config: { owner: ATLAS_ADDR } } as unknown as Keeper, boot),
      verifyParticipants: vi.fn(async () => ({ atlasToken: "11", sageToken: "42" })),
    };
    const model = {
      id: "google/gemini-test-fixture",
      research: vi.fn(async () => ({
        summary: "CCD-priced research summary.",
        uncertainties: ["Market volatility"],
        confidenceBps: 7000,
        suitable: true,
      })),
      propose: vi.fn(),
    };
    const service = createCommerceService({
      db: fake.db,
      runtime,
      config,
      chain,
      identity,
      workflow: parseWorkflowConfig({ ENABLE_EVENT_DISCOVERY: "true" }),
      model,
    });

    await expect(service.authorize(ev.sourceEventId, "unrelated-task")).rejects.toThrow("PAID_RESEARCH_WORKFLOW_NOT_ELIGIBLE");
    const auth = await service.authorize(ev.sourceEventId, task.id);
    expect(auth.jobId).toBeNull();
    // Run hits timeout AFTER beforeSubmit persisted transactionHash
    await service.run(auth.requestId, task.id);
    const pending = fake.commerceRows.get(auth.requestId)!;
    expect(pending.status).toBe("RECONCILIATION_REQUIRED");
    expect(pending.transactionHash).toBe(SAMPLE_TX_HASH);
    expect(getSignCalls()).toBe(1);
    expect(getSettleCalls()).toBe(1);
    await expect(service.consume(ev.sourceEventId)).rejects.toThrow("PAID_RESEARCH_AWAITING_DELIVERY");

    // Public read API MUST NOT expose unfinalized transactionHash or undelivered reportHash
    const readApi = createCommerceReadApi(fake.db, config, "qa", chain);
    const unfinalizedRes = await readApi.app.request(`/api/commerce/payments/${auth.requestId}`);
    const unfinalizedJson = await unfinalizedRes.json() as { payment: { transactionHash: string | null; paymentFinalized: boolean; reportHash: string | null } };
    expect(unfinalizedJson.payment.transactionHash).toBeNull();
    expect(unfinalizedJson.payment.paymentFinalized).toBe(false);
    expect(unfinalizedJson.payment.reportHash).toBeNull();

    // Advance nextAttemptAt and reconcile once chain confirms finalization: ZERO re-sign or re-settle!
    pending.nextAttemptAt = new Date(Date.now() - 1000);
    setReceiptStatus("finalized");
    await service.recoverSubmitted();
    const recovered = fake.commerceRows.get(auth.requestId)!;
    expect(recovered.status).toBe("SERVICE_DELIVERED");
    expect(recovered.finalizedAt).toBeInstanceOf(Date);
    expect(getSignCalls()).toBe(1);
    expect(getSettleCalls()).toBe(1);
    const purchase = await service.authorize(ev.sourceEventId, task.id);
    expect(purchase.requestId).toBe(auth.requestId);
    await expect(service.consume(ev.sourceEventId)).resolves.toMatchObject({ commerce: { transactionHash: SAMPLE_TX_HASH } });

    // Test expired submitted transaction releases account lock safely
    const ev2 = await makeFutureEvent();
    const expiredId = sha256("expired-request");
    fake.commerceRows.set(expiredId, {
      ...recovered,
      id: expiredId,
      sourceEventId: ev2.sourceEventId,
      status: "RECONCILIATION_REQUIRED",
      transactionHash: "b".repeat(64),
      transactionExpiresAt: new Date(Date.now() - 120_000),
      finalizedAt: null,
      deliveredAt: null,
      reportHash: null,
      nextAttemptAt: new Date(Date.now() - 1000),
    });
    setReceiptStatus("expired");
    await service.run(expiredId);
    expect(fake.commerceRows.get(expiredId)!.status).toBe("EXPIRED");
    expect(fake.commerceRows.get(expiredId)!.reason).toBe("CONCORDIUM_TRANSACTION_EXPIRED");

    // Verify genuine HTTP 402 header format directly on PAYMENT_REQUIRED row
    const quoteId = sha256("quote-test");
    fake.commerceRows.set(quoteId, {
      ...recovered,
      id: quoteId,
      sourceEventId: ev.sourceEventId,
      status: "PAYMENT_REQUIRED",
      transactionHash: null,
      finalizedAt: null,
      deliveredAt: null,
      reportHash: null,
      quoteExpiresAt: new Date(Date.now() + 90_000),
      fundingAuthorizedUntil: new Date(Date.now() + 90_000),
    });
    const quoteBody = { requestId: quoteId, sourceEventId: ev.sourceEventId };
    const quoteRaw = JSON.stringify(quoteBody);
    const quoteRes = await service.routes.request(config.resourceUrl, {
      method: "POST",
      body: quoteRaw,
      headers: { "Content-Type": "application/json", [AUTH_HEADER]: identity.sign(quoteBody, quoteRaw, null) },
    });
    expect(quoteRes.status).toBe(402);
    const requiredHeader = quoteRes.headers.get("PAYMENT-REQUIRED");
    expect(requiredHeader).toBeTruthy();
    const decoded402 = decodePaymentRequiredHeader(requiredHeader!);
    expect(decoded402.x402Version).toBe(2);
    expect(decoded402.accepts[0]?.scheme).toBe("exact");
    expect(decoded402.accepts[0]?.network).toBe(CONCORDIUM_TESTNET_CAIP2);
    expect(decoded402.accepts[0]?.asset).toBe("CCD");
    expect(decoded402.accepts[0]?.amount).toBe("10000");
    expect(decoded402.accepts[0]?.payTo).toBe(SAGE_ADDR);
    expect(decoded402.accepts[0]?.extra?.feePayer).toBe(SPONSOR_ADDR);

    // Failed quote responses preserve the cause and never sign or submit a payment.
    vi.mocked(chain.requirements).mockRejectedValueOnce(new CommerceError("CONCORDIUM_PAYMENT_RPC_UNAVAILABLE"));
    await service.run(quoteId, task.id);
    expect(fake.commerceRows.get(quoteId)).toMatchObject({
      status: "PAYMENT_REQUIRED", reason: "CONCORDIUM_PAYMENT_RPC_UNAVAILABLE", transactionHash: null,
    });
    const retry = fake.commerceRows.get(quoteId)!;
    retry.nextAttemptAt = new Date(Date.now() - 1_000);
    retry.quoteExpiresAt = new Date(Date.now() - 1_000);
    await service.run(quoteId, task.id);
    expect(fake.commerceRows.get(quoteId)).toMatchObject({
      status: "EXPIRED", reason: "PAYMENT_QUOTE_UNAVAILABLE", transactionHash: null,
    });
    expect(getSignCalls()).toBe(1);
    expect(getSettleCalls()).toBe(1);
  });

  it("normalizes commerce SSE activity, gates finalized routing, and strips private fields in outbox", async () => {
    const now = Date.now();
    const createdAt = new Date(now - 2_000).toISOString();
    const requestId = "c".repeat(64);
    const txHash = "d".repeat(64);

    // Outbox strips unknown/private fields while keeping allowlisted commerce scalars
    const outboxPrisma = {
      activityEvent: {
        findMany: async () => [{
          id: "evt_1",
          sequence: 10n,
          eventId: `commerce:${requestId}:payment_finalized`,
          type: "commerce.payment_finalized",
          stage: "qa",
          agentId: "atlas",
          marketId: null,
          txSignature: null,
          createdAt: new Date(createdAt),
          payloadJson: {
            status: "PAYMENT_FINALIZED",
            serviceRequestId: requestId,
            serviceId: "sage-research",
            buyerAgentId: "atlas",
            serviceProviderId: "sage",
            concordiumTxHash: txHash,
            asset: "USDR",
            amountAtomic: "10000",
            decimals: 6,
            signedPayment: "MUST_BE_STRIPPED",
            walletExportJson: "MUST_BE_STRIPPED",
          },
        }],
      },
    } as unknown as Parameters<typeof readPublicActivityEventsAfter>[0];
    const [publicEvent] = await readPublicActivityEventsAfter(outboxPrisma, { afterSequence: 0n, stage: "qa", limit: 10 });
    expect(publicEvent?.payload.concordiumTxHash).toBe(txHash);
    expect("signedPayment" in (publicEvent?.payload ?? {})).toBe(false);
    expect("walletExportJson" in (publicEvent?.payload ?? {})).toBe(false);

    // Finalized commerce payment with valid hash routes Atlas -> news-guild with confirmed status
    const finalized = normalizeActivity(publicEvent, "qa");
    expect(finalized?.status).toBe("confirmed");
    expect(finalized?.commerce?.transactionHash).toBe(txHash);
    const routed = routeActivity(finalized!, now);
    expect(routed?.targetHubId).toBe("news-guild");
    expect(routed?.priority).toBe(3);

    // Unconfirmed payment_finalized (missing valid 64-hex hash) must NOT be routed as confirmed
    const unconfirmed = normalizeActivity({
      ...publicEvent,
      payload: { ...publicEvent!.payload, concordiumTxHash: null },
    }, "qa");
    expect(unconfirmed?.status).not.toBe("confirmed");
    expect(routeActivity(unconfirmed!, now)).toBeNull();

    // Purchased report consumption routes Atlas back to town-hall
    const consumed = normalizeActivity({
      ...publicEvent,
      eventId: `commerce:${requestId}:report_consumed`,
      type: "commerce.report_consumed",
      payload: { ...publicEvent!.payload, status: "SERVICE_CONSUMED" },
    }, "qa");
    expect(consumed?.status).toBe("completed");
    expect(routeActivity(consumed!, now)?.targetHubId).toBe("town-hall");
  });

  it("verifies Atlas signed Murmur-Service-Proof binding, rejects tampered/expired proofs, and rejects unverified participants", async () => {
    const card = makeSageCard();
    const config = parseCommerceConfig(makeEnv(card.sha256), ORIGIN);
    const runtime = makeRuntimeConfig();
    const boot = makeBootAssertion();
    const now = Date.now();
    const body = { requestId: "e".repeat(64), sourceEventId: `source:${"f".repeat(64)}` };
    const raw = JSON.stringify(body);
    const paymentHeader = "fake-payment-header-base64";

    const keeper = {
      config: { owner: ATLAS_ADDR },
      verifyAgent: vi.fn(async () => ({
        tokenId: "11",
        dimensions: {
          registryStatus: "REVOKED",
          ownerStatus: "MATCHED",
          cardStatus: "VERIFIED_DEPLOYED",
          keyBindingStatus: "BOUND_VERIFIED",
          revocationSource: "CONCORDIUM_REGISTRY",
        },
      })),
      registry: { getAgentByToken: vi.fn(async () => null) },
    } as unknown as Keeper;

    const identity = createCommerceIdentity(config, runtime, keeper, boot);
    const proof = identity.sign(body, raw, paymentHeader, now);

    // Valid proof verifies cleanly
    const verified = identity.verify(proof, body, raw, paymentHeader, now + 1000);
    expect(verified.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(verified.expiresAt.getTime()).toBe(now + 45_000);

    // Tampered body, wrong payment header, expired timestamp, and missing header all reject with SERVICE_PROOF_INVALID
    expect(() => identity.verify(proof, body, `${raw} `, paymentHeader, now + 1000)).toThrowError("SERVICE_PROOF_INVALID");
    expect(() => identity.verify(proof, body, raw, "other-header", now + 1000)).toThrowError("SERVICE_PROOF_INVALID");
    expect(() => identity.verify(proof, body, raw, paymentHeader, now + 46_000)).toThrowError("SERVICE_PROOF_INVALID");
    expect(() => identity.verify(undefined, body, raw, paymentHeader, now + 1000)).toThrowError("SERVICE_PROOF_INVALID");

    // Revoked Atlas identity fails closed
    await expect(identity.verifyParticipants()).rejects.toThrowError("ATLAS_COMMERCE_IDENTITY_UNVERIFIED");
    expect(keeper.verifyAgent).toHaveBeenCalledExactlyOnceWith("atlas", boot.derivedWallets.atlas);

    // Mismatched payer vs Concordium owner fails closed before touching registry
    const wrongOwnerIdentity = createCommerceIdentity(
      config,
      runtime,
      { ...keeper, config: { owner: SAGE_ADDR } } as unknown as Keeper,
      boot,
    );
    await expect(wrongOwnerIdentity.verifyParticipants()).rejects.toThrowError("ATLAS_PAYER_REGISTRY_OWNER_MISMATCH");

    // Missing Sage CIS-8004 token/hash fails closed
    const missingSageConfig = parseCommerceConfig(
      makeEnv(card.sha256, { SAGE_CONCORDIUM_REGISTRY_TOKEN_ID: undefined, SAGE_COMMERCE_CARD_SHA256: undefined }),
      ORIGIN,
    );
    const activeAtlas = {
      lifecycleState: "VERIFIED_ACTIVE",
      tokenId: "11",
      dimensions: {
        registryStatus: "ACTIVE",
        ownerStatus: "MATCHED",
        cardStatus: "VERIFIED_DEPLOYED",
        keyBindingStatus: "BOUND_VERIFIED",
        revocationSource: "NONE",
        blockingReason: null as string | null,
      },
    };
    const activeAtlasKeeper = {
      config: { owner: ATLAS_ADDR },
      verifyAgent: vi.fn(async () => activeAtlas).mockResolvedValueOnce({
        ...activeAtlas,
        lifecycleState: "UNAVAILABLE",
        dimensions: {
          ...activeAtlas.dimensions,
          registryStatus: "UNAVAILABLE",
          blockingReason: "REGISTRY_REQUEST_FAILED",
        },
      }),
      registry: { getAgentByToken: vi.fn(async () => null) },
    } as unknown as Keeper;
    const missingSageIdentity = createCommerceIdentity(missingSageConfig, runtime, activeAtlasKeeper, boot);
    await expect(missingSageIdentity.verifyParticipants()).rejects.toThrowError("REGISTRY_REQUEST_FAILED");
    await expect(missingSageIdentity.verifyParticipants()).rejects.toThrowError("SAGE_REGISTRY_IDENTITY_REQUIRED");
  });
});
