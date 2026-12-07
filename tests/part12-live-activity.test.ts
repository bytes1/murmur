import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@murmur/database";
import { createPublicActivitySseStream, parseEventCursor } from "../apps/runtime/src/api/sse";
import { createFrameReader, mergeActivity, normalizeActivity } from "../apps/web/features/activity/activity";
import { routeActivity, shouldReplaceCommand } from "../apps/web/features/village/activity/router";

const time = "2026-12-07T02:30:00.000Z";
const row = (sequence: bigint, type = "trade.indexed", stage = "qa") => ({ sequence, eventId: `event:${sequence}`,
  type, stage, agentId: "bull", marketId: "governed-case", txSignature: "2".repeat(88), createdAt: new Date(time),
  payloadJson: { status: "CONFIRMED", category: "weather", apiKey: "private", nested: [{ password: "private" }], reason: "https://private.example/?credential=private" } });
const dto = (sequence: string, type = "trade.indexed") => ({ sequence, type, eventId: `event:${sequence}`, stage: "qa",
  agentId: "bull", marketId: "governed-case", txSignature: "2".repeat(88), createdAtUtc: time, payload: { category: "weather" } });

describe("Part 12 activity feed and citizen routing", () => {
  it("uses durable sequences beyond JavaScript integer precision and deduplicates replay", () => {
    const first = normalizeActivity(dto("9007199254740993"), "qa")!;
    const second = normalizeActivity(dto("9007199254740994"), "qa")!;
    const result = mergeActivity([second], [first, second]);
    expect(result.newEvents).toEqual([first]);
    expect(result.events).toEqual([second, first]);
    expect(normalizeActivity(dto("2"), "public")).toBeNull();
    expect(() => parseEventCursor(undefined, "9223372036854775808")).toThrow();
  });

  it("distinguishes a signed receipt from workflow states and maps the relevant hub", () => {
    const confirmed = normalizeActivity(dto("42"), "qa")!;
    const started = normalizeActivity(dto("43", "agent.trade_analyzing"), "qa")!;
    expect(confirmed.status).toBe("confirmed");
    expect(started.status).toBe("started");
    const now = Date.parse(time) + 1000;
    const command = routeActivity(confirmed, now)!;
    expect(command.targetHubId).toBe("observatory");
    expect(shouldReplaceCommand(command, routeActivity(started, now)!, now)).toBe(false);
    expect(shouldReplaceCommand(command, command, now)).toBe(false);
    expect(routeActivity(confirmed, now + 60_000)).toBeNull();
    const unknown = normalizeActivity(dto("44", "new_feature.published"), "qa")!;
    expect(unknown.status).not.toBe("confirmed");
    expect(routeActivity(unknown, now)).toBeNull();
    const oracleDecision = normalizeActivity({
      ...dto("45", "oracle.decision_created"),
      agentId: "oracle-alpha",
      payload: {
        outcome: "YES",
        publicSummary: "coinbase-exchange ETH-USD finalized close 1470.59 USD (GT 1449.79) => YES.",
      },
    }, "qa")!;
    expect(oracleDecision.outcome).toBe("YES");
    expect(oracleDecision.detail).toBe("coinbase-exchange ETH-USD finalized close 1470.59 USD (GT 1449.79) => YES.");
    const redactedSummary = normalizeActivity({
      ...dto("46", "oracle.decision_created"),
      payload: { publicSummary: "https://internal.local/secret=123" },
    }, "qa")!;
    expect(redactedSummary.detail).toBeUndefined();
  });

  it("parses split named frames and catch-up delimiters", () => {
    const events: unknown[] = [];
    const feed = createFrameReader((event) => events.push(event));
    feed("id: 7\r\nevent: oracle.vote_con");
    feed('firmed\r\ndata: {"n":7}\r\n\r');
    feed("\n: caught_up\n\n: heartbeat now\n\n");
    expect(events).toEqual([{ id: "7", data: '{"n":7}', heartbeat: false, caughtUp: false },
      { id: "", data: "", heartbeat: true, caughtUp: true }, { id: "", data: "", heartbeat: true, caughtUp: false }]);
  });

  it("replays a shared stage-scoped outbox into two streams, redacts public data and closes on abort", async () => {
    const records = [row(1n), row(2n, "market.funded_published", "public"), row(3n)];
    const prisma = { activityEvent: { async findMany({ where, orderBy, take }: {
      where?: { stage?: string; sequence?: { gt: bigint } }; orderBy: { sequence: string }; take: number;
    }) { return records.filter(({ sequence, stage }) => (!where?.stage || where.stage === stage) &&
      (where?.sequence === undefined || sequence > where.sequence.gt)).sort((a, b) => Number(a.sequence - b.sequence) * (orderBy.sequence === "asc" ? 1 : -1)).slice(0, take); } } } as unknown as PrismaClient;
    const abort = new AbortController();
    const options = { prisma, signal: abort.signal, stage: "qa" as const, pollIntervalMs: 10, heartbeatIntervalMs: 30 };
    const a = createPublicActivitySseStream({ ...options, initialCursor: 1n }).getReader();
    const b = createPublicActivitySseStream({ ...options, initialCursor: 3n }).getReader();
    const decoder = new TextDecoder();
    await a.read(); await b.read();
    const replay = decoder.decode((await a.read()).value);
    expect(replay).toContain("id: 3");
    expect(replay).not.toMatch(/id: 2|apiKey|nested|private/);
    expect(decoder.decode((await a.read()).value)).toContain("caught_up");
    expect(decoder.decode((await b.read()).value)).toContain("caught_up");
    records.push(row(4n));
    expect(decoder.decode((await a.read()).value)).toContain("id: 4");
    expect(decoder.decode((await b.read()).value)).toContain("id: 4");
    abort.abort();
    expect((await a.read()).done).toBe(true);
    expect((await b.read()).done).toBe(true);
  });
});
