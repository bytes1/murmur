/**
 * Solana Devnet AgentAttestation Refresh & Revocation Propagation Script (`pnpm agents:attest`).
 *
 * Flags:
 *   --agent <id>   Refresh/propagate attestation for a single execution agent
 *   --dry-run      Inspect ProtocolConfig + AgentAttestation PDAs without submitting transactions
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
  const dryRun = argv.includes("--dry-run");
  const singleAgent = readArgValue(argv, "--agent");

  const [coreMod, dbMod, solanaClientMod, bootMod, keeperMod, configMod] =
    await Promise.all([
      import("../packages/core/src/index"),
      import("../packages/database/src/index"),
      import("../packages/solana/src/client/index"),
      import("../apps/runtime/src/agents/boot-assertions"),
      import("../apps/runtime/src/agents/keeper"),
      import("../apps/runtime/src/config"),
    ]);

  const { AGENT_REGISTRATION_PRIORITY, EXECUTION_AGENTS } = coreMod;
  const { createMurmurDatabase, validateNeonDatabaseConfig } = dbMod;
  const {
    HttpSolanaRpcClient,
    MURMUR_PROGRAM_ID,
    deriveProtocolConfigPda,
  } = solanaClientMod;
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

  console.log("=== Murmur Solana Devnet Agent Attestation Sync ===");
  const rpc = new HttpSolanaRpcClient({
    endpoint: runtimeConfig.orbitflareRpcUrl,
  });
  const [protocolConfigPda] = deriveProtocolConfigPda();
  const [programInfo, configInfo] = await Promise.all([
    rpc.getAccountInfoBase64(MURMUR_PROGRAM_ID),
    rpc.getAccountInfoBase64(protocolConfigPda.toBase58()),
  ]);

  console.log(
    `Murmur Program (${MURMUR_PROGRAM_ID}): executable=${Boolean(programInfo.value?.executable)} | ProtocolConfig (${protocolConfigPda.toBase58()}): initialized=${Boolean(configInfo.value)}`,
  );

  const db = createMurmurDatabase(dbConfig);
  try {
    const boot = await runBootIntegrityCheck({
      prisma: db.prisma,
      repoRoot: REPO_ROOT,
      masterSeedBase64: runtimeConfig.agentMasterSeedBase64,
      derivationVersion: runtimeConfig.agentDerivationVersion,
      autonomousExecutionEnabled: false,
      allowPreBootstrapShell: false,
    });
    if (boot.mode !== "verified_ready") {
      throw new Error(
        `Boot integrity failed (${boot.mode}): ${boot.mismatches.join("; ")}`,
      );
    }

    const effectiveEnv = dryRun
      ? { ...env, ENABLE_AGENT_ATTESTATION_WRITES: "false" }
      : { ...env, ENABLE_AGENT_ATTESTATION_WRITES: "true" };

    if (!dryRun && !env.ATTESTER_PRIVATE_KEY?.trim()) {
      console.error(
        "BLOCKED: ATTESTER_PRIVATE_KEY is not configured in .env.local. Re-run with --dry-run to inspect read-only PDA state, or configure ATTESTER_PRIVATE_KEY and deploy ProtocolConfig on devnet.",
      );
      process.exitCode = 2;
      return;
    }

    const keeper = createKeeper({
      db,
      runtime: runtimeConfig,
      boot,
      env: effectiveEnv,
      rpc,
    });

    for (const agentId of targetIds) {
      await keeper.refresh(agentId, !dryRun);
      const summary = await keeper.getVerificationStatus(agentId);
      console.log(
        `- ${agentId.padEnd(13)} | state=${summary.lifecycleState.padEnd(20)} | pda=${summary.attestationPda} | rev=${String(summary.attestationRevision ?? "-").padEnd(4)} | attest=${summary.dimensions.attestationStatus.padEnd(15)} | tx=${summary.attestationTxSignature ?? "none"}`,
      );
    }
  } finally {
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error(
    "agents:attest failed:",
    err instanceof Error ? err.message : String(err),
  );
  process.exit(1);
});
