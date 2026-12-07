import { z } from "zod";
import { DEFAULT_RELEASE_GATES, evaluateStagePolicy, type AppStage, type ReleaseReadinessGates } from "@murmur/core";
import { TrustFault } from "@murmur/concordium";
import type { MurmurDatabase, Prisma } from "@murmur/database";
import { CRYPTO_ASSETS, createCoinbaseProvider, createPythProvider, createWeatherProvider } from "@murmur/data-providers";
import { createDefaultMarketEngineRegistry } from "@murmur/market-engine";
import {
  decodeBase64ToBytes, decodeProtocolConfigAccount, deriveProtocolConfigPda, encodeBytesToBase64,
  HttpSolanaRpcClient, MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG as predict, SOLANA_DEVNET_GENESIS_HASH, Transaction,
} from "@murmur/solana/client";
import { deriveSolanaKeypairFromMasterSeed, SolanaTransactionManager } from "@murmur/solana/server";
import type { BootAssertionResult } from "../agents/boot-assertions";
import type { TrustProvider } from "../agents/keeper";
import { marketReference, readMarketState } from "../api/human-trading";
import type { RuntimeConfig } from "../config";
import { indexedMarketWhere } from "../indexer";
import { PrismaTransactionIntentStore } from "../markets/service";
import { MURMUR_QUEUES, type MurmurDurableScheduler } from "../scheduler/boss";
import type { WorkflowConfig } from "../workflows/config";
import { eventSchema } from "../workflows/proposals";
import { workflowLanguageModel } from "../workflows/research";
import type { TradingConfig } from "./config";
import { verifyGovernedMarket } from "./market";
import { edgeAtMinimumOutput, evaluateTradeRisk, tradeOrder, TradeBlocked, TradeRiskRejected } from "./risk";
import { createDecisionModel, recommendationSchema, strategies, traderSchema, type DecisionModel, type Trader } from "./strategy";
import { readTradingWallet } from "./wallet";

const queue = MURMUR_QUEUES.TRADE_EXECUTE;
const marketInclude = { proposal: { include: { sourceEvent: true } }, resolution: { select: { status: true } } } as const;
const payloadSchema = z.object({ marketId: z.string(), stage: z.enum(["qa", "public"]) }).strict();
const resultSchema = z.object({ recommendation: recommendationSchema, decisionId: z.string(), decidedAt: z.string().datetime() });
type Task = NonNullable<Awaited<ReturnType<MurmurDatabase["prisma"]["agentTask"]["findUnique"]>>>;
const recoverable = ["BUDGET_RESERVED", "SIGNING", "SUBMITTED", "CONFIRMED", "RECONCILIATION_REQUIRED"];
const pendingStates = ["SUBMITTED", "TIMEOUT_UNKNOWN", "EXPIRED_UNKNOWN"];
const allocationStates = ["RESERVED", "RECONCILIATION_REQUIRED", "COMMITTED"];
const supportedPrograms = new Set([predict.programId, "ComputeBudget111111111111111111111111111111",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"]);

export function tradeExecutionAllowed(config: RuntimeConfig, stage: AppStage, bootReady: boolean,
  wallet: string, manualQa: boolean, releaseGates: ReleaseReadinessGates = DEFAULT_RELEASE_GATES) {
  const policy = evaluateStagePolicy({ frontendStage: stage, runtimeStage: config.appStage, incidentRollbackActive: !bootReady,
    autonomousExecutionEnabled: config.autonomousExecutionEnabled, releaseGates, qaAllowlist: config.qaAllowlist,
    authenticatedWallet: manualQa ? wallet : null, authorizedQaJob: manualQa });
  return manualQa ? policy.canRunAuthorizedQaJob && policy.canSubmitNewTrade : policy.canRunAutonomousExecution;
}

export function createTradingWorkflow(deps: { db: MurmurDatabase; runtime: RuntimeConfig; config: TradingConfig;
  workflow: WorkflowConfig; boot: BootAssertionResult; keeper: TrustProvider; rpc?: HttpSolanaRpcClient;
  model?: DecisionModel | null; releaseGates?: () => ReleaseReadinessGates }) {
  const { db, runtime, config, workflow, boot, keeper } = deps;
  const rpc = deps.rpc ?? new HttpSolanaRpcClient({ endpoint: runtime.orbitflareRpcUrl });
  const llm = deps.model === undefined ? workflowLanguageModel(workflow) : null;
  const model = deps.model ?? (llm ? createDecisionModel(llm) : null);
  const engine = createDefaultMarketEngineRegistry({ rpc }).resolveOrReject("AMM");
  const manager = new SolanaTransactionManager({ rpc, store: new PrismaTransactionIntentStore(db) });

  async function lock<T>(id: Trader, run: () => Promise<T>) {
    const client = await db.directPool.connect();
    const index = id === "bull" ? 2 : 3;
    let locked = false;
    let broken = false;
    try {
      locked = !!(await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(9010, $1::integer) AS locked", [index])).rows[0]?.locked;
      if (!locked) return;
      return await run();
    } finally {
      if (locked) try { await client.query("SELECT pg_advisory_unlock(9010, $1::integer)", [index]); } catch { broken = true; }
      client.release(broken);
    }
  }

  function utcMidnight() {
    const midnight = new Date();
    midnight.setUTCHours(0, 0, 0, 0);
    return midnight;
  }

  async function identity(agent: Trader) {
    const [row, check] = [await db.prisma.agent.findUniqueOrThrow({ where: { id: agent } }),
      boot.agents.find(({ agentId }) => agentId === agent)];
    if (!row.active || row.kind !== "execution_agent" || row.capability !== "TRADE" || !row.solanaPublicKey ||
        check?.status !== "ok" || check.derivedPublicKey !== row.solanaPublicKey || check.cardSha256 !== row.cardSha256) {
      throw new TradeBlocked("AGENT_IDENTITY_UNAVAILABLE");
    }
    return { row, check, wallet: row.solanaPublicKey };
  }

  async function readMarket(id: string) {
    return db.prisma.market.findFirstOrThrow({
      where: { id, ...indexedMarketWhere(runtime.appStage), onchainStatus: "OPEN", tradingEndAtUtc: { gt: new Date(Date.now() + 90_000) } },
      include: marketInclude,
    });
  }

  async function eligible(market: Awaited<ReturnType<typeof readMarket>>, wallet: string) {
    const [record, state] = await Promise.all([verifyGovernedMarket(rpc, market), readMarketState(engine, market)]);
    if (record.status !== "OPEN" || market.resolution && market.resolution.status !== "OPEN" || state.resolvedOutcome ||
        BigInt(state.liquidityMicro) < config.minLiquidity || record.oracleMembers.some((key) => key.toBase58() === wallet) ||
        record.appealAuthority.toBase58() === wallet) throw new TradeBlocked("MARKET_OR_ROLE_INELIGIBLE");
    return state;
  }

  async function transition(task: Task, status: string, detail: Record<string, string> = {}, resultJson?: Prisma.InputJsonValue) {
    const { marketId, stage } = payloadSchema.parse(task.payloadJson);
    return db.prisma.$transaction(async (tx) => {
      await tx.agentTask.update({ where: { id: task.id }, data: { status, lastError: detail.reason ?? null,
        ...(resultJson ? { resultJson } : {}),
        ...(["HOLD", "REJECTED", "BLOCKED", "FAILED", "EXPIRED", "COMPLETED"].includes(status) ? { completedAt: new Date() } : {}) } });
      const eventId = `trade:workflow:${task.id}:${status}:${detail.reason ?? ""}`;
      await tx.activityEvent.upsert({ where: { eventId }, update: {}, create: { eventId, agentId: task.agentId, marketId, stage,
        txSignature: ["CONFIRMED", "COMPLETED"].includes(status) ? detail.signature : undefined,
        type: `agent.trade_${status.toLowerCase()}`, payloadJson: { status, workflowId: task.id, ...detail } } });
    });
  }

  function reason(error: unknown) {
    return error instanceof TradeBlocked || error instanceof TrustFault ? error.code
      : error instanceof z.ZodError ? "INVALID_STRUCTURED_DECISION" : "DEPENDENCY_UNAVAILABLE";
  }

  async function analyze(agent: Trader) {
    if (!config.analysis || !model) return;
    await lock(agent, async () => {
      if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) throw new TradeBlocked("DEVNET_REQUIRED");
      const identityRow = await identity(agent);
      const count = await db.prisma.agentTask.count({ where: { agentId: agent, jobName: queue, createdAt: { gte: utcMidnight() } } });
      const markets = await db.prisma.market.findMany({ where: { ...indexedMarketWhere(runtime.appStage), onchainStatus: "OPEN",
        category: { in: workflow.weatherEnabled ? ["crypto", "weather"] : ["crypto"] }, tradingEndAtUtc: { gt: new Date(Date.now() + 90_000) } },
        take: 15, orderBy: [{ tradingEndAtUtc: "asc" }, { id: "asc" }], include: marketInclude });
      const interval = (agent === "bull" ? config.bullSeconds : config.bearSeconds) * 1000;
      const window = Math.floor(Date.now() / interval);
      const offset = markets.length ? window % markets.length : 0;
      const selected = [...markets.slice(offset), ...markets.slice(0, offset)];
      for (const market of selected.slice(0, Math.max(0, Math.min(config.maxAnalyses, config.maxDailyAnalyses - count)))) {
        const key = `trade:evaluate:${agent}:${market.id}:${window}`;
        const prior = await db.prisma.agentTask.findUnique({ where: { idempotencyKey: key } });
        if (prior) continue;
        const task = await db.prisma.agentTask.create({ data: { agentId: agent, jobName: queue, idempotencyKey: key,
          status: "DISCOVERED", payloadJson: { marketId: market.id, stage: runtime.appStage }, startedAt: new Date() } });
        try {
          const openMints = markets.flatMap((m) => [m.yesMint, m.noMint]);
          const [state, observed] = await Promise.all([eligible(market, identityRow.wallet), readTradingWallet(rpc, identityRow.wallet, openMints)]);
          const original = eventSchema.safeParse(market.proposal.sourceEvent?.rawPayloadJson);
          if (!original.success) throw new TradeBlocked("COMMITTED_SOURCE_UNAVAILABLE");
          const event = original.data;
          const asset = CRYPTO_ASSETS.find((candidate) => candidate === event.subject);
          const provider = event.providerId === "nws-station" && workflow.weatherEnabled ? createWeatherProvider()
            : event.providerId === "pyth-hermes" && asset && workflow.pythKey ? createPythProvider(workflow.pythUrl, workflow.pythKey, [asset])
              : event.providerId === "coinbase-exchange" && asset ? createCoinbaseProvider([asset]) : null;
          const recent = (await provider?.discoverEvents())?.find(({ sourceIdentifier }) => sourceIdentifier === event.sourceIdentifier);
          if (!recent) throw new TradeBlocked("FRESH_SOURCE_UNAVAILABLE");
          const sources = [recent.reference, recent.historicalCheck, event.reference];
          const [history, trades, memory] = await Promise.all([
            db.prisma.priceSnapshot.findMany({ where: { marketId: market.id, source: "OBSERVED_AMM" }, take: 8,
              orderBy: { capturedAtUtc: "desc" }, select: { yesPriceBps: true, capturedAtUtc: true } }),
            db.prisma.trade.findMany({ where: { marketId: market.id, confirmation: "FINALIZED" }, take: 6,
              orderBy: { executedAtUtc: "desc" }, select: { executedAtUtc: true, direction: true, amountInMicro: true, amountOutMicro: true } }),
            db.prisma.agentMemory.findMany({ where: { agentId: agent, topic: `trading:${market.id}` }, take: 3,
              orderBy: { createdAt: "desc" }, select: { summary: true } }),
          ]);
          await transition(task, "ANALYZING");
          const recommendation = recommendationSchema.parse(await model(agent, {
            rules: { ...(market.proposal.resolutionRulesJson as Record<string, unknown>), sourceUrl: undefined },
            sources: sources.map(({ rawBytesSha256, value, observedAtUtc, unit }) => ({ id: rawBytesSha256, value, observedAtUtc, unit })),
            currentReferenceKind: recent.referenceKind, market: state, history, trades, memory: memory.map(({ summary }) => summary),
            position: { yesSharesRaw: (observed.holdings.get(market.yesMint) ?? 0n).toString(),
              noSharesRaw: (observed.holdings.get(market.noMint) ?? 0n).toString() },
            budget: { collateralMicro: observed.collateral.toString(), solLamports: observed.sol.toString(),
              maxTradeMicro: config.maxTrade.toString(), maxExposureMicro: config.maxExposure.toString(), maxDailyMicro: config.maxDaily.toString(),
              minEdgeBps: config.edgeBps, maxSlippageBps: config.slippageBps },
          }));
          if (recommendation.evidenceIds.some((id) => !sources.some(({ rawBytesSha256 }) => id === rawBytesSha256))) {
            throw new TradeBlocked("MODEL_EVIDENCE_MISMATCH");
          }
          const order = tradeOrder(recommendation);
          let previewEdgeBps: number | null = null;
          if (order && order.amount <= (order.action === "BUY" ? config.maxTrade : observed.holdings.get(order.side === "YES" ? market.yesMint : market.noMint) ?? 0n)) {
            const quote = await engine.getQuote({ reference: marketReference(engine, market), side: order.side,
              action: order.action, amountInMicro: order.amount, maxSlippageBps: config.slippageBps }).catch(() => null);
            if (quote && quote.minOutMicro > 0n) previewEdgeBps = Number(edgeAtMinimumOutput(recommendation, order, quote.minOutMicro));
          }
          const decision = await db.prisma.$transaction(async (tx) => {
            const decision = await tx.agentDecision.create({ data: { agentId: agent, marketId: market.id,
              decisionType: strategies[agent].version, action: recommendation.action, rationale: recommendation.publicRationale,
              estimatedProbBps: recommendation.estimatedYesProbabilityBps, policyApproved: false } });
            await tx.agentMemory.create({ data: { agentId: agent, topic: `trading:${market.id}`,
              summary: `${recommendation.action} at estimated YES ${recommendation.estimatedYesProbabilityBps} bps.`,
              metadataJson: { decisionId: decision.id, evidenceIds: recommendation.evidenceIds } } });
            await tx.agentTask.update({ where: { id: task.id }, data: { resultJson: { recommendation, decisionId: decision.id,
              decidedAt: new Date().toISOString(), marketYesPriceBps: state.yesPriceBps, previewEdgeBps } } });
            return decision;
          });
          await transition(task, recommendation.action === "HOLD" ? "HOLD" : "DECISION_CREATED",
            { decisionId: decision.id });
        } catch (error) {
          await transition(task, "HOLD", { reason: reason(error) });
        }
      }
    });
  }

  async function reconcile(task: Task, key: string, marketId: string) {
    const prior = await db.prisma.transactionIntent.findUnique({ where: { idempotencyKey: key } });
    if (!prior?.signature) {
      await db.prisma.treasuryAllocation.updateMany({ where: { idempotencyKey: key, status: "RESERVED" }, data: { status: "RELEASED" } });
      await transition(task, "BLOCKED", { reason: "UNSUBMITTED_RESERVATION_RELEASED" });
      return;
    }
    const outcome = await manager.reconcilePrior(key);
    if (outcome === "unknown") {
      await db.prisma.treasuryAllocation.updateMany({ where: { idempotencyKey: key }, data: { status: "RECONCILIATION_REQUIRED" } });
      await transition(task, "RECONCILIATION_REQUIRED", { reason: "ORIGINAL_SIGNATURE_PENDING" });
      return;
    }
    if (outcome === "failed") {
      await db.prisma.treasuryAllocation.updateMany({ where: { idempotencyKey: key }, data: { status: "RELEASED" } });
      await transition(task, "FAILED", { reason: "CHAIN_REJECTED" });
      return;
    }
    await db.prisma.treasuryAllocation.updateMany({ where: { idempotencyKey: key },
      data: { status: "COMMITTED", txSignature: prior.signature } });
    await transition(task, "CONFIRMED", { signature: prior.signature });
    // The indexer maintains archival proof independently of the trade job.
    const indexed = await db.prisma.trade.findFirst({ where: { marketId, agentId: task.agentId, signature: prior.signature,
      confirmation: "FINALIZED" } });
    if (indexed) await transition(task, "COMPLETED", { signature: prior.signature, direction: indexed.direction });
  }

  async function execute(taskId: string, manualQa = false) {
    const candidate = await db.prisma.agentTask.findUnique({ where: { id: taskId } });
    if (candidate?.jobName !== queue) throw new TradeBlocked("INVALID_TRADE_TASK");
    const agent = traderSchema.parse(candidate.agentId);
    await lock(agent, async () => {
      const task = await db.prisma.agentTask.findUniqueOrThrow({ where: { id: taskId } });
      const payload = payloadSchema.parse(task.payloadJson);
      if (payload.stage !== runtime.appStage) throw new TradeBlocked("STAGE_MISMATCH");
      if (["DISCOVERED", "ANALYZING", "POLICY_VALIDATING", "DECISION_CREATED", "BLOCKED"].includes(task.status) &&
          task.updatedAt.getTime() < Date.now() - 120_000) {
        await transition(task, "EXPIRED", { reason: "UNSIGNED_DECISION_EXPIRED" });
        return;
      }
      const parsed = resultSchema.safeParse(task.resultJson);
      if (!parsed.success) return;
      const { recommendation: decision, decisionId, decidedAt } = parsed.data;
      const key = `trade:${agent}:${decisionId}`;
      if (recoverable.includes(task.status)) { await reconcile(task, key, payload.marketId); return; }
      if (!["DECISION_CREATED", "BLOCKED"].includes(task.status) || !tradeOrder(decision)) return;
      if (Date.now() - Date.parse(decidedAt) > 70_000) { await transition(task, "EXPIRED", { reason: "DECISION_EXPIRED" }); return; }
      const order = tradeOrder(decision)!;
      try {
        const trader = await identity(agent);
        const bootReady = boot.mode === "verified_ready" && boot.signingEnabled;
        const allowed = () => tradeExecutionAllowed(runtime, payload.stage, bootReady, trader.wallet, manualQa, deps.releaseGates?.());
        if (!allowed()) throw new TradeBlocked("AUTONOMOUS_EXECUTION_DISABLED_OR_GATED");
        if (!config.indexing) throw new TradeBlocked("INDEXER_REQUIRED_FOR_EXECUTION");
        if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) throw new TradeBlocked("DEVNET_REQUIRED");
        const [protocol] = deriveProtocolConfigPda();
        const protocolAccount = (await rpc.getAccountInfoBase64(protocol.toBase58())).value;
        if (protocolAccount?.owner !== MURMUR_PROGRAM_ID) throw new TradeBlocked("MURMUR_CONFIG_UNAVAILABLE");
        const protocolState = decodeProtocolConfigAccount(decodeBase64ToBytes(protocolAccount.data[0]));
        if ([protocolState.attester, protocolState.treasuryWallet, protocolState.appealAuthority].some((k) => k.toBase58() === trader.wallet)) {
          throw new TradeBlocked("SIGNER_ROLE_CONFLICT");
        }
        const verified = await keeper.verifyCapability(agent, "TRADE");
        if (verified.toBase58() !== trader.wallet) throw new TradeBlocked("SIGNER_MISMATCH");
        const market = await readMarket(payload.marketId);
        const checkpoint = await db.prisma.marketIndexCheckpoint.findUnique({ where: { marketId: market.id },
          select: { status: true, checkedAtUtc: true } });
        if (!checkpoint || ["RPC_HISTORY_UNAVAILABLE", "HISTORY_GAP"].includes(checkpoint.status) ||
            Date.now() - checkpoint.checkedAtUtc.getTime() > Math.max(300, config.indexSeconds * 3) * 1000) {
          throw new TradeBlocked("MARKET_INDEX_UNAVAILABLE");
        }
        const openMarkets = await db.prisma.market.findMany({
          where: { isSmokeTest: false, publishedAt: { not: null }, onchainStatus: "OPEN" },
          select: { yesMint: true, noMint: true },
          take: 45,
        });
        const openMints = [market.yesMint, market.noMint, ...openMarkets.flatMap((m) => [m.yesMint, m.noMint])];
        const [state, balance] = await Promise.all([eligible(market, trader.wallet), readTradingWallet(rpc, trader.wallet, openMints)]);
        const ref = marketReference(engine, market);
        const quote = await engine.getQuote({ reference: ref, side: order.side, action: order.action,
          amountInMicro: order.amount, maxSlippageBps: config.slippageBps });
        const plan = await engine.buildTrade({ reference: ref, side: order.side, action: order.action, amountInMicro: order.amount,
          maxSlippageBps: config.slippageBps, minOutMicro: quote.minOutMicro, wallet: trader.wallet, idempotencyKey: key });
        const bundle = Transaction.from(Buffer.from(plan.serializedTransactionBase64 ?? "", "base64"));
        const programs = bundle.instructions.map((ix) => ix.programId.toBase58());
        if (!plan.fitsLegacyPacketLimit || bundle.feePayer?.toBase58() !== trader.wallet || bundle.signatures.length !== 1 ||
            programs.some((p) => !supportedPrograms.has(p)) || programs.filter((p) => p === predict.programId).length !== 1 ||
            !bundle.instructions.find((ix) => ix.programId.toBase58() === predict.programId)?.keys.some((k) => k.pubkey.toBase58() === market.chainAddress)) {
          throw new TradeBlocked("TRADE_PLAN_INVALID");
        }
        const [fee, rent] = await Promise.all([rpc.call<{ value: number | null }>("getFeeForMessage",
          [encodeBytesToBase64(bundle.serializeMessage()), { commitment: "confirmed" }]), rpc.getMinimumBalanceForRentExemption(165)]);
        const atas = bundle.instructions.filter((ix) => ix.programId.toBase58() === "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
          .map((ix) => ix.keys[1]!.pubkey.toBase58());
        const accounts = await rpc.getMultipleAccountsBase64(atas);
        if (fee.value === null || !Number.isSafeInteger(fee.value)) throw new TradeBlocked("FEE_UNAVAILABLE");
        const requiredSol = BigInt(fee.value) + BigInt(rent) * BigInt(accounts.value.filter((account) => !account).length);
        const outcomeMint = order.side === "YES" ? market.yesMint : market.noMint;
        const heldMarket = (balance.holdings.get(market.yesMint) ?? 0n) + (balance.holdings.get(market.noMint) ?? 0n);
        const mints = [...balance.holdings.keys()].filter((mint) => mint !== predict.collateralMint);
        const grandfathered = await db.prisma.market.count({ where: { isSmokeTest: false, onchainStatus: "OPEN",
          OR: [{ yesMint: { in: mints } }, { noMint: { in: mints } }] } });
        await transition(task, "POLICY_VALIDATING");
        await db.prisma.$transaction(async (tx) => {
          const [allocations, unresolved, last] = await Promise.all([
            tx.treasuryAllocation.findMany({ where: { agentId: agent,
              idempotencyKey: { startsWith: `trade:${agent}:`, not: key }, status: { in: allocationStates },
              OR: [{ createdAt: { gte: utcMidnight() } }, { status: { in: ["RESERVED", "RECONCILIATION_REQUIRED"] } }] } }),
            tx.transactionIntent.count({ where: { actorAgentId: agent, actionType: "AGENT_TRADE", status: { in: pendingStates } } }),
            tx.transactionIntent.findFirst({ where: { actorAgentId: agent, actionType: "AGENT_TRADE", status: "CONFIRMED" },
              orderBy: { updatedAt: "desc" }, select: { updatedAt: true } }),
          ]);
          const live = allocations.filter((row) => row.status !== "COMMITTED");
          const collateral = live.filter((row) => row.asset === "mUSDC");
          const add = (rows: typeof allocations) => rows.reduce((total, row) => total + BigInt(row.amountMicro), 0n);
          const risk = evaluateTradeRisk({ config, decision, quote, now: Math.floor(Date.now() / 1000), marketEnd: state.tradingEndAtUnix,
            liquidity: BigInt(state.liquidityMicro), walletCollateral: balance.collateral, walletSol: balance.sol, requiredSol,
            ownedShares: balance.holdings.get(outcomeMint) ?? 0n, heldMarketShares: heldMarket, openPositions: grandfathered,
            occupiedMarket: heldMarket > 0n, pendingExposure: 0n, reservedCollateral: add(collateral),
            confirmedToday: add(allocations.filter((row) => row.createdAt >= utcMidnight() && row.asset === "mUSDC" && row.status === "COMMITTED")),
            reservedToday: add(collateral), dailyLimit: BigInt(trader.row.dailySpendCapMicro), tradeLimit: BigInt(trader.row.maxTradeMicro),
            latestTradeAt: last ? Math.floor(last.updatedAt.getTime() / 1000) : null, unresolved: unresolved > 0 || live.length > 0 });
          await tx.treasuryAllocation.upsert({ where: { idempotencyKey: key },
            create: { agentId: agent, marketId: market.id, idempotencyKey: key, status: "RESERVED",
              asset: order.action === "BUY" ? "mUSDC" : outcomeMint, amountMicro: order.amount.toString() },
            update: { status: "RESERVED" } });
          await tx.agentDecision.update({ where: { id: decisionId }, data: { policyApproved: true, policyReason: `EDGE_${risk.edgeBps}_BPS` } });
          await tx.agentTask.update({ where: { id: task.id }, data: { status: "BUDGET_RESERVED" } });
        });
        const signer = deriveSolanaKeypairFromMasterSeed(runtime.agentMasterSeedBase64!, trader.check.derivationIndex,
          runtime.agentDerivationVersion).keypair;
        if (!signer.publicKey.equals(verified)) throw new TradeBlocked("SIGNER_MISMATCH");
        await transition(task, "SIGNING");
        await manager.executeIdempotent({ idempotencyKey: key, actorAgentId: agent, actorWallet: trader.wallet,
          actionType: "AGENT_TRADE", marketId: market.id, instructions: bundle.instructions, feePayer: signer,
          metadata: { decisionId, action: decision.action, amount: order.amount.toString(), minOut: quote.minOutMicro.toString() },
          beforeSign: async () => {
            if (!allowed() || Date.now() - quote.quotedAtUnix * 1000 > 20_000 ||
                Date.now() - Date.parse(decidedAt) > 70_000) throw new TradeBlocked("TRADE_AUTHORIZATION_OR_QUOTE_EXPIRED");
            const same = await keeper.verifyCapability(agent, "TRADE");
            if (!same.equals(signer.publicKey)) throw new TradeBlocked("SIGNER_MISMATCH");
            const fresh = await eligible(await readMarket(market.id), trader.wallet);
            if (fresh.tradingEndAtUnix <= Math.floor(Date.now() / 1000) + 90 || Date.now() - quote.quotedAtUnix * 1000 > 20_000) {
              throw new TradeBlocked("MARKET_OR_QUOTE_EXPIRED");
            }
          }, confirmationPolicy: { maxTimeoutMs: 30_000 },
        });
        await reconcile(task, key, market.id);
      } catch (error) {
        const prior = await db.prisma.transactionIntent.findUnique({ where: { idempotencyKey: key } });
        if (prior?.signature) {
          await transition(task, "RECONCILIATION_REQUIRED", { reason: "SIGNED_OPERATION_PENDING" });
          return;
        }
        await db.prisma.treasuryAllocation.updateMany({ where: { idempotencyKey: key, status: "RESERVED" }, data: { status: "RELEASED" } });
        await db.prisma.agentDecision.update({ where: { id: decisionId }, data: { policyApproved: false, policyReason: reason(error) } });
        await transition(task, error instanceof TradeRiskRejected ? "REJECTED" : "BLOCKED", { reason: reason(error) });
      }
    });
  }

  async function queueDue(scheduler: MurmurDurableScheduler) {
    const jobs = await db.prisma.agentTask.findMany({ where: { jobName: queue, status: { in: recoverable },
      payloadJson: { path: ["stage"], equals: runtime.appStage } }, take: 12, orderBy: { updatedAt: "asc" }, select: { id: true } });
    for (const { id } of jobs) await scheduler.enqueueDeduplicated(queue, id, { id });
    const expired = await db.prisma.agentTask.findMany({ where: { jobName: queue,
      status: { in: ["DISCOVERED", "ANALYZING", "POLICY_VALIDATING", "DECISION_CREATED", "BLOCKED"] },
      updatedAt: { lt: new Date(Date.now() - 120_000) }, payloadJson: { path: ["stage"], equals: runtime.appStage } },
      take: 12, orderBy: { updatedAt: "asc" }, select: { id: true } });
    for (const { id } of expired) await scheduler.enqueueDeduplicated(queue, id, { id });
  }
  return { analyze, execute, queueDue };
}

export async function registerAgentTrading(deps: Parameters<typeof createTradingWorkflow>[0], scheduler: MurmurDurableScheduler) {
  const workflow = createTradingWorkflow(deps);
  await scheduler.registerWorker<{ id: string }>(queue, async (jobs) => {
    for (const job of jobs) await workflow.execute(job.data.id);
  });
  await scheduler.registerWorker(MURMUR_QUEUES.TRADE_RECOVER, async () => { await workflow.queueDue(scheduler); });
  await scheduler.boss.schedule(MURMUR_QUEUES.TRADE_RECOVER, "* * * * *");
  for (const [agent, name, seconds] of [["bull", MURMUR_QUEUES.TRADE_BULL, deps.config.bullSeconds],
    ["bear", MURMUR_QUEUES.TRADE_BEAR, deps.config.bearSeconds]] as const) {
    if (!deps.config.analysis) { await scheduler.boss.unschedule(name); continue; }
    await scheduler.registerWorker(name, async () => {
      await workflow.analyze(agent);
      if (!deps.runtime.autonomousExecutionEnabled) return;
      const tasks = await deps.db.prisma.agentTask.findMany({ where: { jobName: queue, agentId: agent, status: "DECISION_CREATED",
        updatedAt: { gt: new Date(Date.now() - 70_000) } }, take: deps.config.maxAnalyses, orderBy: { updatedAt: "desc" }, select: { id: true } });
      for (const { id } of tasks) await scheduler.enqueueDeduplicated(queue, id, { id });
    });
    await scheduler.boss.schedule(name, `*/${seconds / 60} * * * *`);
  }
}
