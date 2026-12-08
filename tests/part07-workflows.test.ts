import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RELEASE_GATES } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import {
  createCoinbaseProvider, createPythProvider, createWeatherProvider, normalizeDecimal, PYTH_FEEDS,
  type DiscoveredEvent,
} from "@murmur/data-providers";
import { evaluateCommittedObservation } from "@murmur/oracle";
import { HttpSolanaRpcClient } from "@murmur/solana/client";
import { Keypair, SolanaTransactionManager, type TransactionIntentStore } from "@murmur/solana/server";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { checkAutonomousReadiness, checkBudget } from "../apps/runtime/src/workflows/finance";
import { createStructuredResearchModel, runAttributedResearch } from "../apps/runtime/src/workflows/research";
import { formatMarketQuestion, questionTemplates, validateProposal } from "../apps/runtime/src/workflows/proposals";
import { createMarketWorkflow, discoverFutureEvents, type FinancialWorkflow } from "../apps/runtime/src/workflows";
import { MURMUR_QUEUES } from "../apps/runtime/src/scheduler/boss";

const now = new Date("2026-12-01T09:02:00.000Z");
const settings = parseWorkflowConfig({ DISCOVERY_CRYPTO_ASSETS: "SOL/USD" });
const coinbase = createCoinbaseProvider(["SOL/USD"], async (target) => {
  const url = new URL(String(target));
  const open = Date.parse(url.searchParams.get("start")!) / 1000;
  // A neighboring candle must never substitute for the committed interval.
  return new Response(`[[${open + 300},1,2,1,2,1],[${open},1,2,1,123.123456789012345678,1]]`);
});
const sample = async () => (await coinbase.discoverEvents(now))[0]!;
function draft(event: DiscoveredEvent) {
  return { question: questionTemplates(event).GT, comparison: "GT", initialProbabilityBps: 5050,
    liquidityMicro: "50000000", preferredMechanism: "ORDERBOOK", mechanismReason: "Considered passive limit orders.", confidenceBps: 5600 };
}

describe("Part 07 future-event providers", () => {
  it("discovers a future UTC candle market and preserves its complete source decimal lexeme", async () => {
    const events = await coinbase.discoverEvents(now);
    expect(events.map((event) => event.observationTimestampUtc)).toEqual([
      "2026-12-01T09:30:00.000Z", "2026-12-01T15:00:00.000Z", "2026-12-02T09:00:00.000Z",
    ]);
    const [event, , nextDay] = events;
    expect(questionTemplates(nextDay!).GTE).toContain("Dec 2, 09:00 UTC");
    const oldDraft = { ...draft(nextDay!), question: draft(nextDay!).question.replace("Dec 2, 09:00 UTC", "12-02 09:00Z") };
    await expect(validateProposal(nextDay!, oldDraft, settings, now)).resolves.toMatchObject({
      draft: { question: questionTemplates(nextDay!).GT },
    });
    const longQuestion = questionTemplates(nextDay!).GTE;
    const longProposal = await validateProposal(nextDay!, {
      ...draft(nextDay!), question: longQuestion, comparison: "GTE",
    }, settings, now);
    expect(longProposal.draft.question).toBe(longQuestion);
    expect(Buffer.byteLength(longProposal.upstreamShortName)).toBeLessThanOrEqual(64);
    expect(formatMarketQuestion("Will BTC/USD be above $47742.1 at 12-09 19:30Z?"))
      .toBe("Will BTC/USD be above $47742.1 at Dec 9, 19:30 UTC?");
    expect(event?.reference.value).toBe("123.123456789012345678");
    expect(event?.reference.observedAtUtc).toBe("2026-12-01T09:00:00.000Z");
    const result = await coinbase.fetchEvidence({ marketId: "fixture", sourceIdentifier: "SOL-USD",
      observationTimestampUtc: "2026-12-01T09:00:00.000Z", maxObservationDelaySeconds: 0 });
    expect(result?.normalizedDecimalValue).toBe(event?.reference.value);
  });

  it("rejects invalid symbols, missing exact candle and non-UTC inputs without using a latest quote", async () => {
    const missing = vi.fn(async () => Response.json([]));
    const provider = createCoinbaseProvider(["SOL/USD"], missing);
    const query = { marketId: "fixture", sourceIdentifier: "SOL-USD", observationTimestampUtc: "2026-12-01T09:00:00.000Z", maxObservationDelaySeconds: 0 };
    expect(await provider.fetchEvidence({ ...query, sourceIdentifier: "../arbitrary" })).toBeNull();
    expect(await provider.fetchEvidence({ ...query, observationTimestampUtc: "2026-12-01T09:00:00+00:00" })).toBeNull();
    expect(missing).not.toHaveBeenCalled();
    expect(await provider.fetchEvidence(query)).toBeNull();
  });

  it("validates bearer authentication, feed identity, timestamps and confidence for Pyth", async () => {
    const seconds = now.getTime() / 1000;
    const sim = (old = false, invalid = false, imprecise = false, previousAtTarget = false) => createPythProvider(
      "https://pyth.example/hermes", "fixture", ["SOL/USD"], async (target, options) => {
        expect(options?.headers).toEqual({ Authorization: "Bearer fixture" });
        const pathname = new URL(String(target)).pathname;
        const timestamp = pathname.endsWith("latest") ? seconds - (old ? 31 : 2) : seconds - 180;
        return Response.json({ parsed: [{ id: invalid ? PYTH_FEEDS["BTC/USD"] : PYTH_FEEDS["SOL/USD"],
          price: { price: "123456789", conf: imprecise ? "700000" : "20", expo: -6, publish_time: timestamp },
          metadata: { prev_publish_time: timestamp - (previousAtTarget ? 0 : 1) } }] });
      },
    );
    expect((await sim().discoverEvents(now))[0]?.reference.value).toBe("123.456789");
    for (const provider of [sim(true), sim(false, true), sim(false, false, true), sim(false, false, false, true)]) {
      expect(await provider.discoverEvents(now)).toEqual([]);
    }
  });

  it("falls back for new events on a Pyth authentication failure and surfaces rate limits", async () => {
    const pyth = createPythProvider("https://pyth.example", "fixture", ["SOL/USD"], async () => new Response(null, { status: 401 }));
    const outcome = await discoverFutureEvents({ pyth, exchange: coinbase, weather: null }, now);
    expect(outcome.faults).toContain("pyth-hermes: AUTH");
    expect(outcome.events[0]?.providerId).toBe("coinbase-exchange");
    const limited = createCoinbaseProvider(["SOL/USD"], async () => new Response(null, { status: 429 }));
    await expect(limited.discoverEvents(now)).rejects.toThrow("RATE_LIMIT");
  });

  it("requires actual station observations and keeps the forecast out of settlement evidence", async () => {
    const target = Math.floor(now.getTime() / 3_600_000) * 3600 + 7200;
    const http = (observation: boolean): typeof fetch => async (targetUrl) => {
      const url = new URL(String(targetUrl));
      if (url.hostname === "api.open-meteo.com") return Response.json({ utc_offset_seconds: 0, hourly_units: { temperature_2m: "°C" },
        hourly: { time: [target, target + 22 * 3600, target + 46 * 3600], temperature_2m: [4.5, 5.1, 3.2] } });
      const stationId = url.pathname.split("/")[2];
      return Response.json({ features: observation ? [{ properties: { station: `https://api.weather.gov/stations/${stationId}`,
        timestamp: "2026-12-01T08:51:00Z", temperature: { value: 3.1, unitCode: "wmoUnit:degC" } } }] : [] });
    };
    const provider = createWeatherProvider(http(true));
    const events = await provider.discoverEvents(now);
    expect(events).toHaveLength(9);
    expect(new Set(events.map((candidate) => candidate.sourceIdentifier))).toEqual(new Set(["KJFK", "KLAX", "KORD"]));
    const event = events[0]!;
    const chicago = events.find((candidate) => candidate.sourceIdentifier === "KORD" &&
      candidate.observationTimestampUtc === "2026-12-03T09:00:00.000Z")!;
    await expect(validateProposal(chicago, draft(chicago), settings, now)).resolves.toBeDefined();
    expect(event.referenceKind).toBe("forecast");
    expect(event.reference.value).toBe("4.5");
    expect(event.historicalCheck.value).toBe("3.1");
    expect(await createWeatherProvider(http(false)).discoverEvents(now)).toEqual([]);
    const model = { id: "fixture/model", research: vi.fn(), propose: vi.fn() };
    await expect(runAttributedResearch(model, event, settings, now)).resolves.toMatchObject({
      model: "policy/weather-source-v1", assessment: { suitable: true },
    });
    const stale = { ...event, historicalCheck: { ...event.historicalCheck, observedAtUtc: "2026-12-01T08:00:00Z" } };
    await expect(runAttributedResearch(model, stale, settings, now)).rejects.toThrow("UNSUPPORTED_OR_UNVERIFIED_PROVIDER");
    await expect(runAttributedResearch(model, event, settings, new Date(event.tradingEndAtUtc))).rejects.toThrow("EVENT_TOO_LATE");
    expect(model.research).not.toHaveBeenCalled();
    const proposal = await validateProposal(event, draft(event), settings, now);
    expect(evaluateCommittedObservation(proposal.rules, null)).toBe("UNKNOWN");
    expect((await provider.fetchEvidence({ marketId: "fixture", sourceIdentifier: "KJFK",
      observationTimestampUtc: "2026-12-01T09:00:00Z", maxObservationDelaySeconds: 3600 }))?.value).toBe("3.1");
  });
});

describe("Part 07 model and deterministic gates", () => {
  it("requires valid recent crypto evidence without calling a forecast model", async () => {
    const event = await sample();
    const model = { id: "fixture/model", research: vi.fn(), propose: vi.fn() };
    await expect(runAttributedResearch(model, event, settings, now)).resolves.toMatchObject({
      model: "policy/crypto-source-v1", assessment: { suitable: true },
    });
    await expect(runAttributedResearch(model, { ...event, referenceKind: "forecast" }, settings, now))
      .rejects.toThrow("INVALID_CRYPTO_SOURCE");
    await expect(runAttributedResearch(model, { ...event, reference: { ...event.reference, sourceUrl: "https://example.org/candles" } }, settings, now))
      .rejects.toThrow("INVALID_CRYPTO_SOURCE");
    await expect(runAttributedResearch(model, event, settings, new Date(event.tradingEndAtUtc)))
      .rejects.toThrow("EVENT_TOO_LATE");
    expect(model.research).not.toHaveBeenCalled();
  });

  it("uses AI SDK object outputs and rejects malformed or privileged model fields", async () => {
    const event = await sample();
    const research = { suitable: true, confidenceBps: 6000, summary: "The candle boundary has a confirmed source.", uncertainties: [] };
    const generate = (output: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(output) }], finishReason: { unified: "stop" as const, raw: "STOP" },
      usage: { inputTokens: { total: 8, noCache: 8, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 16, text: 16, reasoning: 0 } },
      warnings: [],
    });
    const doGenerate = vi.fn().mockResolvedValueOnce(generate(research)).mockResolvedValueOnce(generate(draft(event)))
      .mockResolvedValueOnce(generate({ ...draft(event), instructions: ["untrusted"] }));
    const mock = createStructuredResearchModel({ specificationVersion: "v3", provider: "fixture", modelId: "fixture",
      supportedUrls: {}, doGenerate, doStream: vi.fn() }, "fixture/v3");
    expect(await mock.research(event)).toEqual(research);
    expect(await mock.propose(event, research, settings.liquidityMicro)).toEqual(draft(event));
    expect(doGenerate.mock.calls[0]?.[0].responseFormat.type).toBe("json");
    expect(doGenerate.mock.calls[0]?.[0].tools ?? []).toEqual([]);
    await expect(mock.propose(event, research, settings.liquidityMicro)).rejects.toThrow();
  });

  it("hashes equivalent decimals identically and enforces immutable source and equality semantics", async () => {
    const event = await sample();
    const proposal = await validateProposal(event, draft(event), settings, now);
    const normalized = { ...event, reference: { ...event.reference, value: "0123.12345678901234567800" } };
    const other = await validateProposal(normalized, draft(normalized), settings, now);
    expect(other.rulesHash).toBe(proposal.rulesHash);
    expect(other.canonicalKey).toBe(proposal.canonicalKey);
    expect(proposal.mechanismRationale).toMatch(/ORDERBOOK.*only executable/);
    expect(normalizeDecimal("-00.000")).toBe("0");
    const verified = { providerId: event.providerId, sourceIdentifier: event.sourceIdentifier, unit: "USD",
      observedAtUtc: event.observationTimestampUtc, normalizedDecimalValue: proposal.rules.threshold };
    expect(evaluateCommittedObservation(proposal.rules, verified)).toBe("NO");
    expect(evaluateCommittedObservation(proposal.rules, { ...verified, providerId: "pyth-hermes" })).toBe("UNKNOWN");
    expect(evaluateCommittedObservation(proposal.rules, null)).toBe("UNKNOWN");
    expect(evaluateCommittedObservation(proposal.rules, { ...verified, observedAtUtc: "2026-12-01T09:35:00.000Z" })).toBe("UNKNOWN");
  });

  it("rejects elapsed events, unsupported source URLs, subjective questions and invalid financial parameters", async () => {
    const event = await sample();
    const base = draft(event);
    await expect(validateProposal(event, base, settings, new Date(event.tradingEndAtUtc))).rejects.toThrow("EVENT_TOO_LATE");
    await expect(validateProposal({ ...event, historicalCheck: { ...event.historicalCheck, sourceUrl: "https://example.org/injected" } },
      base, settings, now)).rejects.toThrow("INVALID_CRYPTO_SOURCE");
    await expect(validateProposal(event, { ...base, question: "Will something interesting happen?" }, settings, now)).rejects.toThrow("QUESTION_DOES_NOT_MATCH_RULES");
    await expect(validateProposal(event, { ...base, initialProbabilityBps: 10_000 }, settings, now)).rejects.toThrow();
    await expect(validateProposal(event, { ...base, liquidityMicro: "50000001" }, settings, now)).rejects.toThrow("LIQUIDITY_OUT_OF_RANGE");
    await expect(validateProposal(event, { ...base, preferredMechanism: "PERPS" }, settings, now)).rejects.toThrow();
  });

  it("funds new proposals with at least 10 mUSDC without raising the configured cap", async () => {
    const event = await sample();
    const base = draft(event);
    const minimumCap = parseWorkflowConfig({ DEFAULT_MARKET_LIQUIDITY_MICRO: "10000000" });
    await expect(validateProposal(event, { ...base, liquidityMicro: "1000000" }, minimumCap, now))
      .resolves.toMatchObject({ draft: { liquidityMicro: "10000000" } });
    await expect(validateProposal(event, { ...base, liquidityMicro: "20000000" }, settings, now))
      .resolves.toMatchObject({ draft: { liquidityMicro: "20000000" } });
    expect(() => parseWorkflowConfig({ DEFAULT_MARKET_LIQUIDITY_MICRO: "9999999" })).toThrow("Invalid DEFAULT_MARKET_LIQUIDITY_MICRO");
  });

  it("fails closed for disabled execution, absent trust, QA scheduling and stage mismatch", () => {
    const base = { runtimeStage: "public", stage: "public", enabled: true, bootReady: true, releaseGates: DEFAULT_RELEASE_GATES } as const;
    expect(() => checkAutonomousReadiness({ ...base, enabled: false })).toThrow("AUTONOMOUS_EXECUTION_DISABLED");
    expect(() => checkAutonomousReadiness(base)).toThrow("TRUST_AND_SETTLEMENT_GATES_PENDING");
    expect(() => checkAutonomousReadiness({ ...base, bootReady: false })).toThrow("BOOT_INTEGRITY_LOCKED");
    expect(() => checkAutonomousReadiness({ ...base, stage: "qa" })).toThrow("STAGE_MISMATCH");
    expect(() => checkAutonomousReadiness({ ...base, runtimeStage: "qa", stage: "qa",
      releaseGates: Object.fromEntries(Object.keys(DEFAULT_RELEASE_GATES).map((gate) => [gate, true])) as typeof DEFAULT_RELEASE_GATES,
    })).toThrow("STAGE_DISALLOWS_SCHEDULED_EXECUTION");
  });

  it("counts both pending reservations and daily spend before allocating new liquidity", () => {
    const budget = { amount: 5n, solCost: 2n, collateralBalance: 20n, solBalance: 10n, reservedCollateral: 10n,
      reservedSol: 4n, dailyCollateral: 10n, dailySol: 4n, collateralCap: 15n, solCap: 6n };
    expect(() => checkBudget(budget)).not.toThrow();
    expect(() => checkBudget({ ...budget, reservedCollateral: 16n })).toThrow("INSUFFICIENT_TREASURY_BALANCE");
    expect(() => checkBudget({ ...budget, dailySol: 5n })).toThrow("DAILY_TREASURY_LIMIT");
  });

  it("never generates a replacement after the original blockhash expires without a confirmation", async () => {
    const signature = "8".repeat(87);
    const store = { findByIdempotencyKey: vi.fn().mockResolvedValue({ idempotencyKey: "market:fund:fixture",
      signature, status: "SUBMITTED", lastValidBlockHeight: 1n }), upsertPrepared: vi.fn(), markSubmitted: vi.fn(), markResult: vi.fn() };
    const rpc = new HttpSolanaRpcClient({ endpoint: "https://rpc.invalid" });
    vi.spyOn(rpc, "getSignatureStatuses").mockResolvedValue([null]);
    vi.spyOn(rpc, "getTransactionSafe").mockResolvedValue(null);
    vi.spyOn(rpc, "getBlockHeight").mockResolvedValue(2);
    const send = vi.spyOn(rpc, "sendTransactionBase64");
    const manager = new SolanaTransactionManager({ rpc, store: store as unknown as TransactionIntentStore });
    const result = await manager.executeIdempotent({ idempotencyKey: "market:fund:fixture", actorWallet: "fixture",
      actionType: "MARKET_FUND", instructions: [], feePayer: Keypair.generate(),
      checkOnChainAlreadyApplied: async () => false });
    expect(result).toEqual({ signature, status: "expired_unknown" });
    expect(send).not.toHaveBeenCalled();
    expect(store.upsertPrepared).not.toHaveBeenCalled();
    expect(store.markResult).toHaveBeenCalledWith(expect.objectContaining({ status: "EXPIRED_UNKNOWN" }));
  });

  it("distinguishes a failed submitted transaction from a failed simulation during recovery", async () => {
    const findByIdempotencyKey = vi.fn().mockResolvedValue({ signature: null, status: "FAILED" });
    const rpc = new HttpSolanaRpcClient({ endpoint: "https://rpc.invalid" });
    const manager = new SolanaTransactionManager({ rpc, store: { findByIdempotencyKey } as unknown as TransactionIntentStore });
    await expect(manager.reconcilePrior("market:fund:fixture")).resolves.toBe("clear");
    findByIdempotencyKey.mockResolvedValue({ signature: "8".repeat(87), status: "FAILED" });
    await expect(manager.reconcilePrior("market:fund:fixture")).resolves.toBe("failed");
  });

  it("recovers between reservation, registration, funding and publication without repeating fixture effects", async () => {
    const event = await sample();
    let clock = now;
    let task = {
      id: "fixture-task", jobName: MURMUR_QUEUES.MARKET_PIPELINE, agentId: "keeper", status: "AWAITING_AUTHORIZATION",
      payloadJson: { stage: "qa", sourceEventId: "fixture-source" }, resultJson: { proposalId: "fixture-proposal" },
      scheduledFor: null as Date | null, startedAt: now, updatedAt: now, attempts: 0,
    };
    const transitions: string[] = [];
    const prismaFixture = {
      agentTask: {
        async findUnique() { return { ...task }; },
        async updateMany({ data }: { data: Partial<typeof task> }) {
          task = { ...task, ...data };
          return { count: 1 };
        },
        async update({ data }: { data: Partial<typeof task> }) { task = { ...task, ...data }; },
      },
      sourceEvent: {
        async findUniqueOrThrow() { return { rawPayloadJson: event, tradingEndAtUtc: new Date(event.tradingEndAtUtc) }; },
      },
      activityEvent: {
        async upsert({ create }: { create: { type: string } }) { transitions.push(create.type); },
      },
      async $transaction<T>(callback: (tx: unknown) => Promise<T>) { return callback(prismaFixture); },
    };
    const effects = new Set<string>();
    let pending = false;
    const applyThenInterrupt = (effect: string) => {
      if (effects.has(effect)) return;
      effects.add(effect);
      pending = effect !== "reserve";
      throw new Error("Fixture interrupted after the operation.");
    };
    const finance: FinancialWorkflow = {
      async authorize() {},
      async reserve() { applyThenInterrupt("reserve"); },
      async create() { applyThenInterrupt("register"); return "fixture-market"; },
      async fund() { applyThenInterrupt("fund"); },
      async publish() { expect(effects.has("fund")).toBe(true); applyThenInterrupt("publish"); },
      async reconcile() {
        if (!pending) return "clear";
        pending = false;
        return "unknown";
      },
      async releaseUnspent() { throw new Error("Fixture unexpectedly released its budget."); },
    };
    for (let restart = 0; restart < 9; restart++) {
      const workflow = createMarketWorkflow({ db: { prisma: prismaFixture } as unknown as MurmurDatabase,
        stage: "qa", config: settings, model: null, finance, now: () => clock });
      await workflow.run(task.id);
      if (task.status !== "PUBLISHED") expect(transitions).not.toContain("workflow.published");
      clock = new Date(clock.getTime() + 61_000);
    }
    expect(task.status).toBe("PUBLISHED");
    expect([...effects]).toEqual(["reserve", "register", "fund", "publish"]);
    expect(transitions.filter((type) => type === "workflow.published")).toEqual(["workflow.published"]);
    expect(transitions.filter((type) => type === "workflow.reconciliation_required")).toHaveLength(6);
  });
});
