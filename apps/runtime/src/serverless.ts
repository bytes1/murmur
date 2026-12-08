import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { createMurmurDatabase } from "@murmur/database";
import { assertDevnetGenesisHash } from "@murmur/solana/server";
import { runBootIntegrityCheck } from "./agents/boot-assertions";
import { createVerificationChallengeService } from "./agents/challenges";
import { createKeeper } from "./agents/keeper";
import { createRuntimeApp } from "./api/app";
import { createCommerceChain } from "./commerce/concordium";
import { CommerceError, parseCommerceConfig } from "./commerce/config";
import { createCommerceIdentity } from "./commerce/identity";
import { createCommerceReadApi } from "./commerce/read-api";
import { createCommerceService } from "./commerce/service";
import { loadLocalEnvFallback, parseRuntimeConfig } from "./config";
import { createExternalApi } from "./external/api";
import {
  MARKET_CATEGORY_EVENTS,
  marketCycleRequestedEvent,
  murmurInngest,
  oracleAppealReviewedEvent,
  oracleMarketScheduledEvent,
  oracleSweepRequestedEvent,
  tradingCycleRequestedEvent,
  trustRefreshRequestedEvent,
  type MarketCycleCategory,
} from "./inngest/client";
import { resolveMurmurRepoRoot } from "./inngest/context";
import {
  createOracleRuntimeService,
  parseOracleRuntimeConfig,
} from "./oracle";
import { parseTradingConfig } from "./trading/config";
import { parseWorkflowConfig } from "./workflows/config";
import { createResearchModel, workflowLanguageModel } from "./workflows/research";

const triggerSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("market_cycle"),
    slotIso: z.string().datetime().optional(),
    category: z.enum(["crypto", "sports", "weather", "politics"]).optional(),
    operatorAuthorized: z.boolean().optional(),
  }).strict(),
  z.object({
    kind: z.literal("market_crypto"),
    slotIso: z.string().datetime().optional(),
    operatorAuthorized: z.boolean().optional(),
  }).strict(),
  z.object({
    kind: z.literal("market_sports"),
    slotIso: z.string().datetime().optional(),
    operatorAuthorized: z.boolean().optional(),
  }).strict(),
  z.object({
    kind: z.literal("market_weather"),
    slotIso: z.string().datetime().optional(),
    operatorAuthorized: z.boolean().optional(),
  }).strict(),
  z.object({
    kind: z.literal("market_politics"),
    slotIso: z.string().datetime().optional(),
    operatorAuthorized: z.boolean().optional(),
  }).strict(),
  z.object({
    kind: z.literal("oracle_market"),
    marketId: z.string().min(1).max(120),
    observationAtUtc: z.string().datetime().optional(),
    tradingEndAtUtc: z.string().datetime().optional(),
  }).strict(),
  z.object({
    kind: z.literal("oracle_appeal_reviewed"),
    marketId: z.string().min(1).max(120),
    reviewTxSignature: z.string().min(32).max(120).optional(),
  }).strict(),
  z.object({
    kind: z.literal("oracle_sweep"),
  }).strict(),
  z.object({
    kind: z.literal("trading_cycle"),
    agentIds: z.array(z.enum(["bull", "bear"])).min(1).max(2).optional(),
  }).strict(),
  z.object({
    kind: z.literal("trust_refresh"),
    agentIds: z.array(z.string().min(1).max(40)).min(1).max(7).optional(),
    writeAttestations: z.boolean().optional(),
  }).strict(),
]);

function verifyAdminHeader(
  configuredSecret: string | null,
  providedHeader: string | undefined,
): "ok" | "unauthorized" | "unconfigured" {
  if (!configuredSecret) return "unconfigured";
  if (!providedHeader) return "unauthorized";
  const token = providedHeader.startsWith("Bearer ")
    ? providedHeader.slice(7).trim()
    : providedHeader.trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(configuredSecret, "utf8");
  if (a.length !== b.length) return "unauthorized";
  return timingSafeEqual(a, b) ? "ok" : "unauthorized";
}

let cachedAppPromise: Promise<Hono> | null = null;

async function buildServerlessRuntimeApp(): Promise<Hono> {
  const repoRoot = resolveMurmurRepoRoot();
  const localEnv = loadLocalEnvFallback(repoRoot);
  const env: Record<string, string | undefined> = {
    DB_APP_POOL_MAX: "4",
    DB_DIRECT_POOL_MAX: "2",
    ...localEnv,
    ...process.env,
  };

  const config = parseRuntimeConfig(env);
  const workflowConfig = parseWorkflowConfig(env);
  const tradingConfig = parseTradingConfig(env);
  const oracleConfig = parseOracleRuntimeConfig(env);
  const db = createMurmurDatabase(config.database);

  const boot = await runBootIntegrityCheck({
    prisma: db.prisma,
    repoRoot,
    masterSeedBase64: config.agentMasterSeedBase64,
    derivationVersion: config.agentDerivationVersion,
    autonomousExecutionEnabled: config.autonomousExecutionEnabled,
    allowPreBootstrapShell: config.allowPreBootstrapShell,
  });

  const keeper = createKeeper({ db, runtime: config, boot, env });
  const challenges = createVerificationChallengeService({
    db,
    expectedOrigin: config.allowedOrigin,
  });
  const oracleService = createOracleRuntimeService({
    db,
    runtime: config,
    config: oracleConfig,
    boot,
    keeper,
    summaryModel: oracleConfig.aiSummariesEnabled
      ? workflowLanguageModel(workflowConfig, "oracle")
      : null,
  });

  const commerceConfig = (() => {
    try {
      return parseCommerceConfig(env, config.appOrigin);
    } catch (error) {
      console.warn(
        "[@murmur/runtime:serverless] Commerce configuration rejected",
        error instanceof CommerceError ? error.code : "INVALID_COMMERCE_CONFIG",
      );
      return parseCommerceConfig({}, config.appOrigin);
    }
  })();
  const commerceChain = createCommerceChain(commerceConfig);
  const commerce = config.appStage === "qa" && commerceConfig.enabled && commerceConfig.mode === "paid"
    ? createCommerceService({ db, runtime: config, config: commerceConfig, chain: commerceChain,
      workflow: workflowConfig, model: createResearchModel(workflowConfig),
      identity: createCommerceIdentity(commerceConfig, config, keeper, boot) })
    : null;
  const commerceReads = createCommerceReadApi(
    db,
    commerceConfig,
    config.appStage,
    commerceChain,
  );

  const externalRoutes = (() => {
    try {
      return createExternalApi({
        db,
        runtime: config,
        workflow: workflowConfig,
        registry: keeper.registry,
        env,
        bootLocked: () => boot.mode === "mismatch_locked",
        queueVillageSuggestion: (id) => murmurInngest.send({
          ...marketCycleRequestedEvent.create({ stage: "qa", villageSuggestionId: id }),
          id: `village-market-suggestion-${id}`,
        }),
      });
    } catch {
      return createExternalApi({
        db,
        runtime: config,
        workflow: workflowConfig,
        registry: keeper.registry,
        env: { EXTERNAL_API_ORIGIN: config.appOrigin },
        bootLocked: () => true,
      });
    }
  })();

  let cachedChainProbe: {
    ok: boolean;
    genesisMatch: boolean;
    solanaCore?: string;
    error?: string;
  } | null = null;
  let lastChainProbeAt = 0;

  const inngestAdminRoutes = new Hono();
  inngestAdminRoutes.post("/api/admin/inngest/trigger", async (c) => {
    const provided = c.req.header("Authorization") ?? c.req.header("x-admin-secret");
    const auth = verifyAdminHeader(oracleConfig.adminSecret, provided);
    if (auth === "unconfigured") {
      return c.json({ error: "ADMIN_AUTH_NOT_CONFIGURED" }, 503);
    }
    if (auth !== "ok") return c.json({ error: "UNAUTHORIZED" }, 401);
    if (config.appStage !== "qa") {
      return c.json({ error: "INNGEST_TRIGGER_QA_ONLY" }, 403);
    }
    const parsed = triggerSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "INVALID_INNGEST_TRIGGER" }, 400);
    }
    const body = parsed.data;
    if (
      body.kind === "market_cycle" ||
      body.kind === "market_crypto" ||
      body.kind === "market_sports" ||
      body.kind === "market_weather" ||
      body.kind === "market_politics"
    ) {
      const category: MarketCycleCategory =
        body.kind === "market_cycle"
          ? body.category ?? "crypto"
          : (body.kind.replace("market_", "") as MarketCycleCategory);
      const slotIso = body.slotIso ?? new Date().toISOString();
      const sent = await murmurInngest.send(
        MARKET_CATEGORY_EVENTS[category].create({
          stage: config.appStage,
          slotIso,
          category,
          operatorAuthorized: Boolean(body.operatorAuthorized),
          triggerSource: "operator",
        }),
      );
      return c.json({ queued: true, kind: body.kind, category, slotIso, ids: sent.ids }, 202);
    }
    if (body.kind === "oracle_market") {
      const sent = await murmurInngest.send(
        oracleMarketScheduledEvent.create({
          marketId: body.marketId,
          stage: config.appStage,
          observationAtUtc: body.observationAtUtc,
          tradingEndAtUtc: body.tradingEndAtUtc,
        }),
      );
      return c.json({ queued: true, kind: body.kind, marketId: body.marketId, ids: sent.ids }, 202);
    }
    if (body.kind === "oracle_appeal_reviewed") {
      const sent = await murmurInngest.send(
        oracleAppealReviewedEvent.create({
          marketId: body.marketId,
          reviewTxSignature: body.reviewTxSignature,
        }),
      );
      return c.json({ queued: true, kind: body.kind, marketId: body.marketId, ids: sent.ids }, 202);
    }
    if (body.kind === "oracle_sweep") {
      const sent = await murmurInngest.send(
        oracleSweepRequestedEvent.create({ stage: config.appStage }),
      );
      return c.json({ queued: true, kind: body.kind, ids: sent.ids }, 202);
    }
    if (body.kind === "trust_refresh") {
      const sent = await murmurInngest.send(
        trustRefreshRequestedEvent.create({
          stage: config.appStage,
          agentIds: body.agentIds,
          writeAttestations: body.writeAttestations,
        }),
      );
      return c.json({ queued: true, kind: body.kind, ids: sent.ids }, 202);
    }
    const sent = await murmurInngest.send(
      tradingCycleRequestedEvent.create({
        stage: config.appStage,
        agentIds: body.agentIds,
      }),
    );
    return c.json({ queued: true, kind: body.kind, ids: sent.ids }, 202);
  });

  return createRuntimeApp({
    config,
    db,
    tradingConfig,
    keeper,
    challenges,
    scheduler: null,
    oracleService,
    commerceRoutes: [...(commerce ? [commerce.routes] : []), commerceReads.app, inngestAdminRoutes],
    externalRoutes,
    villageSchedule: workflowConfig,
    probes: {
      async getOrbitFlareStatus() {
        const now = Date.now();
        if (cachedChainProbe && now - lastChainProbeAt < 30_000) {
          return cachedChainProbe;
        }
        try {
          const rpcCall = async (method: string) => {
            const res = await fetch(config.orbitflareRpcUrl, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
              signal: AbortSignal.timeout(8_000),
            });
            if (!res.ok) throw new Error(`OrbitFlare HTTP ${res.status}`);
            return (await res.json()) as { result?: unknown };
          };
          const genesisRes = await rpcCall("getGenesisHash");
          assertDevnetGenesisHash(String(genesisRes.result ?? ""), config.expectedDevnetGenesisHash);
          const versionRes = await rpcCall("getVersion");
          const versionObj = versionRes.result as { "solana-core"?: string } | undefined;
          cachedChainProbe = {
            ok: true,
            genesisMatch: true,
            solanaCore: versionObj?.["solana-core"],
          };
          lastChainProbeAt = now;
        } catch (err) {
          cachedChainProbe = {
            ok: false,
            genesisMatch: false,
            error: err instanceof Error ? err.message : String(err),
          };
          lastChainProbeAt = now;
        }
        return cachedChainProbe;
      },
      async getSchedulerStatus() {
        return {
          started: true,
          schema: "inngest",
          schemaVersion: 1,
          autonomousSchedulesEnabled: config.autonomousExecutionEnabled,
          registeredQueues: [
            "murmur-market-crypto",
            "murmur-market-sports",
            "murmur-market-weather",
            "murmur-market-politics",
            "murmur-market-cycle-event",
            "murmur-ensure-active-market",
            "murmur-oracle-market-lifecycle",
            "murmur-oracle-reconcile-sweep",
            "murmur-trading-analysis-cycle",
            "murmur-trust-refresh",
          ],
          lastError: null,
        };
      },
      getBootAssertion() {
        return boot;
      },
    },
  });
}

export function getServerlessRuntimeApp(): Promise<Hono> {
  if (!cachedAppPromise) {
    cachedAppPromise = buildServerlessRuntimeApp().catch((err) => {
      cachedAppPromise = null;
      throw err;
    });
  }
  return cachedAppPromise;
}
