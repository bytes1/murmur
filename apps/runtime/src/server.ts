import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { parseBooleanSwitch } from "@murmur/core";
import {
  createMurmurDatabase,
  redactDatabaseUrl,
} from "@murmur/database";
import {
  assertDevnetGenesisHash,
  redactRpcUrl,
  SOLANA_SERVER_BOUNDARY_MARKER,
} from "@murmur/solana/server";
import {
  runBootIntegrityCheck,
  type BootAssertionResult,
} from "./agents/boot-assertions";
import { createVerificationChallengeService } from "./agents/challenges";
import { registerTrustVerificationJobs } from "./agents/jobs";
import { createKeeper } from "./agents/keeper";
import { createRuntimeApp } from "./api/app";
import { createExternalApi } from "./external/api";
import { createCommerceChain } from "./commerce/concordium";
import { CommerceError, parseCommerceConfig } from "./commerce/config";
import { createCommerceIdentity } from "./commerce/identity";
import { createCommerceReadApi } from "./commerce/read-api";
import { createCommerceService } from "./commerce/service";
import { WorkflowBlocked } from "./workflows/proposals";
import { loadLocalEnvFallback, parseRuntimeConfig } from "./config";
import { createDemoController } from "./demo/controller";
import { createDemoRoutes } from "./demo/routes";
import { evaluateRuntimeRequestPolicy, loadRuntimeStageConfig } from "./policies/index";
import { MURMUR_QUEUES, MurmurDurableScheduler } from "./scheduler/boss";
import { parseWorkflowConfig } from "./workflows/config";
import { createFinancialWorkflow } from "./workflows/finance";
import { registerMarketWorkflow } from "./workflows/index";
import { registerMarketIndexer } from "./indexer";
import { parseTradingConfig } from "./trading/config";
import { registerAgentTrading } from "./trading/workflow";
import {
  createOracleRuntimeService,
  parseOracleRuntimeConfig,
  registerOracleRuntime,
} from "./oracle";
import { createResearchModel, workflowLanguageModel } from "./workflows/research";

export function createRuntimeBootstrapSummary(
  env: Record<string, string | undefined> = process.env,
) {
  const stageConfig = loadRuntimeStageConfig(env);
  const policy = evaluateRuntimeRequestPolicy({ config: stageConfig });
  return {
    service: "@murmur/runtime",
    boundary: SOLANA_SERVER_BOUNDARY_MARKER,
    stage: stageConfig.runtimeStage,
    autonomousExecutionEnabled: stageConfig.autonomousExecutionEnabled,
    canRunAutonomousExecution: policy.canRunAutonomousExecution,
  };
}

async function probeOrbitFlareDevnet(
  rpcUrl: string,
  expectedGenesisHash: string,
): Promise<{
  ok: boolean;
  genesisMatch: boolean;
  solanaCore?: string;
  error?: string;
}> {
  try {
    const rpcCall = async (method: string) => {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        throw new Error(`OrbitFlare HTTP ${res.status}`);
      }
      return (await res.json()) as { result?: unknown; error?: { message?: string } };
    };

    const genesisRes = await rpcCall("getGenesisHash");
    const observedGenesis = String(genesisRes.result ?? "");
    assertDevnetGenesisHash(observedGenesis, expectedGenesisHash);

    const versionRes = await rpcCall("getVersion");
    const versionObj = versionRes.result as { "solana-core"?: string } | undefined;

    return {
      ok: true,
      genesisMatch: true,
      solanaCore: versionObj?.["solana-core"],
    };
  } catch (err) {
    return {
      ok: false,
      genesisMatch: false,
      error: err instanceof Error ? err.message : "OrbitFlare probe failed",
    };
  }
}

export async function startRuntimeServer(opts: { repoRoot?: string } = {}) {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot =
    opts.repoRoot ??
    (currentDir.endsWith("dist")
      ? resolve(currentDir, "..", "..", "..")
      : resolve(currentDir, "..", "..", ".."));

  const fileEnv = loadLocalEnvFallback(repoRoot);
  const mergedEnv: Record<string, string | undefined> = {
    ...fileEnv,
    ...process.env,
  };

  const config = parseRuntimeConfig(mergedEnv);
  const workflowConfig = parseWorkflowConfig(mergedEnv);
  const tradingConfig = parseTradingConfig(mergedEnv);
  const oracleConfig = parseOracleRuntimeConfig(mergedEnv);
  const db = createMurmurDatabase(config.database, {
    onPoolError: (poolKind) => {
      console.warn(`[@murmur/runtime] Neon ${poolKind} pool transient error`);
    },
  });

  console.log("[@murmur/runtime] Starting Murmur runtime...");
  console.log(
    `[@murmur/runtime] Neon pooled=${redactDatabaseUrl(config.database.pooledUrl)} direct=${redactDatabaseUrl(config.database.directUrl)} pgbossSchema=${config.database.pgBossSchema}`,
  );
  console.log(
    `[@murmur/runtime] OrbitFlare=${redactRpcUrl(config.orbitflareRpcUrl)} stage=${config.appStage} autonomous=${config.autonomousExecutionEnabled}`,
  );

  // 1. Verify Neon connectivity (pooled + direct) with cold-start retry
  const [pooledPing, directPing] = await Promise.all([
    db.pingPooled(),
    db.pingDirect(),
  ]);
  if (!pooledPing.ok || !directPing.ok) {
    await db.disconnect();
    throw new Error(
      `NeonDB connectivity check failed: pooled=${pooledPing.ok} direct=${directPing.ok}`,
    );
  }

  // 2. Verify OrbitFlare Solana devnet genesis hash before enabling any chain work
  const chainProbe = await probeOrbitFlareDevnet(
    config.orbitflareRpcUrl,
    config.expectedDevnetGenesisHash,
  );
  if (!chainProbe.ok || !chainProbe.genesisMatch) {
    await db.disconnect();
    throw new Error("OrbitFlare devnet genesis check failed");
  }

  // 3. Run strict boot-time derived key / card / DB integrity assertions
  const bootAssertion: BootAssertionResult = await runBootIntegrityCheck({
    prisma: db.prisma,
    repoRoot,
    masterSeedBase64: config.agentMasterSeedBase64,
    derivationVersion: config.agentDerivationVersion,
    autonomousExecutionEnabled: config.autonomousExecutionEnabled,
    allowPreBootstrapShell: config.allowPreBootstrapShell,
  });

  if (bootAssertion.mode === "mismatch_locked") {
    console.error(
      "[@murmur/runtime] BOOT INTEGRITY MISMATCH — signing & scheduling LOCKED:",
      { count: bootAssertion.mismatches.length },
    );
  } else if (bootAssertion.mode === "pre_bootstrap_shell") {
    console.warn(
      "[@murmur/runtime] Running in explicit non-signing pre-bootstrap shell mode.",
    );
  } else {
    console.log(
      `[@murmur/runtime] Boot integrity verified for ${bootAssertion.agents.length} execution agents (derivation v${bootAssertion.derivationVersion}).`,
    );
  }

  const keeper = createKeeper({
    db,
    runtime: config,
    boot: bootAssertion,
    env: mergedEnv,
  });
  const challenges = createVerificationChallengeService({
    db,
    expectedOrigin: config.allowedOrigin,
  });
  const oracleService = createOracleRuntimeService({
    db,
    runtime: config,
    config: oracleConfig,
    boot: bootAssertion,
    keeper,
    summaryModel: oracleConfig.aiSummariesEnabled
      ? workflowLanguageModel(workflowConfig, "oracle")
      : null,
  });

  // 4. Start pg-boss on Neon direct connection in isolated pgboss schema
  const scheduler = new MurmurDurableScheduler(config.database);
  let commerceConfigurationInvalid = false;
  const commerceConfig = (() => {
    try { return parseCommerceConfig(mergedEnv, config.appOrigin); }
    catch (error) {
      commerceConfigurationInvalid = true;
      console.warn("[@murmur/runtime] Commerce configuration rejected", error instanceof CommerceError ? error.code : "INVALID_COMMERCE_CONFIG");
      return parseCommerceConfig({}, config.appOrigin);
    }
  })();
  const commerceChain = createCommerceChain(commerceConfig);
  const commerce = createCommerceService({ db, runtime: config, config: commerceConfig, chain: commerceChain, scheduler,
    model: createResearchModel(workflowConfig), workflow: workflowConfig, identity: createCommerceIdentity(commerceConfig, config, keeper, bootAssertion) });
  const commerceReads = createCommerceReadApi(db, commerceConfig, config.appStage, commerceChain);
  const paidResearch = commerceConfigurationInvalid && mergedEnv.AGENT_RESEARCH_MODE?.trim() === "paid" ?
    async () => { throw new WorkflowBlocked("COMMERCE_CONFIGURATION_REQUIRED"); } :
    commerceConfig.mode === "paid" ? commerce.consume : undefined;
  const demo = parseBooleanSwitch(mergedEnv.ENABLE_DEMO_DIRECTOR, false) && config.appStage === "qa" ?
    createDemoController({ db, runtime: config, config: tradingConfig, workflow: workflowConfig,
      boot: bootAssertion, keeper, oracle: oracleService, scheduler,
      commerce: { authorize: commerce.authorize, status: commerceReads.operatorStatus } }) : null;
  try {
    await scheduler.start({
      enableAutonomousSchedules: bootAssertion.schedulingEnabled &&
        evaluateRuntimeRequestPolicy({ config: loadRuntimeStageConfig(mergedEnv) }).canRunAutonomousExecution,
    });
    await registerTrustVerificationJobs({
      db,
      scheduler,
      keeper,
      bootLocked: bootAssertion.mode === "mismatch_locked",
    });
    await registerMarketWorkflow({ scheduler, db, config: workflowConfig, stage: config.appStage,
      locked: bootAssertion.mode === "mismatch_locked", paidResearch,
      finance: createFinancialWorkflow({ db, runtime: config, config: workflowConfig, boot: bootAssertion, keeper }) });
    await commerce.register();
    await registerMarketIndexer(db, config, tradingConfig, scheduler);
    await registerAgentTrading({ db, runtime: config, config: tradingConfig, workflow: workflowConfig, boot: bootAssertion, keeper }, scheduler);
    await registerOracleRuntime({
      service: oracleService,
      scheduler,
      bootLocked: bootAssertion.mode === "mismatch_locked",
    });
    if (demo?.enabled()) await demo.register();
    else await scheduler.boss.unschedule(MURMUR_QUEUES.DEMO_RECOVER);
  } catch {
    await scheduler.stop().catch(() => undefined);
    await db.disconnect();
    throw new Error("Durable workflow initialization failed.");
  }

  let cachedChainProbe = chainProbe;
  let lastChainProbeAt = Date.now();
  const externalDependencies = { db, runtime: config, workflow: workflowConfig, registry: keeper.registry };
  const externalRoutes = (() => {
    try {
      return createExternalApi({ ...externalDependencies, env: mergedEnv, bootLocked: () => bootAssertion.mode === "mismatch_locked" });
    } catch {
      console.warn("[@murmur/runtime] External submission configuration rejected");
      return createExternalApi({ ...externalDependencies, env: { EXTERNAL_API_ORIGIN: `http://localhost:${config.port}` },
        bootLocked: () => true });
    }
  })();

  const app = createRuntimeApp({
    config,
    db,
    tradingConfig,
    keeper,
    challenges,
    scheduler,
    oracleService,
    commerceRoutes: [commerce.routes, commerceReads.app],
    externalRoutes,
    demoRoutes: demo ? createDemoRoutes({ controller: demo, origin: config.allowedOrigin, secret: keeper.config.adminSecret }) : undefined,
    probes: {
      async getOrbitFlareStatus() {
        if (Date.now() - lastChainProbeAt > 30_000) {
          cachedChainProbe = await probeOrbitFlareDevnet(
            config.orbitflareRpcUrl,
            config.expectedDevnetGenesisHash,
          );
          lastChainProbeAt = Date.now();
        }
        return cachedChainProbe;
      },
      getSchedulerStatus: () => scheduler.getStatus(),
      getBootAssertion: () => bootAssertion,
    },
  });

  const server = serve({
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  });

  console.log(
    `[@murmur/runtime] Listening on http://${config.host}:${config.port} (mode=${bootAssertion.mode})`,
  );

  const shutdown = async (signalName: string) => {
    console.log(`[@murmur/runtime] Received ${signalName}; shutting down cleanly...`);
    server.close();
    try { await scheduler.stop(); } finally { await db.disconnect(); }
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT").finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM").finally(() => process.exit(0));
  });

  return { server, app, db, scheduler, config, bootAssertion, shutdown };
}

const isMainModule =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  startRuntimeServer().catch((err) => {
    console.error(
      "[@murmur/runtime] Fatal startup error:",
      err instanceof Error ? err.message : String(err),
    );
    process.exit(1);
  });
}
