/**
 * Concordium TestNet + Deployed Card + Solana Attestation Verification Script (`pnpm agents:verify`).
 *
 * Performs live read-only Keeper verification across all 7 execution agents (or `--agent <id>`)
 * and persists sanitized `TrustVerification` snapshots in NeonDB.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

function loadRepoEnv(): Record<string, string | undefined> {
  const out: Record<string, string> = {};
  for (const filename of [".env", ".env.local"]) {
    const filePath = resolve(REPO_ROOT, filename);
    if (!existsSync(filePath)) continue;
    for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      out[key] = val;
    }
  }
  return { ...out, ...process.env };
}

function readArgValue(argv: readonly string[], flag: string): string | null {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < argv.length) {
    return argv[idx + 1]!.trim();
  }
  return null;
}

async function main() {
  const argv = process.argv.slice(2);
  const singleAgent = readArgValue(argv, "--agent");

  const [coreMod, dbMod, concordiumMod, bootMod, keeperMod, configMod] =
    await Promise.all([
      import("../packages/core/src/index"),
      import("../packages/database/src/index"),
      import("../packages/concordium/src/index"),
      import("../apps/runtime/src/agents/boot-assertions"),
      import("../apps/runtime/src/agents/keeper"),
      import("../apps/runtime/src/config"),
    ]);

  const { AGENT_REGISTRATION_PRIORITY, EXECUTION_AGENTS } = coreMod;
  const { createMurmurDatabase, validateNeonDatabaseConfig } = dbMod;
  const { verifyConcordiumGrpcTestnet } = concordiumMod;
  const { runBootIntegrityCheck } = bootMod;
  const { createKeeper } = keeperMod;
  const { parseRuntimeConfig } = configMod;

  const env = loadRepoEnv();
  const runtimeConfig = parseRuntimeConfig(env);
  const dbConfig = validateNeonDatabaseConfig(env);

  const targetIds = singleAgent
    ? [singleAgent]
    : [...AGENT_REGISTRATION_PRIORITY];
  for (const id of targetIds) {
    if (!EXECUTION_AGENTS.some((a) => a.id === id)) {
      throw new Error(`"${id}" is not one of the 7 execution agents.`);
    }
  }

  console.log("=== Murmur Cross-Chain Agent Trust Verification ===");
  const db = createMurmurDatabase(dbConfig);
  try {
    const [boot, grpc] = await Promise.all([
      runBootIntegrityCheck({
        prisma: db.prisma,
        repoRoot: REPO_ROOT,
        masterSeedBase64: runtimeConfig.agentMasterSeedBase64,
        derivationVersion: runtimeConfig.agentDerivationVersion,
        autonomousExecutionEnabled: false,
        allowPreBootstrapShell: false,
      }),
      verifyConcordiumGrpcTestnet(),
    ]);

    if (boot.mode !== "verified_ready") {
      throw new Error(
        `Boot integrity failed (${boot.mode}): ${boot.mismatches.join("; ")}`,
      );
    }

    const keeper = createKeeper({
      db,
      runtime: runtimeConfig,
      boot,
      env,
    });
    const mcp = await keeper.registry.assertTestnet();
    console.log(
      `Concordium TestNet OK: MCP block=${mcp.blockHeight} | gRPC finalized=${grpc.lastFinalizedBlockHeight.toString()} | Owner configured=${Boolean(keeper.config.owner)}`,
    );

    console.log("\n=== Execution Agent Verification Matrix ===");
    for (const agentId of targetIds) {
      const summary = await keeper.verifyAgent(agentId);
      console.log(
        `- ${agentId.padEnd(13)} | state=${summary.lifecycleState.padEnd(20)} | badge=${summary.badgeStatus.padEnd(12)} | token=${(summary.tokenId ?? "-").padEnd(6)} | card=${summary.dimensions.cardStatus.padEnd(17)} | cis8=${summary.dimensions.keyBindingStatus.padEnd(14)} | attest=${summary.dimensions.attestationStatus.padEnd(15)} | eligible=${String(summary.dimensions.executionEligible).padEnd(5)} | reason=${summary.dimensions.blockingReason ?? "OK"}`,
      );
    }
  } finally {
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error(
    "agents:verify failed:",
    err instanceof Error ? err.message : String(err),
  );
  process.exit(1);
});
