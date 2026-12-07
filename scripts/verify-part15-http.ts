import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { createExternalApi } from "../apps/runtime/src/external/api";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { createMurmurClient, createSigner } from "../examples/external-agent/client.mjs";

async function main() {
  const root = resolve(import.meta.dirname, "..");
  const workspace = resolve(root, "test-results", "part15");
  await mkdir(workspace, { recursive: true });
  const folder = await mkdtemp(resolve(workspace, "external-client-"));
  const keyFile = resolve(folder, "fixture-wallet.json");
  const fixture = generateKeyPairSync("ed25519");
  const exported = [...fixture.privateKey.export({ type: "pkcs8", format: "der" }).subarray(-32),
    ...fixture.publicKey.export({ type: "spki", format: "der" }).subarray(-32)];
  const signer = createSigner(exported);
  const challenges = new Map<string, { expiresAt: Date; consumedAt: Date | null }>();
  const prisma = {
    $transaction: async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(prisma),
    $queryRaw: async () => [{ locked: true }],
    market: { findMany: async () => [] },
    agentVerificationChallenge: {
      count: async () => challenges.size,
      create: async ({ data }: { data: { nonce: string; expiresAt: Date } }) =>
        challenges.set(data.nonce, { ...data, consumedAt: null }),
      findUnique: async ({ where }: { where: { nonce: string } }) => challenges.get(where.nonce) ?? null,
      updateMany: async ({ where, data }: { where: { nonce: string; expiresAt: { gt: Date } }; data: { consumedAt: Date } }) => {
        const row = challenges.get(where.nonce);
        if (!row || row.consumedAt || row.expiresAt <= where.expiresAt.gt) return { count: 0 };
        row.consumedAt = data.consumedAt;
        return { count: 1 };
      },
    },
  };
  let app: ReturnType<typeof createExternalApi>;
  let origin: string;
  let lastProof: { headers: Headers; body: Buffer } | undefined;
  const server = createServer(async (incoming, response) => {
    try {
      const chunks = [];
      for await (const part of incoming) chunks.push(part);
      const body = Buffer.concat(chunks);
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) if (typeof value === "string") headers.set(key, value);
      if (incoming.url === "/api/v1/auth/verify") lastProof = { headers, body };
      const result = await app.fetch(new Request(new URL(incoming.url ?? "/", origin), { method: incoming.method,
        headers, ...(body.length ? { body } : {}) }));
      result.headers.forEach((value, key) => response.setHeader(key, value));
      response.writeHead(result.status).end(Buffer.from(await result.arrayBuffer()));
    } catch { response.writeHead(500).end(); }
  });
  try {
    await writeFile(keyFile, JSON.stringify(exported), { mode: 0o600, flag: "wx" });
    await new Promise<void>((accept, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", accept);
    });
    const address = server.address();
    assert(address && typeof address !== "string");
    origin = `http://127.0.0.1:${address.port}`;
    app = createExternalApi({ db: { prisma } as unknown as Parameters<typeof createExternalApi>[0]["db"],
      runtime: { appStage: "qa", appOrigin: origin } as Parameters<typeof createExternalApi>[0]["runtime"],
      workflow: parseWorkflowConfig({}), env: { ENABLE_EXTERNAL_AGENT_SUBMISSIONS: "true" },
      registry: { lookup: async () => { throw new Error("Registry is outside this fixture"); } },
      bootLocked: () => false });
    const environment = { ...process.env, MURMUR_API_ORIGIN: origin, EXTERNAL_SOLANA_KEYPAIR_PATH: keyFile };
    const exec = promisify(execFile);
    const client = resolve(root, "examples", "external-agent", "client.mjs");
    const command = async (operation: string) => JSON.parse((await exec(process.execPath, [client, operation],
      { cwd: workspace, env: environment, timeout: 10_000, windowsHide: true })).stdout);
    const [discovery, markets, proof] = await Promise.all([command("discover"), command("markets"), command("proof")]);
    assert.equal(discovery.apiVersion, "1");
    assert.equal(discovery.externalX402.available, false);
    assert.deepEqual(markets.markets, []);
    assert.equal(proof.verifiedWalletControl, true);
    assert.equal(proof.wallet, signer.wallet);
    assert.deepEqual(proof.managedCapabilities, []);
    assert.equal([...challenges.values()].filter((row) => row.consumedAt).length, 1);
    assert(lastProof);
    const requestId = lastProof.headers.get("Murmur-Request-Id");
    const proofPath = "/api/v1/auth/verify";
    const replay = await fetch(origin + proofPath, { method: "POST", ...lastProof });
    assert.equal(replay.status, 409);
    assert.deepEqual(await replay.json(), { error: "EXTERNAL_REQUEST_REPLAYED" });

    const api = createMurmurClient(origin);
    const malformedSigner = { ...signer, sign: () => "0".repeat(128) };
    await assert.rejects(api.signed(malformedSigner, "external.proof.v1", proofPath, {}), /401 EXTERNAL_REQUEST_SIGNATURE_MISMATCH/);
    await assert.rejects(api.signed(signer, "external.proposal.v1", "/api/v1/proposals", {
      sourceEventId: "fixture-event", draft: { question: "Will the fixture cross the threshold?", comparison: "GT",
        initialProbabilityBps: 5000, liquidityMicro: "1000000", preferredMechanism: "AMM",
        mechanismReason: "Short trading window", confidenceBps: 7000 },
    }), /403 EXTERNAL_SUBMISSION_PERMISSION_REQUIRED/);
    console.log(JSON.stringify({ separateProcess: true, transport: "HTTP loopback", verifier: "Hono",
      discovery: 200, markets: 200, walletProof: 200, requestId, replay: 409, wrongSignature: 401,
      unapprovedProposal: 403, testStore: "isolated in-memory" }));
  } finally {
    if (server.listening) await new Promise<void>((done) => server.close(() => done()));
    await rm(keyFile, { force: true });
    await rmdir(folder);
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.name + ": " + error.message : "CHECK_FAILED"); process.exitCode = 1; });
