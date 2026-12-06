import { createHash } from "node:crypto";
import type { Prisma } from "@murmur/database";
import {
  appendPublicActivityEvent,
  type MurmurDatabase,
} from "@murmur/database";
import {
  DEFAULT_RELEASE_GATES,
  evaluateStagePolicy,
  type AppStage,
  type MarketCategory,
  type MicroAmount,
  type ReleaseReadinessGates,
} from "@murmur/core";
import {
  PredictAmmMarketEngine,
  deriveDeterministicMarketIdFromSeed,
  type MarketReference,
} from "@murmur/market-engine";
import {
  FROZEN_MARKET_AUTHORITY_MODE,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
  PublicKey,
  buildCreateMarketInstructions,
  buildPredictDepositLiquidityInstructions,
  decodeBase64ToBytes,
  decodeMarketRecordAccount,
  decodePredictMarketAccount,
  decodePredictLpPositionAccount,
  deriveCreateMarketAccounts,
  derivePredictLpPositionPda,
  MURMUR_AUTHORITY_MODE,
  fitSplitPayerMarketName,
  estimateCreateMarketAuthorityRentLamports,
  hexToFixedBytes32,
  type HttpConfirmationPolicy,
  type HttpSolanaRpcClient,
} from "@murmur/solana/client";
import {
  SolanaTransactionManager,
  type Keypair,
  type PersistedTransactionIntent,
  type PersistedTransactionStatus,
  type TransactionIntentStore,
} from "@murmur/solana/server";

/**
 * NeonDB Prisma-backed `TransactionIntentStore` operating exclusively in the `public` schema.
 */
export class PrismaTransactionIntentStore implements TransactionIntentStore {
  private readonly db: MurmurDatabase;

  constructor(db: MurmurDatabase) {
    this.db = db;
  }

  async findByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<PersistedTransactionIntent | null> {
    const row = await this.db.prisma.transactionIntent.findUnique({
      where: { idempotencyKey },
    });
    if (!row) return null;
    return {
      idempotencyKey: row.idempotencyKey,
      actorAgentId: row.actorAgentId,
      actorWallet: row.actorWallet,
      actionType: row.actionType,
      marketId: row.marketId,
      signature: row.signature,
      lastValidBlockHeight: row.lastValidBlockHeight,
      status: row.status,
      errorMessage: row.errorMessage,
      metadataJson: row.metadataJson,
    };
  }

  async upsertPrepared(input: {
    idempotencyKey: string;
    actorAgentId?: string | null;
    actorWallet: string;
    actionType: string;
    marketId?: string | null;
    metadataJson?: Record<string, unknown>;
  }): Promise<PersistedTransactionIntent> {
    const row = await this.db.prisma.transactionIntent.upsert({
      where: { idempotencyKey: input.idempotencyKey },
      create: {
        idempotencyKey: input.idempotencyKey,
        actorAgentId: input.actorAgentId ?? null,
        actorWallet: input.actorWallet,
        actionType: input.actionType,
        marketId: input.marketId ?? null,
        status: "PREPARED",
        metadataJson: (input.metadataJson ?? {}) as Prisma.InputJsonValue,
      },
      update: {
        status: "PREPARED",
        errorMessage: null,
        ...(input.metadataJson
          ? { metadataJson: input.metadataJson as Prisma.InputJsonValue }
          : {}),
      },
    });
    return {
      idempotencyKey: row.idempotencyKey,
      actorAgentId: row.actorAgentId,
      actorWallet: row.actorWallet,
      actionType: row.actionType,
      marketId: row.marketId,
      signature: row.signature,
      lastValidBlockHeight: row.lastValidBlockHeight,
      status: row.status,
      errorMessage: row.errorMessage,
      metadataJson: row.metadataJson,
    };
  }

  async markSubmitted(input: {
    idempotencyKey: string;
    signature: string;
    lastValidBlockHeight: bigint;
    metadataJson?: Record<string, unknown>;
  }): Promise<void> {
    await this.db.prisma.transactionIntent.update({
      where: { idempotencyKey: input.idempotencyKey },
      data: {
        signature: input.signature,
        lastValidBlockHeight: input.lastValidBlockHeight,
        status: "SUBMITTED",
        errorMessage: null,
        ...(input.metadataJson
          ? { metadataJson: input.metadataJson as Prisma.InputJsonValue }
          : {}),
      },
    });
  }

  async markResult(input: {
    idempotencyKey: string;
    status: PersistedTransactionStatus;
    errorMessage?: string | null;
    metadataJson?: Record<string, unknown>;
  }): Promise<void> {
    await this.db.prisma.transactionIntent.update({
      where: { idempotencyKey: input.idempotencyKey },
      data: {
        status: input.status,
        errorMessage: input.errorMessage ?? null,
        ...(input.metadataJson
          ? { metadataJson: input.metadataJson as Prisma.InputJsonValue }
          : {}),
      },
    });
  }
}

export interface CreateGovernedMarketRequest {
  readonly canonicalProposalKey: string;
  readonly proposerAgentId: string;
  readonly category: MarketCategory;
  readonly title: string;
  readonly upstreamShortName: string;
  readonly description: string;
  readonly tradingEndAtUtc: Date;
  readonly observationAtUtc: Date;
  readonly resolutionRulesJson: Record<string, unknown>;
  readonly canonicalRulesText: string;
  readonly rulesHashHex: string;
  readonly initialProbabilityBps: number;
  readonly plannedLiquidityMicro: MicroAmount;
  readonly oracleMembers: readonly [string, string, string];
  readonly creatorKeypair: Keypair;
  readonly payerKeypair?: Keypair;
  readonly challengeWindowSeconds?: number;
  readonly initialVoteWindowSeconds?: number;
  readonly appealWindowSeconds?: number;
  readonly challengeBondMicro?: MicroAmount;
  readonly isQaMarket: boolean;
  readonly isSmokeTest?: boolean;
  readonly confirmationPolicy?: Partial<HttpConfirmationPolicy>;
  readonly beforeSign?: () => Promise<void>;
  readonly authorityRentCap?: bigint;
}

export interface CreateGovernedMarketOutcome {
  readonly marketId: string;
  readonly reference: MarketReference;
  readonly txSignature: string;
  readonly txStatus: string;
  readonly serializedByteLength?: number;
  readonly simulatedUnitsConsumed?: number;
  readonly fundedRentLamports: bigint;
  readonly alreadyExisted: boolean;
}

export interface FundGovernedMarketRequest {
  readonly marketId: string;
  readonly funderAgentId: string;
  readonly mintKeypair: Keypair;
  readonly collateralMicro: MicroAmount;
  readonly idempotencyKey?: string;
  readonly confirmationPolicy?: Partial<HttpConfirmationPolicy>;
  readonly beforeSign?: () => Promise<void>;
  readonly publish?: boolean;
}

export interface FundGovernedMarketOutcome {
  readonly marketId: string;
  readonly txSignature: string;
  readonly txStatus: string;
  readonly reconciledLiquidityMicro: MicroAmount;
  readonly publishedAtUtc: Date | null;
  readonly alreadyFunded: boolean;
}

/**
 * Coordinates idempotent governed market creation (Atlas CREATE), separate
 * bounded liquidity funding (Mint FUND), and chain-to-NeonDB reconciliation.
 *
 * Enforces:
 * - QA/public centralized stage policy (no unrestricted public market creation in QA).
 * - Zero duplicate markets or liquidity deposits across timeouts/retries.
 * - Unfunded markets stay unpublished (`publishedAt = null`) and excluded from public listings.
 */
export class GovernedMarketService {
  private readonly db: MurmurDatabase;
  private readonly rpc: HttpSolanaRpcClient;
  private readonly txManager: SolanaTransactionManager;
  private readonly engine: PredictAmmMarketEngine;
  private readonly appStage: AppStage;
  private readonly qaAllowlist: readonly string[];
  private readonly murmurProgramId: PublicKey;
  private readonly predictProgramId: PublicKey;
  private readonly collateralMint: PublicKey;
  private readonly releaseGates: () => ReleaseReadinessGates;

  constructor(params: {
    readonly db: MurmurDatabase;
    readonly rpc: HttpSolanaRpcClient;
    readonly appStage: AppStage;
    readonly qaAllowlist?: readonly string[];
    readonly murmurProgramId?: string;
    readonly predictProgramId?: string;
    readonly collateralMint?: string;
    readonly releaseGates?: () => ReleaseReadinessGates;
  }) {
    this.db = params.db;
    this.rpc = params.rpc;
    this.appStage = params.appStage;
    this.qaAllowlist = params.qaAllowlist ?? [];
    this.releaseGates = params.releaseGates ?? (() => DEFAULT_RELEASE_GATES);
    this.murmurProgramId = new PublicKey(
      params.murmurProgramId ?? MURMUR_PROGRAM_ID,
    );
    this.predictProgramId = new PublicKey(
      params.predictProgramId ?? PREDICT_DEVNET_CONFIG.programId,
    );
    this.collateralMint = new PublicKey(
      params.collateralMint ?? PREDICT_DEVNET_CONFIG.collateralMint,
    );
    this.txManager = new SolanaTransactionManager({
      rpc: this.rpc,
      store: new PrismaTransactionIntentStore(this.db),
    });
    this.engine = new PredictAmmMarketEngine({
      rpc: this.rpc,
      programId: this.predictProgramId.toBase58(),
      collateralMint: this.collateralMint.toBase58(),
      murmurProgramId: this.murmurProgramId.toBase58(),
    });
  }

  getEngine(): PredictAmmMarketEngine {
    return this.engine;
  }

  reconcileTransaction(key: string) { return this.txManager.reconcilePrior(key); }

  async createGovernedMarket(
    req: CreateGovernedMarketRequest,
  ): Promise<CreateGovernedMarketOutcome> {
    const policy = evaluateStagePolicy({
      frontendStage: this.appStage,
      runtimeStage: this.appStage,
      autonomousExecutionEnabled: false,
      releaseGates: this.releaseGates(),
      qaAllowlist: this.qaAllowlist,
      authenticatedWallet: req.creatorKeypair.publicKey.toBase58(),
      authorizedQaJob: req.isQaMarket,
    });
    if (!policy.canCreateNewMarket && !policy.canRunAuthorizedQaJob) {
      throw new Error(
        `Market creation denied by stage policy (${this.appStage}): ${policy.blockingReasons.join("; ") || "unauthorized caller"}`,
      );
    }

    const marketSeedBytes = Uint8Array.from(
      createHash("sha256").update(req.canonicalProposalKey, "utf8").digest(),
    );
    const marketSeedHex = Buffer.from(marketSeedBytes).toString("hex");
    const upstreamMarketId = deriveDeterministicMarketIdFromSeed(marketSeedBytes);
    const payerKeypair = req.payerKeypair ?? req.creatorKeypair;
    const upstreamShortName = fitSplitPayerMarketName(
      req.upstreamShortName,
      !payerKeypair.publicKey.equals(req.creatorKeypair.publicKey),
    );

    const derived = deriveCreateMarketAccounts({
      creator: req.creatorKeypair.publicKey,
      marketSeed: marketSeedBytes,
      marketId: upstreamMarketId,
      programId: this.murmurProgramId,
      predictProgramId: this.predictProgramId,
    });

    // 1. Check NeonDB first for idempotent duplicate protection.
    const existingMarket = await this.db.prisma.market.findUnique({
      where: { marketSeedHex },
    });
    if (existingMarket) {
      await this.reconcileMarketFromChain(existingMarket.id, { requireRegistration: true });
      const priorIntent = await this.db.prisma.transactionIntent.findUnique({
        where: { idempotencyKey: `market:create:${req.canonicalProposalKey}` },
      });
      return {
        marketId: existingMarket.id,
        reference: {
          engineId: this.engine.id,
          mechanism: "AMM",
          marketId: existingMarket.upstreamMarketId,
          upstreamAddress: existingMarket.chainAddress,
          marketSeedHex: existingMarket.marketSeedHex,
          marketRecordPda: existingMarket.marketRecordPda ?? undefined,
          authorityAddress: existingMarket.authorityAddress,
        },
        txSignature: priorIntent?.signature ?? "",
        txStatus: "already_confirmed",
        fundedRentLamports: 0n,
        alreadyExisted: true,
      };
    }

    // 2. Ensure MarketProposal row exists idempotently before touching chain.
    const proposal = await this.db.prisma.marketProposal.upsert({
      where: { canonicalKey: req.canonicalProposalKey },
      create: {
        canonicalKey: req.canonicalProposalKey,
        proposerAgentId: req.proposerAgentId,
        category: req.category,
        title: req.title,
        upstreamShortName,
        description: req.description,
        tradingEndAtUtc: req.tradingEndAtUtc,
        observationAtUtc: req.observationAtUtc,
        resolutionRulesJson: req.resolutionRulesJson as Prisma.InputJsonValue,
        canonicalRulesText: req.canonicalRulesText,
        rulesHash: req.rulesHashHex,
        initialProbabilityBps: req.initialProbabilityBps,
        liquidityMicro: req.plannedLiquidityMicro.toString(10),
        preferredMechanism: "AMM",
        selectedMechanism: "AMM",
        mechanismRationale:
          "PREDICT pm-AMM selected (sole enabled execution mechanism in MVP).",
        policyVersion: "v3.1",
        status: "APPROVED",
      },
      update: {},
    });

    // 3. Dynamically compute required authority rent funding from cluster.
    const rentEstimate = await estimateCreateMarketAuthorityRentLamports(
      this.rpc,
    );
    if (req.authorityRentCap !== undefined && rentEstimate.fundedLamports > req.authorityRentCap) {
      throw new Error("Market authority rent exceeds the reserved budget.");
    }

    const { instructions } = buildCreateMarketInstructions({
      payer: payerKeypair.publicKey,
      creator: req.creatorKeypair.publicKey,
      marketSeed: marketSeedBytes,
      marketId: upstreamMarketId,
      endTsUnix: Math.floor(req.tradingEndAtUtc.getTime() / 1_000),
      observationTsUnix: Math.floor(req.observationAtUtc.getTime() / 1_000),
      name: upstreamShortName,
      initialPriceBps: req.initialProbabilityBps,
      rulesHash: hexToFixedBytes32(req.rulesHashHex, "rulesHashHex"),
      oracleMembers: [
        new PublicKey(req.oracleMembers[0]),
        new PublicKey(req.oracleMembers[1]),
        new PublicKey(req.oracleMembers[2]),
      ],
      challengeWindowSeconds: req.challengeWindowSeconds,
      initialVoteWindowSeconds: req.initialVoteWindowSeconds,
      appealWindowSeconds: req.appealWindowSeconds,
      challengeBondMicro: req.challengeBondMicro,
      authorityFundLamports: rentEstimate.fundedLamports,
      isQaMarket: req.isQaMarket,
      programId: this.murmurProgramId,
      predictProgramId: this.predictProgramId,
      collateralMint: this.collateralMint,
    });

    const idempotencyKey = `market:create:${req.canonicalProposalKey}`;
    const execResult = await this.txManager.executeIdempotent({
      idempotencyKey,
      actorAgentId: req.proposerAgentId,
      actorWallet: req.creatorKeypair.publicKey.toBase58(),
      actionType: "MARKET_CREATE_PDA",
      instructions,
      feePayer: payerKeypair,
      additionalSigners: [req.creatorKeypair],
      confirmationPolicy: req.confirmationPolicy,
      beforeSign: req.beforeSign,
      checkOnChainAlreadyApplied: async () => {
        const [recordAcc, upstreamAcc] = await Promise.all([
          this.rpc.getAccountInfoBase64(derived.marketRecordPda.toBase58()),
          this.rpc.getAccountInfoBase64(derived.upstreamMarketPda.toBase58()),
        ]);
        if (recordAcc.value?.owner !== this.murmurProgramId.toBase58() || upstreamAcc.value?.owner !== this.predictProgramId.toBase58()) return false;
        const registration = decodeMarketRecordAccount(decodeBase64ToBytes(recordAcc.value.data[0]));
        const upstream = decodePredictMarketAccount(decodeBase64ToBytes(upstreamAcc.value.data[0]));
        return registration.upstreamMarket.equals(derived.upstreamMarketPda) && registration.creator.equals(req.creatorKeypair.publicKey) &&
          registration.authorityPubkey.equals(derived.marketAuthorityPda) && registration.authorityMode === MURMUR_AUTHORITY_MODE.PDA &&
          Buffer.from(registration.rulesHash).toString("hex") === req.rulesHashHex && registration.upstreamMarketId === upstreamMarketId &&
          upstream.marketId === upstreamMarketId && upstream.authority.equals(derived.marketAuthorityPda) && upstream.collateralMint.equals(this.collateralMint) &&
          registration.endTs * 1000n === BigInt(req.tradingEndAtUtc.getTime()) && registration.observationTs * 1000n === BigInt(req.observationAtUtc.getTime());
      },
      metadata: {
        proposalId: proposal.id,
        marketSeedHex,
        upstreamMarketId: upstreamMarketId.toString(10),
        upstreamMarketPda: derived.upstreamMarketPda.toBase58(),
        marketRecordPda: derived.marketRecordPda.toBase58(),
        marketAuthorityPda: derived.marketAuthorityPda.toBase58(),
        fundedRentLamports: rentEstimate.fundedLamports.toString(10),
      },
    });

    if (
      execResult.status !== "confirmed" &&
      execResult.status !== "already_confirmed"
    ) {
      throw new Error(
        `Governed market creation did not confirm (status=${execResult.status}, sig=${execResult.signature}): ${execResult.error ?? "pending reconciliation"}`,
      );
    }

    // 4. Persist Market record in NeonDB (unpublished until Mint deposits liquidity!).
    const market = await this.db.prisma.market.upsert({
      where: { marketSeedHex },
      create: {
        proposalId: proposal.id,
        upstreamMarketId: upstreamMarketId.toString(10),
        chainAddress: derived.upstreamMarketPda.toBase58(),
        marketRecordPda: derived.marketRecordPda.toBase58(),
        marketSeedHex,
        authorityMode: FROZEN_MARKET_AUTHORITY_MODE,
        authorityAddress: derived.marketAuthorityPda.toBase58(),
        authorityBump: derived.marketAuthorityBump,
        collateralMint: this.collateralMint.toBase58(),
        yesMint: derived.yesMintPda.toBase58(),
        noMint: derived.noMintPda.toBase58(),
        vaultAddress: derived.vaultPda.toBase58(),
        category: req.category,
        title: req.title,
        upstreamShortName,
        rulesHash: req.rulesHashHex,
        tradingEndAtUtc: req.tradingEndAtUtc,
        observationAtUtc: req.observationAtUtc,
        stage: req.isQaMarket ? "qa" : this.appStage,
        isSmokeTest: req.isSmokeTest ?? false,
        onchainStatus: "OPEN",
        winningSide: 0,
        liquidityMicro: "0",
        publishedAt: null,
      },
      update: {},
    });

    await this.reconcileMarketFromChain(market.id, { requireRegistration: true });
    await this.db.prisma.marketProposal.update({
      where: { id: proposal.id },
      data: { status: "CREATED" },
    });

    await appendPublicActivityEvent(this.db.prisma, {
      type: "market.created_unfunded",
      agentId: req.proposerAgentId,
      marketId: market.id,
      txSignature: /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(execResult.signature) ? execResult.signature : null,
      stage: market.stage === "public" ? "public" : "qa",
      payload: {
        upstreamMarketPda: market.chainAddress,
        marketRecordPda: market.marketRecordPda,
        authorityMode: market.authorityMode,
        rulesHash: market.rulesHash,
        isQaMarket: req.isQaMarket,
      },
    });

    return {
      marketId: market.id,
      reference: {
        engineId: this.engine.id,
        mechanism: "AMM",
        marketId: market.upstreamMarketId,
        upstreamAddress: market.chainAddress,
        marketSeedHex: market.marketSeedHex,
        marketRecordPda: market.marketRecordPda ?? undefined,
        authorityAddress: market.authorityAddress,
      },
      txSignature: execResult.signature,
      txStatus: execResult.status,
      serializedByteLength: execResult.serializedByteLength,
      simulatedUnitsConsumed: execResult.simulatedUnitsConsumed,
      fundedRentLamports: rentEstimate.fundedLamports,
      alreadyExisted: execResult.status === "already_confirmed",
    };
  }

  /**
   * Separate bounded Mint liquidity deposit (`deposit_liquidity`) + on-chain reconciliation.
   * Publishes the market (`publishedAt`) ONLY after confirmed on-chain vault liquidity.
   */
  async fundGovernedMarket(
    req: FundGovernedMarketRequest,
  ): Promise<FundGovernedMarketOutcome> {
    const market = await this.db.prisma.market.findUnique({
      where: { id: req.marketId },
    });
    if (!market) {
      throw new Error(`Market not found in NeonDB: ${req.marketId}`);
    }

    const idempotencyKey =
      req.idempotencyKey ??
      `market:fund:${market.id}:${req.collateralMicro.toString(10)}`;

    // Reserve TreasuryAllocation atomically/idempotently before broadcast.
    const existingAlloc = await this.db.prisma.treasuryAllocation.findUnique({
      where: { idempotencyKey },
    });
    if (existingAlloc && (existingAlloc.amountMicro !== req.collateralMicro.toString() || existingAlloc.agentId !== req.funderAgentId ||
      (existingAlloc.marketId && existingAlloc.marketId !== market.id) || existingAlloc.asset !== "mUSDC")) {
      throw new Error("Existing liquidity reservation disagrees with requested deposit.");
    }
    if (["COMMITTED", "CONFIRMED"].includes(existingAlloc?.status ?? "") && existingAlloc?.txSignature) {
      const reconciled = req.publish === false ? await this.reconcileMarketFromChain(market.id)
        : await this.publishFundedMarket(market.id, req.funderAgentId, idempotencyKey, req.collateralMicro);
      return {
        marketId: market.id,
        txSignature: existingAlloc.txSignature,
        txStatus: "already_confirmed",
        reconciledLiquidityMicro: reconciled.liquidityMicro,
        publishedAtUtc: reconciled.publishedAtUtc,
        alreadyFunded: true,
      };
    }

    if (!existingAlloc) {
      await this.db.prisma.treasuryAllocation.create({
        data: {
          agentId: req.funderAgentId,
          marketId: market.id,
          idempotencyKey,
          asset: "mUSDC",
          amountMicro: req.collateralMicro.toString(10),
          status: "RESERVED",
        },
      });
    }

    await this.reconcileMarketFromChain(market.id, { requireRegistration: true });
    const verifyDeposit = async () => {
      const positionPda = derivePredictLpPositionPda(new PublicKey(market.chainAddress), req.mintKeypair.publicKey, this.predictProgramId);
      const position = (await this.rpc.getAccountInfoBase64(positionPda.toBase58())).value;
      if (!position || position.owner !== this.predictProgramId.toBase58()) return false;
      const lp = decodePredictLpPositionAccount(decodeBase64ToBytes(position.data[0]));
      return lp.owner.equals(req.mintKeypair.publicKey) && lp.market.toBase58() === market.chainAddress &&
        lp.collateralDepositedMicro === req.collateralMicro;
    };

    const instructions = buildPredictDepositLiquidityInstructions({
      signer: req.mintKeypair.publicKey,
      market: new PublicKey(market.chainAddress),
      amountMicro: req.collateralMicro,
      collateralMint: new PublicKey(market.collateralMint),
      programId: this.predictProgramId,
    });

    const execResult = await this.txManager.executeIdempotent({
      idempotencyKey,
      actorAgentId: req.funderAgentId,
      actorWallet: req.mintKeypair.publicKey.toBase58(),
      actionType: "MARKET_FUND_LIQUIDITY",
      marketId: market.id,
      instructions,
      feePayer: req.mintKeypair,
      confirmationPolicy: req.confirmationPolicy,
      beforeSign: req.beforeSign,
      checkOnChainAlreadyApplied: verifyDeposit,
      metadata: {
        marketId: market.id,
        upstreamMarketPda: market.chainAddress,
        collateralMicro: req.collateralMicro.toString(10),
      },
    });

    if (
      execResult.status !== "confirmed" &&
      execResult.status !== "already_confirmed"
    ) {
      await this.db.prisma.treasuryAllocation.update({ where: { idempotencyKey }, data: {
        status: execResult.status === "failed" ? "RESERVED" : "RECONCILIATION_REQUIRED",
      } });
      throw new Error(
        `Liquidity deposit did not confirm (status=${execResult.status}, sig=${execResult.signature}): ${execResult.error ?? "pending reconciliation"}`,
      );
    }

    if (!await verifyDeposit()) throw new Error("Confirmed funding has no matching Mint LP position.");
    await this.db.prisma.treasuryAllocation.update({
      where: { idempotencyKey },
      data: {
        status: "COMMITTED",
        marketId: market.id,
        txSignature: execResult.signature,
      },
    });

    const reconciled = req.publish === false ? await this.reconcileMarketFromChain(market.id)
      : await this.publishFundedMarket(market.id, req.funderAgentId, idempotencyKey, req.collateralMicro);

    return {
      marketId: market.id,
      txSignature: execResult.signature,
      txStatus: execResult.status,
      reconciledLiquidityMicro: reconciled.liquidityMicro,
      publishedAtUtc: reconciled.publishedAtUtc,
      alreadyFunded: execResult.status === "already_confirmed",
    };
  }

  async publishFundedMarket(marketId: string, agentId: string, fundingKey: string, minimumLiquidity: bigint) {
    const [allocation, intent] = await Promise.all([
      this.db.prisma.treasuryAllocation.findUnique({ where: { idempotencyKey: fundingKey } }),
      this.db.prisma.transactionIntent.findUnique({ where: { idempotencyKey: fundingKey } }),
    ]);
    if (!allocation || !intent || allocation.marketId !== marketId || allocation.agentId !== agentId ||
      allocation.amountMicro !== minimumLiquidity.toString() || !["COMMITTED", "CONFIRMED"].includes(allocation.status) ||
      intent.status !== "CONFIRMED" || !intent.signature || intent.signature !== allocation.txSignature) {
      throw new Error("Funding confirmation is required before publication.");
    }
    return this.reconcileMarketFromChain(marketId, { publication: { agentId, signature: intent.signature, minimumLiquidity } });
  }

  /**
   * Reconciles NeonDB `public."Market"` against actual on-chain PREDICT `Market`
   * + Murmur `MarketRecord` accounts and writes a real `PriceSnapshot`.
   */
  async reconcileMarketFromChain(
    marketId: string,
    opts: { requireRegistration?: boolean; publication?: { agentId: string; signature: string; minimumLiquidity: bigint } } = {},
  ): Promise<{
    readonly marketId: string;
    readonly liquidityMicro: MicroAmount;
    readonly yesPriceBps: number;
    readonly noPriceBps: number;
    readonly onchainStatus: string;
    readonly winningSide: number;
    readonly publishedAtUtc: Date | null;
    readonly slot: number;
  }> {
    const market = await this.db.prisma.market.findUnique({
      where: { id: marketId },
    });
    if (!market) {
      throw new Error(`Market not found in NeonDB: ${marketId}`);
    }

    const ref: MarketReference = {
      engineId: this.engine.id,
      mechanism: "AMM",
      marketId: market.upstreamMarketId,
      upstreamAddress: market.chainAddress,
      marketSeedHex: market.marketSeedHex,
      marketRecordPda: market.marketRecordPda ?? undefined,
      authorityAddress: market.authorityAddress,
    };

    const liveState = await this.engine.getMarket(ref);
    if (liveState.collateralMint !== market.collateralMint || liveState.yesMint !== market.yesMint ||
      liveState.noMint !== market.noMint || liveState.vaultAddress !== market.vaultAddress ||
      liveState.tradingEndAtUnix !== Math.floor(market.tradingEndAtUtc.getTime() / 1000)) {
      throw new Error("Upstream market identity does not match the governed record.");
    }

    let onchainStatus = market.onchainStatus;
    let winningSide = liveState.resolvedOutcome === "YES"
      ? 1
      : liveState.resolvedOutcome === "NO"
        ? 2
        : 0;

    let verifiedRegistration = false;
    if (market.marketRecordPda) {
      const recordAcc = await this.rpc.getAccountInfoBase64(
        market.marketRecordPda,
        "confirmed",
      );
      if (recordAcc.value?.owner === this.murmurProgramId.toBase58()) {
        const decodedRecord = decodeMarketRecordAccount(
          decodeBase64ToBytes(recordAcc.value.data[0]),
        );
        verifiedRegistration = decodedRecord.upstreamMarket.toBase58() === market.chainAddress &&
          decodedRecord.upstreamMarketId.toString() === market.upstreamMarketId &&
          decodedRecord.collateralMint.toBase58() === market.collateralMint &&
          decodedRecord.authorityPubkey.toBase58() === market.authorityAddress && decodedRecord.authorityMode === MURMUR_AUTHORITY_MODE.PDA &&
          Buffer.from(decodedRecord.marketSeed).toString("hex") === market.marketSeedHex &&
          Buffer.from(decodedRecord.rulesHash).toString("hex") === market.rulesHash &&
          decodedRecord.endTs * 1000n === BigInt(market.tradingEndAtUtc.getTime()) &&
          decodedRecord.observationTs * 1000n === BigInt(market.observationAtUtc.getTime()) &&
          decodedRecord.isQaMarket === (market.stage === "qa");
        onchainStatus = decodedRecord.status;
        if (decodedRecord.upstreamWinningSide > 0) {
          winningSide = decodedRecord.upstreamWinningSide;
        }
      }
    }

    const publication = opts.publication;
    if (opts.requireRegistration && !verifiedRegistration) throw new Error("Murmur registration does not match the proposal.");
    const capturedAtUtc = new Date();
    if (publication && !market.publishedAt && (!verifiedRegistration || onchainStatus !== "OPEN" || winningSide ||
      market.tradingEndAtUtc <= capturedAtUtc || liveState.liquidityMicro < publication.minimumLiquidity)) {
      throw new Error("Market is not ready for publication on devnet.");
    }
    const liquidityMicro = liveState.liquidityMicro.toString(10);
    const publishedAt = await this.db.prisma.$transaction(async (tx) => {
      const updated = await tx.market.update({ where: { id: market.id }, data: { liquidityMicro, onchainStatus, winningSide } });
      await tx.priceSnapshot.create({ data: { marketId, slot: BigInt(liveState.lastReconciledSlot),
        yesPriceBps: liveState.yesPriceBps, noPriceBps: liveState.noPriceBps, liquidityMicro, capturedAtUtc } });
      if (!publication || updated.publishedAt) return updated.publishedAt;
      await tx.market.update({ where: { id: market.id }, data: { publishedAt: capturedAtUtc } });
      await tx.marketProposal.update({ where: { id: market.proposalId }, data: { status: "PUBLISHED" } });
      await tx.activityEvent.create({ data: { eventId: `market:publish:${marketId}`, type: "market.funded_published", marketId,
        stage: market.stage, agentId: publication.agentId, txSignature: publication.signature,
        payloadJson: { upstreamMarketPda: market.chainAddress, collateralMicro: publication.minimumLiquidity.toString(), liquidityMicro } } });
      return capturedAtUtc;
    });

    return {
      marketId: market.id,
      liquidityMicro: liveState.liquidityMicro,
      yesPriceBps: liveState.yesPriceBps,
      noPriceBps: liveState.noPriceBps,
      onchainStatus,
      winningSide,
      publishedAtUtc: publishedAt,
      slot: liveState.lastReconciledSlot,
    };
  }
}

export function decodeOnChainPredictMarketSummary(base64AccountData: string) {
  return decodePredictMarketAccount(decodeBase64ToBytes(base64AccountData));
}
