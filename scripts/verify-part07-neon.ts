import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createMurmurDatabaseFromEnv } from "@murmur/database";
import { createCoinbaseProvider } from "@murmur/data-providers";
import { loadLocalEnvFallback } from "../apps/runtime/src/config";
import { MurmurDurableScheduler } from "../apps/runtime/src/scheduler/boss";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { createMarketWorkflow, type FinancialWorkflow } from "../apps/runtime/src/workflows";
import { questionTemplates, WorkflowBlocked } from "../apps/runtime/src/workflows/proposals";
import type { ResearchModel } from "../apps/runtime/src/workflows/research";

async function main() {
  const env = { ...loadLocalEnvFallback(process.cwd()), ...process.env };
  const db = createMurmurDatabaseFromEnv(env);
  const config = parseWorkflowConfig(env);
  const [source] = await createCoinbaseProvider(["SOL/USD"]).discoverEvents();
  if (!source) throw new Error("Live Coinbase reference unavailable.");
  const rollback = new Error("Intentional verification rollback");
  let stagingSourceId: string | undefined;
  try {
    try {
      await db.prisma.$transaction(async (tx) => {
        const prior = await tx.sourceEvent.findUnique({ where: { providerId_externalEventId: {
          providerId: source.providerId, externalEventId: source.eventId,
        } } });
        assert.equal(prior, null, "Use a fresh QA source window for this rollback verification.");
        // Run every workflow operation inside this same rollback-only database transaction.
        const prisma = new Proxy(tx, { get(client, key) {
          if (key === "$transaction") return (callback: (p: typeof tx) => unknown) => callback(client);
          return Reflect.get(client, key);
        } }) as unknown as typeof db.prisma;
        let time = new Date();
        const unexpected = async (): Promise<never> => { throw new Error("Fixture attempted financial execution"); };
        const finance: FinancialWorkflow = {
          async authorize() { throw new WorkflowBlocked("AUTONOMOUS_EXECUTION_DISABLED"); },
          reserve: unexpected, create: unexpected, fund: unexpected, publish: unexpected, reconcile: unexpected, releaseUnspent: unexpected,
        };
        const fixture: ResearchModel = { id: "isolated-test-fixture", async research() {
          return { suitable: true, summary: "Fixture backed by the source read above.", confidenceBps: 5500, uncertainties: [] };
        }, async propose(candidate) {
          return { question: questionTemplates(candidate).GT, comparison: "GT", initialProbabilityBps: 5000, liquidityMicro: "5000000",
            preferredMechanism: "AMM", mechanismReason: "Fixture", confidenceBps: 5000 };
        } };
        const options = { db: { ...db, prisma }, config, stage: "qa" as const, finance, now: () => time };
        const first = createMarketWorkflow({ ...options, model: { ...fixture, async research() { throw new Error("fixture worker interruption"); } } });
        const [taskId] = await first.storeDiscovery([source]);
        assert.ok(taskId);
        assert.deepEqual(await first.storeDiscovery([source]), [taskId]);
        const firstTask = await tx.agentTask.findUniqueOrThrow({ where: { id: taskId } });
        stagingSourceId = (firstTask.payloadJson as { sourceEventId: string }).sourceEventId;
        await first.run(taskId);
        const interrupted = await tx.agentTask.findUniqueOrThrow({ where: { id: taskId } });
        assert.equal(interrupted.status, "RESEARCHING");
        assert.equal(interrupted.attempts, 1);
        time = new Date(time.getTime() + 16_000);
        const restarted = createMarketWorkflow({ ...options, model: fixture });
        await restarted.run(taskId);
        const completed = await tx.agentTask.findUniqueOrThrow({ where: { id: taskId } });
        assert.equal(completed.status, "BLOCKED");
        assert.equal(completed.lastError, "AUTONOMOUS_EXECUTION_DISABLED");
        assert.equal(await tx.marketProposal.count({ where: { sourceEventId: stagingSourceId } }), 1);
        const proposal = await tx.marketProposal.findFirstOrThrow({ where: { sourceEventId: stagingSourceId } });
        assert.equal(proposal.status, "APPROVED");
        assert.equal(await tx.market.count({ where: { proposalId: proposal.id } }), 0);
        assert.equal(await tx.treasuryAllocation.count({ where: { idempotencyKey: { contains: proposal.id } } }), 0);
        const events = await tx.activityEvent.findMany({ where: { eventId: { startsWith: `workflow:${taskId}:` } } });
        assert.ok(events.some(({ type }) => type === "workflow.retry_pending"));
        assert.ok(events.some(({ type }) => type === "market.approved"));
        assert.ok(events.some(({ type }) => type === "workflow.blocked"));
        throw rollback;
      }, { timeout: 45_000 });
      throw new Error("Expected verification rollback.");
    } catch (error) {
      if (error !== rollback) throw error;
    }
    assert.ok(stagingSourceId);
    assert.equal(await db.prisma.sourceEvent.count({ where: { id: stagingSourceId } }), 0);
    console.log("Neon workflow: PASS — real event, isolated model fixture, duplicate delivery, retry/restart, approval, disabled financial gate, rolled back.");

    if (process.argv.includes("--queue")) {
      const queue = `murmur.verify.part07.${randomUUID()}`;
      const first = new MurmurDurableScheduler(db.config).boss;
      const second = new MurmurDurableScheduler(db.config).boss;
      let firstStarted = false;
      let secondStarted = false;
      let created = false;
      try {
        await first.start();
        firstStarted = true;
        await first.createQueue(queue, { policy: "exclusive", retryLimit: 2, retryDelay: 1 });
        created = true;
        const job = await first.send(queue, { verify: true }, { singletonKey: "one" });
        assert.ok(job);
        assert.equal(await first.send(queue, { verify: true }, { singletonKey: "one" }), null);
        await first.stop({ graceful: true });
        firstStarted = false;
        await second.start();
        secondStarted = true;
        let delivered = 0;
        await second.work(queue, { pollingIntervalSeconds: 0.5 }, async ([delivery]) => {
          assert.equal(delivery?.id, job);
          delivered++;
          if (delivered === 1) throw new Error("Verification retry fixture");
        });
        for (let check = 0; check < 60 && (await second.getJobById(queue, job))?.state !== "completed"; check++) await delay(250);
        assert.equal((await second.getJobById(queue, job))?.state, "completed");
        assert.equal(delivered, 2);
        console.log("Neon pg-boss: PASS — exclusive deduplication, delivery after restart, and retry in an isolated queue.");
      } finally {
        if (created) {
          if (!firstStarted && !secondStarted) { await second.start(); secondStarted = true; }
          await (secondStarted ? second : first).deleteQueue(queue);
        }
        if (firstStarted) await first.stop({ graceful: true });
        if (secondStarted) await second.stop({ graceful: true });
      }
    }
  } finally { await db.disconnect(); }
}

main().catch((error: unknown) => {
  const safe = error instanceof assert.AssertionError ? error.message.split("\n")[0]
    : error instanceof Error && "code" in error && typeof error.code === "string" && /^P\d{4}$/.test(error.code)
      ? `${error.name} ${error.code}`
      : error instanceof Error ? error.name : "unknown";
  console.error("Part 07 Neon verification failed", safe);
  process.exitCode = 1;
});
