import type {
  MarketMechanism,
  MicroAmount,
  MarketCategory,
} from "@murmur/core";

export type OutcomeSide = "YES" | "NO";
export type TradeAction = "BUY" | "SELL";

export interface EngineCapabilities {
  readonly mechanism: MarketMechanism;
  readonly enabled: boolean;
  readonly supportsBinaryOutcomes: boolean;
  readonly supportsLimitOrders: boolean;
  readonly supportsLiquidityProvision: boolean;
  readonly supportsLiquidityWithdrawal: boolean;
  readonly collateralSymbol: "mUSDC";
  readonly collateralDecimals: 6;
  readonly swapFeeBps: number;
  readonly notes: string;
}

export interface MarketReference {
  readonly engineId: string;
  readonly mechanism: MarketMechanism;
  readonly marketId: string;
  readonly upstreamAddress: string;
  readonly marketSeedHex?: string;
  readonly marketRecordPda?: string;
  readonly authorityAddress?: string;
}

export interface CreateMarketInput {
  readonly proposalId: string;
  readonly category: MarketCategory;
  readonly upstreamShortName: string;
  readonly tradingEndAtUnix: number;
  readonly observationAtUnix?: number;
  readonly initialProbabilityBps: number;
  readonly rulesHash: string;
  readonly oracleMembers?: readonly [string, string, string];
  readonly challengeWindowSeconds?: number;
  readonly initialVoteWindowSeconds?: number;
  readonly appealWindowSeconds?: number;
  readonly challengeBondMicro?: MicroAmount;
  readonly isQaMarket?: boolean;
}

export interface ExecutionContext {
  readonly idempotencyKey: string;
  readonly actorWallet: string;
  readonly payerWallet?: string;
  readonly stage: "qa" | "public";
  readonly dryRun?: boolean;
}

export interface MarketState {
  readonly reference: MarketReference;
  readonly collateralMint: string;
  readonly yesMint: string;
  readonly noMint: string;
  readonly vaultAddress: string;
  readonly authorityAddress: string;
  readonly yesPriceBps: number;
  readonly noPriceBps: number;
  readonly liquidityMicro: MicroAmount;
  readonly totalLpSharesQ48: bigint;
  readonly tradingEndAtUnix: number;
  readonly resolvedOutcome: OutcomeSide | null;
  readonly lastReconciledSlot: number;
}

export interface QuoteInput {
  readonly reference: MarketReference;
  readonly side: OutcomeSide;
  readonly action: TradeAction;
  readonly amountInMicro: MicroAmount;
  readonly maxSlippageBps: number;
  readonly nowUnix?: number;
}

export interface TradeQuote {
  readonly reference: MarketReference;
  readonly side: OutcomeSide;
  readonly action: TradeAction;
  readonly amountInMicro: MicroAmount;
  readonly expectedOutMicro: MicroAmount;
  readonly minOutMicro: MicroAmount;
  readonly feeMicro: MicroAmount;
  readonly daoFeeMicro: MicroAmount;
  readonly creatorFeeMicro: MicroAmount;
  readonly priceBeforeBps: number;
  readonly priceAfterBps: number;
  readonly priceImpactBps: number;
  readonly quotedAtUnix: number;
}

export interface TradeInput extends QuoteInput {
  readonly wallet: string;
  readonly minOutMicro: MicroAmount;
  readonly idempotencyKey?: string;
}

export interface LiquidityInput {
  readonly reference: MarketReference;
  readonly wallet: string;
  readonly collateralMicro: MicroAmount;
  readonly idempotencyKey?: string;
}

export interface WithdrawLiquidityInput {
  readonly reference: MarketReference;
  readonly wallet: string;
  readonly sharesToBurnQ48: bigint;
  readonly idempotencyKey?: string;
}

export interface ResolveMarketInput {
  readonly reference: MarketReference;
  readonly authorityWallet: string;
  readonly winningSide: OutcomeSide;
  readonly authorityMode: "PDA" | "TRUSTED_SIGNER";
  readonly idempotencyKey?: string;
}

export interface ExecutionPlan {
  readonly idempotencyKey: string;
  readonly mechanism: MarketMechanism;
  readonly description: string;
  readonly serializedMessageBase64: string;
  readonly serializedTransactionBase64?: string;
  readonly serializedByteLength: number;
  readonly fitsLegacyPacketLimit: boolean;
  readonly requiredSigners: readonly string[];
  readonly estimatedComputeUnits: number;
  readonly recentBlockhash: string;
  readonly lastValidBlockHeight: number;
}

export interface Position {
  readonly reference: MarketReference;
  readonly wallet: string;
  readonly yesSharesMicro: MicroAmount;
  readonly noSharesMicro: MicroAmount;
  readonly lpSharesQ48: bigint;
  readonly lpCollateralDepositedMicro: MicroAmount;
  readonly claimableMicro: MicroAmount;
}

export interface MarketEngine {
  readonly id: string;
  readonly mechanism: MarketMechanism;
  capabilities(): EngineCapabilities;
  createMarket(
    input: CreateMarketInput,
    ctx: ExecutionContext,
  ): Promise<MarketReference>;
  getMarket(ref: MarketReference): Promise<MarketState>;
  getQuote(input: QuoteInput): Promise<TradeQuote>;
  buildTrade(input: TradeInput): Promise<ExecutionPlan>;
  getPositions(
    wallet: string,
    markets?: readonly MarketReference[],
  ): Promise<Position[]>;
  addLiquidity(input: LiquidityInput): Promise<ExecutionPlan>;
  withdrawLiquidity(input: WithdrawLiquidityInput): Promise<ExecutionPlan>;
  buildClaim(ref: MarketReference, wallet: string): Promise<ExecutionPlan>;
  buildResolveMarket(input: ResolveMarketInput): Promise<ExecutionPlan>;
}
