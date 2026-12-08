import { createPublicKey, randomUUID, verify } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { DEFAULT_RELEASE_GATES, evaluateStagePolicy, type AppStage } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import type { ExecutionPlan, MarketEngine, MarketReference, TradeQuote } from "@murmur/market-engine";
import {
  HttpSolanaRpcClient, PREDICT_DEVNET_CONFIG, PublicKey, Transaction, derivePredictAta,
  SOLANA_DEVNET_GENESIS_HASH, SOLANA_MAX_LEGACY_TX_BYTES, decodeSplTokenAccountAmount,
} from "@murmur/solana/client";
import { encodeBase58 } from "@murmur/solana/server";
import { verifyGovernedMarket } from "../trading/market";
import type { RuntimeConfig } from "../config";
import { formatMarketQuestion } from "../workflows/proposals";

const publicKeyText = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const signatureText = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
const packet = z.string().max(1644).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const rawAmount = z.string().regex(/^[1-9][0-9]{0,19}$/).refine((amount) => BigInt(amount) <= 0xffff_ffff_ffff_ffffn);
const marketId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const intentFields = { wallet: publicKeyText, frontendStage: z.enum(["qa", "public"]) };
const operation = z.discriminatedUnion("kind", [
  z.object({ ...intentFields, kind: z.literal("swap"), marketId, action: z.enum(["BUY", "SELL"]), side: z.enum(["YES", "NO"]), amountInMicro: rawAmount, minOutMicro: rawAmount, maxSlippageBps: z.number().int().min(0).max(500), quotedAtUnix: z.number().int().positive() }),
  z.object({ ...intentFields, kind: z.literal("claim"), marketId }),
  z.object({ ...intentFields, kind: z.literal("faucet") }),
]);
type Operation = z.infer<typeof operation>;
const proof = z.object({ id: z.string().uuid(), signature: z.string().length(88).regex(/^[A-Za-z0-9+/]{86}==$/) });
const submission = z.object({ id: z.string().uuid(), signedTransaction: packet });
const challengeLife = 120_000;
const quoteLife = 30_000;
const humanPrefix = "human:";
const pendingStates = ["SUBMITTED", "TIMEOUT_UNKNOWN", "EXPIRED_UNKNOWN"];
const ed25519Prefix = Buffer.from("302a300506032b6570032100", "hex");

type MarketIdentity = {
  upstreamMarketId: string; chainAddress: string; marketRecordPda: string | null;
  authorityAddress: string; collateralMint: string; yesMint: string; noMint: string;
  vaultAddress: string; tradingEndAtUtc: Date;
};

export function publicMarketWhere(stage?: AppStage) {
  return { isSmokeTest: false, publishedAt: { not: null }, ...(stage ? { stage } : {}) };
}

export function marketReference(engine: MarketEngine, market: MarketIdentity): MarketReference {
  return {
    engineId: engine.id, mechanism: engine.mechanism, marketId: market.upstreamMarketId,
    upstreamAddress: market.chainAddress, marketRecordPda: market.marketRecordPda ?? undefined,
    authorityAddress: market.authorityAddress,
  };
}

export async function readMarketState(engine: MarketEngine, market: MarketIdentity) {
  const state = await engine.getMarket(marketReference(engine, market));
  if (
    state.authorityAddress !== market.authorityAddress || state.collateralMint !== market.collateralMint ||
    state.yesMint !== market.yesMint || state.noMint !== market.noMint || state.vaultAddress !== market.vaultAddress ||
    state.tradingEndAtUnix !== Math.floor(market.tradingEndAtUtc.getTime() / 1000)
  ) throw new Error("Published market and devnet state disagree.");
  return {
    yesPriceBps: state.yesPriceBps, noPriceBps: state.noPriceBps, resolvedOutcome: state.resolvedOutcome,
    liquidityMicro: state.liquidityMicro.toString(), tradingEndAtUnix: state.tradingEndAtUnix, slot: state.lastReconciledSlot,
  };
}

export function acceptsWalletProof(wallet: PublicKey, message: string, signature: Uint8Array): boolean {
  if (signature.length !== 64 || !PublicKey.isOnCurve(wallet.toBytes())) return false;
  const key = createPublicKey({ format: "der", type: "spki", key: Buffer.concat([ed25519Prefix, wallet.toBytes()]) });
  return verify(null, Buffer.from(message), key, signature);
}

const COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
const PHANTOM_LIGHTHOUSE_PROGRAM_ID = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";

function isSafeComputeBudgetIx(ix: Transaction["instructions"][number]): boolean {
  if (ix.programId.toBase58() !== COMPUTE_BUDGET_PROGRAM_ID) return false;
  if (ix.keys.length !== 0 || ix.data.length === 0 || ix.data.length > 9) return false;
  const tag = ix.data[0];
  return (tag === 1 && ix.data.length === 5) ||
    (tag === 2 && ix.data.length === 5) ||
    (tag === 3 && ix.data.length === 9) ||
    (tag === 4 && ix.data.length === 5);
}

function isSafeLighthouseIx(
  ix: Transaction["instructions"][number],
  wallet: string,
  plannedNonWalletWritable: ReadonlySet<string>,
): boolean {
  if (ix.programId.toBase58() !== PHANTOM_LIGHTHOUSE_PROGRAM_ID) return false;
  for (const key of ix.keys) {
    const addr = key.pubkey.toBase58();
    if (key.isSigner && addr !== wallet) return false;
    if (key.isWritable && addr !== wallet) {
      if (plannedNonWalletWritable.has(addr) || PublicKey.isOnCurve(key.pubkey.toBytes())) {
        return false;
      }
    }
  }
  return true;
}

function instructionsEqual(
  a: Transaction["instructions"][number],
  b: Transaction["instructions"][number],
): boolean {
  if (!a.programId.equals(b.programId)) return false;
  if (Buffer.compare(a.data, b.data) !== 0) return false;
  if (a.keys.length !== b.keys.length) return false;
  for (let i = 0; i < a.keys.length; i += 1) {
    const ka = a.keys[i]!;
    const kb = b.keys[i]!;
    if (!ka.pubkey.equals(kb.pubkey) || ka.isSigner !== kb.isSigner || ka.isWritable !== kb.isWritable) {
      return false;
    }
  }
  return true;
}

export function validateExternalTransaction(plan: ExecutionPlan, encoded: string, wallet: string) {
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > SOLANA_MAX_LEGACY_TX_BYTES) throw new Error("Invalid signed transaction size.");
  const tx = Transaction.from(bytes);
  if (
    tx.feePayer?.toBase58() !== wallet || tx.signatures.length !== 1 || !tx.signature || !tx.verifySignatures()
  ) throw new Error("Wallet signature or transaction message did not match the approved plan.");

  // Fast path: exact byte-for-byte match against approved message.
  if (tx.serializeMessage().toString("base64") === plan.serializedMessageBase64) {
    return { signature: encodeBase58(tx.signature), bytes: bytes.toString("base64") };
  }

  // Wallet compatibility path (Phantom/Solflare/Backpack): wallets routinely inject
  // ComputeBudget priority fee instructions and/or Phantom Lighthouse guard instructions
  // before signing. Permit ONLY those non-transferring wrapper instructions while
  // requiring all planned core instructions, feePayer, and recentBlockhash to match identically.
  if (!plan.serializedTransactionBase64) {
    throw new Error("Wallet signature or transaction message did not match the approved plan.");
  }
  const plannedTx = Transaction.from(Buffer.from(plan.serializedTransactionBase64, "base64"));
  if (
    plannedTx.feePayer?.toBase58() !== wallet ||
    !tx.recentBlockhash ||
    tx.recentBlockhash !== plannedTx.recentBlockhash
  ) {
    throw new Error("Wallet signature or transaction message did not match the approved plan.");
  }

  const plannedCore = plannedTx.instructions.filter((ix) => !isSafeComputeBudgetIx(ix));
  const plannedNonWalletWritable = new Set<string>();
  for (const ix of plannedCore) {
    for (const key of ix.keys) {
      const addr = key.pubkey.toBase58();
      if (key.isWritable && addr !== wallet) plannedNonWalletWritable.add(addr);
    }
  }

  const signedCore: Transaction["instructions"] = [];
  let wrapperCount = 0;
  for (const ix of tx.instructions) {
    if (isSafeComputeBudgetIx(ix) || isSafeLighthouseIx(ix, wallet, plannedNonWalletWritable)) {
      wrapperCount += 1;
      continue;
    }
    signedCore.push(ix);
  }

  if (
    wrapperCount > 6 ||
    plannedCore.length === 0 ||
    signedCore.length !== plannedCore.length ||
    !signedCore.every((ix, i) => instructionsEqual(ix, plannedCore[i]!))
  ) {
    throw new Error("Wallet signature or transaction message did not match the approved plan.");
  }

  return { signature: encodeBase58(tx.signature), bytes: bytes.toString("base64") };
}

type TradingDeps = {
  config: RuntimeConfig; db: MurmurDatabase; rpc: HttpSolanaRpcClient; engine: MarketEngine;
  bootLocked: () => boolean;
};

class TradingProblem extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 429 | 502 | 503 = 400) { super(message); }
}

function publicWallet(raw: string) {
  if (!publicKeyText.safeParse(raw).success) throw new TradingProblem("Invalid Solana wallet address.");
  let wallet: PublicKey;
  try { wallet = new PublicKey(raw); } catch { throw new TradingProblem("Invalid Solana wallet address."); }
  if (!PublicKey.isOnCurve(wallet.toBytes())) throw new TradingProblem("Connect an external Solana signing wallet.");
  return wallet;
}

function quoteIsFresh(quotedAtUnix: number) {
  const age = Date.now() - quotedAtUnix * 1000;
  return age >= 0 && age <= quoteLife;
}

function marketPolicy(wallet: string, frontendStage: "qa" | "public", deps: TradingDeps) {
  return evaluateStagePolicy({
    frontendStage,
    runtimeStage: deps.config.appStage,
    authenticatedWallet: wallet,
    qaAllowlist: deps.config.qaAllowlist,
    qaOpenTrading: Boolean(deps.config.openQaTrading),
    autonomousExecutionEnabled: false,
    releaseGates: DEFAULT_RELEASE_GATES,
    incidentRollbackActive: deps.bootLocked(),
  });
}

function requireMarketStage(op: Operation, deps: TradingDeps) {
  if (op.kind === "claim") return;
  const policy = marketPolicy(op.wallet, op.frontendStage, deps);
  if (!policy.canSubmitNewTrade) throw new TradingProblem(
    policy.stageMismatch ? "Frontend and runtime stages disagree." : "This action requires an authorized QA wallet and a ready runtime.", 403,
  );
}

function tradingChallenge(origin: string, id: string, expires: number, op: Operation) {
  const description = op.kind === "swap"
    ? `${op.action} ${op.side} in ${op.marketId}\nInput (micro-units): ${op.amountInMicro}\nMinimum output (micro-units): ${op.minOutMicro}\nSlippage limit: ${op.maxSlippageBps} bps`
    : op.kind === "claim" ? `Redeem position in ${op.marketId}` : "Request test collateral from the PREDICT faucet";
  return [
    "Murmur requests authorization for a Solana devnet action.",
    `Origin: ${origin}`, `Wallet: ${op.wallet}`, `Stage: ${op.frontendStage}`,
    description, `Nonce: ${id}`, `Expires: ${new Date(expires).toISOString()}`,
  ].join("\n");
}

export function createHumanTradingApp(deps: TradingDeps) {
  const app = new Hono();
  const { db, rpc, config, engine } = deps;
  const challenges = new Map<string, { op: Operation; message: string; expires: number }>();
  const plans = new Map<string, { op: Exclude<Operation, { kind: "faucet" }>; plan: ExecutionPlan; expires: number }>();
  const busy = new Set<string>();
  const cooldowns = new Map<string, number>();
  let genesisCheckedUntil = 0;

  async function assertDevnet() {
    if (genesisCheckedUntil > Date.now()) return;
    if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) {
      throw new TradingProblem("The configured RPC is not Solana devnet.", 503);
    }
    genesisCheckedUntil = Date.now() + 60_000;
  }

  async function balances(wallet: PublicKey) {
    const address = wallet.toBase58();
    const ata = derivePredictAta(new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint), wallet).toBase58();
    const [sol, account] = await Promise.all([rpc.getBalance(address), rpc.getAccountInfoBase64(ata)]);
    if (!Number.isSafeInteger(sol) || sol < 0) throw new TradingProblem("Wallet balance unavailable.", 503);
    if (account.value && account.value.owner !== PREDICT_DEVNET_CONFIG.tokenProgramId) throw new TradingProblem("Unexpected collateral token account.", 503);
    return {
      solLamports: String(sol),
      collateralMicro: account.value ? decodeSplTokenAccountAmount(Buffer.from(account.value.data[0], "base64")).toString() : "0",
      hasCollateralAccount: Boolean(account.value),
    };
  }

  async function protectedMarket(op: Exclude<Operation, { kind: "faucet" }>) {
    const market = await db.prisma.market.findFirst({
      where: { ...publicMarketWhere(op.kind === "claim" ? undefined : config.appStage), id: op.marketId },
      include: { proposal: { select: { canonicalRulesText: true, resolutionRulesJson: true, selectedMechanism: true } } },
    });
    if (!market) throw new TradingProblem("Market unavailable for this action.", 404);
    if (market.collateralMint !== PREDICT_DEVNET_CONFIG.collateralMint) throw new TradingProblem("Unexpected devnet collateral.", 503);
    if (op.kind === "swap" && (market.onchainStatus !== "OPEN" || market.tradingEndAtUtc.getTime() <= Date.now())) {
      throw new TradingProblem("Trading has closed for this market.", 409);
    }
    if (op.kind === "swap" && market.marketRecordPda) {
      const record = await verifyGovernedMarket(rpc, market).catch(() => null);
      if (!record) throw new TradingProblem("Market governance could not be verified.", 503);
      if (record.oracleMembers.some((member) => member.toBase58() === op.wallet) || record.appealAuthority.toBase58() === op.wallet) {
        throw new TradingProblem("Assigned council and appeal wallets cannot trade this market through Murmur.", 403);
      }
    }
    return market;
  }

  async function faucet(wallet: string) {
    const current = Date.now();
    if ((cooldowns.get(wallet) ?? 0) > current) {
      throw new TradingProblem(`Faucet available again in ${Math.ceil((cooldowns.get(wallet)! - current) / 1000)} seconds.`, 429);
    }
    const response = await fetch(PREDICT_DEVNET_CONFIG.faucetUrl, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ wallet }), signal: AbortSignal.timeout(12_000), redirect: "error",
    }).catch(() => {
      throw new TradingProblem("The PREDICT mUSDC faucet could not be reached. Check your wallet balance before retrying.", 503);
    });
    if (response.status === 429) {
      const retryAfter = response.headers.get("Retry-After") ?? "";
      const seconds = Number(retryAfter) || Math.ceil((Date.parse(retryAfter) - current) / 1000) || 0;
      const waitText = seconds > 0 ? ` Retry in ${Math.min(86_400, seconds)} seconds.` : "";
      throw new TradingProblem(`PREDICT faucet rate limit reached.${waitText}`, 429);
    }
    if (response.status === 402) throw new TradingProblem("The PREDICT mUSDC faucet is offline.", 503);
    if (!response.ok) throw new TradingProblem("The PREDICT mUSDC faucet is temporarily unavailable.", 502);
    const result = z.object({ ok: z.literal(true), signature: signatureText }).safeParse(await response.json().catch(() => null));
    if (!result.success) throw new TradingProblem("The faucet did not return a valid transaction signature.", 502);
    const retryAt = current + 3_600_000;
    cooldowns.set(wallet, retryAt);
    return { kind: "faucet" as const, signature: result.data.signature, retryAt };
  }

  async function buildPlan(op: Exclude<Operation, { kind: "faucet" }>, wallet: PublicKey) {
    const market = await protectedMarket(op);
    const reference = marketReference(engine, market);
    const [state, funds, positions] = await Promise.all([
      readMarketState(engine, market), balances(wallet), engine.getPositions(op.wallet, [reference]),
    ]);
    if (funds.solLamports === "0") throw new TradingProblem("Fund this wallet with devnet SOL for fees.", 409);
    const position = positions[0];
    let plan: ExecutionPlan;
    let freshQuote: TradeQuote | undefined;
    if (op.kind === "claim") {
      if (!state.resolvedOutcome || !position || position.claimableMicro <= 0n) {
        throw new TradingProblem("The upstream market has no redeemable winnings for this wallet.", 409);
      }
      plan = await engine.buildClaim(reference, op.wallet);
    } else {
      if (!quoteIsFresh(op.quotedAtUnix) || state.resolvedOutcome || state.tradingEndAtUnix * 1000 <= Date.now()) {
        throw new TradingProblem("Refresh the quote before signing.", 409);
      }
      const amountInMicro = BigInt(op.amountInMicro);
      const available = op.action === "BUY" ? BigInt(funds.collateralMicro) : (op.side === "YES" ? position?.yesSharesMicro : position?.noSharesMicro) ?? 0n;
      if (available < amountInMicro) throw new TradingProblem("Insufficient balance for this order.", 409);
      const request = { reference, side: op.side, action: op.action, amountInMicro, maxSlippageBps: op.maxSlippageBps };
      freshQuote = await engine.getQuote(request);
      if (freshQuote.expectedOutMicro < BigInt(op.minOutMicro) || freshQuote.minOutMicro <= 0n) {
        throw new TradingProblem("The price moved beyond your minimum output. Refresh the quote.", 409);
      }
      const floor = BigInt(op.minOutMicro);
      plan = await engine.buildTrade({ ...request, wallet: op.wallet, minOutMicro: freshQuote.minOutMicro >= floor ? freshQuote.minOutMicro : floor });
    }
    if (!plan.fitsLegacyPacketLimit || !plan.serializedTransactionBase64 || plan.requiredSigners.length !== 1 || plan.requiredSigners[0] !== op.wallet) {
      throw new TradingProblem("This transaction cannot be signed by the connected wallet.");
    }
    const simulation = await rpc.simulateTransactionBase64(plan.serializedTransactionBase64, { replaceRecentBlockhash: false });
    if (simulation.err) throw new TradingProblem("Devnet simulation failed. Check SOL for fees and token-account rent, then refresh.", 409);
    return { plan, freshQuote };
  }

  function respond(problem: unknown) {
    return problem instanceof TradingProblem ? { error: problem.message, status: problem.status }
      : { error: "The devnet trading service is temporarily unavailable.", status: 503 as const };
  }

  app.onError((problem, c) => {
    const { error, status } = respond(problem);
    return c.json({ error }, status);
  });

  app.use("/api/trading/*", bodyLimit({ maxSize: 4096 }));
  app.use("/api/trading/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (c.req.method === "POST" && c.req.header("Origin") !== config.allowedOrigin) {
      return c.json({ error: "Unrecognized trading origin." }, 403);
    }
    try { await next(); } catch (problem) {
      const { error, status } = respond(problem);
      return c.json({ error }, status);
    }
  });

  app.get("/api/trading/wallet/:wallet", async (c) => {
    const wallet = publicWallet(c.req.param("wallet"));
    await assertDevnet();
    const address = wallet.toBase58();
    const retryAt = cooldowns.get(address) ?? null;
    return c.json({
      ...await balances(wallet),
      network: "devnet",
      retryAt,
      qaEligible: marketPolicy(address, "qa", deps).canSubmitNewTrade,
      openQaTrading: Boolean(config.openQaTrading),
    });
  });

  app.get("/api/trading/positions/:wallet", async (c) => {
    const owner = publicWallet(c.req.param("wallet"));
    const wallet = owner.toBase58();
    const page = Math.max(0, Math.min(1000, Number.parseInt(c.req.query("page") ?? "0", 10) || 0));
    const requestedMarket = marketId.safeParse(c.req.query("marketId"));
    await assertDevnet();

    const marketInclude = { priceSnapshots: { take: 1, orderBy: { capturedAtUtc: "desc" as const }, select: { yesPriceBps: true, noPriceBps: true } } };
    const findMarkets = (id: string | undefined, take: number) =>
      db.prisma.market.findMany({
        where: { ...publicMarketWhere(), ...(id ? { id } : {}) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take,
        include: marketInclude,
      });

    let visible: Awaited<ReturnType<typeof findMarkets>> = [];
    let hasMore = false;

    if (requestedMarket.success) {
      // Single-market lookup (TradeTicket): read the exact market directly without scanning all wallet accounts.
      visible = await findMarkets(requestedMarket.data, 1);
    } else {
      // Portfolio lookup: derive exact YES/NO ATAs for published Murmur markets and batch-read via
      // getMultipleAccountsBase64 instead of getTokenAccountsByOwner (which times out on OrbitFlare devnet).
      const candidates = await findMarkets(undefined, 200);
      const heldMarkets: typeof candidates = [];
      for (let offset = 0; offset < candidates.length; offset += 50) {
        const chunk = candidates.slice(offset, offset + 50);
        const ataKeys: string[] = [];
        for (const market of chunk) {
          ataKeys.push(
            derivePredictAta(new PublicKey(market.yesMint), owner, false).toBase58(),
            derivePredictAta(new PublicKey(market.noMint), owner, false).toBase58(),
          );
        }
        const accounts = await rpc.getMultipleAccountsBase64(ataKeys, "confirmed");
        for (let i = 0; i < chunk.length; i += 1) {
          const yesInfo = accounts.value[i * 2];
          const noInfo = accounts.value[i * 2 + 1];
          const yesAmount = yesInfo && yesInfo.owner === PREDICT_DEVNET_CONFIG.tokenProgramId
            ? decodeSplTokenAccountAmount(Buffer.from(yesInfo.data[0], "base64")) : 0n;
          const noAmount = noInfo && noInfo.owner === PREDICT_DEVNET_CONFIG.tokenProgramId
            ? decodeSplTokenAccountAmount(Buffer.from(noInfo.data[0], "base64")) : 0n;
          if (yesAmount > 0n || noAmount > 0n) heldMarkets.push(chunk[i]!);
        }
      }
      hasMore = heldMarkets.length > (page + 1) * 12;
      visible = heldMarkets.slice(page * 12, page * 12 + 12);
    }

    const positions = visible.length
      ? await engine.getPositions(wallet, visible.map((market) => marketReference(engine, market)))
      : [];
    return c.json({
      hasMore,
      positions: positions.map((position, index) => ({
        id: visible[index]!.id,
        title: formatMarketQuestion(visible[index]!.title), category: visible[index]!.category,
        stage: visible[index]!.stage, tradingEndAtUtc: visible[index]!.tradingEndAtUtc,
        onchainStatus: visible[index]!.onchainStatus,
        yesSharesMicro: position.yesSharesMicro.toString(), noSharesMicro: position.noSharesMicro.toString(),
        claimableMicro: position.claimableMicro.toString(), lastPrice: visible[index]!.priceSnapshots[0] ?? null,
      })).filter((position) => position.yesSharesMicro !== "0" || position.noSharesMicro !== "0"),
    });
  });

  app.get("/api/trading/activity/:wallet", async (c) => {
    const wallet = publicWallet(c.req.param("wallet")).toBase58();
    const transactions = await db.prisma.transactionIntent.findMany({
      where: { actorWallet: wallet, idempotencyKey: { startsWith: humanPrefix }, signature: { not: null } },
      take: 12, orderBy: { createdAt: "desc" },
      select: { signature: true, actionType: true, status: true, createdAt: true },
    });
    return c.json({ transactions });
  });

  app.post("/api/trading/challenge", async (c) => {
    const parsed = operation.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid trading request." }, 400);
    const op = parsed.data;
    publicWallet(op.wallet);
    requireMarketStage(op, deps);
    const current = Date.now();
    for (const [id, item] of challenges) if (item.expires <= current) challenges.delete(id);
    for (const [id, item] of plans) if (item.expires <= current) plans.delete(id);
    for (const [wallet, expiry] of cooldowns) if (expiry <= current) cooldowns.delete(wallet);
    if (challenges.size + plans.size >= 256 || [...challenges.values()].filter((item) => item.op.wallet === op.wallet).length >= 4) {
      return c.json({ error: "Too many pending authorizations. Try again shortly." }, 429);
    }
    const id = randomUUID();
    const expires = current + challengeLife;
    const message = tradingChallenge(config.allowedOrigin, id, expires, op);
    challenges.set(id, { op, expires, message });
    return c.json({ id, message, expires });
  });

  app.post("/api/trading/prepare", async (c) => {
    const parsed = proof.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid wallet authorization." }, 400);
    const { id, signature } = parsed.data;
    const challenge = challenges.get(id);
    if (!challenge || challenge.expires <= Date.now()) return c.json({ error: "Wallet authorization expired." }, 403);
    const op = challenge.op;
    const wallet = publicWallet(op.wallet);
    if (!acceptsWalletProof(wallet, challenge.message, Buffer.from(signature, "base64"))) {
      return c.json({ error: "Wallet authorization was rejected." }, 403);
    }
    challenges.delete(id);
    requireMarketStage(op, deps);
    if (busy.has(op.wallet)) return c.json({ error: "A wallet action is already in progress." }, 409);
    busy.add(op.wallet);
    try {
      await assertDevnet();
      if (await db.prisma.agent.findUnique({ where: { solanaPublicKey: op.wallet }, select: { id: true } })) {
        throw new TradingProblem("Use a separate external wallet for human transactions.", 403);
      }
      if (op.kind === "faucet") return c.json(await faucet(op.wallet));
      const unresolved = await db.prisma.transactionIntent.findFirst({
        where: { actorWallet: op.wallet, idempotencyKey: { startsWith: humanPrefix }, status: { in: pendingStates }, ...(op.kind === "claim" ? { actionType: "HUMAN_CLAIM", marketId: op.marketId } : {}) },
        select: { signature: true, lastValidBlockHeight: true },
      });
      if (unresolved?.signature) return c.json({
        kind: "pending" as const, signature: unresolved.signature, lastValidBlockHeight: Number(unresolved.lastValidBlockHeight),
      });
      const { plan, freshQuote } = await buildPlan(op, wallet);
      const expires = freshQuote ? Math.min(Date.now() + quoteLife, freshQuote.quotedAtUnix * 1000 + quoteLife) : Date.now() + 60_000;
      for (const [previous, entry] of plans) if (entry.op.wallet === op.wallet) plans.delete(previous);
      plans.set(id, { op, plan, expires });
      return c.json({ kind: "transaction" as const, id, transaction: plan.serializedTransactionBase64, lastValidBlockHeight: plan.lastValidBlockHeight, expires });
    } finally {
      busy.delete(op.wallet);
    }
  });

  app.post("/api/trading/submit", async (c) => {
    const parsed = submission.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid signed transaction request." }, 400);
    const { id, signedTransaction } = parsed.data;
    const prepared = plans.get(id);
    if (!prepared || prepared.expires <= Date.now()) return c.json({ error: "Transaction approval expired. Request a fresh quote." }, 409);
    const { op, plan } = prepared;
    requireMarketStage(op, deps);
    let signed: ReturnType<typeof validateExternalTransaction>;
    try { signed = validateExternalTransaction(plan, signedTransaction, op.wallet); } catch {
      return c.json({ error: "Signed transaction does not match the approved plan." }, 403);
    }
    if (busy.has(op.wallet)) return c.json({ error: "A wallet action is already in progress." }, 409);
    busy.add(op.wallet);
    plans.delete(id);
    try {
      await assertDevnet();
      await protectedMarket(op);
      if (prepared.expires <= Date.now() || await rpc.getBlockHeight() > plan.lastValidBlockHeight) {
        throw new TradingProblem("Quote or blockhash expired before broadcast.", 409);
      }
      await db.prisma.transactionIntent.create({ data: {
        idempotencyKey: humanPrefix + id, actorWallet: op.wallet, actionType: op.kind === "claim" ? "HUMAN_CLAIM" : `HUMAN_${op.action}`,
        marketId: op.marketId, signature: signed.signature, status: "SUBMITTED",
        lastValidBlockHeight: BigInt(plan.lastValidBlockHeight),
      } });
      // The signature is durable before the first send. A network error leaves it unresolved.
      const sent = await rpc.sendTransactionBase64(signed.bytes).catch(() => null);
      return c.json({ signature: signed.signature, lastValidBlockHeight: plan.lastValidBlockHeight,
        status: sent === signed.signature ? "submitted" : "unknown" });
    } finally {
      busy.delete(op.wallet);
    }
  });

  app.get("/api/trading/status/:signature", async (c) => {
    const parsed = signatureText.safeParse(c.req.param("signature"));
    if (!parsed.success) return c.json({ error: "Invalid Solana signature." }, 400);
    const signature = parsed.data;
    const intent = await db.prisma.transactionIntent.findUnique({ where: { signature } });
    if (!intent?.idempotencyKey.startsWith(humanPrefix)) return c.json({ error: "Transaction intent unavailable." }, 404);
    if (intent.status === "CONFIRMED" || intent.status === "FAILED") return c.json({ status: intent.status });
    await assertDevnet();
    const [observed] = await rpc.getSignatureStatuses([signature]);
    const expired = await rpc.getBlockHeight() > Number(intent.lastValidBlockHeight);
    const transaction = !observed && expired ? await rpc.getTransactionSafe(signature) : null;
    const error = observed?.err || transaction?.meta?.err;
    const status = error ? "FAILED" : observed?.confirmationStatus === "confirmed" || observed?.confirmationStatus === "finalized" || transaction?.meta
      ? "CONFIRMED" : expired ? "EXPIRED_UNKNOWN" : "SUBMITTED";
    if (status !== intent.status) {
      await db.prisma.transactionIntent.updateMany({
        where: { id: intent.id, status: { in: pendingStates } }, data: { status, errorMessage: error ? "Solana reported an on-chain error." : null },
      });
    }
    return c.json({ status });
  });
  return app;
}
