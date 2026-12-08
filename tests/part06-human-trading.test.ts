import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { MurmurDatabase } from "../packages/database/src/index";
import type { ExecutionPlan, MarketEngine } from "@murmur/market-engine";
import { HttpSolanaRpcClient, PublicKey, SOLANA_DEVNET_GENESIS_HASH, Transaction, TransactionInstruction } from "@murmur/solana/client";
import { acceptsWalletProof, createHumanTradingApp, validateExternalTransaction } from "../apps/runtime/src/api/human-trading";
import { createRpcGatewayApp } from "../apps/runtime/src/api/rpc-gateway";
import type { RuntimeConfig } from "../apps/runtime/src/config";

const ORIGIN = "http://localhost:3000";

function testSigner() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const address = new PublicKey(publicKey.export({ type: "spki", format: "der" }).subarray(-32));
  return { address, sign: (message: Uint8Array) => sign(null, message, privateKey) };
}

function makeApi(allowlist: string[], genesis = SOLANA_DEVNET_GENESIS_HASH) {
  const agentLookups = vi.fn().mockResolvedValue(null);
  const marketLookups = vi.fn().mockResolvedValue(null);
  const config = {
    appStage: "qa", allowedOrigin: ORIGIN, qaAllowlist: allowlist,
  } as RuntimeConfig;
  const db = { prisma: {
    agent: { findUnique: agentLookups },
    transactionIntent: { findFirst: vi.fn().mockResolvedValue(null) },
    market: { findFirst: marketLookups },
  } } as unknown as MurmurDatabase;
  const rpc = new HttpSolanaRpcClient({ endpoint: "https://rpc.invalid", fetchImpl: async () =>
    Response.json({ jsonrpc: "2.0", result: genesis }) });
  const app = createHumanTradingApp({ db, config, rpc, engine: {} as MarketEngine, bootLocked: () => false });
  const post = (route: string, body: unknown, origin = ORIGIN) => app.request(`/api/trading/${route}`, {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { post, marketLookups };
}

const sampleSwap = {
  kind: "swap", marketId: "sample", action: "BUY", side: "YES",
  amountInMicro: "1000000", minOutMicro: "900000", maxSlippageBps: 100, quotedAtUnix: 1,
};

describe("Part 06 external wallet trading", () => {
  it("binds Ed25519 approval to the full message and the connected public key", () => {
    const wallet = testSigner();
    const other = testSigner();
    const message = "Murmur challenge for an exact order";
    const signature = wallet.sign(Buffer.from(message));
    expect(acceptsWalletProof(wallet.address, message, signature)).toBe(true);
    expect(acceptsWalletProof(wallet.address, message + " changed", signature)).toBe(false);
    expect(acceptsWalletProof(other.address, message, signature)).toBe(false);
  });

  it("checks the origin, authoritative stage and QA allowlist before giving a trade challenge", async () => {
    const address = testSigner().address.toBase58();
    const body = { ...sampleSwap, frontendStage: "qa", wallet: address };
    expect((await makeApi([]).post("challenge", body)).status).toBe(403);
    expect((await makeApi([address]).post("challenge", { ...body, frontendStage: "public" })).status).toBe(403);
    expect((await makeApi([address]).post("challenge", body, "https://other.example")).status).toBe(403);
    expect((await makeApi([address]).post("challenge", { ...body, amountInMicro: "18446744073709551616" })).status).toBe(400);
  });

  it("consumes a correctly signed challenge even when the requested market cannot be prepared", async () => {
    const wallet = testSigner();
    const address = wallet.address.toBase58();
    const api = makeApi([address]);
    const challenge = await api.post("challenge", { ...sampleSwap, frontendStage: "qa", wallet: address });
    expect(challenge.status).toBe(200);
    const { id, message } = await challenge.json() as { id: string; message: string };
    const signature = wallet.sign(Buffer.from(message)).toString("base64");
    expect((await api.post("prepare", { id, signature })).status).toBe(404);
    expect((await api.post("prepare", { id, signature })).status).toBe(403);
    expect(api.marketLookups).toHaveBeenCalledTimes(1);
  });

  it("keeps redemption authentication available in a stage mismatch and fails closed on non-devnet RPC", async () => {
    const wallet = testSigner();
    const api = makeApi([], "unexpected-genesis");
    const challenge = await api.post("challenge", { kind: "claim", frontendStage: "public", wallet: wallet.address.toBase58(), marketId: "sample" });
    expect(challenge.status).toBe(200);
    const { id, message } = await challenge.json() as { id: string; message: string };
    expect((await api.post("prepare", { id, signature: wallet.sign(Buffer.from(message)).toString("base64") })).status).toBe(503);
    expect(api.marketLookups).not.toHaveBeenCalled();
  });

  it("reports a disabled PREDICT faucet without retrying the claim", async () => {
    const wallet = testSigner();
    const address = wallet.address.toBase58();
    const api = makeApi([address]);
    const challenge = await api.post("challenge", { kind: "faucet", frontendStage: "qa", wallet: address });
    expect(challenge.status).toBe(200);
    const { id, message } = await challenge.json() as { id: string; message: string };
    const proof = { id, signature: wallet.sign(Buffer.from(message)).toString("base64") };
    const faucet = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("DEPLOYMENT_DISABLED", { status: 402 }));
    try {
      const result = await api.post("prepare", proof);
      expect(result.status).toBe(503);
      expect(await result.json()).toEqual({ error: "The PREDICT mUSDC faucet is offline." });
      expect((await api.post("prepare", proof)).status).toBe(403);
      expect(faucet).toHaveBeenCalledTimes(1);
    } finally {
      faucet.mockRestore();
    }
  });

  it("accepts a signed transaction only when the signer and serialized message are unchanged", () => {
    const wallet = testSigner();
    const blockhash = "11111111111111111111111111111111";
    const original = new Transaction({ feePayer: wallet.address, recentBlockhash: blockhash });
    original.add(new TransactionInstruction({ programId: new PublicKey(blockhash), keys: [], data: Buffer.from([1]) }));
    const originalMessage = original.serializeMessage();
    const plan = { serializedMessageBase64: originalMessage.toString("base64") } as ExecutionPlan;
    original.addSignature(wallet.address, wallet.sign(originalMessage));
    const encoded = original.serialize().toString("base64");
    expect(validateExternalTransaction(plan, encoded, wallet.address.toBase58()).signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]+$/);
    expect(() => validateExternalTransaction(plan, encoded, testSigner().address.toBase58())).toThrow();
    const changed = { ...plan, serializedMessageBase64: Buffer.from("another message").toString("base64") };
    expect(() => validateExternalTransaction(changed, encoded, wallet.address.toBase58())).toThrow();

    // Phantom compatibility: allows wallet-injected ComputeBudget & Lighthouse wrapper instructions
    // while strictly preserving all core planned instructions, feePayer, and recentBlockhash.
    const programId = new PublicKey("A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f");
    const coreIx = new TransactionInstruction({
      programId,
      keys: [{ pubkey: wallet.address, isSigner: true, isWritable: true }],
      data: Buffer.from([7, 1, 2, 3]),
    });
    const planned = new Transaction({ feePayer: wallet.address, recentBlockhash: blockhash }).add(coreIx);
    const fullPlan = {
      serializedMessageBase64: planned.serializeMessage().toString("base64"),
      serializedTransactionBase64: planned.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      recentBlockhash: blockhash,
    } as ExecutionPlan;

    const phantomWrapped = new Transaction({ feePayer: wallet.address, recentBlockhash: blockhash })
      .add(new TransactionInstruction({
        programId: new PublicKey("ComputeBudget111111111111111111111111111111"),
        keys: [],
        data: Buffer.from([2, 0x40, 0x9c, 0x00, 0x00]), // SetComputeUnitLimit(40000)
      }))
      .add(new TransactionInstruction({
        programId: new PublicKey("ComputeBudget111111111111111111111111111111"),
        keys: [],
        data: Buffer.from([3, 0x10, 0x27, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), // SetComputeUnitPrice
      }))
      .add(coreIx)
      .add(new TransactionInstruction({
        programId: new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95"),
        keys: [{ pubkey: wallet.address, isSigner: false, isWritable: false }],
        data: Buffer.from([1, 2, 3]),
      }));
    phantomWrapped.addSignature(wallet.address, wallet.sign(phantomWrapped.serializeMessage()));
    expect(validateExternalTransaction(fullPlan, phantomWrapped.serialize().toString("base64"), wallet.address.toBase58()).signature)
      .toMatch(/^[1-9A-HJ-NP-Za-km-z]+$/);

    // Tampered core instruction or injected unauthorized program MUST still fail!
    const tampered = new Transaction({ feePayer: wallet.address, recentBlockhash: blockhash })
      .add(coreIx)
      .add(new TransactionInstruction({
        programId: new PublicKey("11111111111111111111111111111111"),
        keys: [{ pubkey: wallet.address, isSigner: true, isWritable: true }],
        data: Buffer.from([2, 0, 0, 0]),
      }));
    tampered.addSignature(wallet.address, wallet.sign(tampered.serializeMessage()));
    expect(() => validateExternalTransaction(fullPlan, tampered.serialize().toString("base64"), wallet.address.toBase58())).toThrow();
  });

  it("does not forward a raw broadcast through the runtime's public RPC profile", async () => {
    const upstream = vi.fn();
    const app = createRpcGatewayApp({ readOnly: true, upstreamRpcUrl: "https://rpc.invalid", fetchImpl: upstream });
    const response = await app.request("/api/rpc", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: ["AQ=="] }),
    });
    expect(await response.json()).toMatchObject({ error: { code: -32601 } });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("reads single-market positions directly without calling getTokenAccountsByOwner", async () => {
    const wallet = testSigner().address.toBase58();
    const rpcCalls: string[] = [];
    const rpc = new HttpSolanaRpcClient({
      endpoint: "https://rpc.invalid",
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
        rpcCalls.push(body.method ?? "");
        if (body.method === "getGenesisHash") {
          return Response.json({ jsonrpc: "2.0", result: SOLANA_DEVNET_GENESIS_HASH });
        }
        throw new Error(`Unexpected RPC method: ${body.method}`);
      },
    });
    const getPositions = vi.fn().mockResolvedValue([
      {
        market: "8DRa7agPzsTcdAiigU3vdw28cFoxQbbbQZYqNtsvBpaN",
        yesSharesMicro: 5_000_000n,
        noSharesMicro: 0n,
        lpSharesQ48: 0n,
        claimableMicro: 0n,
      },
    ]);
    const db = {
      prisma: {
        market: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: "mkt_ucl",
              title: "Will Villarreal beat Sabah (UCL)?",
              category: "sports",
              stage: "qa",
              tradingEndAtUtc: new Date("2026-12-08T17:40:00.000Z"),
              onchainStatus: "OPEN",
              chainAddress: "8DRa7agPzsTcdAiigU3vdw28cFoxQbbbQZYqNtsvBpaN",
              yesMint: "Hxj3SymJ4FR9jN5r5Vw7C5quuz76wVEcn4LRPxssbEU8",
              noMint: "8eQWHopw1ssRRb9ic34kb4PwkVQuyHEHXegV6QqjaFa",
              collateralMint: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
              priceSnapshots: [{ yesPriceBps: 5575, noPriceBps: 4425 }],
            },
          ]),
        },
      },
    } as unknown as MurmurDatabase;
    const app = createHumanTradingApp({
      db,
      config: { appStage: "qa", allowedOrigin: ORIGIN, qaAllowlist: [], openQaTrading: true } as RuntimeConfig,
      rpc,
      engine: { id: "predict-amm", getPositions } as unknown as MarketEngine,
      bootLocked: () => false,
    });

    const response = await app.request(`/api/trading/positions/${wallet}?marketId=mkt_ucl`);
    expect(response.status).toBe(200);
    const json = await response.json() as { positions: Array<{ id: string; yesSharesMicro: string; noSharesMicro: string }> };
    expect(json.positions).toHaveLength(1);
    expect(json.positions[0]).toMatchObject({ id: "mkt_ucl", yesSharesMicro: "5000000", noSharesMicro: "0" });
    expect(rpcCalls).not.toContain("getTokenAccountsByOwner");
    expect(getPositions).toHaveBeenCalledTimes(1);
  });
});
