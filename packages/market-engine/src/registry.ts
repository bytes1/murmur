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
    supportsLiquidityWithdrawal: true,
    collateralSymbol: "mUSDC",
    collateralDecimals: 6,
    swapFeeBps: 200,
    notes:
      "Official PREDICT pm-AMM on Solana devnet (GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y) with Murmur PDA authority.",
  },
  ORDERBOOK: {
    mechanism: "ORDERBOOK",
    enabled: false,
    supportsBinaryOutcomes: true,
    supportsLimitOrders: true,
    supportsLiquidityProvision: false,
    supportsLiquidityWithdrawal: false,
    collateralSymbol: "mUSDC",
    collateralDecimals: 6,
    swapFeeBps: 0,
    notes:
      "Not enabled in MVP; execution requests are explicitly rejected while Atlas may log future ORDERBOOK recommendations with explicit AMM fallback.",
  },
  HYBRID: {
    mechanism: "HYBRID",
    enabled: false,
    supportsBinaryOutcomes: true,
    supportsLimitOrders: true,
    supportsLiquidityProvision: true,
    supportsLiquidityWithdrawal: true,
    collateralSymbol: "mUSDC",
    collateralDecimals: 6,
    swapFeeBps: 0,
    notes: "Not enabled in MVP; explicitly rejected by MarketEngineRegistry.",
  },
};

export class UnsupportedMechanismError extends Error {
  readonly mechanism: MarketMechanism;

  constructor(mechanism: MarketMechanism, detail?: string) {
    super(
      detail ??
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
    if (!caps.enabled || caps.mechanism !== engine.mechanism) {
      throw new UnsupportedMechanismError(
        engine.mechanism,
        `Cannot register disabled or mismatched market engine "${engine.id}" (${engine.mechanism}).`,
      );
    }
    if (engine.mechanism !== "AMM") {
      throw new UnsupportedMechanismError(
        engine.mechanism,
        `Only AMM execution adapters are permitted in MVP (rejected "${engine.mechanism}").`,
      );
    }
    this.engines.set(engine.mechanism, engine);
  }

  has(mechanism: MarketMechanism): boolean {
    return this.engines.has(mechanism);
  }

  get(mechanism: MarketMechanism): MarketEngine {
    const engine = this.engines.get(mechanism);
    if (!engine) {
      throw new UnsupportedMechanismError(mechanism);
    }
    return engine;
  }

  /**
   * Resolves a requested mechanism strictly — rejects ORDERBOOK and HYBRID explicitly.
   */
  resolveOrReject(mechanism: MarketMechanism): MarketEngine {
    return this.get(mechanism);
  }

  /**
   * Allows proposal pipelines (e.g. Atlas) to record a preferred future mechanism while
   * explicitly recording whether execution fell back to AMM or was rejected.
   */
  resolveSelection(
    preferred: MarketMechanism,
    opts: { allowExplicitAmmFallback: boolean },
  ): {
    readonly preferredMechanism: MarketMechanism;
    readonly selectedMechanism: MarketMechanism;
    readonly fellBackToAmm: boolean;
    readonly engine: MarketEngine;
  } {
    if (this.engines.has(preferred)) {
      return {
        preferredMechanism: preferred,
        selectedMechanism: preferred,
        fellBackToAmm: false,
        engine: this.engines.get(preferred)!,
      };
    }
    if (opts.allowExplicitAmmFallback && this.engines.has("AMM")) {
      return {
        preferredMechanism: preferred,
        selectedMechanism: "AMM",
        fellBackToAmm: true,
        engine: this.engines.get("AMM")!,
      };
    }
    throw new UnsupportedMechanismError(preferred);
  }

  listRegistered(): MarketEngine[] {
    return Array.from(this.engines.values());
  }

  listCapabilities(): EngineCapabilities[] {
    return Object.values(DEFAULT_ENGINE_CAPABILITIES).map((cap) => {
      const registered = this.engines.get(cap.mechanism);
      return registered ? registered.capabilities() : cap;
    });
  }
}
