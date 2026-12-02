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
  decodeSplTokenAccountAmount,
  deriveCreateMarketAccounts,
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

  constructor(params: {
    readonly db: MurmurDatabase;
    readonly rpc: HttpSolanaRpcClient;
    readonly appStage: AppStage;
    readonly qaAllowlist?: readonly string[];
    readonly murmurProgramId?: string;
    readonly predictProgramId?: string;
    readonly collateralMint?: string;
  }) {
    this.db = params.db;
    this.rpc = params.rpc;
    this.appStage = params.appStage;
    this.qaAllowlist = params.qaAllowlist ?? [];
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

  async createGovernedMarket(
    req: CreateGovernedMarketRequest,
  ): Promise<CreateGovernedMarketOutcome> {
    const policy = evaluateStagePolicy({
      frontendStage: this.appStage,
      runtimeStage: this.appStage,
      autonomousExecutionEnabled: false,
      releaseGates: DEFAULT_RELEASE_GATES,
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
        txSignature: priorIntent?.signature ?? "existing-db-record",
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
        upstreamShortName: req.upstreamShortName,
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

    const { instructions } = buildCreateMarketInstructions({
      payer: payerKeypair.publicKey,
      creator: req.creatorKeypair.publicKey,
      marketSeed: marketSeedBytes,
      marketId: upstreamMarketId,
      endTsUnix: Math.floor(req.tradingEndAtUtc.getTime() / 1_000),
      observationTsUnix: Math.floor(req.observationAtUtc.getTime() / 1_000),
      name: req.upstreamShortName,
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
      checkOnChainAlreadyApplied: async () => {
        const [recordAcc, upstreamAcc] = await Promise.all([
          this.rpc.getAccountInfoBase64(derived.marketRecordPda.toBase58()),
          this.rpc.getAccountInfoBase64(derived.upstreamMarketPda.toBase58()),
        ]);
        return Boolean(recordAcc.value && upstreamAcc.value);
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
        upstreamShortName: req.upstreamShortName,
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

    await this.db.prisma.marketProposal.update({
      where: { id: proposal.id },
      data: { status: "CREATED" },
    });

    await appendPublicActivityEvent(this.db.prisma, {
      type: "market.created_unfunded",
      agentId: req.proposerAgentId,
      marketId: market.id,
      txSignature: execResult.signature,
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
    if (existingAlloc?.status === "CONFIRMED" && existingAlloc.txSignature) {
      const reconciled = await this.reconcileMarketFromChain(market.id);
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
      checkOnChainAlreadyApplied: async () => {
        const vaultAcc = await this.rpc.getAccountInfoBase64(market.vaultAddress);
        if (!vaultAcc.value) return false;
        const vaultBalance = decodeSplTokenAccountAmount(
          decodeBase64ToBytes(vaultAcc.value.data[0]),
        );
        return vaultBalance >= req.collateralMicro;
      },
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
      if (execResult.status === "failed") {
        await this.db.prisma.treasuryAllocation.update({
          where: { idempotencyKey },
          data: { status: "RELEASED" },
        });
      }
      throw new Error(
        `Liquidity deposit did not confirm (status=${execResult.status}, sig=${execResult.signature}): ${execResult.error ?? "pending reconciliation"}`,
      );
    }

    await this.db.prisma.treasuryAllocation.update({
      where: { idempotencyKey },
      data: {
        status: "CONFIRMED",
        txSignature: execResult.signature,
      },
    });

    const reconciled = await this.reconcileMarketFromChain(market.id, {
      publishIfFunded: true,
    });

    await appendPublicActivityEvent(this.db.prisma, {
      type: "market.funded_published",
      agentId: req.funderAgentId,
      marketId: market.id,
      txSignature: execResult.signature,
      stage: market.stage === "public" ? "public" : "qa",
      payload: {
        upstreamMarketPda: market.chainAddress,
        collateralMicro: req.collateralMicro.toString(10),
        reconciledLiquidityMicro: reconciled.liquidityMicro.toString(10),
      },
    });

    return {
      marketId: market.id,
      txSignature: execResult.signature,
      txStatus: execResult.status,
      reconciledLiquidityMicro: reconciled.liquidityMicro,
      publishedAtUtc: reconciled.publishedAtUtc,
      alreadyFunded: execResult.status === "already_confirmed",
    };
  }

  /**
   * Reconciles NeonDB `public."Market"` against actual on-chain PREDICT `Market`
   * + Murmur `MarketRecord` accounts and writes a real `PriceSnapshot`.
   */
  async reconcileMarketFromChain(
    marketId: string,
    opts: { publishIfFunded?: boolean } = {},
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

    let onchainStatus = market.onchainStatus;
    let winningSide = liveState.resolvedOutcome === "YES"
      ? 1
      : liveState.resolvedOutcome === "NO"
        ? 2
        : 0;

    if (market.marketRecordPda) {
      const recordAcc = await this.rpc.getAccountInfoBase64(
        market.marketRecordPda,
        "confirmed",
      );
      if (recordAcc.value) {
        const decodedRecord = decodeMarketRecordAccount(
          decodeBase64ToBytes(recordAcc.value.data[0]),
        );
        onchainStatus = decodedRecord.status;
        if (decodedRecord.upstreamWinningSide > 0) {
          winningSide = decodedRecord.upstreamWinningSide;
        }
      }
    }

    const shouldPublish =
      opts.publishIfFunded &&
      !market.publishedAt &&
      liveState.liquidityMicro > 0n;
    const publishedAt = shouldPublish ? new Date() : market.publishedAt;

    await this.db.prisma.market.update({
      where: { id: market.id },
      data: {
        liquidityMicro: liveState.liquidityMicro.toString(10),
        onchainStatus,
        winningSide,
        publishedAt,
      },
    });

    if (shouldPublish) {
      await this.db.prisma.marketProposal.update({
        where: { id: market.proposalId },
        data: { status: "PUBLISHED" },
      });
    }

    await this.db.prisma.priceSnapshot.create({
      data: {
        marketId: market.id,
        slot: BigInt(liveState.lastReconciledSlot),
        yesPriceBps: liveState.yesPriceBps,
        noPriceBps: liveState.noPriceBps,
        liquidityMicro: liveState.liquidityMicro.toString(10),
        capturedAtUtc: new Date(),
      },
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
