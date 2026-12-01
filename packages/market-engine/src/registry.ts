import type { MarketMechanism } from "@murmur/core";
import type { EngineCapabilities, MarketEngine } from "./types";

export const DEFAULT_ENGINE_CAPABILITIES: Record<
  MarketMechanism,
  EngineCapabilities
> = {
  AMM: {
    mechanism: "AMM",
    enabled: true,
    supportsBinaryOutcomes: true,
    supportsLimitOrders: false,
    supportsLiquidityProvision: true,
    collateralSymbol: "mUSDC",
    collateralDecimals: 6,
    notes: "Official PREDICT pm-AMM on Solana devnet (adapter wired in Part 04).",
  },
  ORDERBOOK: {
    mechanism: "ORDERBOOK",
    enabled: false,
    supportsBinaryOutcomes: true,
    supportsLimitOrders: true,
    supportsLiquidityProvision: false,
    collateralSymbol: "mUSDC",
    collateralDecimals: 6,
    notes: "Not enabled in MVP; Atlas recommendations for ORDERBOOK defer or explicitly fall back to AMM.",
  },
  HYBRID: {
    mechanism: "HYBRID",
    enabled: false,
    supportsBinaryOutcomes: true,
    supportsLimitOrders: true,
    supportsLiquidityProvision: true,
    collateralSymbol: "mUSDC",
    collateralDecimals: 6,
    notes: "Not enabled in MVP.",
  },
};

export class UnsupportedMechanismError extends Error {
  readonly mechanism: MarketMechanism;

  constructor(mechanism: MarketMechanism) {
    super(
      `Market mechanism "${mechanism}" is not enabled in Murmur MVP. Only AMM is registered.`,
    );
    this.name = "UnsupportedMechanismError";
    this.mechanism = mechanism;
  }
}

export class MarketEngineRegistry {
  private readonly engines = new Map<MarketMechanism, MarketEngine>();

  register(engine: MarketEngine): void {
    const caps = engine.capabilities();
    if (!caps.enabled) {
      throw new UnsupportedMechanismError(engine.mechanism);
    }
    this.engines.set(engine.mechanism, engine);
  }

  get(mechanism: MarketMechanism): MarketEngine {
    const engine = this.engines.get(mechanism);
    if (!engine) {
      throw new UnsupportedMechanismError(mechanism);
    }
    return engine;
  }

  listCapabilities(): EngineCapabilities[] {
    return Object.values(DEFAULT_ENGINE_CAPABILITIES);
  }
}
