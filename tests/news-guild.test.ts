import { describe, expect, it, vi } from "vitest";
import { readRecentPublicActivityEvents, type MurmurDatabase } from "@murmur/database";
import { buildResearchReportsPayload } from "../apps/runtime/src/api/research-reports";

vi.mock("@murmur/database", async (load) => ({
  ...await load<typeof import("@murmur/database")>(),
  readRecentPublicActivityEvents: vi.fn(),
}));

async function feed(status: string, options: { recent?: boolean; published?: boolean; scoped?: boolean } = {}) {
  const updatedAt = new Date(Date.now() - (options.recent ? 5 : 60) * 60_000);
  const task = { id: "cycle", status, updatedAt, jobName: "murmur.inngest.market-cycle" };
  vi.mocked(readRecentPublicActivityEvents).mockResolvedValue([{
    sequence: "1", type: "research.started", eventId: "event", stage: "qa", agentId: "sage",
    marketId: null, txSignature: null, createdAtUtc: updatedAt.toISOString(),
    payload: { workflowId: task.id, sourceEventId: "source" },
  }]);
  const market = { id: "market", stage: "qa", isSmokeTest: false, publishedAt: updatedAt, onchainStatus: "OPEN" };
  const db = { prisma: {
    sourceEvent: { findMany: async () => [{
      id: "source", observationAtUtc: updatedAt, title: "Test source", category: "crypto",
      proposals: options.published ? [{ market, title: "Test market", status: "PUBLISHED" }] : [],
    }] },
    agentTask: { findMany: async () => [task] },
    activityEvent: { findMany: async () => [] },
  } } as unknown as MurmurDatabase;
  return buildResearchReportsPayload({ db, stage: "qa", workflowId: options.scoped ? task.id : undefined });
}

describe("News Guild", () => {
  it.each(["DISCOVERED", "FAILED", "BLOCKED", "EXPIRED_SKIPPED"])("omits unpublished %s cycles from the feed and sidebar", async (status) => {
    expect(await feed(status)).toEqual({ reports: [], hiddenWorkflowIds: ["cycle"] });
  });

  it("retains current research, pending approvals, published markets and scoped evidence", async () => {
    expect((await feed("DISCOVERED", { recent: true })).reports).toHaveLength(1);
    expect((await feed("APPROVED")).reports).toHaveLength(1);
    expect((await feed("FAILED", { published: true })).reports).toHaveLength(1);
    expect((await feed("FAILED", { scoped: true })).reports).toHaveLength(1);
  });
});
