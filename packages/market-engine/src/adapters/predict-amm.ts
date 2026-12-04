import {
  PREDICT_DEVNET_CONFIG,
  HttpSolanaRpcClient,
  PublicKey,
  buildPredictClaimWinningsInstructions,
  buildPredictDepositLiquidityInstructions,
  buildPredictDirectResolveMarketInstructions,
  buildPredictSwapInstructions,
  buildPredictWithdrawLiquidityInstructions,
  buildUnsignedLegacyTxBundle,
  computePredictMarketPricing,
  decodeBase64ToBytes,
  decodePredictLpPositionAccount,
  decodePredictMarketAccount,
  decodeSplTokenAccountAmount,
  deriveCreateMarketAccounts,
  derivePredictAta,
  derivePredictLpPositionPda,
  derivePredictMarketPda,
  hexToFixedBytes32,
  mapUpstreamWinningSide,
  quotePredictSwap,
  type DecodedPredictMarket,
} from "@murmur/solana/client";
import {
  DEFAULT_ENGINE_CAPABILITIES,
  MarketEngineRegistry,
} from "../registry";
import type {
  CreateMarketInput,
  EngineCapabilities,
  ExecutionContext,
  ExecutionPlan,
  LiquidityInput,
  MarketEngine,
  MarketReference,
  MarketState,
  Position,
  QuoteInput,
  ResolveMarketInput,
  TradeInput,
  TradeQuote,
  WithdrawLiquidityInput,
} from "../types";

export const PREDICT_AMM_ENGINE_ID = "predict-pm-amm-v1" as const;

export type MarketCreationExecutor = (
  input: CreateMarketInput,
  ctx: ExecutionContext,
) => Promise<MarketReference>;

export interface PredictAmmMarketEngineOptions {
  readonly rpc: HttpSolanaRpcClient;
  readonly programId?: string;
  readonly collateralMint?: string;
  readonly murmurProgramId?: string;
  /**
   * Optional server-side governed creation executor (runs Murmur Anchor `create_market` PDA CPI).
   * In browser / read-only contexts, leave omitted so `createMarket` never signs client-side.
   */
  readonly createMarketExecutor?: MarketCreationExecutor;
}

/**
 * Derive a deterministic 48-bit unsigned market ID from a 32-byte market seed
 * (first 6 bytes LE, avoiding JS safe-integer loss while staying deterministic per proposal).
 */
export function deriveDeterministicMarketIdFromSeed(
  marketSeed: Uint8Array,
): bigint {
  if (marketSeed.length !== 32) {
    throw new RangeError("marketSeed must be 32 bytes");
  }
  let id = 0n;
  for (let i = 5; i >= 0; i--) {
    id = (id << 8n) | BigInt(marketSeed[i]!);
  }
  return id === 0n ? 1n : id;
}

/**
 * Browser-safe PREDICT pm-AMM implementation of `MarketEngine`.
 *
 * All PREDICT-specific PDA derivations, Borsh account decoders, 200 bps fee-aware
 * Paradigm dynamic pm-AMM quotes, and instruction assembly stay isolated here.
 * Uses pure HTTP JSON-RPC (`HttpSolanaRpcClient`) with zero WebSocket dependencies.
 */
export class PredictAmmMarketEngine implements MarketEngine {
  readonly id = PREDICT_AMM_ENGINE_ID;
  readonly mechanism = "AMM" as const;

  private readonly rpc: HttpSolanaRpcClient;
  private readonly programId: PublicKey;
  private readonly collateralMint: PublicKey;
  private readonly murmurProgramId?: PublicKey;
  private readonly createMarketExecutor?: MarketCreationExecutor;

  constructor(options: PredictAmmMarketEngineOptions) {
    this.rpc = options.rpc;
    this.programId = new PublicKey(
      options.programId ?? PREDICT_DEVNET_CONFIG.programId,
    );
    this.collateralMint = new PublicKey(
      options.collateralMint ?? PREDICT_DEVNET_CONFIG.collateralMint,
    );
    this.murmurProgramId = options.murmurProgramId
      ? new PublicKey(options.murmurProgramId)
      : undefined;
    this.createMarketExecutor = options.createMarketExecutor;
  }

  capabilities(): EngineCapabilities {
    return {
      ...DEFAULT_ENGINE_CAPABILITIES.AMM,
      enabled: true,
    };
  }

  async createMarket(
    input: CreateMarketInput,
    ctx: ExecutionContext,
  ): Promise<MarketReference> {
    if (this.createMarketExecutor && !ctx.dryRun) {
      return this.createMarketExecutor(input, ctx);
    }

    // Deterministic dry-run / reference planning path (never fabricates an on-chain signature).
    const marketSeed = hexToFixedBytes32(input.rulesHash, "rulesHash");
    const marketId = deriveDeterministicMarketIdFromSeed(marketSeed);
    const derived = deriveCreateMarketAccounts({
      creator: new PublicKey(ctx.actorWallet),
      marketSeed,
      marketId,
      programId: this.murmurProgramId,
      predictProgramId: this.programId,
    });

    if (!ctx.dryRun && !this.createMarketExecutor) {
      throw new Error(
        "PredictAmmMarketEngine.createMarket requires a server-side governed createMarketExecutor when dryRun is false.",
      );
    }

    return {
      engineId: this.id,
      mechanism: "AMM",
      marketId: marketId.toString(10),
      upstreamAddress: derived.upstreamMarketPda.toBase58(),
      marketSeedHex: input.rulesHash,
      marketRecordPda: derived.marketRecordPda.toBase58(),
      authorityAddress: derived.marketAuthorityPda.toBase58(),
    };
  }

  private async fetchDecodedPredictMarket(
    ref: MarketReference,
  ): Promise<{ slot: number; market: DecodedPredictMarket; marketPubkey: PublicKey }> {
    const marketPubkey = ref.upstreamAddress
      ? new PublicKey(ref.upstreamAddress)
      : derivePredictMarketPda(BigInt(ref.marketId), this.programId);

    const acc = await this.rpc.getAccountInfoBase64(
      marketPubkey.toBase58(),
      "confirmed",
    );
    if (!acc.value) {
      throw new Error(
        `PREDICT market account not found on-chain: ${marketPubkey.toBase58()}`,
      );
    }
    if (acc.value.owner !== this.programId.toBase58()) {
      throw new Error(
        `Account ${marketPubkey.toBase58()} is owned by ${acc.value.owner}, expected PREDICT program ${this.programId.toBase58()}`,
      );
    }
    const raw = decodeBase64ToBytes(acc.value.data[0]);
    const market = decodePredictMarketAccount(raw);
    if (market.marketId.toString(10) !== ref.marketId ||
        !derivePredictMarketPda(market.marketId, this.programId).equals(marketPubkey) ||
        market.collateralMint.toBase58() !== PREDICT_DEVNET_CONFIG.collateralMint ||
        (ref.authorityAddress && market.authority.toBase58() !== ref.authorityAddress)) {
      throw new Error("PREDICT market identity, collateral, or authority does not match this reference.");
    }
    return { slot: acc.slot, market, marketPubkey };
  }

  async getMarket(ref: MarketReference): Promise<MarketState> {
    const { slot, market, marketPubkey } = await this.fetchDecodedPredictMarket(ref);
    const vaultAcc = await this.rpc.getAccountInfoBase64(
      market.vault.toBase58(),
      "confirmed",
    );
    const vaultLiquidityMicro = vaultAcc.value
      ? decodeSplTokenAccountAmount(decodeBase64ToBytes(vaultAcc.value.data[0]))
      : 0n;

    const pricing = computePredictMarketPricing(market);
    const mappedSide = mapUpstreamWinningSide(market.winningSide);
    const resolvedOutcome =
      market.resolved && mappedSide !== "UNRESOLVED" ? mappedSide : null;

    return {
      reference: {
        ...ref,
        engineId: this.id,
        mechanism: "AMM",
        marketId: market.marketId.toString(10),
        upstreamAddress: marketPubkey.toBase58(),
        authorityAddress: market.authority.toBase58(),
      },
      collateralMint: market.collateralMint.toBase58(),
      yesMint: market.yesMint.toBase58(),
      noMint: market.noMint.toBase58(),
      vaultAddress: market.vault.toBase58(),
      authorityAddress: market.authority.toBase58(),
      yesPriceBps: pricing.yesPriceBps,
      noPriceBps: pricing.noPriceBps,
      liquidityMicro: vaultLiquidityMicro,
      totalLpSharesQ48: market.totalLpSharesQ48,
      tradingEndAtUnix: Number(market.endTs),
      resolvedOutcome,
      lastReconciledSlot: slot,
    };
  }

  async getQuote(input: QuoteInput): Promise<TradeQuote> {
    const { market } = await this.fetchDecodedPredictMarket(input.reference);
    const quote = quotePredictSwap({
      market,
      side: input.side,
      action: input.action,
      amountInMicro: input.amountInMicro,
      maxSlippageBps: input.maxSlippageBps,
      nowUnix: input.nowUnix,
    });

    return {
      reference: input.reference,
      side: input.side,
      action: input.action,
      amountInMicro: quote.amountInMicro,
      expectedOutMicro: quote.expectedOutMicro,
      minOutMicro: quote.minOutMicro,
      feeMicro: quote.feeMicro,
      daoFeeMicro: quote.daoFeeMicro,
      creatorFeeMicro: quote.creatorFeeMicro,
      priceBeforeBps: quote.priceBeforeBps,
      priceAfterBps: quote.priceAfterBps,
      priceImpactBps: quote.priceImpactBps,
      quotedAtUnix: quote.quotedAtUnix,
    };
  }

  async buildTrade(input: TradeInput): Promise<ExecutionPlan> {
    const { market, marketPubkey } = await this.fetchDecodedPredictMarket(
      input.reference,
    );
    const signer = new PublicKey(input.wallet);
    const direction =
      input.action === "BUY"
        ? input.side === "YES"
          ? "usdcToYes"
          : "usdcToNo"
        : input.side === "YES"
          ? "yesToUsdc"
          : "noToUsdc";

    const instructions = buildPredictSwapInstructions({
      signer,
      market: marketPubkey,
      creatorAuthority: market.authority,
      direction,
      amountInMicro: input.amountInMicro,
      minOutputMicro: input.minOutMicro,
      collateralMint: market.collateralMint,
      programId: this.programId,
    });

    const { blockhash, lastValidBlockHeight } =
      await this.rpc.getLatestBlockhash("confirmed");
    const bundle = buildUnsignedLegacyTxBundle({
      feePayer: signer,
      recentBlockhash: blockhash,
      instructions,
    });

    return {
      idempotencyKey:
        input.idempotencyKey ??
        `trade:${input.wallet}:${marketPubkey.toBase58()}:${direction}:${input.amountInMicro.toString(10)}`,
      mechanism: "AMM",
      description: `${input.action} ${input.side} (${input.amountInMicro.toString(10)} micro, minOut=${input.minOutMicro.toString(10)})`,
      serializedMessageBase64: bundle.serializedMessageBase64,
      serializedTransactionBase64: bundle.serializedTransactionBase64,
      serializedByteLength: bundle.serializedByteLength,
      fitsLegacyPacketLimit: bundle.fitsLegacyPacketLimit,
      requiredSigners: bundle.requiredSigners,
      estimatedComputeUnits: PREDICT_DEVNET_CONFIG.cuLimits.swap,
      recentBlockhash: blockhash,
      lastValidBlockHeight,
    };
  }

  async getPositions(
    wallet: string,
    markets: readonly MarketReference[] = [],
  ): Promise<Position[]> {
    if (markets.length === 0) {
      return [];
    }
    const owner = new PublicKey(wallet);
    const decodedMarkets = await Promise.all(
      markets.map(async (ref) => {
        const res = await this.fetchDecodedPredictMarket(ref);
        return { ref, ...res };
      }),
    );

    const lookupKeys: string[] = [];
    for (const item of decodedMarkets) {
      const yesAta = derivePredictAta(item.market.yesMint, owner, false);
      const noAta = derivePredictAta(item.market.noMint, owner, false);
      const lpPda = derivePredictLpPositionPda(
        item.marketPubkey,
        owner,
        this.programId,
      );
      lookupKeys.push(yesAta.toBase58(), noAta.toBase58(), lpPda.toBase58());
    }

    const batch = await this.rpc.getMultipleAccountsBase64(
      lookupKeys,
      "confirmed",
    );

    const positions: Position[] = [];
    for (let i = 0; i < decodedMarkets.length; i++) {
      const item = decodedMarkets[i]!;
      const yesInfo = batch.value[i * 3];
      const noInfo = batch.value[i * 3 + 1];
      const lpInfo = batch.value[i * 3 + 2];

      const yesSharesMicro = yesInfo
        ? decodeSplTokenAccountAmount(decodeBase64ToBytes(yesInfo.data[0]))
        : 0n;
      const noSharesMicro = noInfo
        ? decodeSplTokenAccountAmount(decodeBase64ToBytes(noInfo.data[0]))
        : 0n;

      let lpSharesQ48 = 0n;
      let lpCollateralDepositedMicro = 0n;
      if (lpInfo && lpInfo.owner === this.programId.toBase58()) {
        const lp = decodePredictLpPositionAccount(
          decodeBase64ToBytes(lpInfo.data[0]),
        );
        lpSharesQ48 = lp.sharesQ48;
        lpCollateralDepositedMicro = lp.collateralDepositedMicro;
      }

      let claimableMicro = 0n;
      if (item.market.resolved) {
        const side = mapUpstreamWinningSide(item.market.winningSide);
        if (side === "YES") claimableMicro = yesSharesMicro;
        else if (side === "NO") claimableMicro = noSharesMicro;
      }

      positions.push({
        reference: item.ref,
        wallet,
        yesSharesMicro,
        noSharesMicro,
        lpSharesQ48,
        lpCollateralDepositedMicro,
        claimableMicro,
      });
    }

    return positions;
  }

  async addLiquidity(input: LiquidityInput): Promise<ExecutionPlan> {
    const { market, marketPubkey } = await this.fetchDecodedPredictMarket(
      input.reference,
    );
    const signer = new PublicKey(input.wallet);
    const instructions = buildPredictDepositLiquidityInstructions({
      signer,
      market: marketPubkey,
      amountMicro: input.collateralMicro,
      collateralMint: market.collateralMint,
      programId: this.programId,
    });

    const { blockhash, lastValidBlockHeight } =
      await this.rpc.getLatestBlockhash("confirmed");
    const bundle = buildUnsignedLegacyTxBundle({
      feePayer: signer,
      recentBlockhash: blockhash,
      instructions,
    });

    return {
      idempotencyKey:
        input.idempotencyKey ??
        `fund:${input.wallet}:${marketPubkey.toBase58()}:${input.collateralMicro.toString(10)}`,
      mechanism: "AMM",
      description: `Deposit ${input.collateralMicro.toString(10)} micro-mUSDC liquidity`,
      serializedMessageBase64: bundle.serializedMessageBase64,
      serializedTransactionBase64: bundle.serializedTransactionBase64,
      serializedByteLength: bundle.serializedByteLength,
      fitsLegacyPacketLimit: bundle.fitsLegacyPacketLimit,
      requiredSigners: bundle.requiredSigners,
      estimatedComputeUnits: PREDICT_DEVNET_CONFIG.cuLimits.depositLiquidity,
      recentBlockhash: blockhash,
      lastValidBlockHeight,
    };
  }

  async withdrawLiquidity(
    input: WithdrawLiquidityInput,
  ): Promise<ExecutionPlan> {
    const { market, marketPubkey } = await this.fetchDecodedPredictMarket(
      input.reference,
    );
    const signer = new PublicKey(input.wallet);
    const instructions = buildPredictWithdrawLiquidityInstructions({
      signer,
      market: marketPubkey,
      sharesToBurnQ48: input.sharesToBurnQ48,
      collateralMint: market.collateralMint,
      programId: this.programId,
    });

    const { blockhash, lastValidBlockHeight } =
      await this.rpc.getLatestBlockhash("confirmed");
    const bundle = buildUnsignedLegacyTxBundle({
      feePayer: signer,
      recentBlockhash: blockhash,
      instructions,
    });

    return {
      idempotencyKey:
        input.idempotencyKey ??
        `withdraw:${input.wallet}:${marketPubkey.toBase58()}:${input.sharesToBurnQ48.toString(10)}`,
      mechanism: "AMM",
      description: `Withdraw LP shares (${input.sharesToBurnQ48.toString(10)} Q48)`,
      serializedMessageBase64: bundle.serializedMessageBase64,
      serializedTransactionBase64: bundle.serializedTransactionBase64,
      serializedByteLength: bundle.serializedByteLength,
      fitsLegacyPacketLimit: bundle.fitsLegacyPacketLimit,
      requiredSigners: bundle.requiredSigners,
      estimatedComputeUnits: PREDICT_DEVNET_CONFIG.cuLimits.depositLiquidity,
      recentBlockhash: blockhash,
      lastValidBlockHeight,
    };
  }

  async buildClaim(ref: MarketReference, wallet: string): Promise<ExecutionPlan> {
    const { market, marketPubkey } = await this.fetchDecodedPredictMarket(ref);
    const signer = new PublicKey(wallet);
    const instructions = buildPredictClaimWinningsInstructions({
      signer,
      market: marketPubkey,
      collateralMint: market.collateralMint,
      programId: this.programId,
    });

    const { blockhash, lastValidBlockHeight } =
      await this.rpc.getLatestBlockhash("confirmed");
    const bundle = buildUnsignedLegacyTxBundle({
      feePayer: signer,
      recentBlockhash: blockhash,
      instructions,
    });

    return {
      idempotencyKey: `claim:${wallet}:${marketPubkey.toBase58()}`,
      mechanism: "AMM",
      description: `Claim winning outcome tokens on ${marketPubkey.toBase58()}`,
      serializedMessageBase64: bundle.serializedMessageBase64,
      serializedTransactionBase64: bundle.serializedTransactionBase64,
      serializedByteLength: bundle.serializedByteLength,
      fitsLegacyPacketLimit: bundle.fitsLegacyPacketLimit,
      requiredSigners: bundle.requiredSigners,
      estimatedComputeUnits: PREDICT_DEVNET_CONFIG.cuLimits.claimWinnings,
      recentBlockhash: blockhash,
      lastValidBlockHeight,
    };
  }

  async buildResolveMarket(input: ResolveMarketInput): Promise<ExecutionPlan> {
    if (input.authorityMode === "PDA") {
      throw new Error(
        "Governed PDA markets cannot be resolved via direct creator-key PREDICT instructions. Resolution executes exclusively through Murmur's Part 10 `finalize_resolution` CPI after oracle quorum and challenge expiry.",
      );
    }

    const { marketPubkey } = await this.fetchDecodedPredictMarket(
      input.reference,
    );
    const authoritySigner = new PublicKey(input.authorityWallet);
    const instructions = buildPredictDirectResolveMarketInstructions({
      authoritySigner,
      market: marketPubkey,
      winningSide: input.winningSide === "YES" ? "yes" : "no",
      programId: this.programId,
    });

    const { blockhash, lastValidBlockHeight } =
      await this.rpc.getLatestBlockhash("confirmed");
    const bundle = buildUnsignedLegacyTxBundle({
      feePayer: authoritySigner,
      recentBlockhash: blockhash,
      instructions,
    });

    return {
      idempotencyKey:
        input.idempotencyKey ??
        `resolve:${marketPubkey.toBase58()}:${input.winningSide}`,
      mechanism: "AMM",
      description: `Resolve PREDICT market ${marketPubkey.toBase58()} to ${input.winningSide} (TRUSTED_SIGNER mode)`,
      serializedMessageBase64: bundle.serializedMessageBase64,
      serializedTransactionBase64: bundle.serializedTransactionBase64,
      serializedByteLength: bundle.serializedByteLength,
      fitsLegacyPacketLimit: bundle.fitsLegacyPacketLimit,
      requiredSigners: bundle.requiredSigners,
      estimatedComputeUnits: PREDICT_DEVNET_CONFIG.cuLimits.resolveMarketPda,
      recentBlockhash: blockhash,
      lastValidBlockHeight,
    };
  }
}

export function createDefaultMarketEngineRegistry(
  options: PredictAmmMarketEngineOptions,
): MarketEngineRegistry {
  const registry = new MarketEngineRegistry();
  registry.register(new PredictAmmMarketEngine(options));
  return registry;
}
