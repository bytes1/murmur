import { describe, expect, it, vi } from "vitest";
import { hashCanonicalJson } from "@murmur/core";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { questionTemplates } from "../apps/runtime/src/workflows/proposals";
import {
  ACTIVE_MARKET_WATCHDOG_CRON,
  buildSlotIdempotencyKey,
  computeIntervalSlot,
  computeMinuteSlot,
  computeSixHourSlot,
  executeEnsureActiveMarket,
  executeMarketCycle,
  executeOracleLifecycle,
  isSlotExpired,
  MARKET_CATEGORY_SCHEDULES,
  murmurInngestFunctions,
  oracleAppealReviewedEvent,
  scheduleOracleObservation,
  SIX_HOUR_MARKET_CRON,
  TRUST_REFRESH_CRON,
  type InngestRuntimeContext,
  type MarketCycleStepTools,
  type OracleLifecycleStepTools,
  type OracleSnapshot,
} from "../apps/runtime/src/inngest";
import { WorkflowBlocked } from "../apps/runtime/src/workflows/proposals";
import { purchaseWorkflowResearch } from "../apps/runtime/src/inngest/paid-research";
import * as villageConversation from "../apps/runtime/src/workflows/village-conversation";

it("delays the first oracle run until the observation is ready and can still start overdue markets immediately", () => {
  const data = { marketId: "market-1", observationAtUtc: "2026-12-09T19:30:00.000Z" };
  expect(scheduleOracleObservation(data, Date.parse("2026-12-09T19:00:00.000Z"))).toMatchObject({
    name: "murmur/oracle.market.scheduled", data, ts: Date.parse("2026-12-09T19:30:25.000Z"),
  });
  expect(scheduleOracleObservation(data, Date.parse("2026-12-09T19:31:00.000Z")).ts).toBeUndefined();
  expect(scheduleOracleObservation({ marketId: data.marketId }).ts).toBeUndefined();
});

it("holds the Inngest market until a single Concordium purchase delivers the verified report", async () => {
  const { marketStep, sleeps } = makeStepTools();
  const report = { id: "verified-research" };
  const service = {
    authorize: vi.fn().mockResolvedValue({ requestId: "purchase-1" }),
    run: vi.fn().mockResolvedValue(undefined),
    purchaseStatus: vi.fn().mockResolvedValueOnce({ status: "SETTLEMENT_PENDING" }).mockResolvedValueOnce({ status: "SERVICE_DELIVERED" }),
    consume: vi.fn().mockResolvedValue(report),
    recoverSubmitted: vi.fn(),
  };
  expect(await purchaseWorkflowResearch(marketStep, (fn) => fn(service), "weather-slot", "source-event")).toBe(report);
  expect(service.authorize).toHaveBeenCalledExactlyOnceWith("source-event", "weather-slot");
  expect(service.run.mock.calls).toEqual([["purchase-1", "weather-slot"], ["purchase-1", "weather-slot"]]);
  expect(service.consume).toHaveBeenCalledExactlyOnceWith("source-event");
  expect(sleeps).toEqual([{ id: "wait-concordium-research-0", until: "45s" }]);
});

it("propagates stale paid research as a workflow block across the Inngest step boundary", async () => {
  const { marketStep, sleeps } = makeStepTools();
  const service = {
    authorize: vi.fn().mockResolvedValue({ requestId: "already-paid" }),
    run: vi.fn().mockResolvedValue(undefined),
    purchaseStatus: vi.fn().mockResolvedValue({ status: "SERVICE_DELIVERED" }),
    consume: vi.fn().mockRejectedValue(new WorkflowBlocked("PAID_RESEARCH_STALE")),
    recoverSubmitted: vi.fn(),
  };
  const step: MarketCycleStepTools = {
    ...marketStep,
    async run(id, callback) {
      try {
        return JSON.parse(JSON.stringify(await marketStep.run(id, callback)));
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : String(error));
      }
    },
  };
  await expect(purchaseWorkflowResearch(step, (fn) => fn(service), "slot", "source-event"))
    .rejects.toMatchObject({ code: "PAID_RESEARCH_STALE" });
  expect(service.authorize).toHaveBeenCalledTimes(1);
  expect(service.consume).toHaveBeenCalledTimes(1);
  expect(sleeps).toEqual([]);
});

async function makeValidCandidateEvent(nowMs: number, leadMs = 450_000) {
  const observationMs = Math.ceil((nowMs + leadMs) / 900_000) * 900_000;
  const tradingEndMs = observationMs - 60_000;
  const observation = new Date(observationMs).toISOString();
  const tradingEnd = new Date(tradingEndMs).toISOString();
  const refTime = new Date(nowMs - 60_000).toISOString();
  const histTime = new Date(nowMs - 5 * 60_000).toISOString();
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
      value: "46510.25",
      unit: "USD" as const,
      observedAtUtc: refTime,
      rawBytesSha256: "1".repeat(64),
    },
    historicalCheck: {
      sourceUrl: "https://api.exchange.coinbase.com/products/BTC-USD/candles",
      value: "46400.00",
      unit: "USD" as const,
      observedAtUtc: histTime,
      rawBytesSha256: "2".repeat(64),
    },
  };
  const hash = (await hashCanonicalJson(event)).sha256;
  return { event, hash, observationMs, tradingEndMs };
}

function createFakeStore() {
  const tasks = new Map<string, Record<string, unknown>>();
  const sourceEvents = new Map<string, Record<string, unknown>>();
  const proposals = new Map<string, Record<string, unknown>>();
  const activities = new Map<string, Record<string, unknown>>();
  const researchPayments = new Map<string, Record<string, unknown>>();
  const decisions: Record<string, unknown>[] = [];
  let idCounter = 1;

  const prisma = {
    $transaction: async <T>(fn: (tx: typeof prisma) => Promise<T>) => fn(prisma),
    agentTask: {
      findUnique: async ({ where }: { where: { id: string } }) => tasks.get(where.id) ?? null,
      upsert: async ({
        where,
        create,
      }: {
        where: { idempotencyKey: string };
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) => {
        for (const existing of tasks.values()) {
          if (existing.idempotencyKey === where.idempotencyKey) return { ...existing };
        }
        const id = `task_${idCounter++}`;
        const created = {
          id,
          createdAt: new Date(),
          updatedAt: new Date(),
          completedAt: null,
          lastError: null,
          ...create,
        };
        tasks.set(id, created);
        return { ...created };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = tasks.get(where.id);
        if (!existing) throw new Error(`Missing task ${where.id}`);
        const updated = { ...existing, ...data, updatedAt: new Date() };
        tasks.set(where.id, updated);
        return { ...updated };
      },
    },
    sourceEvent: {
      findUnique: async ({
        where,
      }: {
        where: { id?: string; providerId_externalEventId?: { providerId: string; externalEventId: string } };
      }) => {
        if (where.id) return sourceEvents.get(where.id) ?? null;
        if (where.providerId_externalEventId) {
          for (const ev of sourceEvents.values()) {
            if (
              ev.providerId === where.providerId_externalEventId.providerId &&
              ev.externalEventId === where.providerId_externalEventId.externalEventId
            ) {
              return ev;
            }
          }
        }
        return null;
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const found = sourceEvents.get(where.id);
        if (!found) throw new Error(`Missing sourceEvent ${where.id}`);
        return found;
      },
      upsert: async ({ where, create }: { where: { id: string }; create: Record<string, unknown> }) => {
        const existing = sourceEvents.get(where.id);
        if (existing) return existing;
        sourceEvents.set(where.id, create);
        return create;
      },
    },
    marketProposal: {
      findFirst: async ({ where }: { where: { sourceEventId?: string; OR?: Array<{ sourceEventId?: string; canonicalKey?: string }> } }) => {
        for (const p of proposals.values()) {
          if (where.sourceEventId && p.sourceEventId === where.sourceEventId) return p;
          if (where.OR?.some((c) => (c.sourceEventId && p.sourceEventId === c.sourceEventId) || (c.canonicalKey && p.canonicalKey === c.canonicalKey))) {
            return p;
          }
        }
        return null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = `prop_${idCounter++}`;
        const row = { id, ...data };
        proposals.set(id, row);
        return row;
      },
    },
    agentDecision: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        decisions.push(data);
        return data;
      },
    },
    commerceRequest: {
      findUnique: async ({ where }: { where: { buyerAgentId_serviceId_serviceVersion_sourceEventId: {
        buyerAgentId: string; serviceId: string; serviceVersion: string; sourceEventId: string;
      } } }) => {
        const terms = where.buyerAgentId_serviceId_serviceVersion_sourceEventId;
        return [...researchPayments.values()].find((row) =>
          Object.entries(terms).every(([key, value]) => row[key] === value)) ?? null;
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const row = researchPayments.get(String(where.id));
        if (!row || Object.entries(where).some(([key, value]) => key === "finalizedAt" ? !row[key] : row[key] !== value)) return { count: 0 };
        researchPayments.set(String(where.id), { ...row, ...data });
        return { count: 1 };
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => researchPayments.get(where.id),
    },
    activityEvent: {
      upsert: async ({ where, create }: { where: { eventId: string }; create: Record<string, unknown> }) => {
        if (!activities.has(where.eventId)) activities.set(where.eventId, create);
        return activities.get(where.eventId);
      },
    },
  };

  return {
    db: { prisma, disconnect: async () => undefined } as unknown as InngestRuntimeContext["db"],
    tasks,
    sourceEvents,
    proposals,
    activities,
    decisions,
    researchPayments,
  };
}

function makeStepTools(opts: {
  readonly failAfterStep?: string;
} = {}) {
  const ranSteps: string[] = [];
  const sentEvents: Array<{ id: string; payload: unknown }> = [];
  const sleeps: Array<{ id: string; until: string }> = [];
  const waitedEvents: Array<{ id: string; event: unknown; timeout: string; match?: string }> = [];

  const marketStep: MarketCycleStepTools = {
    async run<T>(id: string, fn: () => Promise<T> | T): Promise<T> {
      ranSteps.push(id);
      const value = await fn();
      if (opts.failAfterStep === id) {
        throw new Error(`SIMULATED_CRASH_AFTER_${id}`);
      }
      return value;
    },
    async sendEvent(id: string, payload: unknown) {
      sentEvents.push({ id, payload });
      return { ids: ["evt_1"] };
    },
    async sleep(id: string, duration: string) {
      sleeps.push({ id, until: duration });
    },
  };

  const oracleStep: OracleLifecycleStepTools = {
    ...marketStep,
    async sleepUntil(id: string, time: Date | string) {
      sleeps.push({ id, until: typeof time === "string" ? time : time.toISOString() });
    },
    async waitForEvent(id, waitOpts) {
      waitedEvents.push({
        id,
        event: waitOpts.event,
        match: waitOpts.match,
        timeout: waitOpts.timeout instanceof Date ? waitOpts.timeout.toISOString() : String(waitOpts.timeout),
      });
      return null;
    },
  };

  return { marketStep, oracleStep, ranSteps, sentEvents, sleeps, waitedEvents };
}

it("routes a Radar candidate through governed publication once and leaves capacity and QA gates intact", async () => {
  const now = new Date("2026-12-07T18:05:00.000Z");
  const { event } = await makeValidCandidateEvent(now.getTime());
  const sol = { ...event, eventId: event.eventId.replace("BTC", "SOL"), subject: "SOL/USD", sourceIdentifier: "SOL-USD",
    reference: { ...event.reference, value: "145.25", sourceUrl: event.reference.sourceUrl.replace("BTC", "SOL") },
    historicalCheck: { ...event.historicalCheck, value: "144.20", sourceUrl: event.historicalCheck.sourceUrl.replace("BTC", "SOL") } };
  const lookup = vi.fn(async () => ({ eventId: "scan", type: "radar.scan_completed", payloadJson: {
    scannedAt: now.toISOString(), marketHash: "a".repeat(64), trendingHash: "b".repeat(64),
    signals: [{ id: "solana", symbol: "SOL", score: 100, price: 145, observed: now.toISOString(),
      change: 9, volume: 30, marketCap: 100, rank: 1, prices: Array.from({ length: 168 }, (_, i) => i % 2 ? 140 : 150) }],
  } }));
  const finance = { authorize: vi.fn(), reserve: vi.fn(), create: vi.fn(async () => "market-sol"),
    fund: vi.fn(), publish: vi.fn(), reconcile: vi.fn(async () => "clear" as const), releaseUnspent: vi.fn(),
    checkMarketCapacity: vi.fn<() => Promise<"ACTIVE_MARKET_LIMIT" | null>>().mockResolvedValue(null) };
  const run = async (store: ReturnType<typeof createFakeStore>, authorized: boolean, enabled = true) => {
    Object.assign(store.db.prisma.activityEvent, { findFirst: lookup });
    return executeMarketCycle({
      eventData: { stage: "qa", category: "crypto", triggerSource: "cron", slotIso: "2026-12-07T18:00:00.000Z" },
      step: makeStepTools().marketStep, now: () => now,
      withContext: async (_opts, fn) => fn({
        env: {}, runtime: { appStage: "qa", autonomousExecutionEnabled: false, radarMarketCreation: enabled },
        boot: { mode: "verified_ready" },
        db: store.db, workflowConfig: parseWorkflowConfig({ ENABLE_EVENT_DISCOVERY: "true" }),
        qaScheduledPublishAllowed: authorized, releaseGates: {}, finance,
        providers: { exchange: { id: "coinbase-exchange", discoverEvents: async () => [event, sol] } },
        model: { propose: async (e: typeof event) => ({ question: questionTemplates(e).GT, comparison: "GT",
          initialProbabilityBps: 5000, liquidityMicro: "50000000", preferredMechanism: "AMM",
          mechanismReason: "Binary pm-AMM.", confidenceBps: 7500 }) },
      } as unknown as InngestRuntimeContext),
    });
  };
  finance.checkMarketCapacity.mockResolvedValueOnce("ACTIVE_MARKET_LIMIT");
  expect((await run(createFakeStore(), true)).status).toBe("CAPACITY_REACHED");
  expect((await run(createFakeStore(), false, false)).status).toBe("PROPOSAL_READY");
  expect(lookup).not.toHaveBeenCalled();
  expect((await run(createFakeStore(), false)).status).toBe("PROPOSAL_READY");
  expect(finance.create).not.toHaveBeenCalled();
  const store = createFakeStore();
  const result = await run(store, true);
  expect(result).toMatchObject({ status: "PUBLISHED", oracleScheduled: true });
  expect(store.proposals.get(result.proposalId!)).toMatchObject({
    resolutionRulesJson: { subject: "SOL/USD", provider: "coinbase-exchange", threshold: "145.25" },
  });
  expect([...store.activities.values()].find(a => a.type === "workflow.published")).toMatchObject({
    marketId: "market-sol", payloadJson: { radar: { score: 100, scanId: "scan", symbol: "SOL" } },
  });
  expect((await run(store, true)).duplicate).toBe(true);
  for (const action of [finance.reserve, finance.create, finance.fund, finance.publish]) expect(action).toHaveBeenCalledTimes(1);
});

it("only launches the verified candidate selected by the model for an enabled wallet suggestion", async () => {
  const nowDate = new Date("2026-12-07T18:05:00.000Z");
  const { event } = await makeValidCandidateEvent(nowDate.getTime());
  const review = vi.spyOn(villageConversation, "reviewVillageSuggestion");
  const id = "6682a7bb-0845-4b9b-b650-213bd8fe0881";

  async function run(enabled: boolean, accepted: boolean) {
    const store = createFakeStore();
    const recorded = { ...event, reference: { ...event.reference, value: "46300" } };
    store.sourceEvents.set("recorded-source", { id: "recorded-source", providerId: event.providerId,
      externalEventId: event.eventId, rawPayloadJson: recorded, rawPayloadSha256: (await hashCanonicalJson(recorded)).sha256,
      observationAtUtc: new Date(recorded.observationTimestampUtc), tradingEndAtUtc: new Date(recorded.tradingEndAtUtc) });
    store.tasks.set(id, { id, jobName: villageConversation.VILLAGE_SUGGESTION_JOB, status: "QUEUED", createdAt: nowDate,
      payloadJson: { stage: "qa", category: "crypto", message: "A BTC price market" } });
    review.mockClear().mockImplementation(async (_config, _message, candidates) => ({
      candidate: accepted ? candidates[0] ?? null : null, reply: "Review complete.", model: "fixture/atlas",
    }));
    const finance = {
      authorize: vi.fn(async () => undefined), reserve: vi.fn(async () => undefined),
      create: vi.fn(async () => "village-market"), fund: vi.fn(async () => undefined),
      publish: vi.fn(async () => undefined), reconcile: vi.fn(async () => "clear" as const),
      releaseUnspent: vi.fn(async () => undefined),
    };
    const withContext: typeof import("../apps/runtime/src/inngest").withInngestContext = async (opts, fn) => {
      expect(opts.operatorAuthorized).toBe(false);
      expect(opts.scheduledCron).toBe(false);
      return fn({
        env: { ENABLE_VILLAGE_MARKET_SUGGESTIONS: "true" },
        repoRoot: ".", runtime: { appStage: "qa", autonomousExecutionEnabled: false } as never,
        workflowConfig: parseWorkflowConfig({ ENABLE_EVENT_DISCOVERY: "true" }), oracleConfig: {} as never, tradingConfig: {} as never,
        db: store.db, rpc: {} as never, boot: { mode: "verified_ready" } as never, keeper: {} as never, finance,
        model: { id: "fixture/atlas", research: vi.fn(), propose: vi.fn(async () => ({
          question: questionTemplates(recorded).GT, comparison: "GT" as const, initialProbabilityBps: 5100, liquidityMicro: "50000000",
          preferredMechanism: "AMM" as const, mechanismReason: "Use the funded AMM.", confidenceBps: 7800,
        })) },
        providers: { pyth: null, exchange: { id: "coinbase-exchange", discoverEvents: async () => [event] }, weather: null } as never,
        oracleService: {} as never, qaOperatorExecutionAllowed: true, qaVillageSuggestionPublishAllowed: enabled,
        releaseGates: {} as never,
      });
    };
    const result = await executeMarketCycle({
      eventData: { stage: "qa", villageSuggestionId: id, operatorAuthorized: true, category: "sports" },
      step: makeStepTools().marketStep, withContext, now: () => nowDate,
    });
    return { result, finance, store };
  }

  try {
    const disabled = await run(false, true);
    expect(disabled.result).toMatchObject({ status: "FAILED", reason: "VILLAGE_SUGGESTIONS_DISABLED" });
    expect(review).not.toHaveBeenCalled();
    expect(disabled.finance.create).not.toHaveBeenCalled();
    const rejected = await run(true, false);
    expect(rejected.result).toMatchObject({ status: "REJECTED", reason: "VILLAGE_SUGGESTION_NO_MATCH" });
    expect(rejected.finance.create).not.toHaveBeenCalled();
    const approved = await run(true, true);
    expect(approved.result).toMatchObject({ status: "PUBLISHED", marketId: "village-market", sourceEventId: "recorded-source" });
    expect(review.mock.calls[0]?.[2][0]?.reference.value).toBe("46300");
    expect(approved.finance.authorize).toHaveBeenCalledExactlyOnceWith("qa");
    expect(approved.finance.create).toHaveBeenCalledTimes(1);
    expect([...approved.store.activities.values()]).toContainEqual(expect.objectContaining({
      type: "agent.suggestion_review_completed", payloadJson: expect.objectContaining({ model: "fixture/atlas" }),
    }));
  } finally {
    review.mockRestore();
  }
});

describe("Inngest durable workflows on Vercel + Neon", () => {
  it("registers all eleven Inngest functions and computes exact per-category UTC slots & expiry", () => {
    expect(murmurInngestFunctions).toHaveLength(11);
    expect(SIX_HOUR_MARKET_CRON).toBe("TZ=UTC 0 0,6,12,18 * * *");
    expect(ACTIVE_MARKET_WATCHDOG_CRON).toBe("TZ=UTC */15 * * * *");
    expect(MARKET_CATEGORY_SCHEDULES.crypto.cron).toBe("TZ=UTC 0 */3 * * *");
    expect(MARKET_CATEGORY_SCHEDULES.sports.cron).toBe("TZ=UTC 0 */4 * * *");
    expect(MARKET_CATEGORY_SCHEDULES.weather.cron).toBe("TZ=UTC 0 */6 * * *");
    expect(MARKET_CATEGORY_SCHEDULES.politics.cron).toBe("TZ=UTC 0 */12 * * *");
    expect(TRUST_REFRESH_CRON).toBe("TZ=UTC 0 */6 * * *");

    expect(computeMinuteSlot(new Date("2026-12-07T04:27:45.000Z"), 15)).toBe("2026-12-07T04:15:00.000Z");

    expect(computeIntervalSlot(new Date("2026-12-07T04:15:00.000Z"), 3)).toBe("2026-12-07T03:00:00.000Z");
    expect(computeIntervalSlot(new Date("2026-12-07T09:15:00.000Z"), 4)).toBe("2026-12-07T08:00:00.000Z");
    expect(computeIntervalSlot(new Date("2026-12-07T15:15:00.000Z"), 12)).toBe("2026-12-07T12:00:00.000Z");
    expect(computeSixHourSlot(new Date("2026-12-07T00:15:00.000Z"))).toBe("2026-12-07T00:00:00.000Z");
    expect(computeSixHourSlot(new Date("2026-12-07T06:42:10.000Z"))).toBe("2026-12-07T06:00:00.000Z");
    expect(computeSixHourSlot(new Date("2026-12-07T12:00:00.000Z"))).toBe("2026-12-07T12:00:00.000Z");
    expect(computeSixHourSlot(new Date("2026-12-07T23:59:59.000Z"))).toBe("2026-12-07T18:00:00.000Z");

    expect(isSlotExpired("2026-12-07T12:00:00.000Z", new Date("2026-12-07T12:20:00.000Z"))).toBe(false);
    expect(isSlotExpired("2026-12-07T12:00:00.000Z", new Date("2026-12-07T13:05:00.000Z"))).toBe(true);
    expect(buildSlotIdempotencyKey("qa", "2026-12-07T12:00:00.000Z")).toBe(
      "inngest:market-cycle:qa:2026-12-07T12:00:00.000Z",
    );
    expect(buildSlotIdempotencyKey("qa", "2026-12-07T12:00:00.000Z", "sports")).toBe(
      "inngest:market-cycle:qa:sports:2026-12-07T12:00:00.000Z",
    );
  });

  it("skips expired slots and stops after Sentinel approval in read-only QA discovery mode", async () => {
    const store = createFakeStore();
    const nowDate = new Date("2026-12-07T12:05:00.000Z");
    const { event } = await makeValidCandidateEvent(nowDate.getTime());

    const discoverCrypto = vi.fn(async () => [event]);
    const finance = {
      authorize: vi.fn(),
      reserve: vi.fn(),
      create: vi.fn(),
      fund: vi.fn(),
      publish: vi.fn(),
      reconcile: vi.fn(async () => "clear" as const),
      releaseUnspent: vi.fn(),
    };
    const model = {
      id: "google/gemini-test",
      research: vi.fn(async () => ({
        suitable: false,
        confidenceBps: 2500,
        summary: "No forecast available.",
        uncertainties: ["Only historical prices given."],
      })),
      propose: vi.fn(async () => ({
        question: questionTemplates(event).GT,
        comparison: "GT" as const,
        initialProbabilityBps: 5300,
        liquidityMicro: "50000000",
        preferredMechanism: "AMM" as const,
        mechanismReason: "Binary pm-AMM is supported.",
        confidenceBps: 7500,
      })),
    };

    const withContext: typeof import("../apps/runtime/src/inngest").withInngestContext = async (_opts, fn) =>
      fn({
        env: { AGENT_RESEARCH_MODE: "paid" },
        repoRoot: ".",
        runtime: { appStage: "qa", autonomousExecutionEnabled: false } as never,
        workflowConfig: parseWorkflowConfig({ ENABLE_EVENT_DISCOVERY: "true" }),
        oracleConfig: {} as never,
        tradingConfig: {} as never,
        db: store.db,
        rpc: {} as never,
        boot: { mode: "verified_ready" } as never,
        keeper: {} as never,
        finance,
        model,
        providers: { pyth: null, exchange: { id: "coinbase-exchange", discoverEvents: discoverCrypto }, weather: null } as never,
        oracleService: {} as never,
        qaOperatorExecutionAllowed: false,
        releaseGates: {
          identityVerified: false,
          authorityFrozen: false,
          fundedTradingVerified: false,
          oraclePathsVerified: false,
          escrowVerified: false,
          redemptionVerified: false,
          operatorApproved: false,
        },
      });

    // 1. Expired slot is skipped with ZERO provider/model/Solana calls
    const expiredTools = makeStepTools();
    const expiredResult = await executeMarketCycle({
      eventData: { stage: "qa", slotIso: "2026-12-07T06:00:00.000Z", triggerSource: "cron" },
      step: expiredTools.marketStep,
      withContext,
      now: () => nowDate,
    });
    expect(expiredResult.status).toBe("EXPIRED_SKIPPED");
    expect(discoverCrypto).not.toHaveBeenCalled();
    expect(finance.create).not.toHaveBeenCalled();

    // 2. Active slot with financial execution disabled runs Echo -> Sage -> Atlas -> Sentinel and stops at PROPOSAL_READY
    const qaTools = makeStepTools();
    const qaResult = await executeMarketCycle({
      eventData: { stage: "qa", slotIso: "2026-12-07T12:00:00.000Z", triggerSource: "cron" },
      step: qaTools.marketStep,
      withContext,
      now: () => nowDate,
    });
    expect(qaResult.status).toBe("PROPOSAL_READY");
    expect(qaResult.reason).toBe("FINANCIAL_EXECUTION_DISABLED");
    expect(qaResult.proposalId).toBeTruthy();
    expect(store.proposals.size).toBe(1);
    expect(model.research).not.toHaveBeenCalled();
    expect(model.propose).toHaveBeenCalledWith(event, expect.objectContaining({ suitable: true,
      summary: expect.stringContaining("Coinbase Exchange settlement rule") }), expect.any(Number));
    expect(finance.authorize).not.toHaveBeenCalled();
    expect(finance.create).not.toHaveBeenCalled();
    expect(qaTools.ranSteps).not.toContain("authorize-concordium-research");
    expect(qaTools.sentEvents).toHaveLength(0);
    const workflowEvents = [...store.activities.values()].filter((event) =>
      (event.payloadJson as { workflowId: string }).workflowId === qaResult.taskId);
    expect(workflowEvents).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "research.started", payloadJson: expect.objectContaining({ handoffFromAgentId: "echo", handoffToAgentId: "sage" }) }),
      expect.objectContaining({ type: "proposal.drafting_started", payloadJson: expect.objectContaining({ handoffFromAgentId: "sage", handoffToAgentId: "atlas" }) }),
      expect.objectContaining({ type: "proposal.validation_started", payloadJson: expect.objectContaining({ handoffFromAgentId: "atlas", handoffToAgentId: "sentinel" }) }),
      expect.objectContaining({ type: "workflow.blocked", payloadJson: expect.objectContaining({ reason: "FINANCIAL_EXECUTION_DISABLED" }) }),
    ]));
    expect(workflowEvents.some((event) => event.type === "market.funding_started")).toBe(false);

    // 3. Duplicate trigger on the exact same slot does not create a second proposal
    const dupTools = makeStepTools();
    const dupResult = await executeMarketCycle({
      eventData: { stage: "qa", slotIso: "2026-12-07T12:00:00.000Z", triggerSource: "cron" },
      step: dupTools.marketStep,
      withContext,
      now: () => nowDate,
    });
    expect(dupResult.duplicate).toBe(true);
    expect(dupResult.status).toBe("PROPOSAL_READY");
    expect(dupResult.proposalId).toBe(qaResult.proposalId);
    expect(store.proposals.size).toBe(1);
  });

  it("recovers safely from interruptions after creation and after funding, publishes once, and schedules oracle", async () => {
    const store = createFakeStore();
    const nowDate = new Date("2026-12-07T18:05:00.000Z");
    const { event } = await makeValidCandidateEvent(nowDate.getTime());
    const expiredEvent = {
      ...event,
      eventId: event.eventId.replace("BTC/USD", "ETH/USD"),
      subject: "ETH/USD",
      sourceIdentifier: "ETH-USD",
      title: "Expired ETH checkout",
      reference: { ...event.reference, sourceUrl: event.reference.sourceUrl.replace("BTC-USD", "ETH-USD") },
      historicalCheck: { ...event.historicalCheck, sourceUrl: event.historicalCheck.sourceUrl.replace("BTC-USD", "ETH-USD") },
    };
    store.sourceEvents.set("expired-source", { id: "expired-source", providerId: expiredEvent.providerId,
      externalEventId: expiredEvent.eventId, rawPayloadJson: expiredEvent });
    store.researchPayments.set("expired-purchase", { id: "expired-purchase", sourceEventId: "expired-source",
      buyerAgentId: "atlas", serviceId: "sage-research", serviceVersion: "1", status: "EXPIRED",
      transactionHash: "c".repeat(64) });
    const staleEvent = {
      ...event,
      eventId: event.eventId.replace("BTC/USD", "SOL/USD"),
      subject: "SOL/USD",
      sourceIdentifier: "SOL-USD",
      title: "SOL event with an old stored observation",
      reference: { ...event.reference, sourceUrl: event.reference.sourceUrl.replace("BTC-USD", "SOL-USD") },
      historicalCheck: { ...event.historicalCheck, sourceUrl: event.historicalCheck.sourceUrl.replace("BTC-USD", "SOL-USD") },
    };
    store.sourceEvents.set("stale-source", { id: "stale-source", providerId: staleEvent.providerId,
      externalEventId: staleEvent.eventId, rawPayloadJson: { ...staleEvent,
        reference: { ...staleEvent.reference, observedAtUtc: new Date(nowDate.getTime() - 11 * 60_000).toISOString() },
        historicalCheck: { ...staleEvent.historicalCheck, observedAtUtc: new Date(nowDate.getTime() - 15 * 60_000).toISOString() },
      } });
    // This later observation ranks before the fresh unpaid candidate for the fixed test slot.
    const stalePaidObservation = Date.parse(event.observationTimestampUtc) + 900_000;
    const stalePaidEvent = { ...event, eventId: `crypto:BTC/USD:${stalePaidObservation / 1000}`,
      observationTimestampUtc: new Date(stalePaidObservation).toISOString(),
      tradingEndAtUtc: new Date(stalePaidObservation - 60_000).toISOString() };
    store.sourceEvents.set("stale-paid-source", { id: "stale-paid-source", providerId: stalePaidEvent.providerId,
      externalEventId: stalePaidEvent.eventId, rawPayloadJson: stalePaidEvent });
    store.researchPayments.set("stale-purchase", { id: "stale-purchase", sourceEventId: "stale-paid-source",
      buyerAgentId: "atlas", serviceId: "sage-research", serviceVersion: "1", status: "SERVICE_DELIVERED",
      transactionHash: "d".repeat(64), reportJson: { researchedAtUtc: new Date(nowDate.getTime() - 31 * 60_000).toISOString() } });
    const payment = { requestId: "fixture-paid-research", reportHash: "a".repeat(64), transactionHash: "b".repeat(64) };
    const paidAssessment = { suitable: true, confidenceBps: 7800, summary: "Paid Coinbase research.", uncertainties: [] };
    const commerce = {
      authorize: vi.fn(async (sourceEventId: string) => {
        store.researchPayments.set(payment.requestId, { ...payment, id: payment.requestId, sourceEventId, stage: "qa",
          status: "SERVICE_DELIVERED", finalizedAt: nowDate, deliveredAt: nowDate, amountAtomic: 10_000n });
        return { requestId: payment.requestId, status: "REQUESTED", jobId: null };
      }),
      run: vi.fn(async () => undefined),
      purchaseStatus: vi.fn(async () => ({ status: "SERVICE_DELIVERED", reason: null, retryAt: null })),
      consume: vi.fn(async () => ({ id: payment.requestId, model: "policy/crypto-source-v1", promptVersion: "part07-v1",
        researchedAtUtc: nowDate.toISOString(), sourceReferences: [event.reference.sourceUrl, event.historicalCheck.sourceUrl],
        evidenceHashes: [event.reference.rawBytesSha256, event.historicalCheck.rawBytesSha256],
        freshness: "verified" as const, assessment: paidAssessment, commerce: payment })),
      recoverSubmitted: vi.fn(),
    };

    let reconcileResponse: "clear" | "unknown" | "failed" = "clear";
    const finance = {
      checkMarketCapacity: vi.fn<() => Promise<"ACTIVE_MARKET_LIMIT" | null>>().mockResolvedValue(null),
      authorize: vi.fn(async () => undefined),
      reserve: vi.fn(async () => undefined),
      create: vi.fn(async () => "mkt_devnet_01"),
      fund: vi.fn(async () => undefined),
      publish: vi.fn(async () => undefined),
      reconcile: vi.fn(async () => reconcileResponse),
      releaseUnspent: vi.fn(async () => undefined),
    };
    const model = {
      id: "google/gemini-test",
      research: vi.fn(async () => ({
        suitable: true,
        confidenceBps: 7800,
        summary: "BTC-USD event suitable for governed market.",
        uncertainties: ["Market volatility"],
      })),
      propose: vi.fn(async () => ({
        question: questionTemplates(event).GT,
        comparison: "GT" as const,
        initialProbabilityBps: 5000,
        liquidityMicro: "50000000",
        preferredMechanism: "AMM" as const,
        mechanismReason: "Binary pm-AMM.",
        confidenceBps: 7800,
      })),
    };

    const withContext: typeof import("../apps/runtime/src/inngest").withInngestContext = async (_opts, fn) =>
      fn({
        env: { AGENT_RESEARCH_MODE: "paid" },
        repoRoot: ".",
        runtime: { appStage: "qa", autonomousExecutionEnabled: false } as never,
        workflowConfig: parseWorkflowConfig({ ENABLE_EVENT_DISCOVERY: "true" }),
        oracleConfig: {} as never,
        tradingConfig: {} as never,
        db: store.db,
        commerce,
        rpc: {} as never,
        boot: { mode: "verified_ready" } as never,
        keeper: {} as never,
        finance,
        model,
        providers: { pyth: null, exchange: { id: "coinbase-exchange", discoverEvents: vi.fn(async () => [expiredEvent, staleEvent, stalePaidEvent, event]) }, weather: null } as never,
        oracleService: {} as never,
        qaOperatorExecutionAllowed: true,
        releaseGates: {
          identityVerified: false,
          authorityFrozen: false,
          fundedTradingVerified: false,
          oraclePathsVerified: false,
          escrowVerified: false,
          redemptionVerified: false,
          operatorApproved: false,
        },
      });

    const slotEvent = {
      stage: "qa" as const,
      slotIso: "2026-12-07T18:00:00.000Z",
      operatorAuthorized: true,
      triggerSource: "operator" as const,
    };

    finance.checkMarketCapacity.mockResolvedValueOnce("ACTIVE_MARKET_LIMIT");
    const capacityTools = makeStepTools();
    const atCapacity = await executeMarketCycle({
      eventData: { ...slotEvent, slotIso: "2026-12-07T18:01:00.000Z" },
      step: capacityTools.marketStep, withContext, now: () => nowDate,
    });
    expect(atCapacity).toMatchObject({ status: "CAPACITY_REACHED", reason: "ACTIVE_MARKET_LIMIT" });
    expect(capacityTools.ranSteps).not.toContain("echo-discover");
    expect(commerce.authorize).not.toHaveBeenCalled();

    // Attempt 1: Interrupt immediately AFTER create-market finishes
    const run1 = makeStepTools({ failAfterStep: "create-market" });
    await expect(
      executeMarketCycle({ eventData: slotEvent, step: run1.marketStep, withContext, now: () => nowDate }),
    ).rejects.toThrowError("SIMULATED_CRASH_AFTER_create-market");
    expect(finance.create).toHaveBeenCalledTimes(1);
    expect(finance.fund).toHaveBeenCalledTimes(0);

    // Attempt 2: Unknown reconciliation state blocks duplicate funding cleanly
    reconcileResponse = "unknown";
    const run2Unknown = makeStepTools();
    await expect(
      executeMarketCycle({ eventData: slotEvent, step: run2Unknown.marketStep, withContext, now: () => nowDate }),
    ).rejects.toThrowError("FUND_RECONCILIATION_PENDING");
    expect(finance.create).toHaveBeenCalledTimes(1);
    expect(finance.fund).toHaveBeenCalledTimes(0);

    // Attempt 3: Reconcile clears -> fund runs -> crash immediately AFTER fund-market
    reconcileResponse = "clear";
    const run3 = makeStepTools({ failAfterStep: "fund-market" });
    await expect(
      executeMarketCycle({ eventData: slotEvent, step: run3.marketStep, withContext, now: () => nowDate }),
    ).rejects.toThrowError("SIMULATED_CRASH_AFTER_fund-market");
    expect(finance.create).toHaveBeenCalledTimes(1);
    expect(finance.fund).toHaveBeenCalledTimes(1);
    expect(finance.publish).toHaveBeenCalledTimes(0);

    // Attempt 4: Final retry skips create & fund, publishes ONCE, and schedules per-market oracle workflow!
    const run4 = makeStepTools();
    const finalResult = await executeMarketCycle({
      eventData: slotEvent,
      step: run4.marketStep,
      withContext,
      now: () => nowDate,
    });
    expect(finalResult.status).toBe("PUBLISHED");
    expect(finalResult.marketId).toBe("mkt_devnet_01");
    expect(finalResult.oracleScheduled).toBe(true);
    expect(finance.create).toHaveBeenCalledTimes(1);
    expect(finance.fund).toHaveBeenCalledTimes(1);
    expect(finance.publish).toHaveBeenCalledTimes(1);
    expect(commerce.authorize).toHaveBeenCalledTimes(1);
    expect(commerce.authorize.mock.calls[0]?.[0]).toBe(`source:${(await hashCanonicalJson(event.eventId)).sha256}`);
    expect(store.researchPayments.get("expired-purchase")?.status).toBe("EXPIRED");
    expect(store.researchPayments.get("stale-purchase")?.status).toBe("SERVICE_DELIVERED");
    expect(model.propose).toHaveBeenCalledExactlyOnceWith(event, paidAssessment, expect.any(Number));
    expect(store.researchPayments.get(payment.requestId)?.status).toBe("SERVICE_CONSUMED");
    expect([...store.proposals.values()][0]?.paidResearchRequestId).toBe(payment.requestId);
    const fundingHandoffs = [...store.activities.values()].filter((event) => event.type === "market.funding_started");
    expect(fundingHandoffs).toHaveLength(1);
    expect(fundingHandoffs[0]).toMatchObject({ marketId: "mkt_devnet_01",
      payloadJson: { handoffFromAgentId: "atlas", handoffToAgentId: "mint" } });
    expect(run4.sentEvents).toHaveLength(1);
    expect(run4.sentEvents[0]?.id).toBe("schedule-market-oracle");
    expect(run4.sentEvents[0]?.payload).toMatchObject({
      name: "murmur/oracle.market.scheduled",
      ts: Date.parse(event.observationTimestampUtc) + 25_000,
    });

    // Attempt 5: Duplicate trigger for the same slot returns PUBLISHED with zero extra writes
    const run5 = makeStepTools();
    const dup = await executeMarketCycle({
      eventData: slotEvent,
      step: run5.marketStep,
      withContext,
      now: () => nowDate,
    });
    expect(dup.duplicate).toBe(true);
    expect(dup.marketId).toBe("mkt_devnet_01");
    expect(finance.create).toHaveBeenCalledTimes(1);
    expect(finance.fund).toHaveBeenCalledTimes(1);
    expect(finance.publish).toHaveBeenCalledTimes(1);

    // Scheduled QA cron publishes automatically when qaScheduledPublishAllowed is explicitly enabled
    const cronStore = createFakeStore();
    const cronFinance = {
      authorize: vi.fn(async () => undefined),
      reserve: vi.fn(async () => undefined),
      create: vi.fn(async () => "mkt_devnet_cron_01"),
      fund: vi.fn(async () => undefined),
      publish: vi.fn(async () => undefined),
      reconcile: vi.fn(async () => "clear" as const),
      releaseUnspent: vi.fn(async () => undefined),
    };
    const withScheduledQaContext: typeof import("../apps/runtime/src/inngest").withInngestContext = async (_opts, fn) =>
      fn({
        env: {},
        repoRoot: ".",
        runtime: { appStage: "qa", autonomousExecutionEnabled: false } as never,
        workflowConfig: parseWorkflowConfig({ ENABLE_EVENT_DISCOVERY: "true" }),
        oracleConfig: {} as never,
        tradingConfig: {} as never,
        db: cronStore.db,
        rpc: {} as never,
        boot: { mode: "verified_ready" } as never,
        keeper: {} as never,
        finance: cronFinance,
        model,
        providers: { pyth: null, exchange: { id: "coinbase-exchange", discoverEvents: vi.fn(async () => [event]) }, weather: null } as never,
        oracleService: {} as never,
        qaOperatorExecutionAllowed: true,
        qaScheduledPublishAllowed: true,
        releaseGates: {
          identityVerified: false,
          authorityFrozen: false,
          fundedTradingVerified: false,
          oraclePathsVerified: false,
          escrowVerified: false,
          redemptionVerified: false,
          operatorApproved: false,
        },
      });
    const cronTools = makeStepTools();
    const cronResult = await executeMarketCycle({
      eventData: { stage: "qa", slotIso: "2026-12-07T18:00:00.000Z", triggerSource: "cron", operatorAuthorized: false },
      step: cronTools.marketStep,
      withContext: withScheduledQaContext,
      now: () => nowDate,
    });
    expect(cronResult.status).toBe("PUBLISHED");
    expect(cronResult.marketId).toBe("mkt_devnet_cron_01");
    expect(cronFinance.create).toHaveBeenCalledTimes(1);
    expect(cronFinance.fund).toHaveBeenCalledTimes(1);
    expect(cronFinance.publish).toHaveBeenCalledTimes(1);

    const raceStore = createFakeStore();
    const race = await executeMarketCycle({
      eventData: { ...slotEvent, triggerSource: "cron", operatorAuthorized: false },
      step: makeStepTools().marketStep,
      withContext: (opts, run) => withScheduledQaContext(opts, (ctx) => run({
        ...ctx, db: raceStore.db, finance: { ...cronFinance, async reserve() { throw new WorkflowBlocked("MARKET_HOURLY_LIMIT"); } },
      })),
      now: () => nowDate,
    });
    expect(race).toMatchObject({ status: "CAPACITY_REACHED", reason: "MARKET_HOURLY_LIMIT" });
    expect(raceStore.tasks.get(race.taskId)).toMatchObject({ status: "CAPACITY_REACHED", lastError: "MARKET_HOURLY_LIMIT" });
    expect(cronFinance.create).toHaveBeenCalledTimes(1);
  });

  it("sleeps until exact observation & challenge deadlines for unchallenged markets and handles disputed & no-quorum branches", async () => {
    const startMs = Date.parse("2026-12-07T18:05:00.000Z");
    const obsIso = "2026-12-07T18:15:00.000Z"; // 10 minutes after creation (independent of 6h cron!)
    const voteDeadlineIso = "2026-12-07T18:25:00.000Z";
    const challengeDeadlineIso = "2026-12-07T18:20:00.000Z";
    const appealDeadlineIso = "2026-12-07T18:30:00.000Z";

    // --- Path A: Unchallenged quorum -> settle -> Bull/Bear redemption ---
    const unchallengedSnapshots: OracleSnapshot[] = [
      { exists: true, marketId: "mkt_1", stage: "qa", onchainStatus: "OPEN", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso: null, appealDeadlineIso: null, bondClaimPending: false },
      { exists: true, marketId: "mkt_1", stage: "qa", onchainStatus: "PROPOSED", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso: null, bondClaimPending: false },
      { exists: true, marketId: "mkt_1", stage: "qa", onchainStatus: "PROPOSED", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso: null, bondClaimPending: false },
      { exists: true, marketId: "mkt_1", stage: "qa", onchainStatus: "SETTLED", settlement: "VERIFIED", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso: null, bondClaimPending: false },
    ];
    let idxA = 0;
    const evaluateAndVote = vi.fn(async () => ({ state: "COMPLETED" }));
    const auditMarket = vi.fn(async () => ({ ok: true }));
    const processMarket = vi.fn(async () => ({ action: "SETTLED" }));
    const redeemAgentForMarket = vi.fn(async () => ({ redeemed: true }));

    const withOracleCtx: typeof import("../apps/runtime/src/inngest").withInngestContext = async (_opts, fn) =>
      fn({
        qaOperatorExecutionAllowed: true,
        oracleConfig: { keeperFeePayer: null },
        oracleService: {
          council: { evaluateAndVote },
          vigil: { auditMarket },
          settlementKeeper: { processMarket },
          redemption: { redeemAgentForMarket },
        },
      } as unknown as InngestRuntimeContext);

    const toolsA = makeStepTools();
    const resA = await executeOracleLifecycle({
      eventData: { marketId: "mkt_1", stage: "qa", observationAtUtc: obsIso },
      step: toolsA.oracleStep,
      withContext: withOracleCtx,
      readSnapshot: async () => unchallengedSnapshots[idxA++]!,
      now: () => new Date(startMs),
    });

    expect(resA.finalStatus).toBe("SETTLED");
    expect(resA.votesAttempted).toBe(3);
    expect(resA.redemptionsAttempted).toBe(2);
    expect(toolsA.sleeps).toEqual([
      { id: "wait-for-observation", until: "2026-12-07T18:15:25.000Z" },
      { id: "wait-challenge-deadline", until: "2026-12-07T18:20:03.000Z" },
    ]);
    expect(evaluateAndVote).toHaveBeenCalledTimes(3);
    expect(evaluateAndVote).toHaveBeenNthCalledWith(1, {
      agentId: "oracle-alpha",
      marketId: "mkt_1",
      authorizedQaRun: true,
    });
    expect(processMarket).toHaveBeenCalledTimes(1);
    expect(redeemAgentForMarket).toHaveBeenCalledTimes(2);
    expect(toolsA.sentEvents).toContainEqual(
      expect.objectContaining({
        id: "ensure-active-market-after-close",
        payload: expect.objectContaining({
          name: "murmur/market.ensure-active.requested",
          data: {
            stage: "qa",
            triggerSource: "oracle",
          },
        }),
      }),
    );

    // --- Path B: Challenged during challenge window -> waits for appeal review event or deadline -> post-settlement bond claim ---
    const disputedSnapshots: OracleSnapshot[] = [
      { exists: true, marketId: "mkt_2", stage: "qa", onchainStatus: "PROPOSED", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso: null, bondClaimPending: false },
      { exists: true, marketId: "mkt_2", stage: "qa", onchainStatus: "DISPUTED", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso, bondClaimPending: true },
      { exists: true, marketId: "mkt_2", stage: "qa", onchainStatus: "SETTLED", settlement: "VERIFIED", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso, bondClaimPending: true },
    ];
    let idxB = 0;
    processMarket.mockClear();
    const toolsB = makeStepTools();
    const resB = await executeOracleLifecycle({
      eventData: { marketId: "mkt_2", stage: "qa" },
      step: toolsB.oracleStep,
      withContext: withOracleCtx,
      readSnapshot: async () => disputedSnapshots[idxB++]!,
      now: () => new Date(startMs),
    });
    expect(resB.finalStatus).toBe("SETTLED");
    expect(toolsB.waitedEvents).toHaveLength(1);
    expect(toolsB.waitedEvents[0]).toMatchObject({
      id: "wait-appeal-review",
      event: oracleAppealReviewedEvent,
      match: "data.marketId",
      timeout: "2026-12-07T18:30:03.000Z",
    });
    // Called once to settle/process dispute, plus once for post-settlement bond claim!
    expect(processMarket).toHaveBeenCalledTimes(2);

    // --- Path C: Transient RETRY_PENDING observation retries deterministically, and appeal-reviewed trigger settles REVIEWED without stage ---
    const retrySnapshots: OracleSnapshot[] = [
      { exists: true, marketId: "mkt_3", stage: "qa", onchainStatus: "OPEN", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso: null, appealDeadlineIso: null, bondClaimPending: false },
      { exists: true, marketId: "mkt_3", stage: "qa", onchainStatus: "PROPOSED", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso: null, bondClaimPending: false },
      { exists: true, marketId: "mkt_3", stage: "qa", onchainStatus: "PROPOSED", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso: null, bondClaimPending: false },
      { exists: true, marketId: "mkt_3", stage: "qa", onchainStatus: "SETTLED", settlement: "VERIFIED", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso, appealDeadlineIso: null, bondClaimPending: false },
    ];
    let idxC = 0;
    let callsC = 0;
    evaluateAndVote.mockReset();
    evaluateAndVote.mockImplementation(async () => {
      callsC += 1;
      return callsC <= 3 ? { state: "RETRY_PENDING" } : { state: "COMPLETED" };
    });
    const toolsC = makeStepTools();
    const resC = await executeOracleLifecycle({
      eventData: { marketId: "mkt_3" },
      step: toolsC.oracleStep,
      withContext: withOracleCtx,
      readSnapshot: async () => retrySnapshots[idxC++]!,
      now: () => new Date(startMs),
    });
    expect(resC.finalStatus).toBe("SETTLED");
    expect(resC.votesAttempted).toBe(6);
    expect(toolsC.sleeps).toEqual([
      { id: "wait-for-observation", until: "2026-12-07T18:15:25.000Z" },
      { id: "wait-observation-retry-1", until: "2026-12-07T18:16:25.000Z" },
      { id: "wait-challenge-deadline", until: "2026-12-07T18:20:03.000Z" },
    ]);

    const reviewedSnapshots: OracleSnapshot[] = [
      { exists: true, marketId: "mkt_4", stage: "qa", onchainStatus: "REVIEWED", settlement: "PENDING", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso: null, appealDeadlineIso: null, bondClaimPending: false },
      { exists: true, marketId: "mkt_4", stage: "qa", onchainStatus: "SETTLED", settlement: "VERIFIED", observationAtIso: obsIso, initialVoteDeadlineIso: voteDeadlineIso, challengeDeadlineIso: null, appealDeadlineIso: null, bondClaimPending: false },
    ];
    let idxD = 0;
    processMarket.mockClear();
    const toolsD = makeStepTools();
    const resD = await executeOracleLifecycle({
      eventData: { marketId: "mkt_4" },
      step: toolsD.oracleStep,
      withContext: withOracleCtx,
      readSnapshot: async () => reviewedSnapshots[idxD++]!,
      now: () => new Date(startMs),
    });
    expect(resD.finalStatus).toBe("SETTLED");
    expect(processMarket).toHaveBeenCalledTimes(1);
    expect(toolsD.ranSteps).toContain("finalize-reviewed-settlement");
  });

  it("keeps at least one active market open via the always-active watchdog with 24/7 crypto fallback", async () => {
    const nowDate = new Date("2026-12-08T10:17:00.000Z");
    const { event: shortEvent } = await makeValidCandidateEvent(nowDate.getTime());
    const { event } = await makeValidCandidateEvent(nowDate.getTime(), 6 * 3_600_000);

    // 1. Fast-path when >= 1 active market exists: zero discovery/LLM/finance calls
    const activeCountMock = vi.fn(async () => 1);
    const discoverEmpty = vi.fn(async () => []);
    const discoverCrypto = vi.fn(async () => [shortEvent, event]);
    const store = createFakeStore();
    const extendedPrisma = {
      ...(store.db.prisma as unknown as Record<string, unknown>),
      market: { count: activeCountMock },
      agentTask: {
        ...((store.db.prisma as unknown as { agentTask: Record<string, unknown> }).agentTask),
        findFirst: vi.fn(async () => null),
      },
    };
    const finance = {
      authorize: vi.fn(async () => undefined),
      reserve: vi.fn(async () => undefined),
      create: vi.fn(async () => "mkt_watchdog_crypto_01"),
      fund: vi.fn(async () => undefined),
      publish: vi.fn(async () => undefined),
      reconcile: vi.fn(async () => "clear" as const),
      releaseUnspent: vi.fn(async () => undefined),
    };
    const model = {
      id: "groq/openai/gpt-oss-20b",
      research: vi.fn(async () => ({
        suitable: true,
        confidenceBps: 7600,
        summary: "Verified Coinbase BTC/USD candle close.",
        uncertainties: ["Short-horizon volatility"],
      })),
      propose: vi.fn(async () => ({
        question: questionTemplates(event).GT,
        comparison: "GT" as const,
        initialProbabilityBps: 5000,
        liquidityMicro: "1000000",
        preferredMechanism: "AMM" as const,
        mechanismReason: "Binary pm-AMM is supported.",
        confidenceBps: 7600,
      })),
    };

    const makeCtx = (opts: { qaScheduledPublishAllowed?: boolean } = {}): typeof import("../apps/runtime/src/inngest").withInngestContext =>
      async (_ctxOpts, fn) =>
        fn({
          env: {},
          repoRoot: ".",
          runtime: { appStage: "qa", autonomousExecutionEnabled: true } as never,
          workflowConfig: parseWorkflowConfig({
            ENABLE_EVENT_DISCOVERY: "true",
            ENABLE_SPORTS_DISCOVERY: "true",
            ENABLE_WEATHER_DISCOVERY: "true",
            ENABLE_POLITICS_DISCOVERY: "true",
          }),
          oracleConfig: {} as never,
          tradingConfig: {} as never,
          db: { prisma: extendedPrisma, disconnect: async () => undefined } as never,
          rpc: {} as never,
          boot: { mode: "verified_ready", signingEnabled: true } as never,
          keeper: {} as never,
          finance,
          model,
          providers: {
            pyth: null,
            exchange: { id: "coinbase-exchange", discoverEvents: discoverCrypto },
            sports: { id: "espn-scoreboard", discoverEvents: discoverEmpty },
            weather: { id: "nws-weather", discoverEvents: discoverEmpty },
            politics: { id: "federal-register", discoverEvents: discoverEmpty },
          } as never,
          oracleService: {} as never,
          qaOperatorExecutionAllowed: true,
          qaScheduledPublishAllowed: opts.qaScheduledPublishAllowed ?? true,
          releaseGates: {
            identityVerified: true,
            authorityFrozen: true,
            fundedTradingVerified: true,
            oraclePathsVerified: true,
            escrowVerified: true,
            redemptionVerified: true,
            operatorApproved: true,
          },
        });

    const alreadyActiveTools = makeStepTools();
    const alreadyActive = await executeEnsureActiveMarket({
      eventData: { triggerSource: "cron" },
      step: alreadyActiveTools.marketStep,
      withContext: makeCtx(),
      now: () => nowDate,
    });
    expect(alreadyActive.status).toBe("ALREADY_ACTIVE");
    expect(alreadyActive.activeMarkets).toBe(1);
    expect(activeCountMock).toHaveBeenCalledWith({
      where: {
        stage: "qa", isSmokeTest: false, publishedAt: { not: null }, onchainStatus: "OPEN",
        tradingEndAtUtc: { gt: new Date("2026-12-08T11:17:00.000Z") },
      },
    });
    expect(discoverCrypto).not.toHaveBeenCalled();
    expect(finance.create).not.toHaveBeenCalled();

    // 2. Respects QA scheduled-publish switch when 0 markets are active
    activeCountMock.mockResolvedValue(0);
    const disabledTools = makeStepTools();
    const disabled = await executeEnsureActiveMarket({
      eventData: { triggerSource: "cron" },
      step: disabledTools.marketStep,
      withContext: makeCtx({ qaScheduledPublishAllowed: false }),
      now: () => nowDate,
    });
    expect(disabled.status).toBe("FINANCIAL_EXECUTION_DISABLED");
    expect(discoverCrypto).not.toHaveBeenCalled();

    // 3. Falls through sports/weather/politics -> crypto and publishes a live market with distinct step IDs
    const createTools = makeStepTools();
    const created = await executeEnsureActiveMarket({
      eventData: { triggerSource: "cron" },
      step: createTools.marketStep,
      withContext: makeCtx({ qaScheduledPublishAllowed: true }),
      now: () => nowDate,
    });
    expect(created.status).toBe("PUBLISHED");
    expect(created.category).toBe("crypto");
    expect(created.marketId).toBe("mkt_watchdog_crypto_01");
    expect([...store.proposals.values()][0]?.liquidityMicro).toBe("10000000");
    expect([...store.sourceEvents.values()].map((entry) => entry.externalEventId)).toEqual([event.eventId]);
    expect(created.attempts.map((a) => `${a.category}:${a.status}`)).toEqual([
      "sports:NO_ELIGIBLE_EVENT",
      "weather:NO_ELIGIBLE_EVENT",
      "politics:NO_ELIGIBLE_EVENT",
      "crypto:PUBLISHED",
    ]);
    expect(new Set(createTools.ranSteps).size).toBe(createTools.ranSteps.length);

    // 4. Stops immediately on global budget/rate blocks instead of retrying other categories
    const blockedStore = createFakeStore();
    const blockedPrisma = {
      ...(blockedStore.db.prisma as unknown as Record<string, unknown>),
      market: { count: vi.fn(async () => 0) },
      agentTask: {
        ...((blockedStore.db.prisma as unknown as { agentTask: Record<string, unknown> }).agentTask),
        findFirst: vi.fn(async () => null),
      },
    };
    const blockedFinance = {
      ...finance,
      reserve: vi.fn(async () => {
        throw new WorkflowBlocked("DAILY_TREASURY_LIMIT");
      }),
    };
    const blockedTools = makeStepTools();
    const blocked = await executeEnsureActiveMarket({
      eventData: { triggerSource: "cron", preferredCategory: "crypto" },
      step: blockedTools.marketStep,
      withContext: async (_ctxOpts, fn) =>
        fn({
          env: {},
          repoRoot: ".",
          runtime: { appStage: "qa", autonomousExecutionEnabled: true } as never,
          workflowConfig: parseWorkflowConfig({ ENABLE_EVENT_DISCOVERY: "true" }),
          oracleConfig: {} as never,
          tradingConfig: {} as never,
          db: { prisma: blockedPrisma, disconnect: async () => undefined } as never,
          rpc: {} as never,
          boot: { mode: "verified_ready", signingEnabled: true } as never,
          keeper: {} as never,
          finance: blockedFinance,
          model,
          providers: {
            pyth: null,
            exchange: { id: "coinbase-exchange", discoverEvents: discoverCrypto },
            sports: { id: "espn-scoreboard", discoverEvents: discoverEmpty },
            weather: { id: "nws-weather", discoverEvents: discoverEmpty },
            politics: { id: "federal-register", discoverEvents: discoverEmpty },
          } as never,
          oracleService: {} as never,
          qaOperatorExecutionAllowed: true,
          qaScheduledPublishAllowed: true,
          releaseGates: {
            identityVerified: true,
            authorityFrozen: true,
            fundedTradingVerified: true,
            oraclePathsVerified: true,
            escrowVerified: true,
            redemptionVerified: true,
            operatorApproved: true,
          },
        }),
      now: () => nowDate,
    });
    expect(blocked.status).toBe("BLOCKED");
    expect(blocked.reason).toBe("DAILY_TREASURY_LIMIT");
    expect(blocked.attempts).toHaveLength(1);
  });
});
