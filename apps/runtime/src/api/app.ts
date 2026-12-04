import { Hono } from "hono";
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
} from "@murmur/solana/client";
import type { BootAssertionResult } from "../agents/boot-assertions";
import type { RuntimeConfig } from "../config";
import type { DurableSchedulerStatus } from "../scheduler/boss";
import { createRpcGatewayHandler } from "./rpc-gateway";
import { createPublicActivitySseStream, parseEventCursor } from "./sse";
import { createHumanTradingApp, publicMarketWhere, marketReference, readMarketState } from "./human-trading";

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
}): Hono {
  const { config, db, probes } = params;
  const app = new Hono();

  const serverRpc = new HttpSolanaRpcClient({
    endpoint: config.orbitflareRpcUrl,
    fetchImpl: params.rpcFetchImpl,
  });
  const engineRegistry = createDefaultMarketEngineRegistry({ rpc: serverRpc });
  const engine = engineRegistry.resolveOrReject("AMM");
  const marketStateCache = new Map<string, { expires: number; state: ReturnType<typeof readMarketState> }>();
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
      allowHeaders: ["Content-Type", "Last-Event-ID"],
      maxAge: 600,
    }),
  );

  app.get("/health", async (c) => {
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
          neonPooled: pooled,
          neonDirect: direct,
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
            error: chain.error ?? null,
          },
          agentBootIntegrity: {
            mode: boot.mode,
            ready: boot.ready,
            signingEnabled: boot.signingEnabled,
            schedulingEnabled: boot.schedulingEnabled,
            derivationVersion: boot.derivationVersion,
            mismatchCount: boot.mismatches.length,
            mismatches: boot.mismatches,
          },
        },
      },
      coreHealthy ? 200 : 503,
    );
  });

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
    const rows = await db.prisma.agent.findMany({
      orderBy: [{ kind: "asc" }, { derivationIndex: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        kind: true,
        roleLabel: true,
        capability: true,
        capabilityMask: true,
        derivationIndex: true,
        derivationVersion: true,
        solanaPublicKey: true,
        cardVersion: true,
        cardUrl: true,
        cardSha256: true,
        concordiumStatus: true,
        concordiumRegistry: true,
        concordiumTokenId: true,
        concordiumVerifiedAt: true,
        active: true,
      },
    });

    if (rows.length === 0) {
      return c.json({
        bootstrapped: false,
        agents: ALL_MURMUR_CITIZENS.map((citizen) => ({
          id: citizen.id,
          name: citizen.name,
          kind: citizen.kind,
          roleLabel: citizen.roleLabel,
          capability: citizen.capability,
          capabilityMask: citizen.capabilityMask,
          derivationIndex: citizen.derivationIndex,
          solanaPublicKey: null,
          cardVersion: null,
          cardUrl: null,
          cardSha256: null,
          concordiumStatus: "UNREGISTERED",
          active: false,
        })),
      });
    }

    return c.json({
      bootstrapped: true,
      agents: rows.map((r) => ({
        ...r,
        concordiumVerifiedAt: r.concordiumVerifiedAt?.toISOString() ?? null,
      })),
    });
  });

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
        proposal: { select: { sourceEventId: true, sourceEvent: { select: { title: true } }, description: true, selectedMechanism: true, proposerAgent: { select: { name: true, solanaPublicKey: true } } } },
        priceSnapshots: { take: 1, orderBy: { capturedAtUtc: "desc" }, select: { yesPriceBps: true, noPriceBps: true, capturedAtUtc: true } },
      },
    });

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
            proposerAgent: { select: { name: true, solanaPublicKey: true, concordiumStatus: true, concordiumVerifiedAt: true } },
          },
        },
        resolution: { select: { status: true } },
        priceSnapshots: { take: 250, orderBy: { capturedAtUtc: "desc" }, select: { yesPriceBps: true, noPriceBps: true, capturedAtUtc: true } },
        trades: { take: 25, orderBy: { executedAtUtc: "desc" }, select: { signature: true, instructionIndex: true, direction: true, amountInMicro: true, amountOutMicro: true, executedAtUtc: true } },
      },
    });

    if (!market || market.isSmokeTest) {
      return c.json({ error: "Market not found" }, 404);
    }

    const [live, initialPrice] = await Promise.all([readMarketState(engine, market).catch(() => null),
      db.prisma.priceSnapshot.findFirst({ where: { marketId: market.id, capturedAtUtc: { gte: market.publishedAt! } },
        orderBy: [{ capturedAtUtc: "asc" }, { id: "asc" }], select: { yesPriceBps: true, noPriceBps: true } })]);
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
        title: market.title,
        upstreamShortName: market.upstreamShortName,
        description: market.proposal.description,
        proposer: market.proposal.proposerAgent,
        mechanism: market.proposal.selectedMechanism,
        createdAt: market.createdAt.toISOString(),
        rulesHash: market.rulesHash,
        canonicalRulesText: market.proposal.canonicalRulesText,
        resolutionRules: market.proposal.resolutionRulesJson,
        sourceEvent: market.proposal.sourceEvent,
        initialPrice,
        oracleStatus: market.resolution?.status ?? null,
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

  app.get("/api/markets/:id/quote", async (c) => {
    const id = c.req.param("id");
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
      return c.json({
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
        },
      });
    } catch {
      return c.json(
        { error: "A devnet quote is unavailable. Check the market status or try again." },
        400,
      );
    }
  });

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

    const events = await readRecentPublicActivityEvents(db.prisma, limitParam, config.appStage);
    return c.json({ events });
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

    const stream = createPublicActivitySseStream({
      prisma: db.prisma,
      initialCursor,
      signal: c.req.raw.signal,
      stage: config.appStage,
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
