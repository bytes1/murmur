import { resolve } from "node:path";
import { createMurmurDatabaseFromEnv } from "../packages/database/src/index";
import { runBootIntegrityCheck } from "../apps/runtime/src/agents/boot-assertions";
import { createKeeper } from "../apps/runtime/src/agents/keeper";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { parseTradingConfig } from "../apps/runtime/src/trading/config";
import { createTradingWorkflow } from "../apps/runtime/src/trading/workflow";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";

async function main() {
  const [flag, taskId, ...extra] = process.argv.slice(2);
  if (flag !== "--authorized-qa-task" || !taskId || !/^[a-z0-9_-]{1,80}$/i.test(taskId) || extra.length) {
    throw new Error("Pass one previously approved --authorized-qa-task ID.");
  }
  const repoRoot = resolve(import.meta.dirname, "..");
  const env = { ...loadLocalEnvFallback(repoRoot), ...process.env };
  const runtime = parseRuntimeConfig(env);
  const config = parseTradingConfig(env);
  if (runtime.appStage !== "qa" || !config.indexing) throw new Error("QA stage and the Solana indexer are required.");
  const db = createMurmurDatabaseFromEnv(env);
  try {
    const boot = await runBootIntegrityCheck({ prisma: db.prisma, repoRoot, masterSeedBase64: runtime.agentMasterSeedBase64,
      derivationVersion: runtime.agentDerivationVersion, autonomousExecutionEnabled: false, allowPreBootstrapShell: false });
    const keeper = createKeeper({ db, runtime, boot, env });
    const trading = createTradingWorkflow({ db, runtime, config, workflow: parseWorkflowConfig(env), boot, keeper, model: null });
    await trading.execute(taskId, true);
    const task = await db.prisma.agentTask.findUniqueOrThrow({ where: { id: taskId }, select: { id: true, status: true, lastError: true } });
    console.log(JSON.stringify(task));
    if (!["CONFIRMED", "COMPLETED"].includes(task.status)) process.exitCode = 1;
  } finally { await db.disconnect(); }
}

main().catch((error: unknown) => {
  console.error("Bounded QA trade stopped.", error instanceof Error ? error.name : "UNKNOWN");
  process.exitCode = 1;
});
