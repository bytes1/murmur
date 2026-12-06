import { describe, expect, it } from "vitest";
import type { TradeQuote } from "@murmur/market-engine";
import { buildPredictSwapInstructions, encodeBase58, PREDICT_DEVNET_CONFIG } from "@murmur/solana/client";
import { Keypair } from "@murmur/solana/server";
import { decodeMarketTransaction } from "../apps/runtime/src/indexer/decode";
import { nextIndexPage } from "../apps/runtime/src/indexer";
import { weightedAverageLedger } from "../apps/runtime/src/trading/analytics";
import { parseTradingConfig } from "../apps/runtime/src/trading/config";
import { evaluateTradeRisk } from "../apps/runtime/src/trading/risk";
import { recommendationSchema, strategies } from "../apps/runtime/src/trading/strategy";
import { tradeExecutionAllowed } from "../apps/runtime/src/trading/workflow";
import type { RuntimeConfig } from "../apps/runtime/src/config";

const decisionFields = { estimatedYesProbabilityBps: 7500, confidenceBps: 8000, evidenceIds: ["a".repeat(64)],
  riskFactors: [], publicRationale: "Observed source evidence supports an above-threshold outcome." };
const buy = recommendationSchema.parse({ ...decisionFields, action: "BUY_YES", suggestedCollateralMicro: "1000000" });
const quote: TradeQuote = { reference: { engine: "AMM", marketAddress: "fixture", upstreamMarketId: "1" } as TradeQuote["reference"],
  action: "BUY", side: "YES", amountInMicro: 1_000_000n, expectedOutMicro: 2_420_000n, minOutMicro: 2_400_000n,
  feeMicro: 1000n, daoFeeMicro: 600n, creatorFeeMicro: 400n, priceBeforeBps: 4000, priceAfterBps: 4010, priceImpactBps: 10, quotedAtUnix: 1000 };
const base = { config: parseTradingConfig({}), decision: buy, quote, now: 1001, marketEnd: 1300,
  liquidity: 50_000_000n, walletCollateral: 20_000_000n, walletSol: 500_000n, requiredSol: 5_000n, ownedShares: 0n,
  heldMarketShares: 0n, openPositions: 0, occupiedMarket: false, pendingExposure: 0n, confirmedToday: 0n,
  reservedToday: 0n, reservedCollateral: 0n, dailyLimit: 20_000_000n, tradeLimit: 3_000_000n, latestTradeAt: null, unresolved: false };

describe("Part 09 structured decisions and risk", () => {
  it("accepts independent strategies, either outcome and a hold, and rejects invented instructions or missing evidence", () => {
    expect(strategies.bull.version).not.toBe(strategies.bear.version);
    expect(recommendationSchema.safeParse({ ...decisionFields, action: "HOLD" }).success).toBe(true);
    const no = recommendationSchema.parse({ ...decisionFields, estimatedYesProbabilityBps: 2500, action: "BUY_NO", suggestedCollateralMicro: "1000000" });
    expect(evaluateTradeRisk({ ...base, decision: no, quote: { ...quote, side: "NO" } }).edgeBps).toBe(3333);
    expect(recommendationSchema.safeParse({ ...buy, instruction: "transfer" }).success).toBe(false);
    expect(recommendationSchema.safeParse({ ...buy, evidenceIds: [] }).success).toBe(false);
  });
  it("uses slippage-bound edge and checks holdings for a sale", () => {
    expect(evaluateTradeRisk(base).edgeBps).toBe(3333);
    const decision = recommendationSchema.parse({ ...decisionFields, estimatedYesProbabilityBps: 1_000, action: "SELL_YES", suggestedSharesRaw: "1000000" });
    const args = { ...base, decision, quote: { ...quote, action: "SELL" as const, expectedOutMicro: 411_000n, minOutMicro: 410_000n } };
    expect(() => evaluateTradeRisk(args)).toThrow("INSUFFICIENT_OUTCOME_SHARES");
    expect(evaluateTradeRisk({ ...args, ownedShares: 1_000_000n }).edgeBps).toBe(3100);
  });
  it.each([
    [{ tradeLimit: 10n }, "TRADE_SIZE_LIMIT"], [{ heldMarketShares: 13_000_000n, pendingExposure: 10n }, "MARKET_EXPOSURE_LIMIT"],
    [{ confirmedToday: 18_000_000n, reservedToday: 1_100_000n }, "DAILY_SPEND_LIMIT"], [{ openPositions: 5 }, "POSITION_LIMIT"],
    [{ decision: { ...buy, estimatedYesProbabilityBps: 4600 } }, "EDGE_TOO_LOW"],
    [{ quote: { ...quote, minOutMicro: 1_000_000n } }, "QUOTE_INVALID_OR_STALE"], [{ now: 1030 }, "QUOTE_INVALID_OR_STALE"],
    [{ marketEnd: 1050 }, "MARKET_TOO_CLOSE"], [{ latestTradeAt: 995 }, "TRADE_COOLDOWN"],
    [{ walletCollateral: 10n }, "INSUFFICIENT_COLLATERAL"], [{ walletSol: 10n }, "INSUFFICIENT_AGENT_SOL"],
    [{ unresolved: true }, "UNRESOLVED_AGENT_TRANSACTION"], [{ liquidity: 1n }, "INSUFFICIENT_MARKET_LIQUIDITY"],
  ] as const)("rejects invalid risk inputs ($1)", (override, reason) => {
    expect(() => evaluateTradeRisk({ ...base, ...override })).toThrow(reason);
  });
  it("denies scheduled execution and requires boot integrity and allowlisted manual QA authorization", () => {
    const qa = { appStage: "qa", autonomousExecutionEnabled: false, qaAllowlist: ["allowed"] } as RuntimeConfig;
    expect(tradeExecutionAllowed(qa, "qa", true, "allowed", false)).toBe(false);
    expect(tradeExecutionAllowed(qa, "qa", true, "disallowed", true)).toBe(false);
    expect(tradeExecutionAllowed(qa, "qa", false, "allowed", true)).toBe(false);
    expect(tradeExecutionAllowed(qa, "public", true, "allowed", true)).toBe(false);
    expect(tradeExecutionAllowed(qa, "qa", true, "allowed", true)).toBe(true);
  });
});

describe("Part 09 finalized instruction indexing and analytics", () => {
  const signer = Keypair.generate().publicKey;
  const marketKey = Keypair.generate().publicKey;
  const creatorAuthority = Keypair.generate().publicKey;
  const swap = buildPredictSwapInstructions({ signer, market: marketKey, creatorAuthority, direction: "usdcToYes",
    amountInMicro: 1_000_000n, minOutputMicro: 1_900_000n }).at(-1)!;
  const keys = [swap.programId.toBase58(), ...swap.keys.map(({ pubkey }) => pubkey.toBase58())];
  const market = { id: "fixture", chainAddress: marketKey.toBase58(), marketRecordPda: null, authorityAddress: creatorAuthority.toBase58(),
    collateralMint: keys[3]!, yesMint: keys[4]!, noMint: keys[5]!, vaultAddress: keys[6]! };
  const signature = "2".repeat(87);
  const call = { programIdIndex: 0, accounts: swap.keys.map((_, idx) => idx + 1), data: encodeBase58(swap.data) };
  const cpi = (op: number, amount: bigint, accounts: number[], stackHeight: number) => {
    const data = Buffer.alloc(9); data[0] = op; data.writeBigUInt64LE(amount, 1);
    return { programIdIndex: keys.indexOf(PREDICT_DEVNET_CONFIG.tokenProgramId), accounts, data: encodeBase58(data), stackHeight };
  };
  const fills = (depth: number) => [cpi(3, 990_000n, [7, 6], depth), cpi(3, 7_000n, [7, 10], depth),
    cpi(3, 3_000n, [7, 11], depth), cpi(7, 2_000_000n, [4, 8], depth)];
  const legacy = { slot: 31, blockTime: 1_700_000_000, transaction: { signatures: [signature], message: { accountKeys: keys, instructions: [call] } },
    meta: { err: null, innerInstructions: [{ index: 0, instructions: fills(2) }] } };
  it("decodes actual CPI amounts and fees for a legacy transaction and excludes failed transactions", () => {
    expect(decodeMarketTransaction(legacy, signature, market).events[0]).toMatchObject({ kind: "SWAP", innerInstructionIndex: -1,
      wallet: signer.toBase58(), fill: { amountInMicro: "1000000", amountOutMicro: "2000000", feeMicro: "10000" } });
    expect(decodeMarketTransaction({ ...legacy, meta: { ...legacy.meta, err: { InstructionError: [0, "Custom"] } } }, signature, market).events).toEqual([]);
    expect(decodeMarketTransaction({ ...legacy, meta: { ...legacy.meta, innerInstructions: [] } }, signature, market).events[0]?.kind).toBe("UNSUPPORTED_SWAP");
  });
  it("resolves versioned addresses and preserves separate nested fill coordinates", () => {
    const wrapper = { programIdIndex: 13, accounts: [], data: "" };
    const versioned = { ...legacy, transaction: { ...legacy.transaction, message: { accountKeys: keys.slice(0, 8),
      instructions: [wrapper], addressTableLookups: [{}] } }, meta: { ...legacy.meta,
      loadedAddresses: { writable: keys.slice(8), readonly: [Keypair.generate().publicKey.toBase58()] },
      innerInstructions: [{ index: 0, instructions: [{ ...call, stackHeight: 2 }, ...fills(3), { ...call, stackHeight: 2 }, ...fills(3)] }] } };
    const events = decodeMarketTransaction(versioned, signature, market).events;
    expect(events.map(({ innerInstructionIndex, kind }) => [innerInstructionIndex, kind])).toEqual([[0, "SWAP"], [5, "SWAP"]]);
  });
  it("preserves the backfill head across restarts and reports a missing watermark", () => {
    const initial = { headSignature: null, scanHead: null, scanBefore: null };
    const page = Array.from({ length: 20 }, (_, i) => ({ signature: `${100 - i}`, slot: 100 - i, err: null }));
    const next = nextIndexPage(initial, page, false);
    expect(next).toMatchObject({ headSignature: null, scanHead: "100", scanBefore: "81", status: "BACKFILL" });
    const completed = nextIndexPage(next, [], true);
    expect(completed).toMatchObject({ headSignature: "100", scanBefore: null, status: "COMPLETE" });
    expect(nextIndexPage(completed, [], true)).toMatchObject({ headSignature: "100", status: "HISTORY_GAP" });
  });
  it("allocates cost through a partial sale and withholds basis when holdings do not reconcile", () => {
    const fills = [{ direction: "BUY_YES", amountInMicro: "1000000", amountOutMicro: "2000000", feeMicro: "10000" },
      { direction: "SELL_YES", amountInMicro: "500000", amountOutMicro: "300000", feeMicro: "3000" }];
    expect(weightedAverageLedger(fills, 1_500_000n, 6000)).toEqual({ remainingBasisMicro: "750000", realizedMicro: "50000",
      feeMicro: "13000", unrealizedMicro: "150000", markValueMicro: "900000" });
    expect(weightedAverageLedger(fills, 1_700_000n, 6000)).toBeNull();
  });
});
