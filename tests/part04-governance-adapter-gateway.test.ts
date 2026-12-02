import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applySlippageBps,
  calculateSwapFeeMicro,
  formatMicroToHuman,
  parseHumanAmountToMicro,
} from "@murmur/core";
import {
  MarketEngineRegistry,
  PredictAmmMarketEngine,
  UnsupportedMechanismError,
  createDefaultMarketEngineRegistry,
  type MarketEngine,
} from "@murmur/market-engine";
import {
  HttpSolanaRpcClient,
  MURMUR_ACCOUNT_SIZES,
  MURMUR_AUTHORITY_MODE,
  MURMUR_DISCRIMINATORS,
  MURMUR_MARKET_STATUS,
  MURMUR_PROGRAM_ID,
  MURMUR_PROGRAM_IDL,
  PUBLIC_RPC_METHOD_ALLOWLIST,
  PublicKey,
  SolanaHttpRpcError,
  confirmTransactionHttpOnly,
  decodeAgentAttestationAccount,
  decodeChallengeRecordAccount,
  decodeMarketRecordAccount,
  decodeOracleVoteAccount,
  decodeProtocolConfigAccount,
  deriveMarketAuthorityPda,
  deriveMarketRecordPda,
  hexToFixedBytes32,
} from "@murmur/solana/client";
import {
  Keypair,
  SolanaTransactionManager,
  type PersistedTransactionIntent,
  type PersistedTransactionStatus,
  type TransactionIntentStore,
} from "@murmur/solana/server";
import { createRpcGatewayApp } from "../apps/runtime/src/api/rpc-gateway";

const REPO_ROOT = resolve(__dirname, "..");

function hexToUint8(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

class InMemoryIntentStore implements TransactionIntentStore {
  private readonly rows = new Map<string, PersistedTransactionIntent>();

  async findByIdempotencyKey(key: string) {
    return this.rows.get(key) ?? null;
  }

  async upsertPrepared(input: {
    idempotencyKey: string;
    actorAgentId?: string | null;
    actorWallet: string;
    actionType: string;
    marketId?: string | null;
    metadataJson?: Record<string, unknown>;
  }) {
    const existing = this.rows.get(input.idempotencyKey);
    const next: PersistedTransactionIntent = {
      idempotencyKey: input.idempotencyKey,
      actorAgentId: input.actorAgentId ?? null,
      actorWallet: input.actorWallet,
      actionType: input.actionType,
      marketId: input.marketId ?? null,
      signature: existing?.signature ?? null,
      lastValidBlockHeight: existing?.lastValidBlockHeight ?? null,
      status: "PREPARED",
      errorMessage: null,
      metadataJson: input.metadataJson ?? {},
    };
    this.rows.set(input.idempotencyKey, next);
    return next;
  }

  async markSubmitted(input: {
    idempotencyKey: string;
    signature: string;
    lastValidBlockHeight: bigint;
    metadataJson?: Record<string, unknown>;
  }) {
    const existing = this.rows.get(input.idempotencyKey)!;
    this.rows.set(input.idempotencyKey, {
      ...existing,
      signature: input.signature,
      lastValidBlockHeight: input.lastValidBlockHeight,
      status: "SUBMITTED",
      metadataJson: input.metadataJson ?? existing.metadataJson,
    });
  }

  async markResult(input: {
    idempotencyKey: string;
    status: PersistedTransactionStatus;
    errorMessage?: string | null;
    metadataJson?: Record<string, unknown>;
  }) {
    const existing = this.rows.get(input.idempotencyKey)!;
    this.rows.set(input.idempotencyKey, {
      ...existing,
      status: input.status,
      errorMessage: input.errorMessage ?? null,
      metadataJson: input.metadataJson ?? existing.metadataJson,
    });
  }
}

describe("Part 04 — Frozen Anchor layouts & serialized upgrade compatibility fixtures", () => {
  const fixturePath = resolve(
    REPO_ROOT,
    "contracts/solana/tests/fixtures/part04-account-fixtures.json",
  );
  const fixtures = JSON.parse(readFileSync(fixturePath, "utf8")) as {
    programId: string;
    reservedBytesLen: number;
    accounts: Record<
      string,
      {
        initSpace: number;
        space: number;
        discriminator: number[];
        hasReserved64: boolean;
        serializedHex: string;
      }
    >;
  };

  it("locks Program ID, IDL discriminators, sizes, and 64-byte reserved tails", () => {
    expect(fixtures.programId).toBe(MURMUR_PROGRAM_ID);
    expect(MURMUR_PROGRAM_IDL.address).toBe(MURMUR_PROGRAM_ID);
    expect(fixtures.reservedBytesLen).toBe(64);
    expect(MURMUR_ACCOUNT_SIZES.reservedBytesLen).toBe(64);

    // Verify generated IDL instruction & account discriminators match TS client constants
    const ixDisc = (name: string) =>
      MURMUR_PROGRAM_IDL.instructions.find((i) => i.name === name)?.discriminator;
    expect(ixDisc("initialize_config")).toEqual(
      Array.from(MURMUR_DISCRIMINATORS.ixInitializeConfig),
    );
    expect(ixDisc("update_config")).toEqual(
      Array.from(MURMUR_DISCRIMINATORS.ixUpdateConfig),
    );
    expect(ixDisc("upsert_agent_attestation")).toEqual(
      Array.from(MURMUR_DISCRIMINATORS.ixUpsertAgentAttestation),
    );
    expect(ixDisc("create_market")).toEqual(
      Array.from(MURMUR_DISCRIMINATORS.ixCreateMarket),
    );

    const accDisc = (name: string) =>
      MURMUR_PROGRAM_IDL.accounts.find((a) => a.name === name)?.discriminator;
    expect(accDisc("ProtocolConfig")).toEqual(
      fixtures.accounts.ProtocolConfig!.discriminator,
    );
    expect(accDisc("AgentAttestation")).toEqual(
      fixtures.accounts.AgentAttestation!.discriminator,
    );
    expect(accDisc("MarketRecord")).toEqual(
      fixtures.accounts.MarketRecord!.discriminator,
    );
  });

  it("round-trip decodes all five Rust-serialized Part 04 compatibility fixtures", () => {
    const cfgBytes = hexToUint8(fixtures.accounts.ProtocolConfig!.serializedHex);
    expect(cfgBytes.length).toBe(MURMUR_ACCOUNT_SIZES.protocolConfig);
    const cfg = decodeProtocolConfigAccount(cfgBytes);
    expect(cfg.version).toBe(1);
    expect(cfg.authorityMode).toBe(MURMUR_AUTHORITY_MODE.PDA);
    expect(cfg.defaultChallengeBondMicro).toBe(10_000_000n);
    expect(cfg.reserved.every((b) => b === 0)).toBe(true);

    const attBytes = hexToUint8(fixtures.accounts.AgentAttestation!.serializedHex);
    expect(attBytes.length).toBe(MURMUR_ACCOUNT_SIZES.agentAttestation);
    const att = decodeAgentAttestationAccount(attBytes);
    expect(att.version).toBe(1);
    expect(att.revision).toBe(7n);
    expect(att.active).toBe(true);
    expect(att.reserved.every((b) => b === 0)).toBe(true);

    const mktBytes = hexToUint8(fixtures.accounts.MarketRecord!.serializedHex);
    expect(mktBytes.length).toBe(MURMUR_ACCOUNT_SIZES.marketRecord);
    const mkt = decodeMarketRecordAccount(mktBytes);
    expect(mkt.version).toBe(1);
    expect(mkt.upstreamMarketId).toBe(42_000n);
    expect(mkt.statusByte).toBe(MURMUR_MARKET_STATUS.OPEN);
    expect(mkt.status).toBe("OPEN");
    expect(mkt.quorum).toBe(2);
    expect(mkt.isQaMarket).toBe(true);
    expect(mkt.reserved.every((b) => b === 0)).toBe(true);

    const voteBytes = hexToUint8(fixtures.accounts.OracleVote!.serializedHex);
    expect(voteBytes.length).toBe(MURMUR_ACCOUNT_SIZES.oracleVote);
    const vote = decodeOracleVoteAccount(voteBytes);
    expect(vote.version).toBe(1);
    expect(vote.outcome).toBe(1);

    const chBytes = hexToUint8(fixtures.accounts.ChallengeRecord!.serializedHex);
    expect(chBytes.length).toBe(MURMUR_ACCOUNT_SIZES.challengeRecord);
    const ch = decodeChallengeRecordAccount(chBytes);
    expect(ch.version).toBe(1);
    expect(ch.amount).toBe(10_000_000n);
    expect(ch.bondClaimed).toBe(false);
  });
});

describe("Part 04 — Exact integer token conversions, fees, and slippage", () => {
  it("converts human amounts to micro-units strictly with BigInt (zero floats)", () => {
    expect(parseHumanAmountToMicro("50")).toBe(50_000_000n);
    expect(parseHumanAmountToMicro("0.000001")).toBe(1n);
    expect(parseHumanAmountToMicro("123456789.987654")).toBe(123_456_789_987_654n);
    expect(formatMicroToHuman(50_000_000n, 6, { trimTrailingZeros: true })).toBe("50");
    expect(formatMicroToHuman(1_250_000n, 6, { trimTrailingZeros: true })).toBe("1.25");
    expect(formatMicroToHuman(1n, 6)).toBe("0.000001");

    expect(() => parseHumanAmountToMicro("-1")).toThrow();
    expect(() => parseHumanAmountToMicro("1e6")).toThrow();
    expect(() => parseHumanAmountToMicro("0.0000001")).toThrow();
    expect(() => parseHumanAmountToMicro("NaN")).toThrow();
  });

  it("computes 200 bps PREDICT fees (50% DAO / 50% creator) and slippage floor exactly", () => {
    const fee = calculateSwapFeeMicro(5_000_000n, 200);
    expect(fee.totalFeeMicro).toBe(100_000n);
    expect(fee.daoFeeMicro).toBe(50_000n);
    expect(fee.creatorFeeMicro).toBe(50_000n);
    expect(fee.netMicro).toBe(4_900_000n);

    expect(applySlippageBps(10_000_000n, 100)).toBe(9_900_000n);
    expect(applySlippageBps(10_000_000n, 50)).toBe(9_950_000n);
    expect(() => applySlippageBps(10_000_000n, -1)).toThrow();
    expect(() => applySlippageBps(10_000_000n, 6000)).toThrow();
  });
});

describe("Part 04 — MarketEngine abstraction & mechanism enforcement", () => {
  const dummyRpc = new HttpSolanaRpcClient({
    endpoint: "http://127.0.0.1:8899",
    fetchImpl: async () => new Response("{}", { status: 200 }),
  });

  it("registers AMM cleanly and explicitly rejects ORDERBOOK and HYBRID", async () => {
    const registry = createDefaultMarketEngineRegistry({ rpc: dummyRpc });
    expect(registry.has("AMM")).toBe(true);
    expect(registry.has("ORDERBOOK")).toBe(false);
    expect(registry.has("HYBRID")).toBe(false);

    expect(() => registry.resolveOrReject("ORDERBOOK")).toThrow(
      UnsupportedMechanismError,
    );
    expect(() => registry.resolveOrReject("HYBRID")).toThrow(
      UnsupportedMechanismError,
    );

    const fallback = registry.resolveSelection("ORDERBOOK", {
      allowExplicitAmmFallback: true,
    });
    expect(fallback.preferredMechanism).toBe("ORDERBOOK");
    expect(fallback.selectedMechanism).toBe("AMM");
    expect(fallback.fellBackToAmm).toBe(true);

    // Attempt to register a fake ORDERBOOK engine is explicitly rejected
    const fakeOrderbook = {
      id: "fake-ob",
      mechanism: "ORDERBOOK" as const,
      capabilities: () => ({
        mechanism: "ORDERBOOK" as const,
        enabled: true,
        supportsBinaryOutcomes: true,
        supportsLimitOrders: true,
        supportsLiquidityProvision: false,
        supportsLiquidityWithdrawal: false,
        collateralSymbol: "mUSDC" as const,
        collateralDecimals: 6 as const,
        swapFeeBps: 0,
        notes: "test",
      }),
    } as unknown as MarketEngine;

    const freshRegistry = new MarketEngineRegistry();
    expect(() => freshRegistry.register(fakeOrderbook)).toThrow(
      UnsupportedMechanismError,
    );

    // PDA authority mode blocks direct creator-key resolution
    const amm = registry.resolveOrReject("AMM") as PredictAmmMarketEngine;
    await expect(
      amm.buildResolveMarket({
        reference: {
          engineId: amm.id,
          mechanism: "AMM",
          marketId: "1",
          upstreamAddress: Keypair.generate().publicKey.toBase58(),
        },
        authorityWallet: Keypair.generate().publicKey.toBase58(),
        winningSide: "YES",
        authorityMode: "PDA",
      }),
    ).rejects.toThrow(/finalize_resolution/);
  });

  it("derives deterministic market PDAs in dryRun without touching network", async () => {
    const registry = createDefaultMarketEngineRegistry({ rpc: dummyRpc });
    const engine = registry.resolveOrReject("AMM");
    const rulesHash = "a".repeat(64);
    const actor = Keypair.generate().publicKey.toBase58();

    const ref = await engine.createMarket(
      {
        proposalId: "prop-1",
        category: "crypto",
        upstreamShortName: "BTC > 100k?",
        tradingEndAtUnix: 1_900_000_000,
        initialProbabilityBps: 5000,
        rulesHash,
      },
      {
        idempotencyKey: "dry-run-1",
        actorWallet: actor,
        stage: "qa",
        dryRun: true,
      },
    );

    const [expectedRecord] = deriveMarketRecordPda(hexToFixedBytes32(rulesHash));
    const [expectedAuth] = deriveMarketAuthorityPda(hexToFixedBytes32(rulesHash));
    expect(ref.marketRecordPda).toBe(expectedRecord.toBase58());
    expect(ref.authorityAddress).toBe(expectedAuth.toBase58());
  });
});

describe("Part 04 — HTTP-only confirmation, reconciliation & RPC gateway", () => {
  it("confirms via HTTP polling with searchTransactionHistory=false and handles OrbitFlare -32011 on expiry", async () => {
    const calls: Array<{ method: string; params: unknown[] }> = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        id: number;
        method: string;
        params: unknown[];
      };
      calls.push({ method: body.method, params: body.params });

      if (body.method === "getSignatureStatuses") {
        // Assert searchTransactionHistory is ALWAYS false
        const opts = body.params[1] as { searchTransactionHistory?: boolean };
        expect(opts.searchTransactionHistory).toBe(false);
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: { value: [null] },
        });
      }
      if (body.method === "getBlockHeight") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: 1005, // exceeds lastValidBlockHeight 1000
        });
      }
      if (body.method === "getTransaction") {
        // Simulate OrbitFlare devnet -32011 history unavailable error
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          error: {
            code: -32011,
            message: "Transaction history is not available from this node",
          },
        });
      }
      throw new Error(`Unexpected method ${body.method}`);
    };

    const rpc = new HttpSolanaRpcClient({
      endpoint: "http://mock-rpc.local",
      fetchImpl: mockFetch,
    });
    const res = await confirmTransactionHttpOnly({
      rpc,
      signature: "5FakeSig111111111111111111111111111111111111111111",
      lastValidBlockHeight: 1000,
      policy: { pollIntervalMs: 10, maxTimeoutMs: 500 },
    });

    expect(res.status).toBe("expired_unknown");
    expect(calls.some((c) => c.method === "getTransaction")).toBe(true);
  });

  it("reconciles prior unknown intent against on-chain state to prevent duplicate execution", async () => {
    const store = new InMemoryIntentStore();
    await store.upsertPrepared({
      idempotencyKey: "market:create:prop-dedupe",
      actorWallet: "Actor111",
      actionType: "MARKET_CREATE_PDA",
    });
    await store.markSubmitted({
      idempotencyKey: "market:create:prop-dedupe",
      signature: "PriorSig111",
      lastValidBlockHeight: 100n,
    });
    await store.markResult({
      idempotencyKey: "market:create:prop-dedupe",
      status: "EXPIRED_UNKNOWN",
    });

    let sendCount = 0;
    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === "sendTransaction") sendCount++;
      if (body.method === "getSignatureStatuses") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: { value: [null] },
        });
      }
      if (body.method === "getTransaction") {
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result: null,
        });
      }
      if (body.method === "getBlockHeight") {
        return Response.json({ jsonrpc: "2.0", id: body.id, result: 200 });
      }
      throw new Error(`Unexpected method ${body.method}`);
    };

    const rpc = new HttpSolanaRpcClient({
      endpoint: "http://mock-rpc.local",
      fetchImpl: mockFetch,
    });
    const manager = new SolanaTransactionManager({ rpc, store });
    const res = await manager.executeIdempotent({
      idempotencyKey: "market:create:prop-dedupe",
      actorWallet: "Actor111",
      actionType: "MARKET_CREATE_PDA",
      instructions: [],
      feePayer: Keypair.generate(),
      checkOnChainAlreadyApplied: async () => true,
    });

    expect(res.status).toBe("already_confirmed");
    expect(sendCount).toBe(0);
    expect((await store.findByIdempotencyKey("market:create:prop-dedupe"))?.status).toBe(
      "CONFIRMED",
    );
  });

  it("enforces RPC gateway allowlist, batch caps, sanitization, and rate limits", async () => {
    let upstreamCalls = 0;
    let lastUpstreamParams: unknown[] = [];

    const app = createRpcGatewayApp({
      upstreamRpcUrl: "https://mock-rpc.example.test?token=MOCK_TOKEN_DO_NOT_LEAK",
      rateLimitPerMinute: 5,
      maxBatchSize: 3,
      fetchImpl: async (_url, init) => {
        upstreamCalls++;
        const body = JSON.parse(String(init?.body)) as {
          method: string;
          params: unknown[];
        };
        lastUpstreamParams = body.params;
        if (body.method === "getGenesisHash") {
          return Response.json({
            jsonrpc: "2.0",
            id: 1,
            result: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
          });
        }
        if (body.method === "getSignatureStatuses") {
          return Response.json({
            jsonrpc: "2.0",
            id: 1,
            result: { value: [null] },
          });
        }
        return Response.json({ jsonrpc: "2.0", id: 1, result: 123 });
      },
    });

    // 1. Disallowed method explicitly rejected with 403 & -32601 (never swallowed)
    const denied = await app.request("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "deny-1",
        method: "requestAirdrop",
        params: [new PublicKey("11111111111111111111111111111111").toBase58(), 1000],
      }),
    });
    expect(denied.status).toBe(403);
    const deniedJson = (await denied.json()) as {
      id: string;
      error: { code: number; message: string };
    };
    expect(deniedJson.id).toBe("deny-1");
    expect(deniedJson.error.code).toBe(-32601);
    expect(JSON.stringify(deniedJson)).not.toContain("MOCK_TOKEN_DO_NOT_LEAK");

    // 2. Allowed safe read cached on second call
    expect(PUBLIC_RPC_METHOD_ALLOWLIST).toContain("getGenesisHash");
    const r1 = await app.request("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 42, method: "getGenesisHash", params: [] }),
    });
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { id: number; result: string };
    expect(j1.id).toBe(42);
    expect(j1.result).toBe("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");

    const r2 = await app.request("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 43, method: "getGenesisHash", params: [] }),
    });
    expect(r2.status).toBe(200);
    expect(upstreamCalls).toBe(1); // served from short TTL safe-read cache

    // 3. getSignatureStatuses forces searchTransactionHistory: false
    const r3 = await app.request("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 44,
        method: "getSignatureStatuses",
        params: [["sig1"], { searchTransactionHistory: true }],
      }),
    });
    expect(r3.status).toBe(200);
    expect(
      (lastUpstreamParams[1] as { searchTransactionHistory: boolean })
        .searchTransactionHistory,
    ).toBe(false);

    // 4. Oversized batch rejected
    const badBatch = await app.request("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 1, method: "getSlot" },
        { jsonrpc: "2.0", id: 2, method: "getSlot" },
        { jsonrpc: "2.0", id: 3, method: "getSlot" },
        { jsonrpc: "2.0", id: 4, method: "getSlot" },
      ]),
    });
    expect(badBatch.status).toBe(400);

    // 5. Rate limit triggers HTTP 429 on 6th request in window
    const rateLimited = await app.request("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "getSlot" }),
    });
    expect(rateLimited.status).toBe(429);
    expect(Number(rateLimited.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

    // Verify SolanaHttpRpcError shape
    const err = new SolanaHttpRpcError({
      message: "test",
      code: -32601,
      method: "requestAirdrop",
      httpStatus: 403,
    });
    expect(err.code).toBe(-32601);
  });
});
