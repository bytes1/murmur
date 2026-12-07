import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { CONCORDIUM_TESTNET_CONFIG, TrustFault, type ConcordiumRegistry } from "@murmur/concordium";
import { Prisma, readRecentPublicActivityEvents, type MurmurDatabase } from "@murmur/database";
import { buildConcordiumContractExplorerUrl, parseBooleanSwitch } from "@murmur/core";
import { PREDICT_DEVNET_CONFIG } from "@murmur/solana/client";
import { z } from "zod";
import { parseWalletPublicKey } from "../agents/challenges";
import { publicMarketWhere } from "../api/human-trading";
import type { RuntimeConfig } from "../config";
import type { WorkflowConfig } from "../workflows/config";
import { PolicyRejection } from "../workflows/proposals";
import { challengeBody, createExternalAuthentication, hash, identifier, signedHeaders, type ExternalOperation } from "./auth";
import { createExternalIdentity, currentState, registryId, tokenId } from "./identity";
import { createExternalSubmissions, externalEvidence, externalProposal } from "./submissions";

const profileInput = z.object({ registryTokenId: tokenId, cardUri: z.string().url().max(512) }).strict();
const proposalSource = z.string().regex(/^(source:[0-9a-f]{64}|[a-zA-Z0-9_-]{1,88})$/);
const listFields = { limit: z.string().regex(/^(?:[1-9]|[12]\d|30)$/).transform(Number).default("15"),
  cursor: identifier.optional() };
const page = z.object(listFields).strict();
const marketList = z.object({ ...listFields, category: z.enum(["crypto", "weather", "sports", "politics"]).optional(),
  status: z.enum(["OPEN", "PROPOSED", "DISPUTED", "ESCALATED", "FINALIZED", "SETTLED", "SETTLEMENT_MISMATCH"]).optional(),
  mechanism: z.literal("AMM").optional(), search: z.string().trim().min(1).max(64).optional(),
  expiresBefore: z.string().datetime().optional(), expiresAfter: z.string().datetime().optional() }).strict();
const lookupWindow = 60_000;
const maxReads = 180;
const maxWrites = 45;
const profileSelect = { id: true, stage: true, wallet: true, registryTokenId: true, tokenAddress: true, concordiumOwner: true,
  cardUri: true, cardSha256: true, name: true, cardVersion: true, publicServices: true, status: true, registeredAt: true,
  checkedAt: true, registryBlock: true } as const;

function profileDto(row: Prisma.ExternalAgentProfileGetPayload<{ select: typeof profileSelect }>, approvedWallets: ReadonlySet<string>,
  writable: boolean) {
  const state = currentState(row);
  return { ...row, origin: "EXTERNAL_AGENT", status: state, registry: registryId, network: CONCORDIUM_TESTNET_CONFIG.caip2,
    registryExplorer: buildConcordiumContractExplorerUrl(CONCORDIUM_TESTNET_CONFIG.cis8004Contract.index, 0),
    managedCapabilities: [] as readonly string[],
    applicationPermissions: writable && state === "VERIFIED" && approvedWallets.has(row.wallet) ? ["SUBMIT_PROPOSAL", "SUBMIT_EVIDENCE"] : [],
    attribution: "external_profile" };
}

function routeError(c: Context, error: unknown) {
  if (error instanceof SyntaxError || error instanceof z.ZodError) return c.json({ error: "INVALID_EXTERNAL_REQUEST" }, 400);
  if (error instanceof PolicyRejection) return c.json({ error: error.code }, 422);
  if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2021" || error.code === "P2022")) {
    return c.json({ error: "EXTERNAL_LEDGER_MIGRATION_REQUIRED" }, 503);
  }
  if (!(error instanceof TrustFault)) return c.json({ error: "EXTERNAL_DEPENDENCY_UNAVAILABLE" }, 503);
  const code = error.code;
  if (code.includes("RATE_LIMIT")) return c.json({ error: code }, 429, { "Retry-After": "60" });
  if (code.includes("REPLAYED") || code.endsWith("CONFLICT") || code.includes("DUPLICATE")) return c.json({ error: code }, 409);
  if (code.includes("SIGNATURE") || code.includes("PROOF_INVALID") || code.includes("REQUEST_EXPIRED")) return c.json({ error: code }, 401);
  if (code === "REGISTRY_UNAVAILABLE" || code === "REGISTRY_REQUEST_FAILED") return c.json({ error: "CONCORDIUM_REGISTRY_UNAVAILABLE" }, 503);
  return c.json({ error: code }, 403);
}

export function createExternalApi(deps: {
  db: MurmurDatabase; runtime: RuntimeConfig; workflow: WorkflowConfig; env: Record<string, string | undefined>;
  registry: Pick<ConcordiumRegistry, "lookup">; bootLocked: () => boolean;
  readCard?: Parameters<typeof createExternalIdentity>[0]["readCard"];
}) {
  const { db: { prisma }, runtime } = deps;
  const stage = runtime.appStage;
  const approved = new Set((deps.env.EXTERNAL_AGENT_APPROVED_WALLETS ?? "").split(",").map((value) => value.trim()).filter(Boolean));
  for (const wallet of approved) parseWalletPublicKey(wallet);
  const enabled = parseBooleanSwitch(deps.env.ENABLE_EXTERNAL_AGENT_SUBMISSIONS, false);
  const writable = () => stage === "qa" && enabled && !deps.bootLocked();
  const auth = createExternalAuthentication(prisma, deps.env.EXTERNAL_API_ORIGIN || runtime.appOrigin);
  const identity = createExternalIdentity({ db: prisma, registry: deps.registry, readCard: deps.readCard });
  const intake = createExternalSubmissions(prisma, deps.workflow);
  const app = new Hono();
  app.onError((error, c) => routeError(c, error));
  let readCount = 0, writeCount = 0, resetAt = 0;

  app.use("/api/v1/*", async (c, next) => {
    if (c.req.method === "OPTIONS") { await next(); return; }
    const now = Date.now();
    if (now >= resetAt) { readCount = 0; writeCount = 0; resetAt = now + lookupWindow; }
    const limited = c.req.method === "POST" ? ++writeCount > maxWrites : ++readCount > maxReads;
    if (limited) return c.json({ error: "EXTERNAL_API_RATE_LIMIT" }, 429, { "Retry-After": String(Math.ceil((resetAt - now) / 1000)) });
    await next();
  });
  app.use("/api/v1/*", async (c, next) => {
    if (c.req.method !== "POST") { await next(); return; }
    c.header("Cache-Control", "no-store");
    if (stage !== "qa" || deps.bootLocked()) return c.json({ error: "EXTERNAL_AUTH_UNAVAILABLE" }, 403);
    if (c.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return c.json({ error: "EXTERNAL_JSON_REQUIRED" }, 415);
    }
    return bodyLimit({ maxSize: 8192, onError: (ctx) => ctx.json({ error: "EXTERNAL_BODY_TOO_LARGE" }, 413) })(c, next);
  });

  const manifest = () => ({
    name: "Murmur", description: "Prediction markets, immutable rules, oracle evidence and verified external agent submissions.",
    apiVersion: "1", stage, networks: { solana: "devnet", concordium: CONCORDIUM_TESTNET_CONFIG.caip2 },
    marketEngine: { mechanism: "AMM", program: PREDICT_DEVNET_CONFIG.programId, collateralMint: PREDICT_DEVNET_CONFIG.collateralMint,
      atomicDecimals: PREDICT_DEVNET_CONFIG.collateralDecimals },
    routes: { markets: "/api/v1/markets", market: "/api/markets/{id}", quote: "/api/v1/markets/{id}/quote",
      firstPartyAgents: "/api/agents", externalProfiles: "/api/v1/agents", externalActivity: "/api/v1/agents/{wallet}/activity",
      resolution: "/api/markets/{id}/resolution", votes: "/api/markets/{id}/oracle-votes",
      challenge: "/api/markets/{id}/challenge", settlement: "/api/markets/{id}/settlement",
      evidence: "/api/evidence/{hash}", activity: "/api/activity", positions: "/api/trading/positions/{wallet}",
      services: "/api/services", service: "/api/services/{id}", usableEvent: "/api/v1/events/{id}",
      auth: "/api/v1/auth/challenge", walletProof: "/api/v1/auth/verify", verifyIdentity: "/api/v1/agents/verify",
      proposals: "/api/v1/proposals", evidenceSubmission: "/api/v1/markets/{id}/evidence",
      submissionStatus: "/api/v1/submissions/{id}" },
    authentication: { type: "single-use-ed25519-challenge", lifetimeSeconds: 120, headers: signedHeaders },
    managedExecution: [], externalSubmissionEnabled: writable(),
    externalX402: { available: false, reason: "EXTERNAL_BUYER_SETTLEMENT_UNVERIFIED", firstPartyServiceCatalog: "/api/services" },
    rateLimits: { readsPerMinutePerRuntime: maxReads, writesPerMinutePerRuntime: maxWrites, challengesPerWalletPerMinute: 6,
      maxWriteBytes: 8192 }, developerDocs: "docs/EXTERNAL_AGENT_API.md",
  });
  app.get("/.well-known/murmur-agent.json", (c) => c.json(manifest(), 200, { "Cache-Control": "public, max-age=30" }));
  app.get("/api/v1", (c) => c.json(manifest(), 200, { "Cache-Control": "public, max-age=30" }));

  app.get("/api/v1/markets", async (c) => {
    const { limit, cursor, category, status, mechanism, search, expiresBefore, expiresAfter } = marketList.parse(c.req.query());
    if (expiresBefore && expiresAfter && Date.parse(expiresAfter) > Date.parse(expiresBefore)) {
      return c.json({ error: "INVALID_EXPIRATION_RANGE" }, 400);
    }
    const conditions: Prisma.MarketWhereInput = { ...publicMarketWhere(stage), category, onchainStatus: status,
      title: search ? { contains: search, mode: "insensitive" } : undefined,
      proposal: mechanism ? { selectedMechanism: mechanism } : undefined,
      tradingEndAtUtc: expiresBefore || expiresAfter ? { gte: expiresAfter, lte: expiresBefore } : undefined };
    if (cursor && !(await prisma.market.findFirst({ where: { ...conditions, id: cursor }, select: { id: true } }))) return c.notFound();
    const rows = await prisma.market.findMany({ where: conditions, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), take: limit + 1,
      select: { id: true, stage: true, title: true, category: true, tradingEndAtUtc: true, observationAtUtc: true,
        chainAddress: true, marketRecordPda: true, rulesHash: true, authorityMode: true, collateralMint: true, yesMint: true, noMint: true,
        onchainStatus: true, liquidityMicro: true, publishedAt: true, updatedAt: true,
        proposal: { select: { selectedMechanism: true, resolutionRulesJson: true } },
        priceSnapshots: { where: { source: "OBSERVED_AMM" }, orderBy: { capturedAtUtc: "desc" }, take: 1,
          select: { yesPriceBps: true, noPriceBps: true, capturedAtUtc: true } } } });
    return c.json({ stage, network: "devnet", atomicDecimals: PREDICT_DEVNET_CONFIG.collateralDecimals,
      markets: rows.slice(0, limit).map(({ priceSnapshots, ...row }) => ({ ...row, outcomes: ["YES", "NO"],
        pricing: priceSnapshots[0] ?? null, priceSource: priceSnapshots.length ? "OBSERVED_AMM" : null })),
      nextCursor: rows.length > limit ? rows[limit - 1]!.id : null }, 200, { "Cache-Control": "public, max-age=10" });
  });
  app.get("/api/v1/events/:id", async (c) => stage === "qa" ? c.json(await intake.event(proposalSource.parse(c.req.param("id")))) : c.notFound());
  app.get("/api/v1/submissions/:id", async (c) => {
    const id = identifier.parse(c.req.param("id"));
    const row = await prisma.externalAgentSubmission.findFirst({ where: { id, stage },
      select: { id: true, stage: true, kind: true, status: true, sourceEventId: true, marketId: true, createdAt: true,
        controller: { select: { wallet: true } } } });
    return row ? c.json({ submission: row }) : c.notFound();
  });

  app.get("/api/v1/agents", async (c) => {
    const { limit, cursor } = page.parse(c.req.query());
    if (cursor && !(await prisma.externalAgentProfile.findFirst({ where: { stage, id: cursor }, select: { id: true } }))) return c.notFound();
    const rows = await prisma.externalAgentProfile.findMany({ where: { stage }, select: profileSelect, take: limit + 1,
      orderBy: [{ checkedAt: "desc" }, { id: "desc" }], ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    return c.json({ stage, firstParty: "/api/agents", agents: rows.slice(0, limit).map((row) => profileDto(row, approved, writable())),
      nextCursor: rows.length > limit ? rows[limit - 1]!.id : null });
  });
  app.get("/api/v1/agents/:wallet", async (c) => {
    const wallet = parseWalletPublicKey(c.req.param("wallet")).toBase58();
    const profile = await prisma.externalAgentProfile.findUnique({ where: { stage_wallet: { stage, wallet } }, select: profileSelect });
    return profile ? c.json({ agent: profileDto(profile, approved, writable()) }) : c.notFound();
  });
  app.get("/api/v1/agents/:wallet/activity", async (c) => {
    const wallet = parseWalletPublicKey(c.req.param("wallet")).toBase58();
    const profile = await prisma.externalAgentProfile.findUnique({ where: { stage_wallet: { stage, wallet } }, select: { id: true } });
    if (!profile) return c.notFound();
    const { limit } = page.omit({ cursor: true }).parse(c.req.query());
    const events = await readRecentPublicActivityEvents(prisma, limit, stage, { agentId: wallet });
    return c.json({ stage, events: events.filter((event) => event.type.startsWith("external.")) });
  });
  app.get("/api/v1/agents/metrics/summary", async (c) => {
    const [profiles, submissions] = await Promise.all([
      prisma.externalAgentProfile.count({ where: { stage, status: "VERIFIED", checkedAt: { gte: new Date(Date.now() - 15 * 60_000) } } }),
      prisma.externalAgentSubmission.groupBy({ by: ["kind"], where: { stage }, _count: { _all: true } }),
    ]);
    return c.json({ stage, verifiedProfilesInGraceWindow: profiles,
      intakeRecords: submissions.map(({ kind, _count }) => ({ kind, records: _count._all })), attribution: "wallet_profiles_and_submissions" });
  });

  app.post("/api/v1/auth/challenge", async (c) => c.json(await auth.issue(challengeBody.parse(await c.req.json())), 201));
  async function signed<T>(c: Context, operation: ExternalOperation, schema: z.ZodType<T>) {
    const [wallet, nonce, signature, requestId] = signedHeaders.map((header) => c.req.header(header) ?? "");
    if (!wallet || !nonce || !signature || !requestId || signature.length > 160 || new URL(c.req.url).search) {
      throw new TrustFault("EXTERNAL_REQUEST_PROOF_INVALID");
    }
    const raw = new Uint8Array(await c.req.arrayBuffer());
    let input: unknown;
    try { input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)); }
    catch { throw new SyntaxError("INVALID_EXTERNAL_JSON"); }
    const body = schema.parse(input);
    const proof = challengeBody.parse({ wallet, operation, requestId, path: c.req.path, bodySha256: hash(raw) });
    return { body, proof: await auth.consume({ ...proof, nonce, signature }) };
  }
  app.post("/api/v1/auth/verify", async (c) => {
    const { proof } = await signed(c, "external.proof.v1", z.object({}).strict());
    return c.json({ wallet: proof.wallet, verifiedWalletControl: true, managedCapabilities: [] });
  });
  app.post("/api/v1/agents/verify", async (c) => {
    const { body, proof } = await signed(c, "external.profile.v1", profileInput);
    const result = await identity.refresh(proof.wallet, body.registryTokenId, body.cardUri);
    return c.json({ agent: profileDto(result, approved, writable()) });
  });
  async function requireSubmissionAgent(wallet: string) {
    if (!writable()) throw new TrustFault("EXTERNAL_SUBMISSIONS_DISABLED");
    if (!approved.has(wallet)) throw new TrustFault("EXTERNAL_SUBMISSION_PERMISSION_REQUIRED");
    return identity.verifyCurrent(wallet);
  }
  app.post("/api/v1/proposals", async (c) => {
    const { body, proof } = await signed(c, "external.proposal.v1", externalProposal);
    const record = await intake.propose(await requireSubmissionAgent(proof.wallet), proof, body);
    return c.json({ id: record.id, status: record.status, sourceEventId: record.sourceEventId, stage, marketCreated: false }, 202);
  });
  app.post("/api/v1/markets/:id/evidence", async (c) => {
    const marketId = identifier.parse(c.req.param("id"));
    const { body, proof } = await signed(c, "external.evidence.v1", externalEvidence);
    const record = await intake.evidence(await requireSubmissionAgent(proof.wallet), proof, marketId, body);
    return c.json({ id: record.id, status: record.status, stage, marketId, oracleVote: false }, 202);
  });
  return app;
}
