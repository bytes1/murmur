import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createMurmurDatabaseFromEnv } from "../packages/database/src/index";
import { createRuntimeApp, type RuntimeDependencyProbe } from "../apps/runtime/src/api/app";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { createFrameReader } from "../apps/web/features/activity/activity";

async function main() {
  const env = { ...loadLocalEnvFallback(resolve(import.meta.dirname, "..")), ...process.env };
  const config = parseRuntimeConfig(env);
  const db = createMurmurDatabaseFromEnv(env);
  const probes = {} as RuntimeDependencyProbe;
  const app = createRuntimeApp({ config, db, probes });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  async function json<T>(url: string): Promise<T> {
    const res = await app.request(url, { signal: controller.signal });
    assert.equal(res.status, 200, url);
    return res.json() as Promise<T>;
  }
  async function replay(after: bigint) {
    const res = await app.request(`/api/events?cursor=${after}`, { signal: controller.signal });
    assert.equal(res.status, 200);
    assert(res.headers.get("Content-Type")?.includes("text/event-stream"));
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let caughtUp = false;
    const ids: string[] = [];
    const parse = createFrameReader((event) => {
      if (event.caughtUp) caughtUp = true;
      if (event.id) {
        const payload = JSON.parse(event.data) as { stage: string };
        assert.equal(payload.stage, config.appStage);
        ids.push(event.id);
      }
    });
    try {
      while (!caughtUp) {
        const frame = await reader.read();
        if (frame.done) break;
        parse(decoder.decode(frame.value, { stream: true }));
      }
      assert(caughtUp, "The SSE stream did not send an initial catch-up boundary.");
      return ids;
    } finally { await reader.cancel(); }
  }
  try {
    const [snapshot, agents, cases, reports, treasury] = await Promise.all([
      json<{ watermark: string; stage: string; events: Array<{ sequence: string }> }>("/api/activity?limit=20"),
      json<{ agents: Array<{ kind: string; trust?: { badgeStatus?: string } }> }>("/api/agents"),
      json<{ cases: unknown[] }>("/api/tribunal/cases"),
      json<{ reports: unknown[] }>("/api/research/reports"),
      json<{ treasury: object | null }>("/api/treasury/overview"),
    ]);
    const top = BigInt(snapshot.watermark);
    assert.equal(snapshot.stage, config.appStage);
    const [sessionA, sessionB] = await Promise.all([replay(top > 0n ? top - 1n : top), replay(top)]);
    if (top > 0n) assert(sessionA.includes(top.toString()), "The first subscriber did not receive its expected persisted activity.");
    assert(!sessionB.includes(top.toString()), "The resumable subscriber replayed its acknowledged watermark.");
    console.log(JSON.stringify({ stage: snapshot.stage, autonomousExecution: config.autonomousExecutionEnabled,
      agents: agents.agents.length, verifiedAgents: agents.agents.filter((agent) => agent.trust?.badgeStatus === "verified").length,
      persistedActivity: snapshot.events.length, watermark: snapshot.watermark, replayedIds: sessionA, resumeIds: sessionB,
      governedCases: cases.cases.length, sourceReports: reports.reports.length, treasuryInitialized: Boolean(treasury.treasury) }));
  } finally { clearTimeout(timeout); controller.abort(); await db.disconnect(); }
}

main().catch((error: unknown) => {
  console.error("Part 12 read-only probe stopped.", error instanceof Error ? error.name : "UNKNOWN");
  process.exitCode = 1;
});
