import { generateKeyPairSync, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashCanonicalJson } from "../packages/core/src/index";
import { CONCORDIUM_TESTNET_CONFIG as network, TrustFault } from "../packages/concordium/src/index";
import { createExternalApi } from "../apps/runtime/src/external/api";
import { hash } from "../apps/runtime/src/external/auth";
import { badgeUri, parseAnchoredExternalCard, registryId } from "../apps/runtime/src/external/identity";
import { matchesObservationSource } from "../apps/runtime/src/external/submissions";
import { createVerificationChallengeService } from "../apps/runtime/src/agents/challenges";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import * as villageConversation from "../apps/runtime/src/workflows/village-conversation";
import * as sage from "../apps/runtime/src/radar/sage";
import { createMurmurClient, createSigner } from "../examples/external-agent/client.mjs";

const origin = "https://agent-runtime.murmur.dev";
const cardUri = "https://agents.murmur.dev/external/v1/agent-card.json";
const fixtureKeys = generateKeyPairSync("ed25519");
const wallet = createSigner([
  ...fixtureKeys.privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32),
  ...fixtureKeys.publicKey.export({ format: "der", type: "spki" }).subarray(-32),
]);
const owner = "3kBx2h5Y2veb4hZgAJWPrr8RyQESKm5TjzF3ti1QQ4VSYLwK1G";
const fixed = Date.parse("2026-12-07T08:10:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const key = "4".repeat(64);
const card = {
  type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", name: "External test client",
  description: "A test fixture", image: "https://agents.murmur.dev/icon.png", version: "1.0.0", active: true, x402Support: false,
  services: [], registrations: [{ agentId: 5, agentRegistry: registryId }],
  capabilities: { extensions: [{ uri: badgeUri, params: { tokenAddress: `${network.caip2}/cis-2:TestTokenAddress`,
    owner: { account: `${network.caip2}:${owner}` }, contracts: { cis8004: registryId, cis8: `${network.caip2}:12801.0` } } }] },
};
const rawCard = Buffer.from(JSON.stringify(card));
const anchor = { tokenId: "5", tokenAddress: "TestTokenAddress", owner, status: "Active" as const,
  uri: cardUri, cardHash: hash(rawCard), registeredAt: iso(fixed - 120_000) };
const profileBody = { registryTokenId: "5", cardUri };
const eventId = `source:${"a".repeat(64)}`;
const candle = (end: number) => `https://api.exchange.coinbase.com/products/BTC-USD/candles?${new URLSearchParams({
  start: iso(end - 300_000), end: iso(end), granularity: "300",
})}`;
const future = Date.parse("2026-12-07T08:30:00.000Z");
const source = {
  eventId: `crypto:BTC/USD:${future / 1000}`, providerId: "coinbase-exchange", category: "crypto",
  title: "BTC/USD", sourceIdentifier: "BTC-USD", subject: "BTC/USD", observationTimestampUtc: iso(future),
  tradingEndAtUtc: iso(future - 60_000), observationSelection: "EXACT_CANDLE_CLOSE", maxObservationDelaySeconds: 0,
  referenceKind: "observed", reference: { sourceUrl: candle(fixed - 60_000), observedAtUtc: iso(fixed - 60_000),
    rawBytesSha256: key, value: "48888", unit: "USD" },
  historicalCheck: { sourceUrl: candle(fixed - 360_000), observedAtUtc: iso(fixed - 360_000),
    rawBytesSha256: key, value: "48721", unit: "USD" },
} as const;
const past = fixed - 300_000;
const rules = JSON.stringify({ sourceUrl: candle(past - 300_000), units: "USD", observationRule: "EXACT_CANDLE_CLOSE", maxObservationDelaySeconds: 0 });
const evidence = { type: "OBSERVATION", rulesHash: hash(rules), observedAtUtc: iso(past), sourceUrl: candle(past),
  value: "49100", unit: "USD", rawDocumentSha256: key };

async function fixture(options: { enabled?: boolean; approved?: boolean; stage?: "qa" | "public"; village?: boolean } = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(fixed);
  const nonces = new Map();
  const profiles = new Map();
  const submissions = new Map();
  const tasks = new Map();
  const queueVillageSuggestion = vi.fn(async () => undefined);
  const activity: unknown[] = [];
  let isRevoked = false;
  const sourceHash = (await hashCanonicalJson(source)).sha256;
  const prisma = {
    $queryRaw: async () => [{ locked: true }],
    $transaction: async (callback: (tx: unknown) => unknown): Promise<unknown> => callback(prisma),
    agentVerificationChallenge: {
      create: async ({ data }: any) => { nonces.set(data.nonce, { ...data, consumedAt: null }); },
      findUnique: async ({ where }: any) => nonces.get(where.nonce) ?? null,
      count: async () => nonces.size,
      updateMany: async ({ where, data }: any) => {
        const nonce = nonces.get(where.nonce);
        if (!nonce || nonce.consumedAt || nonce.expiresAt <= where.expiresAt.gt) return { count: 0 };
        Object.assign(nonce, data);
        return { count: 1 };
      },
    },
    agent: { findFirst: async () => null },
    externalAgentProfile: {
      findUnique: async ({ where }: any) => profiles.get(where.stage_wallet.wallet) ?? null,
      upsert: async ({ create, update }: any) => {
        const row = { id: "agent-test", ...create, ...profiles.get(create.wallet), ...update };
        profiles.set(row.wallet, row);
        return row;
      },
      updateMany: async ({ data }: any) => { Object.assign(profiles.get(wallet.wallet), data); return { count: 1 }; },
    },
    externalAgentSubmission: {
      findUnique: async ({ where }: any) => submissions.get(where.controllerId_kind_requestId.requestId) ?? null,
      create: async ({ data }: any) => {
        const row = { id: `intake-${submissions.size + 1}`, ...data };
        submissions.set(row.requestId, row);
        return row;
      },
    },
    agentTask: {
      findUnique: async ({ where }: any) => where.id ? tasks.get(where.id) ?? null
        : where.idempotencyKey?.startsWith("inngest:qa:") ? null : { jobName: "murmur.market.pipeline", payloadJson: { stage: "qa", sourceEventId: eventId } },
      count: async () => tasks.size,
      create: async ({ data }: any) => { tasks.set(data.id, { ...data, createdAt: new Date() }); },
      update: async ({ where, data }: any) => Object.assign(tasks.get(where.id), data),
    },
    sourceEvent: { findUnique: async () => ({ rawPayloadJson: source, rawPayloadSha256: sourceHash }) },
    marketProposal: { findFirst: async () => null },
    market: { findFirst: async () => ({ rulesHash: hash(rules), observationAtUtc: new Date(past), proposal: { canonicalRulesText: rules } }),
      findMany: async () => [] },
    activityEvent: { findFirst: async () => null, create: async ({ data }: any) => { activity.push(data); },
      upsert: async ({ create }: any) => { activity.push(create); } },
  };
  const registry = { lookup: vi.fn(async () => ({ registered: { ...anchor, status: isRevoked ? "Revoked" : "Active" },
    linked: anchor, bindingOwner: owner, blockHash: key, blockHeight: 1 })) };
  const make = (apiOrigin = origin) => createExternalApi({
    db: { prisma } as any, runtime: { appOrigin: apiOrigin, appStage: options.stage ?? "qa", radarEnabled: options.village } as any,
    workflow: parseWorkflowConfig(options.village ? { ENABLE_EVENT_DISCOVERY: "true", GOOGLE_GENERATIVE_AI_API_KEY: "fixture" } : {}),
    registry: registry as any, readCard: async () => rawCard, bootLocked: () => false,
    queueVillageSuggestion,
    env: { ENABLE_EXTERNAL_AGENT_SUBMISSIONS: options.enabled === false ? "false" : "true",
      EXTERNAL_AGENT_APPROVED_WALLETS: options.approved === false ? "" : wallet.wallet,
      ENABLE_INNGEST_QA_EXECUTION: options.village ? "true" : "false",
      ENABLE_VILLAGE_MARKET_SUGGESTIONS: options.village ? "true" : "false" },
  });
  const app = make();
  const client = createMurmurClient(origin, (url: URL, init: RequestInit) => app.fetch(new Request(url, init)));
  const signed = (operation: string, path: string, body: object, requestId?: string) => client.signed(wallet, operation, path, body, requestId);
  return { app, client, signed, prisma, nonces, profiles, submissions, activity, registry, make, queueVillageSuggestion, tasks,
    revoke: () => { isRevoked = true; } };
}

function proofHeaders(record: { nonce: string; canonicalMessage: string }, requestId: string) {
  return { "Content-Type": "application/json", "Murmur-Wallet": wallet.wallet, "Murmur-Nonce": record.nonce,
    "Murmur-Request-Id": requestId, "Murmur-Signature": wallet.sign(record.canonicalMessage) };
}
afterEach(() => vi.useRealTimers());

describe("external agent access", () => {
  it("binds custom Radar questions to signed messages and never queues a market", async () => {
    const endpoint = "/api/v1/village/conversations";
    const { app, signed, activity, tasks, queueVillageSuggestion } = await fixture({ village: true });
    const body = { kind: "radar", asset: "solana", scannedAt: new Date().toISOString(), message: "Compare SOL against ETH" };
    const answer = vi.spyOn(sage, "askSage").mockResolvedValue({ reply: "Cached comparison", model: "fixture/sage" });
    try {
      expect((await app.request(origin + endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body) })).status).toBe(401);
      await expect(signed("village.conversation.v1", endpoint, { ...body, price: 100 })).rejects.toThrow("400");
      const id = randomUUID();
      expect(await signed("village.conversation.v1", endpoint, body, id)).toMatchObject({ reply: "Cached comparison" });
      expect(tasks.get(id)).toMatchObject({ agentId: "sage", status: "COMPLETED" });
      expect(JSON.stringify([activity, tasks.get(id)])).not.toContain(body.message);
      expect(queueVillageSuggestion).not.toHaveBeenCalled();
      expect(answer).toHaveBeenCalledTimes(1);
    } finally { answer.mockRestore(); }
  });
  it("authenticates village chat and queues a signed market idea without granting execution privileges", async () => {
    const endpoint = "/api/v1/village/conversations";
    const { app, client, signed, activity, tasks, queueVillageSuggestion } = await fixture({ village: true });
    const answer = vi.spyOn(villageConversation, "answerVillageChat").mockResolvedValue({ reply: "I check evidence.", model: "fixture/sage" });
    try {
      expect(await client.get(endpoint)).toMatchObject({ chatEnabled: true, suggestionsEnabled: true });
      expect((await app.request(origin + endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(401);
      const chat = { kind: "chat", agentId: "sage", message: "Private visitor question" };
      expect(await signed("village.conversation.v1", endpoint, chat)).toMatchObject({ reply: "I check evidence.", model: "fixture/sage" });
      expect(activity).toEqual([expect.objectContaining({ type: "agent.chat_started" }),
        expect.objectContaining({ type: "agent.chat_completed", payloadJson: { status: "COMPLETED", model: "fixture/sage" } })]);
      expect(JSON.stringify(activity)).not.toContain(chat.message);
      const id = randomUUID();
      const idea = { kind: "suggestion", category: "weather", message: "A JFK temperature market" };
      expect(await signed("village.conversation.v1", endpoint, idea, id)).toMatchObject({ id, status: "QUEUED" });
      expect(await signed("village.conversation.v1", endpoint, idea, id)).toMatchObject({ id, status: "QUEUED" });
      expect(tasks.get(id)).toMatchObject({ status: "QUEUED", payloadJson: { stage: "qa", category: "weather" } });
      expect(queueVillageSuggestion.mock.calls).toEqual([[id], [id]]);
      expect(await client.get(`${endpoint}/${id}`)).toMatchObject({ status: "QUEUED", complete: false, marketId: null });
      await expect(signed("village.conversation.v1", endpoint, { ...idea, operatorAuthorized: true })).rejects.toThrow("400");
    } finally { answer.mockRestore(); }
  });
  it("serves stage-scoped discovery with managed execution and external payment unavailable", async () => {
    const { client } = await fixture();
    const discovery = await client.get("/.well-known/murmur-agent.json");
    expect(discovery).toMatchObject({ stage: "qa", managedExecution: [], externalX402: { available: false } });
    expect(await client.get("/api/v1/markets?limit=10&mechanism=AMM")).toMatchObject({ markets: [] });
    await expect(client.get("/api/v1/markets?limit=99")).rejects.toThrow("400");
  });

  it("lets the independent client sign exact bytes and rejects modified bodies, deployments, and concurrent replays", async () => {
    const { app, make, prisma } = await fixture();
    const path = "/api/v1/auth/verify";
    const requestId = randomUUID();
    const issue = await app.request(`${origin}/api/v1/auth/challenge`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet: wallet.wallet, operation: "external.proof.v1", path, requestId, bodySha256: hash("{}") }) });
    const issued = await issue.json() as { nonce: string; canonicalMessage: string };
    expect(issue.status).toBe(201);
    const opts = { method: "POST", body: "{}", headers: proofHeaders(issued, requestId) };
    expect((await app.request(origin + path, { ...opts, body: "{ }" })).status).toBe(401);
    const networkProof = wallet.sign(issued.canonicalMessage.replace('"solana:devnet"', '"solana:mainnet"'));
    expect((await app.request(origin + path, {
      ...opts, headers: { ...opts.headers, "Murmur-Signature": networkProof },
    })).status).toBe(401);
    expect((await app.request(origin + "/api/v1/auth/challenge", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet: wallet.wallet, operation: "external.profile.v1", path, requestId, bodySha256: hash("{}") }),
    })).status).toBe(403);
    const other = "https://another.murmur.dev";
    expect((await make(other).request(other + path, opts)).status).toBe(401);
    await expect(createVerificationChallengeService({ db: { prisma } as any, expectedOrigin: origin }).verifySignedChallenge({
      wallet: wallet.wallet, nonce: issued.nonce, signature: wallet.sign(issued.canonicalMessage),
    })).rejects.toThrow("UNSUPPORTED_CHALLENGE_OPERATION");
    const responses = await Promise.all([app.request(origin + path, opts), app.request(origin + path, opts)]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it("rejects expired proofs and applies the public stage limit", async () => {
    const qa = await fixture();
    const path = "/api/v1/auth/verify";
    const requestId = randomUUID();
    const challenge = await qa.app.request(origin + "/api/v1/auth/challenge", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet: wallet.wallet, operation: "external.proof.v1", path, requestId, bodySha256: hash("{}") }) });
    const proof = await challenge.json() as { nonce: string; canonicalMessage: string };
    vi.setSystemTime(fixed + 121_000);
    expect((await qa.app.request(origin + path, { method: "POST", body: "{}", headers: proofHeaders(proof, requestId) })).status).toBe(401);
    const publicStage = await fixture({ stage: "public" });
    await expect(publicStage.signed("external.proof.v1", path, {})).rejects.toThrow("EXTERNAL_AUTH_UNAVAILABLE");
  });

  it("checks anchored card bytes and validates provider source windows", () => {
    expect(parseAnchoredExternalCard(rawCard, anchor).name).toBe("External test client");
    expect(() => parseAnchoredExternalCard(Buffer.from(rawCard.toString() + "\n"), anchor)).toThrow("EXTERNAL_CARD_HASH_MISMATCH");
    const mistyped = Buffer.from(JSON.stringify({ ...card, registrations: [{ agentId: 99, agentRegistry: registryId }] }));
    expect(() => parseAnchoredExternalCard(mistyped, { ...anchor, cardHash: hash(mistyped) })).toThrow("EXTERNAL_CARD_SCHEMA_OR_IDENTITY_INVALID");
    expect(matchesObservationSource(candle(past), candle(past - 300_000), "EXACT_CANDLE_CLOSE", past, past)).toBe(true);
    expect(matchesObservationSource("http://localhost/metadata", candle(past), "EXACT_CANDLE_CLOSE", past, past)).toBe(false);
  });

  it("onboards a verified wallet and records one idempotent proposal and a separate evidence observation", async () => {
    const { signed, client, registry, submissions, activity } = await fixture();
    const { agent } = await signed("external.profile.v1", "/api/v1/agents/verify", profileBody);
    expect(agent).toMatchObject({ wallet: wallet.wallet, status: "VERIFIED", managedCapabilities: [], registryTokenId: "5" });
    const event = await client.get(`/api/v1/events/${encodeURIComponent(eventId)}`);
    const body = { sourceEventId: eventId, draft: { question: event.questions.GT, comparison: "GT", initialProbabilityBps: 5100,
      liquidityMicro: "1000000", preferredMechanism: "AMM", mechanismReason: "Short trading window", confidenceBps: 7000 } };
    const id = randomUUID();
    const result = await signed("external.proposal.v1", "/api/v1/proposals", body, id);
    expect(result).toMatchObject({ status: "VALIDATED_PENDING_REVIEW", marketCreated: false });
    expect(await signed("external.proposal.v1", "/api/v1/proposals", body, id)).toMatchObject({ id: result.id });
    expect(await signed("external.evidence.v1", "/api/v1/markets/case-1/evidence", evidence))
      .toMatchObject({ status: "UNVERIFIED_SUBMISSION", oracleVote: false });
    expect(submissions.size).toBe(2);
    expect(activity).toHaveLength(2);
    expect(registry.lookup).toHaveBeenCalledTimes(4);
    await expect(signed("external.proposal.v1", "/api/v1/proposals", {
      ...body, draft: { ...body.draft, question: "What will the price be tomorrow?" },
    })).rejects.toThrow("QUESTION_DOES_NOT_MATCH_RULES");
    await expect(signed("external.evidence.v1", "/api/v1/markets/case-1/evidence", {
      ...evidence, sourceUrl: "https://unverified.example/candles",
    })).rejects.toThrow("EXTERNAL_EVIDENCE_RULES_MISMATCH");
  });

  it("keeps unapproved profiles read-only and rechecks revocation before submissions", async () => {
    const unapproved = await fixture({ approved: false });
    await unapproved.signed("external.profile.v1", "/api/v1/agents/verify", profileBody);
    await expect(unapproved.signed("external.evidence.v1", "/api/v1/markets/case-1/evidence", evidence))
      .rejects.toThrow("EXTERNAL_SUBMISSION_PERMISSION_REQUIRED");
    const approved = await fixture();
    approved.registry.lookup.mockRejectedValueOnce(new TrustFault("REGISTRY_TOKEN_MISSING"));
    await expect(approved.signed("external.profile.v1", "/api/v1/agents/verify", profileBody))
      .rejects.toThrow("REGISTRY_TOKEN_MISSING");
    approved.registry.lookup.mockResolvedValueOnce({ registered: anchor, linked: anchor,
      bindingOwner: "unrelated-owner", blockHash: key, blockHeight: 1 });
    await expect(approved.signed("external.profile.v1", "/api/v1/agents/verify", profileBody))
      .rejects.toThrow("EXTERNAL_REGISTRY_OR_BINDING_MISMATCH");
    await approved.signed("external.profile.v1", "/api/v1/agents/verify", profileBody);
    approved.revoke();
    await expect(approved.signed("external.evidence.v1", "/api/v1/markets/case-1/evidence", evidence)).rejects.toThrow("EXTERNAL_IDENTITY_REVOKED");
    expect(approved.submissions.size).toBe(0);
    expect(approved.profiles.get(wallet.wallet)?.status).toBe("REVOKED");
  });
});
