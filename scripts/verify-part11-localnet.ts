/**
 * End-to-end Part 11 Autonomous Oracle Runtime Verification against an isolated
 * cloned-devnet PREDICT + Metaplex + Murmur local Solana validator (real SysvarC1ock).
 * Exercises the ACTUAL Part 11 runtime modules:
 *   - createOracleCouncilRuntime (Alpha, Beta, Gamma)
 *   - createVigilAuditor (Vigil)
 *   - createSettlementKeeper (Quorum/Challenge monitor, Timeout/No-Quorum escalation, PDA settlement, Bond claim)
 *   - createAppealReviewService (Review package + independent review tx builder)
 *   - createAgentRedemptionService (Bull autonomous winning redemption)
 *   - createOracleApiRoutes (Human challenge signing + public evidence hash verification)
 *   - decodeMarketTransaction (Finalized redemption payout decoding)
 */
import assert from "node:assert/strict";
import { createHash, createPrivateKey, sign as edSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  AGENT_CAPABILITY_BITS as caps,
  hashCanonicalJson,
  type CanonicalJsonValue,
} from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { createDefaultMarketEngineRegistry } from "@murmur/market-engine";
import type { HistoricalObservation } from "@murmur/oracle";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { SystemProgram, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import {
  buildCreateMarketInstructions,
  buildInitializeConfigInstruction,
  buildPredictDepositLiquidityInstructions,
  buildPredictSwapInstructions,
  buildUpsertAgentAttestationInstruction,
  confirmTransactionHttpOnly,
  decodeBase64ToBytes,
  derivePredictAta,
  derivePredictNoMintPda,
  derivePredictMarketVaultPda,
  derivePredictYesMintPda,
  encodeBytesToBase64,
  HttpSolanaRpcClient,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG as predict,
  PublicKey,
  SOLANA_DEVNET_GENESIS_HASH,
  Transaction,
} from "@murmur/solana/client";
import { encodeBase58, Keypair } from "@murmur/solana/server";
import type { BootAssertionResult } from "../apps/runtime/src/agents/boot-assertions";
import type { TrustProvider } from "../apps/runtime/src/agents/keeper";
import type { RuntimeConfig } from "../apps/runtime/src/config";
import { decodeMarketTransaction } from "../apps/runtime/src/indexer/decode";
import {
  createAppealReviewService,
  createAgentRedemptionService,
  createOracleApiRoutes,
  createOracleCouncilRuntime,
  createSettlementKeeper,
  createVigilAuditor,
  parseOracleRuntimeConfig,
  type OracleRuntimeService,
} from "../apps/runtime/src/oracle";

const port = Number(process.env.MURMUR_LOCALNET_RPC_PORT ?? 18901);
const rpc = new HttpSolanaRpcClient({ endpoint: `http://127.0.0.1:${port}` });
const mint = new PublicKey(predict.collateralMint);
const bond = 10_000_000n;
const hash = (label: string) =>
  createHash("sha256").update(`part11-localnet:${label}`).digest();
const pkcs8EdPrefix = Buffer.from("302e020100300506032b657004220420", "hex");

function signMessageEd25519(kp: Keypair, message: string): string {
  const priv = createPrivateKey({
    format: "der",
    type: "pkcs8",
    key: Buffer.concat([pkcs8EdPrefix, Buffer.from(kp.secretKey.slice(0, 32))]),
  });
  return edSign(null, Buffer.from(message), priv).toString("base64");
}

function createInMemoryDb() {
  const agents = new Map<string, Record<string, unknown>>();
  const markets = new Map<string, Record<string, unknown>>();
  const evidences: Array<Record<string, unknown>> = [];
  const resolutions = new Map<string, Record<string, unknown>>();
  const oracleVotes = new Map<string, Record<string, unknown>>();
  const challenges = new Map<string, Record<string, unknown>>();
  const tasks = new Map<string, Record<string, unknown>>();
  const intents = new Map<string, Record<string, unknown>>();
  const activities = new Map<string, Record<string, unknown>>();
  const decisions: Array<Record<string, unknown>> = [];
  const memories: Array<Record<string, unknown>> = [];
  let seq = 1;

  const prisma = {
    agent: {
      findUnique: async ({ where }: { where: { id?: string; solanaPublicKey?: string } }) => {
        if (where.id) return agents.get(where.id) ?? null;
        return [...agents.values()].find((a) => a.solanaPublicKey === where.solanaPublicKey) ?? null;
      },
    },
    market: {
      findUnique: async ({ where }: { where: { id: string } }) => markets.get(where.id) ?? null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const row = markets.get(where.id);
        if (!row) throw new Error(`Missing market ${where.id}`);
        return row;
      },
      findFirst: async ({ where }: { where: { OR?: Array<Record<string, string>> } }) => {
        for (const m of markets.values()) {
          if (!where.OR) return m;
          if (where.OR.some((c) => Object.entries(c).every(([k, v]) => m[k] === v))) return m;
        }
        return null;
      },
      findMany: async () => [...markets.values()],
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const m = markets.get(where.id)!;
        Object.assign(m, data, { updatedAt: new Date() });
        return m;
      },
      count: async () => markets.size,
    },
    evidence: {
      findFirst: async ({ where }: { where: { marketId?: string; rawBytesSha256?: string } }) =>
        evidences.find(
          (e) =>
            (!where.marketId || e.marketId === where.marketId) &&
            (!where.rawBytesSha256 || e.rawBytesSha256 === where.rawBytesSha256),
        ) ?? null,
      findMany: async ({ where }: { where: { marketId?: string } }) =>
        evidences.filter((e) => !where.marketId || e.marketId === where.marketId),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `ev-${evidences.length + 1}`, createdAt: new Date(), ...data };
        evidences.push(row);
        return row;
      },
    },
    resolution: {
      upsert: async ({ where, create, update }: { where: { marketId: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const cur = resolutions.get(where.marketId);
        const next = cur ? { ...cur, ...update } : { id: `res-${where.marketId}`, ...create };
        resolutions.set(where.marketId, next);
        const m = markets.get(where.marketId);
        if (m) m.resolution = next;
        return next;
      },
    },
    oracleVote: {
      upsert: async ({ where, create, update }: { where: { marketId_voterAgentId: { marketId: string; voterAgentId: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const key = `${where.marketId_voterAgentId.marketId}:${where.marketId_voterAgentId.voterAgentId}`;
        const cur = oracleVotes.get(key);
        const next = cur ? { ...cur, ...update } : { id: `ov-${key}`, ...create };
        oracleVotes.set(key, next);
        return next;
      },
      findMany: async ({ where }: { where: { marketId: string } }) =>
        [...oracleVotes.values()].filter((v) => v.marketId === where.marketId),
    },
    challenge: {
      upsert: async ({ where, create, update }: { where: { marketId: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const cur = challenges.get(where.marketId);
        const next = cur ? { ...cur, ...update } : { id: `ch-${where.marketId}`, ...create };
        challenges.set(where.marketId, next);
        const m = markets.get(where.marketId);
        if (m) m.challenge = next;
        return next;
      },
    },
    agentTask: {
      findUnique: async ({ where }: { where: { idempotencyKey?: string; id?: string } }) => {
        if (where.idempotencyKey) return tasks.get(where.idempotencyKey) ?? null;
        return [...tasks.values()].find((t) => t.id === where.id) ?? null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `task-${tasks.size + 1}`, attempts: 0, createdAt: new Date(), updatedAt: new Date(), ...data };
        tasks.set(String(data.idempotencyKey), row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = [...tasks.values()].find((t) => t.id === where.id)!;
        const inc = (data.attempts as { increment?: number } | undefined)?.increment;
        Object.assign(row, data, inc ? { attempts: Number(row.attempts ?? 0) + inc } : {}, { updatedAt: new Date() });
        return row;
      },
    },
    transactionIntent: {
      findUnique: async ({ where }: { where: { idempotencyKey?: string; signature?: string } }) => {
        if (where.idempotencyKey) return intents.get(where.idempotencyKey) ?? null;
        return [...intents.values()].find((i) => i.signature === where.signature) ?? null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `ti-${intents.size + 1}`, createdAt: new Date(), updatedAt: new Date(), ...data };
        intents.set(String(data.idempotencyKey), row);
        return row;
      },
      upsert: async ({ where, create, update }: { where: { idempotencyKey: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const cur = intents.get(where.idempotencyKey);
        const next = cur ? { ...cur, ...update, updatedAt: new Date() } : { id: `ti-${intents.size + 1}`, createdAt: new Date(), updatedAt: new Date(), ...create };
        intents.set(where.idempotencyKey, next);
        return next;
      },
      update: async ({ where, data }: { where: { idempotencyKey: string }; data: Record<string, unknown> }) => {
        const cur = intents.get(where.idempotencyKey)!;
        Object.assign(cur, data, { updatedAt: new Date() });
        return cur;
      },
      updateMany: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const cur = [...intents.values()].find((i) => i.id === where.id);
        if (cur) Object.assign(cur, data, { updatedAt: new Date() });
        return { count: cur ? 1 : 0 };
      },
    },
    activityEvent: {
      upsert: async ({ where, create }: { where: { eventId: string }; create: Record<string, unknown> }) => {
        if (!activities.has(where.eventId)) {
          activities.set(where.eventId, { sequence: BigInt(seq++), createdAt: new Date(), ...create });
        }
        return activities.get(where.eventId)!;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const key = String(data.eventId ?? `ev-${seq}`);
        const row = { sequence: BigInt(seq++), eventId: key, createdAt: new Date(), ...data };
        activities.set(key, row);
        return row;
      },
      findMany: async () => [...activities.values()],
    },
    agentDecision: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `dec-${decisions.length + 1}`, createdAt: new Date(), ...data };
        decisions.push(row);
        return row;
      },
    },
    agentMemory: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `mem-${memories.length + 1}`, createdAt: new Date(), ...data };
        memories.push(row);
        return row;
      },
      findFirst: async ({ where }: { where: { agentId?: string; topic?: string } }) =>
        [...memories].reverse().find((m) => (!where.agentId || m.agentId === where.agentId) && (!where.topic || m.topic === where.topic)) ?? null,
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(prisma),
  };

  const directPool = {
    connect: async () => ({
      query: async () => ({ rows: [{ locked: true }] }),
      release: () => undefined,
    }),
  };

  return {
    db: { prisma, directPool } as unknown as MurmurDatabase,
    agents,
    markets,
    evidences,
    activities,
    decisions,
  };
}

async function sendTx(label: string, payer: Keypair, ixs: Parameters<Transaction["add"]>) {
  const validity = await rpc.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: validity.blockhash }).add(...ixs);
  tx.sign(payer);
  const wire = tx.serialize();
  const payload = encodeBytesToBase64(wire);
  const sim = await rpc.simulateTransactionBase64(payload, { commitment: "confirmed", sigVerify: true, replaceRecentBlockhash: false });
  assert(!sim.err, `${label} failed simulation: ${JSON.stringify(sim.err)} ${(sim.logs ?? []).join("\n")}`);
  const sig = encodeBase58(tx.signature!);
  assert.equal(await rpc.sendTransactionBase64(payload, { skipPreflight: true, maxRetries: 0 }), sig);
  const confirmed = await confirmTransactionHttpOnly({
    rpc,
    signature: sig,
    lastValidBlockHeight: validity.lastValidBlockHeight,
    resendRawTxBase64: payload,
    policy: { maxTimeoutMs: 25_000, pollIntervalMs: 300 },
  });
  assert.equal(confirmed.status, "confirmed", label);
  console.log(JSON.stringify({ label, signature: sig, bytes: wire.length, cu: sim.unitsConsumed }));
  return sig;
}

async function chainClock(): Promise<bigint> {
  const acc = (await rpc.getAccountInfoBase64(SYSVAR_CLOCK_PUBKEY.toBase58(), "confirmed")).value;
  assert(acc, "Missing SysvarC1ock");
  const raw = decodeBase64ToBytes(acc.data[0]);
  return new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getBigInt64(32, true);
}

async function waitUntilClock(target: bigint) {
  let observed = await chainClock();
  // A 330s trading window plus rounding to an exact five-minute candle can take 629s.
  const waitMs = Number(target > observed ? target - observed : 0n) * 1000 + 180_000;
  const timeout = Date.now() + waitMs;
  console.log(JSON.stringify({ waitingForValidatorClock: target.toString(), observed: observed.toString() }));
  while (observed < target && Date.now() < timeout) {
    await delay(2_000);
    observed = await chainClock();
  }
  if (observed < target) throw new Error(`Validator clock did not reach ${target} (observed ${observed})`);
}

async function main() {
  assert.notEqual(await rpc.getGenesisHash(), SOLANA_DEVNET_GENESIS_HASH);
  const admin = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync(resolve(import.meta.dirname, "../wallets/localnet-spike/mint-auth-keypair.json"), "utf8"))),
  );

  const [attester, creator, bull, alpha, beta, gamma, reviewer, treasury, challenger, keeperPayer] =
    Array.from({ length: 10 }, () => Keypair.generate()) as [
      Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair, Keypair,
    ];

  // 1. Airdrop & fund localnet fixture accounts
  const airdropSig = await rpc.call<string>("requestAirdrop", [admin.publicKey.toBase58(), 25_000_000_000]);
  const height = await rpc.getBlockHeight("confirmed");
  assert.equal((await confirmTransactionHttpOnly({ rpc, signature: airdropSig, lastValidBlockHeight: height + 150, policy: { maxTimeoutMs: 25_000, pollIntervalMs: 300 } })).status, "confirmed");

  await sendTx(
    "fund part11 signers",
    admin,
    [attester, creator, bull, alpha, beta, gamma, reviewer, challenger, keeperPayer].map((kp) =>
      SystemProgram.transfer({
        fromPubkey: admin.publicKey,
        toPubkey: kp.publicKey,
        lamports: kp === creator ? 800_000_000 : 150_000_000,
      }),
    ),
  );

  const ata = (pk: PublicKey) => derivePredictAta(mint, pk, false);
  await sendTx("fund local mUSDC", admin, [
    ...[creator, bull, challenger].flatMap((kp) => [
      createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata(kp.publicKey), kp.publicKey, mint, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
      createMintToInstruction(mint, ata(kp.publicKey), admin.publicKey, 200n * bond),
    ]),
  ]);

  await sendTx("initialize_config", admin, [
    buildInitializeConfigInstruction({
      admin: admin.publicKey,
      attester: attester.publicKey,
      appealAuthority: reviewer.publicKey,
      treasuryWallet: treasury.publicKey,
      treasuryCollateralAta: ata(treasury.publicKey),
      minChallengeWindowSeconds: 60,
      maxChallengeWindowSeconds: 86_400,
      defaultChallengeWindowSeconds: 60,
      defaultInitialVoteWindowSeconds: 120,
      defaultAppealWindowSeconds: 60,
      defaultChallengeBondMicro: bond,
      maxAuthorityFundLamports: 100_000_000n,
    }),
  ]);

  const now0 = await chainClock();
  const end = now0 + 330n;
  // Align observation timestamp cleanly to a 300-second candle close boundary >= end!
  const obsTs = ((end + 299n) / 300n) * 300n;
  const attest = (kp: Keypair, mask: number) =>
    buildUpsertAgentAttestationInstruction({
      payer: attester.publicKey,
      attester: attester.publicKey,
      wallet: kp.publicKey,
      identityHash: hash(kp.publicKey.toBase58()),
      registryCommitment: hash("part11-local-reg"),
      capabilityMask: mask,
      expiresAtUnix: Number(obsTs) + 1200,
      active: true,
      revision: 1n,
    });
  for (const [kp, mask] of [
    [creator, caps.CREATE],
    [alpha, caps.VOTE],
    [beta, caps.VOTE],
    [gamma, caps.VOTE],
  ] as const) {
    await sendTx("upsert attestation", attester, [attest(kp, mask)]);
  }

  // 2. Wire REAL Part 11 runtime services against in-memory DB + live local validator
  const store = createInMemoryDb();
  const oracleMap = {
    "oracle-alpha": alpha,
    "oracle-beta": beta,
    "oracle-gamma": gamma,
  } as const;
  for (const [id, kp] of Object.entries(oracleMap)) {
    store.agents.set(id, { id, kind: "execution_agent", capability: "VOTE", active: true, solanaPublicKey: kp.publicKey.toBase58() });
  }
  store.agents.set("bull", { id: "bull", kind: "execution_agent", capability: "TRADE", active: true, solanaPublicKey: bull.publicKey.toBase58() });

  const mockRuntime = {
    appStage: "qa" as const,
    allowedOrigin: "http://localhost:3000",
    autonomousExecutionEnabled: false,
    orbitflareRpcUrl: `http://127.0.0.1:${port}`,
    agentMasterSeedBase64: null,
    agentDerivationVersion: 1,
    qaAllowlist: [],
  } as unknown as RuntimeConfig;

  const mockBoot: BootAssertionResult = {
    mode: "verified_ready",
    ready: true,
    signingEnabled: true,
    schedulingEnabled: true,
    derivationVersion: 1,
    agents: [],
    mismatches: [],
  };

  const mockKeeper: TrustProvider = {
    verifyAgent: async () => { throw new Error("unused"); },
    verifyWalletBinding: async () => { throw new Error("unused"); },
    getVerificationStatus: async () => { throw new Error("unused"); },
    verifyCapability: async (agentId) => {
      const kp = oracleMap[agentId as keyof typeof oracleMap];
      if (!kp) throw new Error("UNAUTHORIZED");
      return kp.publicKey;
    },
  };

  const oracleConfig = parseOracleRuntimeConfig({
    ENABLE_ORACLE_DISCOVERY: "true",
    ENABLE_ORACLE_EVALUATION: "true",
    APPEAL_AUTHORITY_PUBKEY: reviewer.publicKey.toBase58(),
  });

  // Deterministic historical observations keyed by marketId
  const obsByMarket = new Map<string, HistoricalObservation | null>();
  const mockFetchObs = async (req: { marketId?: string }) =>
    obsByMarket.get(req.marketId ?? "") ?? null;

  const council = createOracleCouncilRuntime({
    db: store.db,
    runtime: mockRuntime,
    config: oracleConfig,
    boot: mockBoot,
    keeper: mockKeeper,
    rpc,
    allowLocalnetGenesis: true,
    keypairOverride: (id) => oracleMap[id],
    fetchObservation: mockFetchObs,
    fetchSupplementary: async () => null,
  });

  const vigil = createVigilAuditor({
    db: store.db,
    runtime: mockRuntime,
    config: oracleConfig,
    rpc,
    fetchObservation: mockFetchObs,
  });

  const settlementKeeper = createSettlementKeeper({
    db: store.db,
    runtime: mockRuntime,
    config: oracleConfig,
    rpc,
    feePayer: keeperPayer,
    allowLocalnetGenesis: true,
  });

  const appealReview = createAppealReviewService({
    db: store.db,
    runtime: mockRuntime,
    config: oracleConfig,
    rpc,
    fetchObservation: mockFetchObs,
  });

  const agentRedemption = createAgentRedemptionService({
    db: store.db,
    runtime: mockRuntime,
    boot: mockBoot,
    rpc,
    allowLocalnetGenesis: true,
    keypairOverride: () => bull,
  });

  const engine = createDefaultMarketEngineRegistry({ rpc }).resolveOrReject("AMM");
  const oracleApi = createOracleApiRoutes({
    config: mockRuntime,
    db: store.db,
    rpc,
    engine,
    allowLocalnetGenesis: true,
    service: {
      config: oracleConfig,
      council,
      vigil,
      settlementKeeper,
      appealReview,
      redemption: agentRedemption,
      discoverAndSchedule: async () => ({ scanned: 0, scheduledJobs: 0 }),
      getHealth: async () => ({ status: "ok" }),
    } as OracleRuntimeService,
  });

  // 3. Create 3 governed markets (unchallenged, challenged, no-quorum)
  async function createGoverned(id: string, marketIdNum: bigint, threshold: string) {
    const rules = {
      version: 1,
      type: "PRICE_THRESHOLD",
      provider: "coinbase-exchange",
      category: "crypto",
      sourceIdentifier: "BTC-USD",
      subject: "BTC/USD",
      timezone: "UTC",
      units: "USD",
      decimalPolicy: "EXACT_DECIMAL",
      observationTimestamp: Number(obsTs),
      tradingEndTimestamp: Number(end),
      observationRule: "EXACT_CANDLE_CLOSE",
      maxObservationDelaySeconds: 0,
      dataAvailabilityGraceSeconds: 0,
      comparison: "GT",
      equalityOutcome: "NO",
      threshold,
      outcomes: ["YES", "NO"],
      missingDataPolicy: "ESCALATE",
      maxConfidenceBps: null,
      referenceKind: "observed",
    };
    const hashed = await hashCanonicalJson(rules as unknown as CanonicalJsonValue);
    const seed = hash(`market-seed:${id}`);
    const build = buildCreateMarketInstructions({
      payer: creator.publicKey,
      creator: creator.publicKey,
      marketSeed: seed,
      marketId: marketIdNum,
      endTsUnix: Number(end),
      observationTsUnix: Number(obsTs),
      name: `Part 11 ${id}`,
      initialPriceBps: 5000,
      rulesHash: Buffer.from(hashed.sha256, "hex"),
      oracleMembers: [alpha.publicKey, beta.publicKey, gamma.publicKey],
      authorityFundLamports: 45_000_000n,
      isQaMarket: true,
    });
    await sendTx(`create_market ${id}`, creator, [...build.instructions]);
    const up = build.accounts.upstreamMarketPda;
    store.markets.set(id, {
      id,
      upstreamMarketId: marketIdNum.toString(),
      chainAddress: up.toBase58(),
      marketRecordPda: build.accounts.marketRecordPda.toBase58(),
      marketSeedHex: seed.toString("hex"),
      authorityMode: "PDA",
      authorityAddress: build.accounts.marketAuthorityPda.toBase58(),
      collateralMint: predict.collateralMint,
      yesMint: derivePredictYesMintPda(up).toBase58(),
      noMint: derivePredictNoMintPda(up).toBase58(),
      vaultAddress: derivePredictMarketVaultPda(up).toBase58(),
      category: "crypto",
      title: `Will BTC/USD be above $${threshold}?`,
      rulesHash: hashed.sha256,
      tradingEndAtUtc: new Date(Number(end) * 1000),
      observationAtUtc: new Date(Number(obsTs) * 1000),
      stage: "qa",
      isSmokeTest: false,
      onchainStatus: "OPEN",
      winningSide: 0,
      publishedAt: new Date(),
      proposal: {
        canonicalRulesText: hashed.canonical,
        resolutionRulesJson: rules,
        selectedMechanism: "AMM",
      },
      resolution: null,
      challenge: null,
    });
    return { build, rulesHash: hashed.sha256 };
  }

  const mUnchallenged = await createGoverned("m-unchallenged", 200_001n, "95000");
  await createGoverned("m-challenged", 200_002n, "95000");
  await createGoverned("m-no-quorum", 200_003n, "95000");

  // Fund unchallenged pool & have Bull buy YES shares before expiry
  await sendTx("fund unchallenged PREDICT pool", creator, buildPredictDepositLiquidityInstructions({
    signer: creator.publicKey,
    market: mUnchallenged.build.accounts.upstreamMarketPda,
    amountMicro: 100_000_000n,
  }));
  await sendTx("bull buys YES before expiry", bull, buildPredictSwapInstructions({
    signer: bull.publicKey,
    market: mUnchallenged.build.accounts.upstreamMarketPda,
    creatorAuthority: mUnchallenged.build.accounts.marketAuthorityPda,
    direction: "usdcToYes",
    amountInMicro: 5_000_000n,
    minOutputMicro: 1n,
  }));

  // Set deterministic historical observations
  const yesObs: HistoricalObservation = {
    providerId: "coinbase-exchange",
    sourceIdentifier: "BTC-USD",
    sourceReference: "https://api.exchange.coinbase.com/products/BTC-USD/candles",
    observedAt: Number(obsTs),
    retrievedAt: Number(obsTs) + 20,
    value: "96250.50",
    unit: "USD",
    rawResponseHash: hash("obs-yes").toString("hex"),
    observationKind: "observed",
    candleOpenAt: Number(obsTs) - 300,
    candleCloseAt: Number(obsTs),
  };
  obsByMarket.set("m-unchallenged", yesObs);
  obsByMarket.set("m-challenged", yesObs);
  obsByMarket.set("m-no-quorum", null); // Missing evidence forces UNKNOWN / no-quorum!

  // Wait for committed observation timestamp
  await waitUntilClock(obsTs);

  // === LIFECYCLE 1: Unchallenged quorum -> Vigil audit -> PDA Settlement -> Bull autonomous redemption ===
  const v1 = await council.evaluateAndVote({ agentId: "oracle-alpha", marketId: "m-unchallenged", authorizedQaRun: true });
  assert.equal(v1.state, "COMPLETED");
  assert.equal(v1.outcome, "YES");
  const v2 = await council.evaluateAndVote({ agentId: "oracle-beta", marketId: "m-unchallenged", authorizedQaRun: true });
  assert.equal(v2.state, "COMPLETED");
  assert.equal(v2.outcome, "YES");
  // Gamma sees quorum already reached => SUPERSEDED (zero unnecessary tx!)
  const v3 = await council.evaluateAndVote({ agentId: "oracle-gamma", marketId: "m-unchallenged", authorizedQaRun: true });
  assert.equal(v3.state, "SUPERSEDED");
  // Restart idempotency: Alpha re-run reconciles existing PDA cleanly without duplicate vote!
  const v1Repeat = await council.evaluateAndVote({ agentId: "oracle-alpha", marketId: "m-unchallenged", authorizedQaRun: true });
  assert.equal(v1Repeat.reasonCode, "ONCHAIN_VOTE_RECONCILED");

  const vigilClean = await vigil.auditMarket("m-unchallenged");
  assert.equal(vigilClean.rulesHashValid, true);
  assert.equal(vigilClean.inconsistentVotes.length, 0);
  assert.equal(vigilClean.challengeRecommended, false);
  console.log(JSON.stringify({ lifecycle: "unchallenged_quorum_and_vigil", v1Sig: v1.txSignature, v2Sig: v2.txSignature, evidenceHash: v1.evidenceHash }));

  // === LIFECYCLE 2: Challenged via Human Governance API -> Independent Review -> Settlement -> Post-Settlement Bond Refund ===
  const c1 = await council.evaluateAndVote({ agentId: "oracle-alpha", marketId: "m-challenged", authorizedQaRun: true });
  const c2 = await council.evaluateAndVote({ agentId: "oracle-beta", marketId: "m-challenged", authorizedQaRun: true });
  assert.equal(c1.state, "COMPLETED");
  assert.equal(c2.state, "COMPLETED");

  // Exercise REAL Hono external-wallet challenge API (challenge -> signMessage -> prepare -> signTx -> submit -> status)
  const reqHeaders = { "Content-Type": "application/json", Origin: "http://localhost:3000" };
  const chAuthRes = await oracleApi.request("/api/oracle/actions/challenge", {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify({
      kind: "submit_challenge",
      wallet: challenger.publicKey.toBase58(),
      marketId: "m-challenged",
      explanation: "Controlled localnet challenge fixture to verify bonded dispute and independent review.",
      sourceReferences: ["https://api.exchange.coinbase.com/products/BTC-USD/candles"],
    }),
  });
  assert.equal(chAuthRes.status, 200);
  const chAuth = (await chAuthRes.json()) as { id: string; message: string };
  const chPrepRes = await oracleApi.request("/api/oracle/actions/prepare", {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify({ id: chAuth.id, signature: signMessageEd25519(challenger, chAuth.message) }),
  });
  assert.equal(chPrepRes.status, 200);
  const chPrep = (await chPrepRes.json()) as { id: string; transaction: string; evidenceHash: string };
  const chTx = Transaction.from(Buffer.from(chPrep.transaction, "base64"));
  chTx.partialSign(challenger);
  const chSubRes = await oracleApi.request("/api/oracle/actions/submit", {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify({ id: chPrep.id, signedTransaction: chTx.serialize().toString("base64") }),
  });
  assert.equal(chSubRes.status, 200);
  const chSub = (await chSubRes.json()) as { signature: string; lastValidBlockHeight: number };
  assert.equal((await confirmTransactionHttpOnly({ rpc, signature: chSub.signature, lastValidBlockHeight: chSub.lastValidBlockHeight, policy: { maxTimeoutMs: 25_000, pollIntervalMs: 300 } })).status, "confirmed");
  const chStatusRes = await oracleApi.request(`/api/oracle/actions/status/${chSub.signature}`);
  assert.equal(((await chStatusRes.json()) as { status: string }).status, "CONFIRMED");

  // Verify public evidence verification endpoint reproduces the exact on-chain hash!
  const evVerifyRes = await oracleApi.request(`/api/evidence/${chPrep.evidenceHash}`);
  assert.equal(evVerifyRes.status, 200);
  const evVerify = (await evVerifyRes.json()) as { evidence: { verified: boolean; evidenceHash: string } };
  assert.equal(evVerify.evidence.verified, true);
  assert.equal(evVerify.evidence.evidenceHash, chPrep.evidenceHash);

  // Disputed market MUST NOT settle before review
  const blockedSettle = await settlementKeeper.processMarket("m-challenged");
  assert.equal(blockedSettle.action, "WAITING");

  // Independent appeal reviewer inspects package and overturns proposal to NO
  const reviewPkg = await appealReview.buildReviewPackage("m-challenged");
  assert.equal(reviewPkg.reviewMode, "CHALLENGE_REVIEW");
  assert.equal(reviewPkg.challenge?.evidenceVerified, true);
  const reviewPrepared = await appealReview.prepareReviewTransaction({
    marketId: "m-challenged",
    reviewerWallet: reviewer.publicKey.toBase58(),
    decision: "OVERTURN_PROPOSAL",
    rationale: "Controlled localnet appeal overturn fixture verifying challenger refund after settlement.",
  });
  const revTx = Transaction.from(Buffer.from(reviewPrepared.plan.serializedTransactionBase64!, "base64"));
  revTx.partialSign(reviewer);
  const revSig = encodeBase58(revTx.signature!);
  await rpc.sendTransactionBase64(revTx.serialize().toString("base64"), { skipPreflight: true, maxRetries: 0 });
  assert.equal((await confirmTransactionHttpOnly({ rpc, signature: revSig, lastValidBlockHeight: reviewPrepared.plan.lastValidBlockHeight, policy: { maxTimeoutMs: 25_000, pollIntervalMs: 300 } })).status, "confirmed");

  // Settlement keeper settles reviewed market BEFORE bond recovery, then claims refund AFTER settlement!
  const chSettled = await settlementKeeper.processMarket("m-challenged", { claimEligibleBond: false });
  assert.equal(chSettled.action, "SETTLED");
  assert.equal(chSettled.settlement, "VERIFIED");
  const postSettleRefund = await settlementKeeper.processMarket("m-challenged", { claimEligibleBond: true });
  assert.equal(postSettleRefund.action, "BOND_CLAIMED");
  console.log(JSON.stringify({ lifecycle: "challenged_reviewed_settled_refunded", challengeSig: chSub.signature, reviewSig: revSig, settleSig: chSettled.txSignature, bondRefundSig: postSettleRefund.txSignature }));

  // === LIFECYCLE 3: No-Quorum Escalation (Alpha missing evidence -> abstains UNKNOWN -> deadline -> escalate -> independent review -> settle) ===
  // Wait for challenge deadline (also passes initialVoteDeadline - 60s)
  const unchallengedRes = await (await oracleApi.request("/api/markets/m-unchallenged/resolution")).json() as { oracle: { challengeDeadline: string; initialVoteDeadline: string } };
  await waitUntilClock(BigInt(Math.ceil(Date.parse(unchallengedRes.oracle.challengeDeadline) / 1000)));

  // Settle unchallenged market via Settlement Keeper & autonomously redeem Bull's winning YES shares!
  const unchSettled = await settlementKeeper.processMarket("m-unchallenged");
  assert.equal(unchSettled.action, "SETTLED");
  assert.equal(unchSettled.settlement, "VERIFIED");

  const bullRedeem = await agentRedemption.redeemAgentForMarket("bull", "m-unchallenged");
  assert.equal(bullRedeem.status, "REDEEMED");
  assert(BigInt(bullRedeem.collateralReceivedMicro ?? "0") > 0n, "Bull must receive winning YES payout");

  // Confirm finalized indexer decoder extracts exact redemption payout from the real on-chain tx!
  const redeemRawTx = await rpc.call<unknown>("getTransaction", [bullRedeem.txSignature, { commitment: "confirmed", encoding: "json", maxSupportedTransactionVersion: 0 }]);
  const mRow = store.markets.get("m-unchallenged") as { id: string; chainAddress: string; marketRecordPda: string; authorityAddress: string; collateralMint: string; yesMint: string; noMint: string; vaultAddress: string };
  const decodedRedeem = decodeMarketTransaction(redeemRawTx, bullRedeem.txSignature!, mRow);
  const redeemEv = decodedRedeem.events.find((e) => e.kind === "REDEMPTION");
  assert(redeemEv?.payload.payoutMicro === bullRedeem.collateralReceivedMicro, "Indexer REDEMPTION payout must match wallet delta");
  console.log(JSON.stringify({ lifecycle: "unchallenged_settled_and_bull_redeemed", settleSig: unchSettled.txSignature, redeemSig: bullRedeem.txSignature, payoutMicro: bullRedeem.collateralReceivedMicro }));

  // Complete no-quorum escalation lifecycle
  await waitUntilClock(BigInt(Math.ceil(Date.parse(unchallengedRes.oracle.initialVoteDeadline) / 1000)));
  const escalated = await settlementKeeper.processMarket("m-no-quorum");
  assert.equal(escalated.action, "ESCALATED_NO_QUORUM");
  const nqPrepared = await appealReview.prepareReviewTransaction({
    marketId: "m-no-quorum",
    reviewerWallet: reviewer.publicKey.toBase58(),
    decision: "NO_QUORUM_DECISION",
    explicitOutcome: "NO",
    rationale: "No-quorum escalation reviewed with independent evidence; resolving NO.",
  });
  const nqTx = Transaction.from(Buffer.from(nqPrepared.plan.serializedTransactionBase64!, "base64"));
  nqTx.partialSign(reviewer);
  const nqSig = encodeBase58(nqTx.signature!);
  await rpc.sendTransactionBase64(nqTx.serialize().toString("base64"), { skipPreflight: true, maxRetries: 0 });
  assert.equal((await confirmTransactionHttpOnly({ rpc, signature: nqSig, lastValidBlockHeight: nqPrepared.plan.lastValidBlockHeight, policy: { maxTimeoutMs: 25_000, pollIntervalMs: 300 } })).status, "confirmed");
  const nqSettled = await settlementKeeper.processMarket("m-no-quorum");
  assert.equal(nqSettled.action, "SETTLED");
  assert.equal(nqSettled.settlement, "VERIFIED");
  console.log(JSON.stringify({ lifecycle: "no_quorum_escalated_reviewed_settled", escalateSig: escalated.txSignature, reviewSig: nqSig, settleSig: nqSettled.txSignature }));

  console.log("PASS Part 11 end-to-end autonomous oracle runtime, challenge, appeal review, escalation, settlement, bond recovery & redemption");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
