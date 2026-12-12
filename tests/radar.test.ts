import { describe, expect, it, vi } from "vitest";
import { scan, scoreCoin } from "../apps/runtime/src/radar/coingecko";
import { interpret, analyze } from "../apps/runtime/src/radar/analysis";
import { runRadar } from "../apps/runtime/src/inngest/radar-cycle";
import { readRadar } from "../apps/runtime/src/api/radar";
import type { InngestRuntimeContext } from "../apps/runtime/src/inngest/context";

const now = Date.parse("2026-12-15T00:00:00Z");
const coin = { id: "solana", symbol: "sol", current_price: 110, market_cap: 1000,
  total_volume: 250, price_change_percentage_24h: 10, last_updated: new Date(now).toISOString(),
  sparkline_in_7d: { price: Array.from({ length: 168 }, (_, i) => i % 2 ? 110 : 90) } };
const signal = scoreCoin(coin, ["solana"], now)!;

describe("Radar Demo data", () => {
  it("uses just two fixed-host calls with a header, regardless of the number of assets", async () => {
    const request = vi.fn(async (url: string, opts: RequestInit) => {
      expect(url).toMatch(/^https:\/\/api\.coingecko\.com\/api\/v3\//);
      expect(url).not.toContain("test-token");
      expect(opts.headers).toEqual({ "x-cg-demo-api-key": "test-token" });
      return Response.json(url.includes("markets") ? [coin] : { coins: [{ item: { id: "solana" } }] });
    });
    const result = await scan("test-token", request as unknown as typeof fetch, now);
    expect(request).toHaveBeenCalledTimes(2);
    expect(result.signals).toEqual([signal]);
    expect(signal.score).toBe(100);
    expect(result.marketHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result)).not.toContain("test-token");
  });
  it("rejects missing, stale, mismatched and malformed assets", () => {
    for (const bad of [{ current_price: null }, { symbol: "btc" }, { id: "unknown" },
      { last_updated: new Date(now - 1800001).toISOString() }, { market_cap: 0 }, { sparkline_in_7d: { price: [] } }]) {
      expect(scoreCoin({ ...coin, ...bad }, [], now)).toBeNull();
    }
  });
  it("fails closed without a key or on quota exhaustion", async () => {
    const request = vi.fn(async () => new Response("", { status: 429 }));
    await expect(scan("", request)).rejects.toThrow("RADAR_KEY_MISSING");
    expect(request).not.toHaveBeenCalled();
    await expect(scan("test", request)).rejects.toThrow("RADAR_RATE_LIMIT");
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("rejects invented evidence and neutralizes unsupported directional conclusions", async () => {
    const pick = { stance: "support", evidence: "momentum", check: "reversal" };
    expect(interpret(signal, "Bull", pick).stance).toBe("Bullish");
    expect(interpret(signal, "Bear", pick).stance).toBe("Neutral");
    expect(() => interpret(signal, "Bull", { ...pick, evidence: "insider" })).toThrow();
    expect(await analyze([signal], null)).toEqual([]);
  });
});

describe("Radar workflow and read model", () => {
  const ready = { identityVerified: true, authorityFrozen: true, fundedTradingVerified: true,
    oraclePathsVerified: true, escrowVerified: true, redemptionVerified: true, operatorApproved: true };
  it("respects the switch, boot lock, stage authorization and scan claim", async () => {
    const createMany = vi.fn(async () => ({ count: 0 }));
    const ctx = { runtime: { appStage: "qa", autonomousExecutionEnabled: false }, boot: { ready: true },
      releaseGates: ready, qaScheduledPublishAllowed: false, db: { prisma: { activityEvent: { createMany } } },
      env: { COINGECKO_API_KEY: "test" } } as unknown as InngestRuntimeContext;
    expect(await runRadar(ctx)).toEqual({ status: "disabled" });
    ctx.env.RADAR_ENABLED = "true";
    await expect(runRadar(ctx)).rejects.toThrow();
    const authorized = { ...ctx, qaScheduledPublishAllowed: true };
    await expect(runRadar({ ...authorized, boot: { ...ctx.boot, ready: false } })).rejects.toThrow();
    expect(createMany).not.toHaveBeenCalled();
    expect(await runRadar(authorized, now)).toEqual({ status: "duplicate" });
    expect(createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
  });
  it("only joins supported rules to open published stage-specific funded markets", async () => {
    const row = (subject: string, liquidityMicro = "100") => ({ id: "m", liquidityMicro, priceSnapshots: [],
      tradingEndAtUtc: new Date(now + 86400000), proposal: { resolutionRulesJson: {
        type: "PRICE_THRESHOLD", category: "crypto", provider: "coinbase-exchange", subject } } });
    const findMany = vi.fn(async () => [row("SOL/USD"), row("BTC/USD", "0"), row("BONK/USD")]);
    const findFirst = vi.fn().mockResolvedValueOnce({ sequence: 1n, payloadJson: { signals: [signal] } }).mockResolvedValueOnce(null);
    const db = { prisma: { market: { findMany }, activityEvent: { findFirst } } } as unknown as InngestRuntimeContext["db"];
    expect((await readRadar(db, "qa", false)).status).toBe("disabled");
    expect(findFirst).not.toHaveBeenCalled();
    const result = await readRadar(db, "qa", true);
    expect(result.markets.map(m => m.symbol)).toEqual(["SOL"]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      stage: "qa", onchainStatus: "OPEN", isSmokeTest: false, publishedAt: { not: null }, tradingEndAtUtc: { gt: expect.any(Date) },
    }) }));
  });
});
