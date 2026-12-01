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
  readonly collateralSymbol: "mUSDC";
  readonly collateralDecimals: 6;
  readonly notes: string;
}

export interface MarketReference {
  readonly engineId: string;
  readonly mechanism: MarketMechanism;
  readonly marketId: string;
  readonly upstreamAddress: string;
}

export interface CreateMarketInput {
  readonly proposalId: string;
  readonly category: MarketCategory;
  readonly upstreamShortName: string;
  readonly tradingEndAtUnix: number;
  readonly initialProbabilityBps: number;
  readonly rulesHash: string;
}

export interface ExecutionContext {
  readonly idempotencyKey: string;
  readonly actorWallet: string;
  readonly stage: "qa" | "public";
  readonly dryRun?: boolean;
}

export interface MarketState {
  readonly reference: MarketReference;
  readonly collateralMint: string;
  readonly yesPriceBps: number;
  readonly noPriceBps: number;
  readonly liquidityMicro: MicroAmount;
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
}

export interface TradeQuote {
  readonly reference: MarketReference;
  readonly side: OutcomeSide;
  readonly action: TradeAction;
  readonly amountInMicro: MicroAmount;
  readonly expectedOutMicro: MicroAmount;
  readonly minOutMicro: MicroAmount;
  readonly feeMicro: MicroAmount;
  readonly priceImpactBps: number;
  readonly quotedAtUnix: number;
}

export interface TradeInput extends QuoteInput {
  readonly wallet: string;
  readonly minOutMicro: MicroAmount;
}

export interface LiquidityInput {
  readonly reference: MarketReference;
  readonly wallet: string;
  readonly collateralMicro: MicroAmount;
}

export interface ExecutionPlan {
  readonly idempotencyKey: string;
  readonly mechanism: MarketMechanism;
  readonly description: string;
  readonly serializedMessageBase64: string;
  readonly requiredSigners: readonly string[];
  readonly estimatedComputeUnits: number;
}

export interface Position {
  readonly reference: MarketReference;
  readonly wallet: string;
  readonly yesSharesMicro: MicroAmount;
  readonly noSharesMicro: MicroAmount;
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
  getPositions(wallet: string): Promise<Position[]>;
  addLiquidity(input: LiquidityInput): Promise<ExecutionPlan>;
  buildClaim(ref: MarketReference, wallet: string): Promise<ExecutionPlan>;
}
