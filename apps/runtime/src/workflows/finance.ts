import { createHash } from "node:crypto";
import { TrustFault } from "@murmur/concordium";
import { AGENT_CAPABILITY_BITS, DEFAULT_RELEASE_GATES, evaluateStagePolicy, hashCanonicalJson, type AppStage,
  type CanonicalJsonValue, type ReleaseReadinessGates } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { deriveDeterministicMarketIdFromSeed } from "@murmur/market-engine";
import {
  HttpSolanaRpcClient, MURMUR_ACCOUNT_SIZES, MURMUR_AUTHORITY_MODE, MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG,
  PublicKey, SOLANA_DEVNET_GENESIS_HASH, Transaction, buildCreateMarketInstructions, buildPredictDepositLiquidityInstructions,
  decodeBase64ToBytes, decodeProtocolConfigAccount, decodeSplTokenAccountAmount,
  derivePredictAta, deriveProtocolConfigPda, encodeBytesToBase64,
  estimateCreateMarketAuthorityRentLamports, fitSplitPayerMarketName, hexToFixedBytes32, type TransactionInstruction,
} from "@murmur/solana/client";
import { deriveSolanaKeypairFromMasterSeed } from "@murmur/solana/server";
import type { BootAssertionResult } from "../agents/boot-assertions";
import type { TrustProvider } from "../agents/keeper";
import type { RuntimeConfig } from "../config";
import { GovernedMarketService } from "../markets/service";
import type { FinancialWorkflow } from "./index";
import { MIN_TRADE_LEAD_SECONDS, validateEvent, eventSchema, POLICY_VERSION, WorkflowBlocked } from "./proposals";
import { MIN_MARKET_LIQUIDITY_MICRO, type WorkflowConfig } from "./config";

const financeLock = 714017;
const reserveLock = 714018;
const activeAllocations = ["RESERVED", "RECONCILIATION_REQUIRED"];
const countedAllocations = [...activeAllocations, "COMMITTED", "CONFIRMED"];
const marketCreationWindowMs = 3_600_000;
const agentRoles = [
  { id: "atlas", capability: AGENT_CAPABILITY_BITS.CREATE, capabilityName: "CREATE" },
  { id: "mint", capability: AGENT_CAPABILITY_BITS.FUND, capabilityName: "FUND" },
  { id: "oracle-alpha", capability: AGENT_CAPABILITY_BITS.VOTE, capabilityName: "VOTE" },
  { id: "oracle-beta", capability: AGENT_CAPABILITY_BITS.VOTE, capabilityName: "VOTE" },
  { id: "oracle-gamma", capability: AGENT_CAPABILITY_BITS.VOTE, capabilityName: "VOTE" },
] as const;

export function checkAutonomousReadiness(input: {
  runtimeStage: AppStage; stage: AppStage; enabled: boolean; bootReady: boolean; releaseGates: ReleaseReadinessGates;
  authorizedQaJob?: boolean;
}) {
  const decision = evaluateStagePolicy({ frontendStage: input.stage, runtimeStage: input.runtimeStage,
    autonomousExecutionEnabled: input.enabled, incidentRollbackActive: !input.bootReady, releaseGates: input.releaseGates,
    authorizedQaJob: input.authorizedQaJob });
  if (decision.stageMismatch) throw new WorkflowBlocked("STAGE_MISMATCH");
  if (!input.enabled) throw new WorkflowBlocked("AUTONOMOUS_EXECUTION_DISABLED");
  if (!input.bootReady) throw new WorkflowBlocked("BOOT_INTEGRITY_LOCKED");
  if (!decision.releaseReadinessPassed) throw new WorkflowBlocked("TRUST_AND_SETTLEMENT_GATES_PENDING");
  if (!decision.canRunAutonomousExecution && !decision.canRunAuthorizedQaJob) throw new WorkflowBlocked("STAGE_DISALLOWS_SCHEDULED_EXECUTION");
}

function keys(proposalId: string, canonicalKey: string) {
  return { createSol: `part07:budget:${proposalId}:SOL_CREATE`, fundSol: `part07:budget:${proposalId}:SOL_FUND`,
    fund: `market:fund:${proposalId}`, create: `market:create:${canonicalKey}` };
}
const sum = (rows: readonly { amountMicro: string }[]) => rows.reduce((total, row) => total + BigInt(row.amountMicro), 0n);

function openMarketFilter(now: Date) {
  return { tradingEndAtUtc: { gt: now }, onchainStatus: "OPEN", isSmokeTest: false };
}

function marketCapacityReason(open: number, hourly: number, config: WorkflowConfig) {
  if (open >= config.maxActiveMarkets) return "ACTIVE_MARKET_LIMIT";
  if (hourly >= config.maxMarketsPerHour) return "MARKET_HOURLY_LIMIT";
  return null;
}

export function isMarketCapacityReason(reason: string | null | undefined) {
  return reason === "ACTIVE_MARKET_LIMIT" || reason === "MARKET_HOURLY_LIMIT" || reason === "MARKET_RATE_LIMIT";
}

export function checkBudget(input: {
  amount: bigint; solCost: bigint; collateralBalance: bigint; solBalance: bigint;
  reservedCollateral: bigint; reservedSol: bigint; dailyCollateral: bigint; dailySol: bigint;
  collateralCap: bigint; solCap: bigint;
}) {
  if (input.amount <= 0n || input.solCost <= 0n || input.amount + input.reservedCollateral > input.collateralBalance ||
      input.solCost + input.reservedSol > input.solBalance) throw new WorkflowBlocked("INSUFFICIENT_TREASURY_BALANCE");
  if (input.amount + input.dailyCollateral > input.collateralCap || input.solCost + input.dailySol > input.solCap) {
    throw new WorkflowBlocked("DAILY_TREASURY_LIMIT");
  }
}

export function createFinancialWorkflow(input: {
  db: MurmurDatabase; runtime: RuntimeConfig; config: WorkflowConfig; boot: BootAssertionResult;
  rpc?: HttpSolanaRpcClient;
  keeper: TrustProvider;
  releaseGates?: () => ReleaseReadinessGates;
  authorizedQaJob?: boolean;
}) : FinancialWorkflow {
  const { db, config, runtime, boot, keeper } = input;
  const authorizedQaJob = Boolean(input.authorizedQaJob);
  const rpc = input.rpc ?? new HttpSolanaRpcClient({ endpoint: runtime.orbitflareRpcUrl });
  // Future trust and settlement parts must supply validated release evidence through the central policy.
  const releaseGates = input.releaseGates ?? (() => DEFAULT_RELEASE_GATES);
  const marketService = new GovernedMarketService({ db, rpc, appStage: runtime.appStage, qaAllowlist: runtime.qaAllowlist, releaseGates });

  async function checkTrust(stage: AppStage) {
    checkAutonomousReadiness({ stage, runtimeStage: runtime.appStage, enabled: runtime.autonomousExecutionEnabled,
      bootReady: boot.mode === "verified_ready" && boot.signingEnabled, releaseGates: releaseGates(), authorizedQaJob });
    if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) throw new WorkflowBlocked("DEVNET_REQUIRED");
    const [protocol] = deriveProtocolConfigPda();
    const [{ value: program }, { value: configuration }, records] = await Promise.all([
      rpc.getAccountInfoBase64(MURMUR_PROGRAM_ID), rpc.getAccountInfoBase64(protocol.toBase58()),
      db.prisma.agent.findMany({ where: { id: { in: agentRoles.map(({ id }) => id) } } }),
    ]);
    if (!program?.executable || configuration?.owner !== MURMUR_PROGRAM_ID) throw new WorkflowBlocked("MURMUR_CONFIG_UNAVAILABLE");
    const protocolState = decodeProtocolConfigAccount(decodeBase64ToBytes(configuration.data[0]));
    if (protocolState.creationPaused || protocolState.authorityMode !== MURMUR_AUTHORITY_MODE.PDA ||
        protocolState.upstreamProgram.toBase58() !== PREDICT_DEVNET_CONFIG.programId ||
        protocolState.collateralMint.toBase58() !== PREDICT_DEVNET_CONFIG.collateralMint ||
        protocolState.tokenProgram.toBase58() !== PREDICT_DEVNET_CONFIG.tokenProgramId ||
        BigInt(config.oraclePolicy.challengeWindowSeconds) < protocolState.minChallengeWindowSeconds ||
        BigInt(config.oraclePolicy.challengeWindowSeconds) > protocolState.maxChallengeWindowSeconds) throw new WorkflowBlocked("GOVERNANCE_CONFIG_MISMATCH");
    const verified = await Promise.all(agentRoles.map(async (role) => {
      const agent = records.find(({ id }) => id === role.id);
      const check = boot.agents.find(({ agentId }) => agentId === role.id);
      if (!agent || check?.status !== "ok") throw new WorkflowBlocked("BOOT_IDENTITY_MISMATCH");
      try {
        const wallet = await keeper.verifyCapability(role.id, role.capabilityName);
        if (wallet.toBase58() !== check.derivedPublicKey) throw new WorkflowBlocked("SIGNER_MISMATCH");
        return { wallet, check, spendCap: BigInt(agent.dailySpendCapMicro) };
      } catch (error) {
        if (error instanceof WorkflowBlocked) throw error;
        throw new WorkflowBlocked(error instanceof TrustFault ? error.code : "AGENT_TRUST_MISSING_OR_STALE");
      }
    }));
    return { atlas: verified[0]!, mint: verified[1]!, oracles: [verified[2]!.wallet, verified[3]!.wallet, verified[4]!.wallet] as const,
      maxAuthorityRent: protocolState.maxAuthorityFundLamports };
  }

  async function readProposal(proposalId: string) {
    return db.prisma.marketProposal.findUniqueOrThrow({ where: { id: proposalId }, include: { sourceEvent: true, market: true } });
  }

  async function validateProposalForFinance(proposalId: string, stage: AppStage, allowPast = false) {
    const trust = await checkTrust(stage);
    const proposal = await readProposal(proposalId);
    if (!proposal.sourceEvent || proposal.policyVersion !== POLICY_VERSION || proposal.selectedMechanism !== "AMM" ||
        proposal.proposerAgentId !== "atlas" || !["APPROVED", "CREATED", "PUBLISHED"].includes(proposal.status) ||
        (!allowPast && proposal.tradingEndAtUtc.getTime() <= Date.now())) throw new WorkflowBlocked("PROPOSAL_NOT_EXECUTABLE");
    if (!proposal.market?.publishedAt && BigInt(proposal.liquidityMicro) < BigInt(MIN_MARKET_LIQUIDITY_MICRO)) {
      throw new WorkflowBlocked("LIQUIDITY_BELOW_MINIMUM");
    }
    const event = eventSchema.parse(proposal.sourceEvent.rawPayloadJson);
    const verifiedRules = await hashCanonicalJson(proposal.resolutionRulesJson as CanonicalJsonValue);
    const savedPolicy = (proposal.resolutionRulesJson as { challengePolicy?: CanonicalJsonValue })?.challengePolicy;
    const governancePolicy = await hashCanonicalJson(config.oraclePolicy);
    if (verifiedRules.sha256 !== proposal.rulesHash || verifiedRules.canonical !== proposal.canonicalRulesText ||
        Date.parse(event.tradingEndAtUtc) !== proposal.tradingEndAtUtc.getTime() ||
        Date.parse(event.observationTimestampUtc) !== proposal.observationAtUtc.getTime() ||
        (await hashCanonicalJson(savedPolicy ?? null)).sha256 !== governancePolicy.sha256) throw new WorkflowBlocked("PROPOSAL_RULE_MISMATCH");
    return { trust, proposal, event };
  }

  async function getSolCosts(proposal: Awaited<ReturnType<typeof readProposal>>, trust: Awaited<ReturnType<typeof checkTrust>>) {
    const marketSeed = createHash("sha256").update(proposal.canonicalKey, "utf8").digest();
    const [rent, registrationRent, lpRent, block] = await Promise.all([
      estimateCreateMarketAuthorityRentLamports(rpc, { maxLamports: trust.maxAuthorityRent }),
      rpc.getMinimumBalanceForRentExemption(MURMUR_ACCOUNT_SIZES.marketRecord),
      rpc.getMinimumBalanceForRentExemption(145), rpc.getLatestBlockhash("confirmed"),
    ]);
    if (rent.fundedLamports < rent.exactRentLamports) throw new WorkflowBlocked("AUTHORITY_RENT_CAP");
    const plan = buildCreateMarketInstructions({ payer: trust.mint.wallet, creator: trust.atlas.wallet,
      marketSeed, marketId: deriveDeterministicMarketIdFromSeed(marketSeed),
      endTsUnix: proposal.tradingEndAtUtc.getTime() / 1000, observationTsUnix: proposal.observationAtUtc.getTime() / 1000,
      name: fitSplitPayerMarketName(proposal.upstreamShortName, !trust.mint.wallet.equals(trust.atlas.wallet)), initialPriceBps: proposal.initialProbabilityBps,
      rulesHash: hexToFixedBytes32(proposal.rulesHash, "rulesHash"), oracleMembers: trust.oracles,
      authorityFundLamports: rent.fundedLamports, isQaMarket: runtime.appStage === "qa" });
    async function fee(instructions: readonly TransactionInstruction[]) {
      const tx = new Transaction({ feePayer: trust.mint.wallet, recentBlockhash: block.blockhash }).add(...instructions);
      const result = await rpc.call<{ value: number | null }>("getFeeForMessage", [encodeBytesToBase64(tx.serializeMessage()), { commitment: "confirmed" }]);
      if (result.value === null || !Number.isSafeInteger(result.value) || result.value < 0) throw new WorkflowBlocked("FEE_ESTIMATE_UNAVAILABLE");
      return BigInt(result.value);
    }
    const fundInstructions = buildPredictDepositLiquidityInstructions({ signer: trust.mint.wallet,
      market: plan.accounts.upstreamMarketPda, amountMicro: BigInt(proposal.liquidityMicro) });
    const [creationFee, fundingFee] = await Promise.all([fee(plan.instructions), fee(fundInstructions)]);
    const funding = BigInt(lpRent) + fundingFee;
    const creation = rent.fundedLamports + BigInt(registrationRent) + creationFee;
    return { total: creation + funding, authorityRent: rent.fundedLamports, funding, creation };
  }

  async function balances(wallet: PublicKey) {
    const address = derivePredictAta(new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint), wallet);
    const [sol, token] = await Promise.all([rpc.getBalance(wallet.toBase58()), rpc.getAccountInfoBase64(address.toBase58())]);
    if (!Number.isSafeInteger(sol) || sol < 0 || token.value?.owner !== PREDICT_DEVNET_CONFIG.tokenProgramId) {
      throw new WorkflowBlocked("TREASURY_BALANCE_UNAVAILABLE");
    }
    return { sol: BigInt(sol), collateral: decodeSplTokenAccountAmount(decodeBase64ToBytes(token.value.data[0])) };
  }

  async function exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const client = await db.directPool.connect();
    let locked = false;
    let broken = false;
    try {
      locked = !!(await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [financeLock])).rows[0]?.locked;
      if (!locked) throw new WorkflowBlocked("FINANCIAL_WORKER_BUSY");
      return await operation();
    } finally {
      if (locked) {
        try { await client.query("SELECT pg_advisory_unlock($1)", [financeLock]); } catch { broken = true; }
      }
      client.release(broken);
    }
  }

  async function releaseUnspent(proposalId: string) {
    const proposal = await readProposal(proposalId);
    const ids = keys(proposalId, proposal.canonicalKey);
    await db.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${reserveLock})::text AS locked`;
      const active = await tx.transactionIntent.findMany({ where: { idempotencyKey: { in: [ids.create, ids.fund] } } });
      if (active.some((item) => item.signature && !["FAILED", "CONFIRMED"].includes(item.status))) return;
      const intents = new Map(active.map((item) => [item.idempotencyKey, item]));
      // A submitted failure can charge fees. Keep its full SOL reservation counted against the daily cap.
      const allocations = [
        { id: ids.createSol, spent: !!intents.get(ids.create)?.signature || intents.get(ids.create)?.status === "CONFIRMED" },
        { id: ids.fundSol, spent: !!intents.get(ids.fund)?.signature || intents.get(ids.fund)?.status === "CONFIRMED" },
        { id: ids.fund, spent: intents.get(ids.fund)?.status === "CONFIRMED" },
      ];
      for (const allocation of allocations) {
        await tx.treasuryAllocation.updateMany({ where: { idempotencyKey: allocation.id, status: { in: activeAllocations } },
          data: { status: allocation.spent ? "COMMITTED" : "RELEASED" } });
      }
    });
  }

  return {
    async checkMarketCapacity() {
      const now = new Date();
      const [open, hourly] = await Promise.all([
        db.prisma.market.count({ where: openMarketFilter(now) }),
        db.prisma.treasuryAllocation.count({ where: {
          agentId: "mint", status: { in: countedAllocations }, idempotencyKey: { endsWith: ":SOL_CREATE" },
          createdAt: { gte: new Date(now.getTime() - marketCreationWindowMs) },
        } }),
      ]);
      return marketCapacityReason(open, hourly, config);
    },
    async authorize(stage) { await checkTrust(stage); },
    async reserve(proposalId, stage) {
      const { proposal, event, trust } = await validateProposalForFinance(proposalId, stage);
      validateEvent(event, config);
      const [costs, available] = await Promise.all([getSolCosts(proposal, trust), balances(trust.mint.wallet)]);
      const ids = keys(proposalId, proposal.canonicalKey);
      await db.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(${reserveLock})::text AS locked`;
        const existing = await tx.treasuryAllocation.findMany({ where: { idempotencyKey: { in: [ids.createSol, ids.fundSol, ids.fund] } } });
        if (existing.length === 3 && existing.every((allocation) => activeAllocations.includes(allocation.status))) return;
        if (existing.length) throw new WorkflowBlocked("EXISTING_TREASURY_RESERVATION");
        const now = new Date();
        const midnight = new Date(now);
        midnight.setUTCHours(0, 0, 0, 0);
        const hourlyStart = now.getTime() - marketCreationWindowMs;
        const allocationWindowStart = new Date(Math.min(midnight.getTime(), hourlyStart));
        const [open, allocations] = await Promise.all([
          tx.market.count({ where: openMarketFilter(now) }),
          tx.treasuryAllocation.findMany({ where: { agentId: "mint", status: { in: countedAllocations },
            OR: [{ createdAt: { gte: allocationWindowStart } }, { status: { in: activeAllocations } }] } }),
        ]);
        const inFlight = allocations.filter((row) => row.asset === "SOL" && activeAllocations.includes(row.status));
        if (inFlight.length) throw new WorkflowBlocked("FINANCIAL_WORKER_BUSY");
        const capacity = marketCapacityReason(open, allocations.filter((row) =>
          row.idempotencyKey.endsWith(":SOL_CREATE") && row.createdAt.getTime() >= hourlyStart).length, config);
        if (capacity) throw new WorkflowBlocked(capacity);
        const pending = allocations.filter((row) => activeAllocations.includes(row.status));
        const daily = allocations.filter((row) => row.createdAt >= midnight);
        const policyCap = BigInt(config.dailyLiquidityMicro);
        const amount = BigInt(proposal.liquidityMicro);
        checkBudget({ amount, solCost: costs.total, collateralBalance: available.collateral, solBalance: available.sol,
          reservedCollateral: sum(pending.filter((row) => row.asset === "mUSDC")), reservedSol: sum(pending.filter((row) => row.asset === "SOL")),
          dailyCollateral: sum(daily.filter((row) => row.asset === "mUSDC")), dailySol: sum(daily.filter((row) => row.asset === "SOL")),
          collateralCap: trust.mint.spendCap < policyCap ? trust.mint.spendCap : policyCap, solCap: BigInt(config.dailySolLamports) });
        await tx.treasuryAllocation.createMany({ data: [
          { agentId: "mint", idempotencyKey: ids.createSol, asset: "SOL", amountMicro: costs.creation.toString() },
          { agentId: "mint", idempotencyKey: ids.fundSol, asset: "SOL", amountMicro: costs.funding.toString() },
          { agentId: "mint", idempotencyKey: ids.fund, asset: "mUSDC", amountMicro: amount.toString() },
        ] });
      });
    },
    async create(proposalId, stage) {
      return exclusive(async () => {
        const { proposal, trust } = await validateProposalForFinance(proposalId, stage);
        const ids = keys(proposalId, proposal.canonicalKey);
        const confirmReservation = async (marketId: string) => {
          await marketService.reconcileMarketFromChain(marketId, { requireRegistration: true });
          await db.prisma.$transaction([
            db.prisma.treasuryAllocation.update({ where: { idempotencyKey: ids.createSol }, data: { marketId, status: "COMMITTED" } }),
            db.prisma.treasuryAllocation.updateMany({ where: { idempotencyKey: { in: [ids.fundSol, ids.fund] } }, data: { marketId } }),
          ]);
          return marketId;
        };
        if (proposal.market) {
          if (proposal.market.stage !== stage) throw new WorkflowBlocked("MARKET_STAGE_OR_ID_MISMATCH");
          return confirmReservation(proposal.market.id);
        }
        const prior = await db.prisma.transactionIntent.findUnique({ where: { idempotencyKey: ids.create } });
        if (prior?.status === "FAILED" && prior.signature) throw new WorkflowBlocked("SIGNED_TRANSACTION_FAILED");
        if (proposal.tradingEndAtUtc.getTime() - Date.now() < MIN_TRADE_LEAD_SECONDS * 1000) throw new WorkflowBlocked("MARKET_START_WINDOW_CLOSED");
        const [allocation, fundingSol, costs, available] = await Promise.all([
          db.prisma.treasuryAllocation.findUniqueOrThrow({ where: { idempotencyKey: ids.createSol } }),
          db.prisma.treasuryAllocation.findUniqueOrThrow({ where: { idempotencyKey: ids.fundSol } }),
          getSolCosts(proposal, trust), balances(trust.mint.wallet),
        ]);
        if (!activeAllocations.includes(allocation.status) || BigInt(allocation.amountMicro) < costs.creation ||
          !activeAllocations.includes(fundingSol.status) || BigInt(fundingSol.amountMicro) < costs.funding ||
          available.sol < costs.total || available.collateral < BigInt(proposal.liquidityMicro)) throw new WorkflowBlocked("RESERVED_BUDGET_UNAVAILABLE");
        const seed = runtime.agentMasterSeedBase64;
        if (!seed) throw new WorkflowBlocked("BOOT_INTEGRITY_LOCKED");
        const signers = [trust.atlas, trust.mint].map(({ check, wallet }) => {
          const signer = deriveSolanaKeypairFromMasterSeed(seed, check.derivationIndex, runtime.agentDerivationVersion).keypair;
          if (!signer.publicKey.equals(wallet)) throw new WorkflowBlocked("SIGNER_MISMATCH");
          return signer;
        });
        const result = await marketService.createGovernedMarket({ canonicalProposalKey: proposal.canonicalKey, proposerAgentId: "atlas",
          category:
            proposal.category === "weather"
              ? "weather"
              : proposal.category === "sports"
                ? "sports"
                : proposal.category === "politics"
                  ? "politics"
                  : "crypto",
          title: proposal.title, upstreamShortName: proposal.upstreamShortName,
          description: proposal.description, tradingEndAtUtc: proposal.tradingEndAtUtc, observationAtUtc: proposal.observationAtUtc,
          resolutionRulesJson: proposal.resolutionRulesJson as Record<string, unknown>, canonicalRulesText: proposal.canonicalRulesText,
          rulesHashHex: proposal.rulesHash, initialProbabilityBps: proposal.initialProbabilityBps, plannedLiquidityMicro: BigInt(proposal.liquidityMicro),
          oracleMembers: [trust.oracles[0].toBase58(), trust.oracles[1].toBase58(), trust.oracles[2].toBase58()],
          creatorKeypair: signers[0]!, payerKeypair: signers[1]!, isQaMarket: stage === "qa", authorityRentCap: costs.authorityRent,
          challengeWindowSeconds: config.oraclePolicy.challengeWindowSeconds, initialVoteWindowSeconds: config.oraclePolicy.initialVoteWindowSeconds,
          appealWindowSeconds: config.oraclePolicy.appealWindowSeconds, challengeBondMicro: BigInt(config.oraclePolicy.challengeBondMicro),
          confirmationPolicy: { maxTimeoutMs: 30_000 },
          beforeSign: async () => {
            try {
              const [creatorCheck, payerCheck] = await Promise.all([
                keeper.verifyCapability("atlas", "CREATE"),
                keeper.verifyCapability("mint", "FUND"),
              ]);
              if (!creatorCheck.equals(trust.atlas.wallet) || !payerCheck.equals(trust.mint.wallet)) {
                throw new WorkflowBlocked("SIGNER_MISMATCH");
              }
            } catch (err) {
              if (err instanceof WorkflowBlocked) throw err;
              throw new WorkflowBlocked(err instanceof TrustFault ? err.code : "AGENT_TRUST_MISSING_OR_STALE");
            }
          } });
        return confirmReservation(result.marketId);
      });
    },
    async fund(proposalId, marketId, stage) {
      await exclusive(async () => {
        const { proposal, trust } = await validateProposalForFinance(proposalId, stage);
        const ids = keys(proposalId, proposal.canonicalKey);
        if (proposal.market?.id !== marketId || proposal.market.stage !== stage) throw new WorkflowBlocked("MARKET_STAGE_OR_ID_MISMATCH");
        const [allocation, fundingSol, available, costs] = await Promise.all([
          db.prisma.treasuryAllocation.findUniqueOrThrow({ where: { idempotencyKey: ids.fund } }),
          db.prisma.treasuryAllocation.findUniqueOrThrow({ where: { idempotencyKey: ids.fundSol } }),
          balances(trust.mint.wallet), getSolCosts(proposal, trust),
        ]);
        const amount = BigInt(proposal.liquidityMicro);
        const prior = await db.prisma.transactionIntent.findUnique({ where: { idempotencyKey: ids.fund } });
        if (prior?.status === "FAILED" && prior.signature) throw new WorkflowBlocked("SIGNED_TRANSACTION_FAILED");
        if (prior?.status !== "CONFIRMED" && (!activeAllocations.includes(allocation.status) || available.collateral < amount ||
          !activeAllocations.includes(fundingSol.status) || BigInt(fundingSol.amountMicro) < costs.funding ||
          available.sol < costs.funding)) throw new WorkflowBlocked("RESERVED_BUDGET_UNAVAILABLE");
        const seed = runtime.agentMasterSeedBase64;
        if (!seed) throw new WorkflowBlocked("BOOT_INTEGRITY_LOCKED");
        const signer = deriveSolanaKeypairFromMasterSeed(seed, trust.mint.check.derivationIndex, runtime.agentDerivationVersion).keypair;
        if (!signer.publicKey.equals(trust.mint.wallet)) throw new WorkflowBlocked("SIGNER_MISMATCH");
        await marketService.fundGovernedMarket({ marketId, funderAgentId: "mint", mintKeypair: signer, collateralMicro: amount,
          idempotencyKey: ids.fund, publish: false, confirmationPolicy: { maxTimeoutMs: 30_000 },
          beforeSign: async () => {
            try {
              const payerCheck = await keeper.verifyCapability("mint", "FUND");
              if (!payerCheck.equals(trust.mint.wallet)) throw new WorkflowBlocked("SIGNER_MISMATCH");
            } catch (err) {
              if (err instanceof WorkflowBlocked) throw err;
              throw new WorkflowBlocked(err instanceof TrustFault ? err.code : "AGENT_TRUST_MISSING_OR_STALE");
            }
          } });
        await db.prisma.treasuryAllocation.update({ where: { idempotencyKey: ids.fundSol }, data: { status: "COMMITTED", marketId } });
      });
    },
    async publish(proposalId, marketId, stage) {
      await exclusive(async () => {
        const { proposal } = await validateProposalForFinance(proposalId, stage, true);
        if (proposal.market?.id !== marketId || proposal.market.stage !== stage) throw new WorkflowBlocked("MARKET_STAGE_OR_ID_MISMATCH");
        await marketService.publishFundedMarket(marketId, "mint", keys(proposalId, proposal.canonicalKey).fund, BigInt(proposal.liquidityMicro));
      });
    },
    async reconcile(proposalId) {
      const proposal = await readProposal(proposalId);
      const ids = keys(proposalId, proposal.canonicalKey);
      const outcomes = await Promise.all([marketService.reconcileTransaction(ids.create), marketService.reconcileTransaction(ids.fund)]);
      if (outcomes.includes("unknown")) {
        await db.prisma.treasuryAllocation.updateMany({ where: { idempotencyKey: { in: [ids.createSol, ids.fundSol, ids.fund] }, status: "RESERVED" },
          data: { status: "RECONCILIATION_REQUIRED" } });
        return "unknown";
      }
      return outcomes.includes("failed") ? "failed" : "clear";
    },
    releaseUnspent,
  };
}
