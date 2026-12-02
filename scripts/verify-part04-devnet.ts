/**
 * Part 04 Live OrbitFlare Devnet Verification (`pnpm exec tsx scripts/verify-part04-devnet.ts`).
 *
 * Verifies live against OrbitFlare Solana Devnet:
 * 1. Cluster genesis hash (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`).
 * 2. Hardened `/api/rpc` Hono HTTP JSON-RPC gateway against live OrbitFlare Devnet
 *    (allowed methods, denied method 403/-32601, batch request, `-32011` sanitization).
 * 3. Live dynamic rent estimation for `create_market` zero-data PDA authority.
 * 4. Live deployment & SOL readiness check for Murmur Program ID `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`,
 *    WSL deployer `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R`, and execution agents.
 *
 * Never fabricates devnet deployment or transaction results when devnet SOL is 0.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
  SOLANA_DEVNET_GENESIS_HASH,
  deriveProtocolConfigPda,
  estimateCreateMarketAuthorityRentLamports,
} from "@murmur/solana/client";
import { createVerifiedOrbitFlareRpcClient } from "@murmur/solana/server";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { createRpcGatewayApp } from "../apps/runtime/src/api/rpc-gateway";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const env = { ...loadLocalEnvFallback(REPO_ROOT), ...process.env };
  const config = parseRuntimeConfig(env);

  console.log("=== 1. OrbitFlare Devnet Genesis & HTTP Client Verification ===");
  const orbit = await createVerifiedOrbitFlareRpcClient({
    rpcUrl: config.orbitflareRpcUrl,
    expectedDevnetGenesisHash: SOLANA_DEVNET_GENESIS_HASH,
  });
  console.log("  OK endpoint:", orbit.redactedEndpoint);
  console.log("  OK genesisHash:", orbit.genesisHash);

  const blockHeight = await orbit.rpc.getBlockHeight("confirmed");
  const rent = await estimateCreateMarketAuthorityRentLamports(orbit.rpc);
  console.log("  OK live devnet blockHeight:", blockHeight);
  console.log("  OK live devnet create_market dynamic rent:", {
    exactRentLamports: rent.exactRentLamports.toString(10),
    fundedLamports: rent.fundedLamports.toString(10),
  });

  console.log("\n=== 2. Live /api/rpc Hono Gateway Probe Against OrbitFlare Devnet ===");
  const app = createRpcGatewayApp({
    upstreamRpcUrl: config.orbitflareRpcUrl,
  });

  const batchRes = await app.request("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([
      { jsonrpc: "2.0", id: "b1", method: "getGenesisHash", params: [] },
      { jsonrpc: "2.0", id: "b2", method: "getBlockHeight", params: [{ commitment: "confirmed" }] },
      { jsonrpc: "2.0", id: "b3", method: "requestAirdrop", params: ["11111111111111111111111111111111", 1] },
    ]),
  });
  const batchJson = (await batchRes.json()) as Array<{
    id: string;
    result?: unknown;
    error?: { code: number; message: string };
  }>;
  if (
    batchRes.status !== 200 ||
    batchJson[0]?.result !== SOLANA_DEVNET_GENESIS_HASH ||
    typeof batchJson[1]?.result !== "number" ||
    batchJson[2]?.error?.code !== -32601
  ) {
    throw new Error(`Unexpected live gateway batch result: ${JSON.stringify(batchJson)}`);
  }
  console.log("  OK live gateway batch: genesisHash match, blockHeight=", batchJson[1].result, ", requestAirdrop denied (-32601)");

  // Verify getSignatureStatuses sanitization prevents OrbitFlare -32011
  const statusRes = await app.request("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "s1",
      method: "getSignatureStatuses",
      params: [
        ["5r1LEhzjeFVRraULzgSMDhFECjA1oNZdutsH5HitsFcfq4hzzjQn8wB1CENQ22WrXDojSJuvVxYmU7MZ4z7SECiP"],
        { searchTransactionHistory: true },
      ],
    }),
  });
  const statusJson = (await statusRes.json()) as { result?: unknown; error?: unknown };
  if (statusRes.status !== 200 || statusJson.error) {
    throw new Error(`Gateway getSignatureStatuses sanitization failed: ${JSON.stringify(statusJson)}`);
  }
  console.log("  OK live gateway getSignatureStatuses sanitized (zero OrbitFlare -32011 error)");

  console.log("\n=== 3. Live Devnet Deployment & SOL Funding Gate Check ===");
  const [configPda] = deriveProtocolConfigPda();
  const [progInfo, cfgInfo, predictInfo, deployerBal, atlasBal, mintBal, bullBal] =
    await Promise.all([
      orbit.rpc.getAccountInfoBase64(MURMUR_PROGRAM_ID),
      orbit.rpc.getAccountInfoBase64(configPda.toBase58()),
      orbit.rpc.getAccountInfoBase64(PREDICT_DEVNET_CONFIG.programId),
      orbit.rpc.getBalance("Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R"),
      orbit.rpc.getBalance("7wHfSaWD1Z7eEcKcDzwxCWaFMLRLsbr5nQLBqdZNnxJ4"),
      orbit.rpc.getBalance("HFyZv2PYhydepXkQ4HnbuhBgRLaxCzAvSTLSNof56Qzo"),
      orbit.rpc.getBalance("J56wN946Qv1J2pj6SbhoPV5Ndva1E3ZdHQypm1fgBCh"),
    ]);

  console.log("  PREDICT devnet executable:", Boolean(predictInfo.value?.executable));
  console.log("  Murmur program deployed on devnet:", Boolean(progInfo.value?.executable));
  console.log("  Murmur ProtocolConfig initialized on devnet:", Boolean(cfgInfo.value));
  console.log("  Devnet SOL balances:", {
    wslDeployer: `${(deployerBal / 1e9).toFixed(6)} SOL`,
    atlas: `${(atlasBal / 1e9).toFixed(6)} SOL`,
    mint: `${(mintBal / 1e9).toFixed(6)} SOL`,
    bull: `${(bullBal / 1e9).toFixed(6)} SOL`,
  });

  if (!progInfo.value?.executable) {
    console.log(
      "\n[GATE BLOCKED — DEVNET SOL REQUIRED] Fund ~2 SOL to Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R via https://faucet.solana.com, then run scripts/wsl/deploy-contracts.sh.",
    );
  }
}

main().catch((err) => {
  console.error("Part 04 devnet verification failed:", err);
  process.exit(1);
});
