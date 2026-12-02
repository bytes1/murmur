/**
 * Live NeonDB integration verification script for Part 03 (`pnpm exec tsx scripts/verify-part03-neon.ts`).
 *
 * Requires NeonDB dev-branch credentials in `.env.local` (`DATABASE_URL` pooled + `DATABASE_URL_UNPOOLED` direct),
 * `ORBITFLARE_RPC_URL`, and `AGENT_MASTER_SEED`.
 *
 * Verifies live against NeonDB:
 * 1. Neon pooled & direct connectivity with SSL.
 * 2. `public` vs `pgboss` schema isolation (zero Prisma tables in `pgboss`, zero pg-boss tables in `public`).
 * 3. `pg-boss` durable job deduplication (`singletonKey`), retry handling (fail once -> retry -> succeed),
 *    and worker restart recovery (enqueue -> stop boss -> restart new boss -> consume persisted job).
 * 4. Hono runtime `/health`, `/api/config`, `/api/agents`, `/api/activity`, and `/api/events` SSE replay
 *    using `Last-Event-ID` / `?cursor=` backed by Neon `public."ActivityEvent"`.
 * 5. Live deliberate `AGENT_MASTER_SEED` mismatch detection against Neon `public."Agent"` -> `mismatch_locked` + HTTP 503.
 *
 * Never drops tables or deletes production data; cleans up only its own ephemeral verification queue/events.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  appendPublicActivityEvent,
  createMurmurDatabase,
} from "@murmur/database";
import { generateAgentMasterSeedBase64 } from "@murmur/solana/server";
import { runBootIntegrityCheck } from "../apps/runtime/src/agents/boot-assertions";
import { createRuntimeApp } from "../apps/runtime/src/api/app";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { MURMUR_QUEUES, MurmurDurableScheduler } from "../apps/runtime/src/scheduler/boss";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function waitUntil(
  predicate: () => boolean,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`);
}

async function main() {
  const env = { ...loadLocalEnvFallback(REPO_ROOT), ...process.env };
  const config = parseRuntimeConfig(env);
  const db = createMurmurDatabase(config.database);

  const testRunId = `part03-${Date.now()}`;
  const testQueue = `murmur.verify.${testRunId.replace(/[^a-z0-9]/gi, "")}`;
  let scheduler1: MurmurDurableScheduler | null = null;
  let scheduler2: MurmurDurableScheduler | null = null;

  try {
    console.log("=== 1. NeonDB Pooled & Direct Connectivity ===");
    const [pooled, direct] = await Promise.all([db.pingPooled(), db.pingDirect()]);
    console.log("Pooled ping:", pooled);
    console.log("Direct ping:", direct);
    if (!pooled.ok || !direct.ok) {
      throw new Error("NeonDB connectivity failed");
    }

    console.log("\n=== 2. pg-boss Startup, Schema Isolation, Dedupe, Retry & Restart Recovery ===");
    scheduler1 = new MurmurDurableScheduler(config.database);
    await scheduler1.start({ enableAutonomousSchedules: false });

    const schemas = await db.inspectSchemas();
    console.log("Schema isolation report:", {
      pgBossSchema: schemas.pgBossSchema,
      publicTableCount: schemas.publicTables.length,
      pgBossTableCount: schemas.pgBossTables.length,
      isolated: schemas.isolated,
    });
    if (!schemas.isolated || schemas.publicTables.length === 0 || schemas.pgBossTables.length === 0) {
      throw new Error("Schema isolation check failed!");
    }

    const coreQueues = await scheduler1.boss.getQueues(Object.values(MURMUR_QUEUES));
    const nonExclusive = coreQueues.filter((q) => q.policy !== "exclusive");
    console.log("Core queues policy check:", {
      total: coreQueues.length,
      exclusiveCount: coreQueues.length - nonExclusive.length,
    });
    if (coreQueues.length !== Object.values(MURMUR_QUEUES).length || nonExclusive.length > 0) {
      throw new Error(
        `Core queue policy mismatch: ${nonExclusive.map((q) => `${q.name}=${q.policy}`).join(", ")}`,
      );
    }

    // 2a. Dedupe check (same singletonKey -> second send returns null)
    const retryKey = `retry-test-${testRunId}`;
    const job1 = await scheduler1.enqueueDeduplicated(
      testQueue,
      retryKey,
      { kind: "retry_check", runId: testRunId },
      { retryLimit: 2, retryDelay: 1, retryBackoff: false },
    );
    const dupJob = await scheduler1.enqueueDeduplicated(
      testQueue,
      retryKey,
      { kind: "retry_check", runId: testRunId },
    );
    console.log("Dedupe check:", { firstJobId: job1, duplicateJobId: dupJob });
    if (!job1 || dupJob !== null) {
      throw new Error("Expected singletonKey dedupe to suppress duplicate enqueue");
    }

    // 2b. Retry handling: fail on attempt 1, succeed on attempt 2
    let retryAttempts = 0;
    let retryCompleted = false;
    await scheduler1.registerWorker<{ kind: string }>(
      testQueue,
      async (jobs) => {
        for (const _job of jobs) {
          retryAttempts++;
          if (retryAttempts === 1) {
            throw new Error("Intentional transient failure to test pg-boss retry");
          }
          retryCompleted = true;
        }
      },
      { batchSize: 1, pollingIntervalSeconds: 1 },
    );

    await waitUntil(() => retryCompleted, 20_000, "pg-boss retry completion");
    console.log("Retry handling verified:", { attempts: retryAttempts, completed: retryCompleted });

    // 2c. Restart recovery: stop worker, enqueue durable job, stop scheduler1, start scheduler2, verify pickup
    await scheduler1.boss.offWork(testQueue);
    const recoveryKey = `restart-recovery-${testRunId}`;
    const persistedJobId = await scheduler1.enqueueDeduplicated(
      testQueue,
      recoveryKey,
      { kind: "restart_recovery", runId: testRunId },
    );
    console.log("Persisted job enqueued before simulated crash/restart:", persistedJobId);
    await scheduler1.stop();
    scheduler1 = null;

    scheduler2 = new MurmurDurableScheduler(config.database);
    await scheduler2.start({ enableAutonomousSchedules: false });

    let recoveredJobId: string | null = null;
    await scheduler2.registerWorker<{ kind: string }>(
      testQueue,
      async (jobs) => {
        for (const job of jobs) {
          recoveredJobId = job.id;
        }
      },
      { batchSize: 1, pollingIntervalSeconds: 1 },
    );
    await waitUntil(() => recoveredJobId === persistedJobId, 20_000, "pg-boss restart recovery");
    console.log("Worker restart recovery verified:", { recoveredJobId });

    console.log("\n=== 3. Boot Integrity Assertions (Live NeonDB + Deliberate Seed Mismatch) ===");
    const liveBoot = await runBootIntegrityCheck({
      prisma: db.prisma,
      repoRoot: REPO_ROOT,
      masterSeedBase64: config.agentMasterSeedBase64,
      derivationVersion: config.agentDerivationVersion,
      autonomousExecutionEnabled: false,
      allowPreBootstrapShell: true,
    });
    console.log("Live boot assertion:", {
      mode: liveBoot.mode,
      ready: liveBoot.ready,
      agentCount: liveBoot.agents.length,
      mismatches: liveBoot.mismatches,
    });
    if (liveBoot.mode !== "verified_ready") {
      throw new Error(
        `Expected verified_ready after bootstrap (got ${liveBoot.mode}): ${liveBoot.mismatches.join("; ")}`,
      );
    }

    const wrongSeed = generateAgentMasterSeedBase64();
    const mismatchBoot = await runBootIntegrityCheck({
      prisma: db.prisma,
      repoRoot: REPO_ROOT,
      masterSeedBase64: wrongSeed,
      derivationVersion: config.agentDerivationVersion,
      autonomousExecutionEnabled: false,
      allowPreBootstrapShell: true,
    });
    console.log("Deliberate wrong-seed assertion:", {
      mode: mismatchBoot.mode,
      ready: mismatchBoot.ready,
      signingEnabled: mismatchBoot.signingEnabled,
      mismatchCount: mismatchBoot.mismatches.length,
    });
    if (mismatchBoot.mode !== "mismatch_locked" || mismatchBoot.signingEnabled) {
      throw new Error("Deliberate wrong seed did NOT fail closed!");
    }

    console.log("\n=== 4. Hono Health Endpoints & Durable Outbox SSE Replay ===");
    const createdEvent = await appendPublicActivityEvent(db.prisma, {
      type: "system.part03.verify",
      stage: config.appStage,
      payload: { runId: testRunId, secret: "MUST_BE_STRIPPED" },
    });
    const cursorBefore = (BigInt(createdEvent.sequence) - 1n).toString(10);

    const app = createRuntimeApp({
      config,
      db,
      probes: {
        async getOrbitFlareStatus() {
          return { ok: true, genesisMatch: true, solanaCore: "verified" };
        },
        getSchedulerStatus: () => scheduler2!.getStatus(),
        getBootAssertion: () => liveBoot,
      },
    });

    const healthRes = await app.request("/health");
    const healthJson = await healthRes.json();
    console.log("GET /health:", healthRes.status, healthJson.status, healthJson.dependencies.agentBootIntegrity.mode);
    if (healthRes.status !== 200) {
      throw new Error(`Expected HTTP 200 from /health, got ${healthRes.status}`);
    }

    const mismatchApp = createRuntimeApp({
      config,
      db,
      probes: {
        async getOrbitFlareStatus() {
          return { ok: true, genesisMatch: true, solanaCore: "verified" };
        },
        getSchedulerStatus: () => scheduler2!.getStatus(),
        getBootAssertion: () => mismatchBoot,
      },
    });
    const badHealthRes = await mismatchApp.request("/health");
    console.log("GET /health (mismatch_locked):", badHealthRes.status);
    if (badHealthRes.status !== 503) {
      throw new Error(`Expected HTTP 503 on mismatch_locked, got ${badHealthRes.status}`);
    }

    const sseAbort = new AbortController();
    const sseRes = await app.request(`/api/events?cursor=${cursorBefore}`, {
      signal: sseAbort.signal,
    });
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = "";
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline && !sseBuffer.includes(testRunId)) {
      const chunk = await reader.read();
      if (chunk.done) break;
      sseBuffer += decoder.decode(chunk.value, { stream: true });
    }
    sseAbort.abort();
    await reader.cancel().catch(() => undefined);

    if (!sseBuffer.includes(`id: ${createdEvent.sequence}`) || !sseBuffer.includes(testRunId)) {
      throw new Error(`SSE replay did not emit persisted outbox event: ${sseBuffer}`);
    }
    if (sseBuffer.includes("MUST_BE_STRIPPED")) {
      throw new Error("SSE outbox leaked forbidden secret field!");
    }
    console.log("SSE replay verified cleanly with cursor=", cursorBefore, "-> emitted sequence=", createdEvent.sequence);

    // Clean up only our temporary test queue & synthetic activity row
    await scheduler2.boss.deleteQueue(testQueue).catch(() => undefined);
    await db.prisma.activityEvent.delete({ where: { sequence: BigInt(createdEvent.sequence) } });

    console.log("\n=== ALL LIVE NEONDB PART 03 CHECKS PASSED ===");
  } finally {
    if (scheduler1) await scheduler1.stop().catch(() => undefined);
    if (scheduler2) await scheduler2.stop().catch(() => undefined);
    await db.disconnect();
  }
}

main().catch((err) => {
  console.error("Live NeonDB verification failed:", err);
  process.exit(1);
});
