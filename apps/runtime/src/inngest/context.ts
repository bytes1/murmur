import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_RELEASE_GATES,
  parseBooleanSwitch,
  type ReleaseReadinessGates,
} from "@murmur/core";
import { createMurmurDatabase, type MurmurDatabase } from "@murmur/database";
import { HttpSolanaRpcClient } from "@murmur/solana/client";
import { runBootIntegrityCheck, type BootAssertionResult } from "../agents/boot-assertions";
import { createKeeper, type Keeper } from "../agents/keeper";
import { loadLocalEnvFallback, parseRuntimeConfig, type RuntimeConfig } from "../config";
import {
  createOracleRuntimeService,
  parseOracleRuntimeConfig,
  type OracleRuntimeConfig,
  type OracleRuntimeService,
} from "../oracle";
import { parseTradingConfig, type TradingConfig } from "../trading/config";
import { parseWorkflowConfig, type WorkflowConfig } from "../workflows/config";
import { createFinancialWorkflow } from "../workflows/finance";
import { villageSuggestionsEnabled } from "../workflows/village-conversation";
import type { WorkflowCommerce } from "./paid-research";
import { createWorkflowProviders, type FinancialWorkflow } from "../workflows/index";
import {
  createResearchModel,
  workflowLanguageModel,
  type ResearchModel,
} from "../workflows/research";

export type WorkflowProviders = ReturnType<typeof createWorkflowProviders>;

/**
 * Resolves the monorepo root reliably across local Windows/Linux dev
 * (`apps/web`, `apps/runtime`, or repo root) and Vercel serverless (`/var/task`).
 */
export function resolveMurmurRepoRoot(startDir = process.cwd()): string {
  const candidates = [
    startDir,
    resolve(startDir, ".."),
    resolve(startDir, "..", ".."),
    resolve(startDir, "..", "..", ".."),
  ];
  for (const dir of candidates) {
    if (
      existsSync(/* turbopackIgnore: true */ resolve(dir, "packages/core/src/agents/cards-manifest.json")) ||
      existsSync(/* turbopackIgnore: true */ resolve(dir, "apps/web/public/agents")) ||
      existsSync(/* turbopackIgnore: true */ resolve(dir, "public/agents"))
    ) {
      return dir;
    }
  }
  return startDir;
}

export interface InngestRuntimeContext {
  readonly env: Record<string, string | undefined>;
  readonly repoRoot: string;
  readonly runtime: RuntimeConfig;
  readonly workflowConfig: WorkflowConfig;
  readonly oracleConfig: OracleRuntimeConfig;
  readonly tradingConfig: TradingConfig;
  readonly db: MurmurDatabase;
  readonly rpc: HttpSolanaRpcClient;
  readonly boot: BootAssertionResult;
  readonly keeper: Keeper;
  readonly finance: FinancialWorkflow;
  readonly model: ResearchModel | null;
  readonly providers: WorkflowProviders;
  readonly oracleService: OracleRuntimeService;
  readonly qaOperatorExecutionAllowed: boolean;
  readonly qaScheduledPublishAllowed?: boolean;
  readonly qaVillageSuggestionPublishAllowed?: boolean;
  readonly releaseGates: ReleaseReadinessGates;
  readonly commerce?: WorkflowCommerce;
}

const QA_OPERATOR_RELEASE_GATES: ReleaseReadinessGates = Object.freeze({
  identityVerified: true,
  authorityFrozen: true,
  fundedTradingVerified: true,
  oraclePathsVerified: true,
  escrowVerified: true,
  redemptionVerified: true,
  operatorApproved: true,
});

export async function withInngestContext<T>(
  opts: {
    readonly operatorAuthorized?: boolean;
    readonly scheduledCron?: boolean;
    readonly villageSuggestion?: boolean;
    readonly envOverride?: Record<string, string | undefined>;
  },
  fn: (ctx: InngestRuntimeContext) => Promise<T>,
): Promise<T> {
  const repoRoot = resolveMurmurRepoRoot();
  const localEnv = loadLocalEnvFallback(repoRoot);
  const env: Record<string, string | undefined> = {
    // Keep serverless Neon pools small per function invocation.
    DB_APP_POOL_MAX: "3",
    DB_DIRECT_POOL_MAX: "2",
    ...localEnv,
    ...process.env,
    ...opts.envOverride,
  };

  const runtime = parseRuntimeConfig(env);
  const workflowConfig = parseWorkflowConfig(env);
  const oracleConfig = parseOracleRuntimeConfig(env);
  const tradingConfig = parseTradingConfig(env);
  const qaOperatorExecutionAllowed =
    runtime.appStage === "qa" &&
    parseBooleanSwitch(env.ENABLE_INNGEST_QA_EXECUTION, false);
  const qaScheduledPublishAllowed =
    qaOperatorExecutionAllowed &&
    parseBooleanSwitch(env.ENABLE_INNGEST_QA_SCHEDULED_PUBLISH, false);
  const qaVillageSuggestionPublishAllowed = qaOperatorExecutionAllowed && villageSuggestionsEnabled(env);

  const db = createMurmurDatabase(runtime.database);
  try {
    const rpc = new HttpSolanaRpcClient({ endpoint: runtime.orbitflareRpcUrl });
    const boot = await runBootIntegrityCheck({
      prisma: db.prisma,
      repoRoot,
      masterSeedBase64: runtime.agentMasterSeedBase64,
      derivationVersion: runtime.agentDerivationVersion,
      autonomousExecutionEnabled: runtime.autonomousExecutionEnabled,
      allowPreBootstrapShell: runtime.allowPreBootstrapShell,
    });
    const keeper = createKeeper({ db, runtime, boot, env });

    // For an explicitly operator-authorized QA run (when ENABLE_INNGEST_QA_EXECUTION=true),
    // or an explicitly enabled source of automated QA work, allow finance execution to proceed into
    // Keeper's live Concordium + Solana attestation and atomic Mint daily budget gates.
    // Release readiness gates remain truthfully reported as QA GATED.
    const qaSingleRunAuthorized = Boolean(
      runtime.appStage === "qa" &&
        qaOperatorExecutionAllowed &&
        (opts.operatorAuthorized || (opts.scheduledCron && qaScheduledPublishAllowed) ||
          (opts.villageSuggestion && qaVillageSuggestionPublishAllowed)),
    );
    const effectiveRuntime: RuntimeConfig = qaSingleRunAuthorized
      ? { ...runtime, autonomousExecutionEnabled: true }
      : runtime;
    const releaseGates = qaSingleRunAuthorized
      ? QA_OPERATOR_RELEASE_GATES
      : DEFAULT_RELEASE_GATES;

    const finance = createFinancialWorkflow({
      db,
      runtime: effectiveRuntime,
      config: workflowConfig,
      boot,
      rpc,
      keeper,
      releaseGates: () => releaseGates,
      authorizedQaJob: qaSingleRunAuthorized,
    });

    const model = createResearchModel(workflowConfig);
    const providers = createWorkflowProviders(workflowConfig);
    const oracleService = createOracleRuntimeService({
      db,
      runtime: effectiveRuntime,
      config: oracleConfig,
      boot,
      keeper,
      rpc,
      summaryModel: oracleConfig.aiSummariesEnabled
        ? workflowLanguageModel(workflowConfig, "oracle")
        : null,
    });

    return await fn({
      env,
      repoRoot,
      runtime,
      workflowConfig,
      oracleConfig,
      tradingConfig,
      db,
      rpc,
      boot,
      keeper,
      finance,
      model,
      providers,
      oracleService,
      qaOperatorExecutionAllowed,
      qaScheduledPublishAllowed,
      qaVillageSuggestionPublishAllowed,
      releaseGates,
    });
  } finally {
    await db.disconnect().catch(() => undefined);
  }
}
