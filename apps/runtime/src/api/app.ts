import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  ALL_MURMUR_CITIZENS,
  DEFAULT_RELEASE_GATES,
  evaluateStagePolicy,
} from "@murmur/core";
import {
  readPublicActivityEventsAfter,
  readRecentPublicActivityEvents,
  type MurmurDatabase,
} from "@murmur/database";
import {
  FROZEN_MARKET_AUTHORITY_MODE,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
} from "@murmur/solana/client";
import type { BootAssertionResult } from "../agents/boot-assertions";
import type { RuntimeConfig } from "../config";
import type { DurableSchedulerStatus } from "../scheduler/boss";
import { createPublicActivitySseStream, parseEventCursor } from "./sse";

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
}): Hono {
  const { config, db, probes } = params;
  const app = new Hono();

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
        isSmokeTest: false,
        publishedAt: { not: null },
        ...(category ? { category } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        upstreamMarketId: true,
        chainAddress: true,
        authorityMode: true,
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
      },
    });

    return c.json({
      stage: config.appStage,
      markets: markets.map((m) => ({
        ...m,
        tradingEndAtUtc: m.tradingEndAtUtc.toISOString(),
        observationAtUtc: m.observationAtUtc.toISOString(),
        publishedAt: m.publishedAt?.toISOString() ?? null,
      })),
    });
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
      );
      return c.json({ events });
    }

    const events = await readRecentPublicActivityEvents(db.prisma, limitParam);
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
