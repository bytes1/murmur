import { Hono, type Context } from "hono";
import { readVillageMarketBoard } from "./village";
import { cors } from "hono/cors";
import {
  ALL_MURMUR_CITIZENS,
  DEFAULT_RELEASE_GATES,
  decimalStringToMicro,
  evaluateStagePolicy,
} from "@murmur/core";
import {
  readPublicActivityEventsAfter,
  readRecentPublicActivityEvents,
  type MurmurDatabase,
} from "@murmur/database";
import { createDefaultMarketEngineRegistry } from "@murmur/market-engine";
import {
  FROZEN_MARKET_AUTHORITY_MODE,
  HttpSolanaRpcClient,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
  decodeBase64ToBytes, decodeProtocolConfigAccount, decodeSplTokenAccountAmount, deriveProtocolConfigPda,
} from "@murmur/solana/client";
import type { BootAssertionResult } from "../agents/boot-assertions";
import { createVerificationChallengeService, type VerificationChallengeService } from "../agents/challenges";
import { buildPublicAgentTrustSummary, type Keeper } from "../agents/keeper";
import type { RuntimeConfig } from "../config";
import type { DurableSchedulerStatus, MurmurDurableScheduler } from "../scheduler/boss";
import { createRpcGatewayHandler } from "./rpc-gateway";
import { createPublicActivitySseStream, parseEventCursor } from "./sse";
import { createHumanTradingApp, publicMarketWhere, marketReference, readMarketState } from "./human-trading";
import { createTradingAnalyticsApp, marketTradeTotals } from "../trading/analytics";
import { reputationRoutes } from "../reputation/routes";
import type { TradingConfig } from "../trading/config";
import { createTrustAndAdminRoutes } from "./trust-routes";
import { readOracleState } from "./oracle-state";
import { buildResearchReportsPayload } from "./research-reports";
import { buildTribunalCasesPayload, buildTribunalCommunicationsPayload } from "./tribunal";
import { createOracleApiRoutes, type OracleRuntimeService } from "../oracle";
import { signedHeaders } from "../external/auth";
import { formatMarketQuestion } from "../workflows/proposals";

import { readRadar } from "./radar";

export interface RuntimeDependencyProbe {
  getOrbitFlareStatus(): Promise<{
    ok: boolean;
    genesisMatch: boolean;
    solanaCore?: string;
    error?: string;
  }>;
  getSchedulerStatus(): Promise<DurableSchedulerStatus>;
  getBootAssertion(): BootAssertionResult;
}

export function createRuntimeApp(params: {
  config: RuntimeConfig;
  db: MurmurDatabase;
  probes: RuntimeDependencyProbe;
  rpcFetchImpl?: typeof fetch;
  keeper?: Keeper;
  challenges?: VerificationChallengeService;
  scheduler?: MurmurDurableScheduler | null;
  tradingConfig?: TradingConfig;
  oracleService?: OracleRuntimeService;
  demoRoutes?: ReturnType<typeof import("../demo/routes").createDemoRoutes>;
  commerceRoutes?: readonly Hono[];
  externalRoutes?: Hono;
  villageSchedule?: Parameters<typeof readVillageMarketBoard>[2];
}): Hono {
  const { config, db, probes, keeper } = params;
  const challenges =
    params.challenges ??
    createVerificationChallengeService({
      db,
      expectedOrigin: config.allowedOrigin,
    });
  const app = new Hono();

  const serverRpc = new HttpSolanaRpcClient({
    endpoint: config.orbitflareRpcUrl,
    fetchImpl: params.rpcFetchImpl,
  });
  const engineRegistry = createDefaultMarketEngineRegistry({ rpc: serverRpc });
  const engine = engineRegistry.resolveOrReject("AMM");
  const marketStateCache = new Map<string, { expires: number; state: ReturnType<typeof readMarketState> }>();
  let activityStreams = 0;
  const rpcGatewayHandler = createRpcGatewayHandler({
    upstreamRpcUrl: config.orbitflareRpcUrl,
    fetchImpl: params.rpcFetchImpl,
    readOnly: true,
  });

  app.use(
    "*",
    cors({
      origin: (origin) => {
        if (!origin) return config.allowedOrigin;
        return origin === config.allowedOrigin ? origin : "";
      },
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type", "Last-Event-ID", "Authorization", "PAYMENT-SIGNATURE", "Murmur-Service-Proof", ...signedHeaders],
      exposeHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE"],
      maxAge: 600,
    }),
  );
  app.onError((_error, c) => c.json({ error: "RUNTIME_REQUEST_FAILED" }, 500));
  if (params.demoRoutes) app.route("/api/admin/demo", params.demoRoutes);
  for (const route of params.commerceRoutes ?? []) app.route("/", route);
  if (params.externalRoutes) app.route("/", params.externalRoutes);
  app.route("/", reputationRoutes(db, config));
  app.route("/api/analytics", createTradingAnalyticsApp(db, config, serverRpc, params.tradingConfig));

  const healthHandler = async (c: Context) => {
    const [pooled, direct, chain, scheduler] = await Promise.all([
      db.pingPooled(),
      db.pingDirect(),
      probes.getOrbitFlareStatus(),
      probes.getSchedulerStatus(),
    ]);

    const boot = probes.getBootAssertion();
    const stagePolicy = evaluateStagePolicy({
      frontendStage: config.appStage,
      runtimeStage: config.appStage,
      autonomousExecutionEnabled:
        config.autonomousExecutionEnabled && boot.schedulingEnabled,
      releaseGates: DEFAULT_RELEASE_GATES,
      qaAllowlist: config.qaAllowlist,
    });

    const coreHealthy =
      pooled.ok &&
      direct.ok &&
      chain.ok &&
      chain.genesisMatch &&
      scheduler.started &&
      boot.mode !== "mismatch_locked";

    return c.json(
      {
        status: coreHealthy ? "ok" : "degraded",
        service: "@murmur/runtime",
        timestampUtc: new Date().toISOString(),
        stage: {
          runtimeStage: config.appStage,
          autonomousExecutionEnabled: config.autonomousExecutionEnabled,
          canRunAutonomousExecution: stagePolicy.canRunAutonomousExecution,
          releaseReadinessPassed: stagePolicy.releaseReadinessPassed,
          pendingReleaseGates: stagePolicy.pendingReleaseGates,
        },
        dependencies: {
          neonPooled: { ok: pooled.ok, latencyMs: pooled.latencyMs },
          neonDirect: { ok: direct.ok, latencyMs: direct.latencyMs },
          pgBoss: {
            started: scheduler.started,
            schema: scheduler.schema,
            schemaVersion: scheduler.schemaVersion,
            autonomousSchedulesEnabled: scheduler.autonomousSchedulesEnabled,
            queueCount: scheduler.registeredQueues.length,
          },
          orbitflareDevnet: {
            ok: chain.ok,
            genesisMatch: chain.genesisMatch,
            solanaCore: chain.solanaCore ?? null,
          },
          agentBootIntegrity: {
            mode: boot.mode,
            ready: boot.ready,
            signingEnabled: boot.signingEnabled,
            schedulingEnabled: boot.schedulingEnabled,
            derivationVersion: boot.derivationVersion,
            mismatchCount: boot.mismatches.length,
          },
        },
      },
      coreHealthy ? 200 : 503,
    );
  };
  app.get("/health", healthHandler);
  app.get("/api/health", healthHandler);

  app.get("/api/config", (c) => {
    const boot = probes.getBootAssertion();
    return c.json({
      network: "devnet",
      concordiumNetwork: "testnet",
      runtimeStage: config.appStage,
      autonomousExecutionEnabled: config.autonomousExecutionEnabled,
      authorityMode: FROZEN_MARKET_AUTHORITY_MODE,
      murmurProgramId: MURMUR_PROGRAM_ID,
      predictProgramId: PREDICT_DEVNET_CONFIG.programId,
      collateralMint: PREDICT_DEVNET_CONFIG.collateralMint,
      bootIntegrityMode: boot.mode,
      bootReady: boot.ready,
    });
  });

  app.get("/api/agents", async (c) => {
    if (keeper) {
      const citizens = await keeper.listPublicCitizens();
      const dbCount = await db.prisma.agent.count();
      return c.json({
        bootstrapped: dbCount > 0,
        agents: citizens,
      });
    }

    const rows = await db.prisma.agent.findMany({
      orderBy: [{ kind: "asc" }, { derivationIndex: "asc" }, { id: "asc" }],
      include: {
        trustVerifications: {
          orderBy: [{ checkedAtUtc: "desc" }, { id: "desc" }],
          take: 1,
        },
      },
    });

    if (rows.length === 0) {
      return c.json({
        bootstrapped: false,
        agents: ALL_MURMUR_CITIZENS.map((citizen) => {
          const trust = buildPublicAgentTrustSummary({
            agentRow: {
              id: citizen.id,
              kind: citizen.kind,
              capabilityMask: citizen.capabilityMask,
              solanaPublicKey: null,
              cardVersion: citizen.kind === "execution_agent" ? "v1" : null,
              cardUrl: null,
              cardSha256: null,
              concordiumStatus:
                citizen.kind === "supporting_service"
                  ? "NOT_APPLICABLE_SERVICE"
                  : "UNREGISTERED",
              concordiumRegistry: "<12802,0>",
              concordiumTokenId: null,
              concordiumVerifiedAt: null,
              active: false,
            },
            latestVerification: null,
            maxAgeSeconds: 300,
            ownerConfigured: false,
            appOrigin: config.appOrigin,
          });
          return {
            id: citizen.id,
            name: citizen.name,
            kind: citizen.kind,
            roleLabel: citizen.roleLabel,
            responsibility: citizen.responsibility,
            homeHubId: citizen.homeHubId,
            capability: citizen.capability,
            capabilityMask: citizen.capabilityMask,
            derivationIndex: citizen.derivationIndex,
            solanaPublicKey: null,
            cardVersion: null,
            cardUrl: null,
            cardSha256: null,
            agentCardUrl: null,
            agentCardSha256: null,
            concordiumStatus: trust.lifecycleState,
            active: false,
            trust,
          };
        }),
      });
    }

    const citizensById = new Map(ALL_MURMUR_CITIZENS.map((item) => [item.id, item]));
    return c.json({
      bootstrapped: true,
      agents: rows.map(({ trustVerifications, ...r }) => {
        const meta = citizensById.get(r.id);
        const trust = buildPublicAgentTrustSummary({
          agentRow: r,
          latestVerification: trustVerifications[0] ?? null,
          maxAgeSeconds: 300,
          ownerConfigured: false,
          appOrigin: config.appOrigin,
        });
        return {
          ...r,
          responsibility: meta?.responsibility ?? "",
          homeHubId: meta?.homeHubId ?? "central-plaza",
          agentCardUrl: r.cardUrl,
          agentCardSha256: r.cardSha256,
          concordiumStatus: trust.lifecycleState,
          concordiumVerifiedAt: r.concordiumVerifiedAt?.toISOString() ?? null,
          revokedAtUtc: r.revokedAtUtc?.toISOString() ?? null,
          trust,
        };
      }),
    });
  });

  app.get("/api/agents/:id", async (c) => {
    const id = c.req.param("id").trim().toLowerCase();
    const meta = ALL_MURMUR_CITIZENS.find((item) => item.id === id);
    if (!meta) {
      return c.json({ error: "Agent not found" }, 404);
    }
    if (keeper) {
      const citizens = await keeper.listPublicCitizens();
      const found = citizens.find((item) => item.id === id);
      if (!found) return c.json({ error: "Agent not found" }, 404);
      return c.json({ agent: found });
    }
    const row = await db.prisma.agent.findUnique({
      where: { id },
      include: {
        trustVerifications: {
          orderBy: [{ checkedAtUtc: "desc" }, { id: "desc" }],
          take: 1,
        },
      },
    });
    const trust = buildPublicAgentTrustSummary({
      agentRow: row ?? {
        id: meta.id,
        kind: meta.kind,
        capabilityMask: meta.capabilityMask,
        solanaPublicKey: null,
        cardVersion: meta.kind === "execution_agent" ? "v1" : null,
        cardUrl: null,
        cardSha256: null,
        concordiumStatus:
          meta.kind === "supporting_service"
            ? "NOT_APPLICABLE_SERVICE"
            : "UNREGISTERED",
        concordiumRegistry: "<12802,0>",
        concordiumTokenId: null,
        concordiumVerifiedAt: null,
        active: true,
      },
      latestVerification: row?.trustVerifications[0] ?? null,
      maxAgeSeconds: 300,
      ownerConfigured: false,
      appOrigin: config.appOrigin,
    });
    return c.json({
      agent: {
        id: meta.id,
        name: row?.name ?? meta.name,
        kind: meta.kind,
        roleLabel: row?.roleLabel ?? meta.roleLabel,
        responsibility: meta.responsibility,
        homeHubId: meta.homeHubId,
        capability: meta.capability,
        capabilityMask: row?.capabilityMask ?? meta.capabilityMask,
        derivationIndex: row?.derivationIndex ?? meta.derivationIndex,
        solanaPublicKey: row?.solanaPublicKey ?? null,
        cardUrl: row?.cardUrl ?? null,
        cardSha256: row?.cardSha256 ?? null,
        agentCardUrl: row?.cardUrl ?? null,
        agentCardSha256: row?.cardSha256 ?? null,
        concordiumStatus: trust.lifecycleState,
        concordiumTokenId: trust.tokenId,
        concordiumVerifiedAt: trust.lastVerifiedAtUtc,
        active: row?.active ?? true,
        trust,
      },
    });
  });

  app.get("/api/radar", async (c) => c.json(await readRadar(db, config.appStage, !!config.radarEnabled, config.radarMarketCreation)));

  app.get("/api/markets", async (c) => {
    const category = c.req.query("category")?.trim().toLowerCase();
    const markets = await db.prisma.market.findMany({
      where: {
        ...publicMarketWhere(config.appStage),
        ...(category ? { category } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      select: {
        id: true,
        upstreamMarketId: true,
        chainAddress: true,
        authorityMode: true,
        marketRecordPda: true,
        authorityAddress: true,
        collateralMint: true,
        yesMint: true,
        noMint: true,
        vaultAddress: true,
        category: true,
        title: true,
        upstreamShortName: true,
        rulesHash: true,
        tradingEndAtUtc: true,
        observationAtUtc: true,
        stage: true,
        onchainStatus: true,
        winningSide: true,
        liquidityMicro: true,
        publishedAt: true,
        createdAt: true,
        proposal: { select: { sourceEventId: true, sourceEvent: { select: { title: true } }, description: true, selectedMechanism: true, proposerAgent: { select: { id: true, name: true, kind: true, capability: true, solanaPublicKey: true, concordiumStatus: true, concordiumVerifiedAt: true, active: true } } } },
        priceSnapshots: { take: 1, orderBy: { capturedAtUtc: "desc" }, select: { yesPriceBps: true, noPriceBps: true, capturedAtUtc: true } },
      },
    });

    const totals = await marketTradeTotals(db, markets.map(({ id }) => id));
    if (!category || c.req.query("sort") === "volume") {
      markets.sort((left, right) => {
        const a = BigInt(totals.get(left.id)?.recentVolumeMicro ?? "0");
        const b = BigInt(totals.get(right.id)?.recentVolumeMicro ?? "0");
        return a === b ? 0 : a > b ? -1 : 1;
      });
    }
    const now = Date.now();
    for (const [id, cached] of marketStateCache) if (cached.expires <= now) marketStateCache.delete(id);
    const currentStates = await Promise.allSettled(markets.slice(0, 8).map((market) => {
      const cached = marketStateCache.get(market.id);
      if (cached) return cached.state;
      const state = readMarketState(engine, market);
      if (marketStateCache.size < 64) marketStateCache.set(market.id, { state, expires: now + 20_000 });
      return state;
    }));
    return c.json({
      stage: config.appStage,
      markets: markets.map(({ priceSnapshots, ...m }, index) => {
        const result = currentStates[index];
        const live = result?.status === "fulfilled" ? result.value : null;
        return {
        ...m,
        title: formatMarketQuestion(m.title),
        indexedVolumeMicro: totals.get(m.id)?.volumeMicro ?? null,
        indexedVolume24hMicro: totals.get(m.id)?.recentVolumeMicro ?? null,
        liquidityMicro: live?.liquidityMicro ?? m.liquidityMicro,
        winningSide: live?.resolvedOutcome === "YES" ? 1 : live?.resolvedOutcome === "NO" ? 2 : m.winningSide,
        snapshot: live ? { yesPriceBps: live.yesPriceBps, noPriceBps: live.noPriceBps, capturedAtUtc: new Date(now).toISOString() } : priceSnapshots[0] ?? null,
        tradingEndAtUtc: m.tradingEndAtUtc.toISOString(),
        observationAtUtc: m.observationAtUtc.toISOString(),
        publishedAt: m.publishedAt?.toISOString() ?? null,
      }; }),
    });
  });

  app.get("/api/engines", (c) => {
    return c.json({
      registeredMechanisms: engineRegistry
        .listRegistered()
        .map((e) => ({ id: e.id, mechanism: e.mechanism })),
      capabilities: engineRegistry.listCapabilities(),
    });
  });

  app.post("/api/rpc", rpcGatewayHandler);
  app.route("/", createHumanTradingApp({ config, db, rpc: serverRpc, engine, bootLocked: () => probes.getBootAssertion().mode === "mismatch_locked" }));
  if (keeper) {
    app.route(
      "/",
      createTrustAndAdminRoutes({
        config,
        db,
        keeper,
        challenges,
        scheduler: params.scheduler,
      }),
    );
  }
  if (params.oracleService) {
    app.route(
      "/",
      createOracleApiRoutes({
        config,
        db,
        rpc: serverRpc,
        engine,
        service: params.oracleService,
      }),
    );
  }

  app.get("/api/markets/:id/oracle", async (c) => {
    const id = c.req.param("id");
    if (!/^[a-zA-Z0-9_-]{1,88}$/.test(id)) return c.json({ error: "Market not found" }, 404);
    const market = await db.prisma.market.findFirst({ where: { ...publicMarketWhere(config.appStage), marketRecordPda: { not: null },
      OR: [{ id }, { chainAddress: id }, { upstreamMarketId: id }] }, include: {
      proposal: { select: { canonicalRulesText: true, resolutionRulesJson: true, selectedMechanism: true } },
    } });
    if (!market) return c.json({ error: "On-chain oracle record unavailable" }, 404);
    try {
      const oracle = await readOracleState(serverRpc, market);
      return c.json({ oracle }, 200, { "Cache-Control": "public, max-age=8" });
    } catch {
      return c.json({ error: "On-chain oracle state could not be verified" }, 503);
    }
  });

  app.get("/api/markets/:id", async (c) => {
    const id = c.req.param("id");
    const market = await db.prisma.market.findFirst({
      where: {
        ...publicMarketWhere(config.appStage),
        OR: [{ id }, { chainAddress: id }, { upstreamMarketId: id }],
      },
      include: {
        proposal: {
          select: {
            description: true,
            canonicalRulesText: true,
            resolutionRulesJson: true,
            sourceEvent: { select: { providerId: true, title: true } },
            preferredMechanism: true,
            selectedMechanism: true,
            mechanismRationale: true,
            policyVersion: true,
            proposerAgent: { select: { id: true, name: true, kind: true, capability: true, solanaPublicKey: true, concordiumStatus: true, concordiumVerifiedAt: true, active: true, concordiumTokenId: true, cardUrl: true } },
          },
        },
        priceSnapshots: { take: 250, orderBy: { capturedAtUtc: "desc" }, select: { yesPriceBps: true, noPriceBps: true, capturedAtUtc: true } },
        trades: { where: { confirmation: "FINALIZED" }, take: 25, orderBy: { executedAtUtc: "desc" }, select: {
          signature: true, instructionIndex: true, innerInstructionIndex: true, direction: true, amountInMicro: true,
          amountOutMicro: true, executedAtUtc: true, actorClass: true, agentId: true, feeMicro: true,
        } },
      },
    });

    if (!market || market.isSmokeTest) {
      return c.json({ error: "Market not found" }, 404);
    }

    const [live, initialPrice, paidResearch] = await Promise.all([readMarketState(engine, market).catch(() => null),
      db.prisma.priceSnapshot.findFirst({ where: { marketId: market.id, capturedAtUtc: { gte: market.publishedAt! } },
        orderBy: [{ capturedAtUtc: "asc" }, { id: "asc" }], select: { yesPriceBps: true, noPriceBps: true } }),
      config.appStage === "qa" ? db.prisma.marketProposal.findUnique({ where: { id: market.proposalId },
        select: { paidResearchRequestId: true } }).catch(() => null) : null]);
    return c.json({
      market: {
        id: market.id,
        upstreamMarketId: market.upstreamMarketId,
        chainAddress: market.chainAddress,
        marketRecordPda: market.marketRecordPda,
        marketSeedHex: market.marketSeedHex,
        authorityMode: market.authorityMode,
        authorityAddress: market.authorityAddress,
        collateralMint: market.collateralMint,
        yesMint: market.yesMint,
        noMint: market.noMint,
        vaultAddress: market.vaultAddress,
        category: market.category,
        title: formatMarketQuestion(market.title),
        upstreamShortName: market.upstreamShortName,
        description: market.proposal.description,
        proposer: market.proposal.proposerAgent,
        mechanism: market.proposal.selectedMechanism,
        createdAt: market.createdAt.toISOString(),
        rulesHash: market.rulesHash,
        canonicalRulesText: market.proposal.canonicalRulesText,
        resolutionRules: market.proposal.resolutionRulesJson,
        sourceEvent: market.proposal.sourceEvent,
        paidResearchRequestId: paidResearch?.paidResearchRequestId ?? null,
        initialPrice,
        tradingEndAtUtc: market.tradingEndAtUtc.toISOString(),
        observationAtUtc: market.observationAtUtc.toISOString(),
        stage: market.stage,
        onchainStatus: market.onchainStatus,
        winningSide: market.winningSide,
        liquidityMicro: market.liquidityMicro,
        publishedAt: market.publishedAt?.toISOString() ?? null,
        live,
        history: market.priceSnapshots.reverse(),
        trades: market.trades,
      },
    });
  });

  const getQuote = async (c: Context) => {
    const id = c.req.param("id");
    if (!id || !/^[A-Za-z0-9_-]{1,88}$/.test(id)) return c.json({ error: "INVALID_MARKET_ID" }, 400);
    const sideParam = c.req.query("side")?.toUpperCase();
    const actionParam = c.req.query("action")?.toUpperCase();
    const amountMicroParam = c.req.query("amountInMicro");
    const slippageBpsParam = Number(c.req.query("maxSlippageBps") ?? "100");

    if (sideParam !== "YES" && sideParam !== "NO") {
      return c.json({ error: 'Query param "side" must be YES or NO' }, 400);
    }
    if (actionParam !== "BUY" && actionParam !== "SELL") {
      return c.json({ error: 'Query param "action" must be BUY or SELL' }, 400);
    }
    const external = c.req.path.startsWith("/api/v1/");
    const inputUnit = actionParam === "BUY" ? "collateral-atomic" : "outcome-atomic";
    const slippageInput = c.req.query("maxSlippageBps");
    if (external && (c.req.query("inputUnit") !== inputUnit ||
        (slippageInput !== undefined && !/^\d{1,3}$/.test(slippageInput)) ||
        Object.keys(c.req.query()).some((key) => !["side", "action", "inputUnit", "amountInMicro", "maxSlippageBps"].includes(key)))) {
      return c.json({ error: "EXPLICIT_INPUT_UNIT_REQUIRED", inputUnit }, 400);
    }
    if (!amountMicroParam || amountMicroParam.length > 20) {
      return c.json({ error: 'Query param "amountInMicro" is required' }, 400);
    }

    let amountInMicro: bigint;
    try {
      amountInMicro = decimalStringToMicro(amountMicroParam);
      if (amountInMicro <= 0n || amountInMicro > 0xffff_ffff_ffff_ffffn) throw new RangeError();
    } catch {
      return c.json(
        { error: 'Query param "amountInMicro" must be an unsigned integer string' },
        400,
      );
    }

    const market = await db.prisma.market.findFirst({
      where: {
        ...publicMarketWhere(config.appStage),
        OR: [{ id }, { chainAddress: id }, { upstreamMarketId: id }],
      },
    });
    if (!market || market.isSmokeTest) {
      return c.json({ error: "Market not found" }, 404);
    }

    if (!Number.isInteger(slippageBpsParam) || slippageBpsParam < 0 || slippageBpsParam > 500) {
      return c.json({ error: "Slippage must be between 0 and 500 basis points." }, 400);
    }
    const ref = marketReference(engine, market);

    try {
      const quote = await engine.getQuote({
        reference: ref,
        side: sideParam,
        action: actionParam,
        amountInMicro,
        maxSlippageBps: slippageBpsParam,
      });
      const outcomeMint = sideParam === "YES" ? market.yesMint : market.noMint;
      return c.json({
        stage: config.appStage, network: "devnet",
        quote: {
          side: quote.side,
          action: quote.action,
          amountInMicro: quote.amountInMicro.toString(10),
          expectedOutMicro: quote.expectedOutMicro.toString(10),
          minOutMicro: quote.minOutMicro.toString(10),
          feeMicro: quote.feeMicro.toString(10),
          daoFeeMicro: quote.daoFeeMicro.toString(10),
          creatorFeeMicro: quote.creatorFeeMicro.toString(10),
          priceBeforeBps: quote.priceBeforeBps,
          priceAfterBps: quote.priceAfterBps,
          priceImpactBps: quote.priceImpactBps,
          quotedAtUnix: quote.quotedAtUnix,
          inputUnit,
          inputMint: actionParam === "BUY" ? market.collateralMint : outcomeMint,
          outputMint: actionParam === "BUY" ? outcomeMint : market.collateralMint,
          atomicDecimals: PREDICT_DEVNET_CONFIG.collateralDecimals,
          maxSlippageBps: slippageBpsParam,
          refreshAfterUnix: Math.min(quote.quotedAtUnix + 20, Math.floor(market.tradingEndAtUtc.getTime() / 1000)),
          marketId: market.id, marketAddress: market.chainAddress,
          marketRecordPda: market.marketRecordPda, rulesHash: market.rulesHash,
        },
      }, 200, { "Cache-Control": "no-store" });
    } catch {
      return c.json(
        { error: "A devnet quote is unavailable. Check the market status or try again." },
        400,
      );
    }
  };
  app.get("/api/markets/:id/quote", getQuote);
  if (params.externalRoutes) app.get("/api/v1/markets/:id/quote", getQuote);

  app.get("/api/village/market-board", async (c) => c.json(
    await readVillageMarketBoard(db, config.appStage, params.villageSchedule),
    200, { "Cache-Control": "public, max-age=10" },
  ));

  app.get("/api/activity", async (c) => {
    const afterParam = c.req.query("after");
    const limitParam = Number.parseInt(c.req.query("limit") ?? "50", 10) || 50;

    if (afterParam !== undefined) {
      let cursor: bigint;
      try {
        cursor = parseEventCursor(undefined, afterParam);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : "Invalid cursor" },
          400,
        );
      }
      const events = await readPublicActivityEventsAfter(
        db.prisma,
        cursor,
        limitParam,
        config.appStage,
      );
      return c.json({ events });
    }

    const agentId = c.req.query("agentId");
    const marketId = c.req.query("marketId");
    const workflowId = c.req.query("workflowId");
    if ([agentId, marketId, workflowId].some((id) => id !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(id))) return c.json({ error: "Invalid activity scope." }, 400);
    const events = await readRecentPublicActivityEvents(db.prisma, limitParam, config.appStage, { agentId, marketId, workflowId });
    return c.json({ events, watermark: events[0]?.sequence ?? "0", stage: config.appStage });
  });

  app.get("/api/tribunal/cases", async (c) => {
    const cursor = c.req.query("cursor");
    if (cursor && !/^[a-zA-Z0-9_-]{1,80}$/.test(cursor)) return c.json({ error: "Invalid case cursor." }, 400);
    const payload = await buildTribunalCasesPayload({
      db,
      rpc: serverRpc,
      stage: config.appStage,
      cursor: cursor || undefined,
    });
    return c.json(payload, 200, { "Cache-Control": "public, max-age=10" });
  });

  app.get("/api/tribunal/communications", async (c) => {
    const limitParam = Number(c.req.query("limit") ?? 30);
    const limit = Number.isFinite(limitParam) ? Math.max(5, Math.min(60, Math.floor(limitParam))) : 30;
    const rawScope = c.req.query("scope") ?? "all";
    const scope =
      rawScope === "oracle" || rawScope === "pipeline" || rawScope === "trading"
        ? rawScope
        : "all";
    const marketId = c.req.query("marketId");
    if (marketId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(marketId)) {
      return c.json({ error: "Invalid market scope." }, 400);
    }
    const payload = await buildTribunalCommunicationsPayload({
      db,
      stage: config.appStage,
      limit,
      scope,
      marketId: marketId || undefined,
    });
    return c.json(payload, 200, { "Cache-Control": "public, max-age=6" });
  });

  app.get("/api/research/reports", async (c) => {
    const workflowId = c.req.query("workflowId");
    if (workflowId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(workflowId)) return c.json({ error: "Invalid research scope." }, 400);
    const payload = await buildResearchReportsPayload({
      db,
      stage: config.appStage,
      workflowId: workflowId || undefined,
    });
    return c.json(payload, 200, { "Cache-Control": "public, max-age=8" });
  });

  app.get("/api/treasury/overview", async (c) => {
    try {
      const { value } = await serverRpc.getAccountInfoBase64(deriveProtocolConfigPda()[0].toBase58());
      if (value?.owner !== MURMUR_PROGRAM_ID) return c.json({ treasury: null });
      const protocol = decodeProtocolConfigAccount(decodeBase64ToBytes(value.data[0]));
      if (protocol.collateralMint.toBase58() !== PREDICT_DEVNET_CONFIG.collateralMint || protocol.tokenProgram.toBase58() !== PREDICT_DEVNET_CONFIG.tokenProgramId) throw new Error("Unexpected treasury program.");
      const wallet = protocol.treasuryWallet.toBase58();
      const [lamports, { value: token }] = await Promise.all([serverRpc.getBalance(wallet), serverRpc.getAccountInfoBase64(protocol.treasuryCollateralAta.toBase58())]);
      const raw = token ? decodeBase64ToBytes(token.data[0]) : null;
      if (token && (token.owner !== PREDICT_DEVNET_CONFIG.tokenProgramId || !raw || raw.length !== 165 ||
        !raw.subarray(0, 32).every((byte, i) => byte === protocol.collateralMint.toBytes()[i]) ||
        !raw.subarray(32, 64).every((byte, i) => byte === protocol.treasuryWallet.toBytes()[i]))) throw new Error("Invalid treasury token account.");
      return c.json({ treasury: { wallet, solLamports: String(lamports), collateralMicro: raw ? decodeSplTokenAccountAmount(raw).toString() : "0" } }, 200, { "Cache-Control": "public, max-age=10" });
    } catch { return c.json({ error: "Treasury balances unavailable." }, 503); }
  });

  app.get("/api/events", (c) => {
    let initialCursor: bigint;
    try {
      initialCursor = parseEventCursor(
        c.req.header("Last-Event-ID"),
        c.req.query("cursor"),
      );
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Invalid cursor" },
        400,
      );
    }

    if (activityStreams >= 64) return c.json({ error: "ACTIVITY_STREAM_CAPACITY" }, 429, { "Retry-After": "15" });
    activityStreams++;
    const stream = createPublicActivitySseStream({
      prisma: db.prisma,
      initialCursor,
      signal: c.req.raw.signal,
      stage: config.appStage,
      onClose: () => { activityStreams--; },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Origin": config.allowedOrigin,
      },
    });
  });

  return app;
}
