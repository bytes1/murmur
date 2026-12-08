import { describe, expect, it, vi } from "vitest";
import type { MurmurDatabase } from "@murmur/database";
import { parseModelRouting, routedLanguageModel } from "../apps/runtime/src/workflows/model-routing";
import { readVillageMarketBoard } from "../apps/runtime/src/api/village";
import { normalizeActivity } from "../apps/web/features/activity/activity";
import { matchesMarketActivity } from "../apps/web/features/village/activity/market-follow";
import { nextMomentCues, villageMoment } from "../apps/web/features/village/activity/moments";

const configuration = {
  AI_PROVIDER: "google", GOOGLE_GENERATIVE_AI_API_KEY: "test-google",
  AI_SAGE_PROVIDER: "groq", GROQ_API_KEY: "test-groq",
  AI_ATLAS_PROVIDER: "xai", XAI_API_KEY: "test-xai",
  AI_TRADING_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-router",
  AI_FALLBACK_PROVIDERS: "openrouter,google",
};
const prompt = [{ role: "user" as const, content: [{ type: "text" as const, text: "Return a boolean." }] }];
const output = { type: "json" as const, schema: {
  type: "object" as const, properties: { ok: { type: "boolean" as const } }, required: ["ok"], additionalProperties: false,
} };
const response = () => Response.json({ id: "chat-test", model: "provider/example-free",
  created: 1, choices: [{ index: 0, message: { role: "assistant", content: '{"ok":true}' },
    finish_reason: "stop" }], usage: { prompt_tokens: 11, completion_tokens: 8, total_tokens: 19 } });

describe("role-specific AI provider routing", () => {
  it("preserves role priorities, configured free fallbacks, and legacy model overrides", () => {
    const config = parseModelRouting({ ...configuration, AI_MODEL: "gemini-test", AI_OPENROUTER_MODEL: "model/example:free" });
    expect(config.aiRoutes.sage.map((entry) => entry.provider)).toEqual(["groq", "openrouter", "google"]);
    expect(config.aiRoutes.atlas[0].provider).toBe("xai");
    expect(config.aiRoutes.trading[0].model).toBe("model/example:free");
    expect(config.aiRoutes.oracle[0].model).toBe("gemini-test");
    expect(parseModelRouting({ AI_PROVIDER: "groq" }).aiRoutes.sage).toEqual([]);
    expect(() => parseModelRouting({ AI_FALLBACK_PROVIDERS: "arbitrary-proxy" })).toThrow("Invalid AI_FALLBACK_PROVIDERS");
  });

  it("uses the OpenRouter schema-compatible fallback on throttling and attributes the response", async () => {
    const request = vi.fn<typeof fetch>(async (input, init) => {
      const host = new URL(String(input)).host;
      if (host === "api.groq.com") {
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-groq");
        return Response.json({ error: { message: "Quota limited" } }, { status: 429 });
      }
      expect(host).toBe("openrouter.ai");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-router");
      expect(JSON.parse(String(init?.body))).toMatchObject({ provider: { require_parameters: true },
        response_format: { type: "json_schema" } });
      return response();
    });
    const model = routedLanguageModel(parseModelRouting(configuration).aiRoutes.sage, request)!;
    const result = await model.doGenerate({ prompt, responseFormat: output });
    expect(request).toHaveBeenCalledTimes(2);
    expect(result.providerMetadata?.murmur?.model).toBe("openrouter/provider/example-free");
  });

  it("uses the xAI API directly and surfaces credential errors without trying another provider", async () => {
    const request = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe("https://api.x.ai/v1/chat/completions");
      return Response.json({ error: { message: "Unauthorized" } }, { status: 401 });
    });
    const model = routedLanguageModel(parseModelRouting(configuration).aiRoutes.atlas, request)!;
    await expect(model.doGenerate({ prompt })).rejects.toMatchObject({ statusCode: 401 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("falls back to the next provider when a primary endpoint rejects structured JSON parameters (400/404)", async () => {
    const request = vi.fn<typeof fetch>(async (input) => {
      const host = new URL(String(input)).host;
      if (host === "openrouter.ai") {
        return Response.json(
          { error: { message: "No endpoints found that can handle the requested parameters." } },
          { status: 404 },
        );
      }
      expect(host).toBe("api.groq.com");
      return response();
    });
    const routes = parseModelRouting({
      AI_PROVIDER: "groq",
      AI_ATLAS_PROVIDER: "openrouter",
      AI_FALLBACK_PROVIDERS: "openrouter,groq",
      OPENROUTER_API_KEY: "test-router",
      GROQ_API_KEY: "test-groq",
    }).aiRoutes.atlas;
    const model = routedLanguageModel(routes, request)!;
    const result = await model.doGenerate({ prompt, responseFormat: output });
    expect(request).toHaveBeenCalledTimes(2);
    expect(result.providerMetadata?.murmur?.model).toBe("groq/provider/example-free");
  });
});

describe("village market journey", () => {
  const activity = (type: string, agentId: string, payload: Record<string, unknown> = {}) => normalizeActivity({
    eventId: `test:${type}`, sequence: "12", stage: "qa", type, agentId, createdAtUtc: "2026-12-08T06:00:00Z",
    payload: { workflowId: "test-job", ...payload },
  }, "qa")!;

  it("shows only recorded handoffs between known citizens and requires confirmed oracle votes", () => {
    const payload = { handoffFromAgentId: "echo", handoffToAgentId: "sage" };
    expect(villageMoment(activity("research.started", "sage", payload))?.handoff)
      .toEqual({ from: "echo", to: "sage", fromName: "Echo" });
    expect(villageMoment(activity("research.started", "atlas", payload))?.handoff).toBeUndefined();
    expect(villageMoment(activity("research.started", "sage"))?.handoff).toBeUndefined();
    expect(villageMoment(activity("oracle.vote_confirmed", "oracle-alpha"))).toBeNull();
  });

  it("keeps at most two cues and replaces a prior cue in the same district", () => {
    const echo = villageMoment(activity("event.discovered", "echo"))!;
    const sage = villageMoment(activity("research.started", "sage"))!;
    const atlas = villageMoment(activity("market.proposed", "atlas"))!;
    const mint = villageMoment(activity("market.funding_started", "mint"))!;
    expect(nextMomentCues([echo, atlas], sage)).toEqual([sage, atlas]);
    expect(nextMomentCues([sage, atlas], mint)).toEqual([mint, sage]);
  });

  it("connects pre-publication workflow events to market and oracle events without cross-stage activity", () => {
    const event = { eventId: "inngest:job:research.started", sequence: "1", type: "research.started",
      stage: "qa", agentId: "sage", createdAtUtc: "2026-12-08T06:00:00Z",
      payload: { workflowId: "test-job", sourceEventId: `source:${"a".repeat(64)}` } };
    const item = normalizeActivity(event, "qa")!;
    const follow = { workflowId: "test-job", marketId: "market-1", title: "Test market" };
    expect(matchesMarketActivity(item, follow)).toBe(true);
    expect(matchesMarketActivity({ ...item, workflowId: undefined, marketId: "market-1", type: "oracle.vote_confirmed" }, follow)).toBe(true);
    expect(matchesMarketActivity({ ...item, workflowId: "other" }, follow)).toBe(false);
    expect(normalizeActivity(event, "public")).toBeNull();
  });

  it("projects stage-scoped runs with configured category slots and omits internal research data", async () => {
    const findMany = vi.fn().mockResolvedValue([{ id: "job", agentId: "echo", status: "FAILED", lastError: "raw error",
      updatedAt: new Date("2026-12-08T05:00:00Z"), payloadJson: { slotIso: "2026-12-08T04:00:00Z" },
      resultJson: { selectedCategory: "crypto", sourceEventId: "source-id", reason: "PROVIDER_UNAVAILABLE",
        research: { model: "private payload" } } }]);
    const db = { prisma: { agentTask: { findMany }, sourceEvent: { findMany: vi.fn().mockResolvedValue([{ id: "source-id", title: "BTC/USD" }]) } } } as unknown as MurmurDatabase;
    const snapshot = await readVillageMarketBoard(db, "qa", { enabled: true, sportsEnabled: false, politicsEnabled: false, weatherEnabled: true },
      Date.parse("2026-12-08T07:00:00Z"));
    expect(findMany.mock.calls[0][0].where.payloadJson).toEqual({ path: ["stage"], equals: "qa" });
    expect(snapshot.schedules).toEqual([{ category: "crypto", nextSlotAtUtc: "2026-12-08T09:00:00.000Z" },
      { category: "weather", nextSlotAtUtc: "2026-12-08T12:00:00.000Z" }]);
    expect(snapshot.runs[0]).toMatchObject({ title: "BTC/USD", reason: "PROVIDER_UNAVAILABLE" });
    expect(snapshot.runs[0]).not.toHaveProperty("research");
  });
});
