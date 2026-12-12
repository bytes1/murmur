import {
  ACTIVE_MARKET_LEAD_MS,
  createActiveMarketWatchdogFunction,
  executeEnsureActiveMarket,
  WATCHDOG_CATEGORY_ORDER,
  type EnsureActiveMarketAttempt,
  type EnsureActiveMarketResult,
} from "./active-market-watchdog";
import {
  createCategoryMarketCycleFunction,
  createMarketCycleFunction,
  createOnDemandMarketCycleFunction,
  executeMarketCycle,
  type MarketCycleResult,
  type MarketCycleStepTools,
} from "./market-cycle";
import {
  createOracleLifecycleFunction,
  createOracleSweepFunction,
  executeOracleLifecycle,
  type OracleLifecycleResult,
  type OracleLifecycleStepTools,
  type OracleSnapshot,
} from "./oracle-lifecycle";
import { createRadarFunction } from "./radar-cycle";
import { createTradingCycleFunction } from "./trading-cycle";
import { createTrustRefreshFunction } from "./trust-refresh";
import { withInngestContext, resolveMurmurRepoRoot, type InngestRuntimeContext } from "./context";

export * from "./client";
export {
  ACTIVE_MARKET_LEAD_MS,
  createActiveMarketWatchdogFunction,
  createCategoryMarketCycleFunction,
  createMarketCycleFunction,
  createOnDemandMarketCycleFunction,
  createOracleLifecycleFunction,
  createOracleSweepFunction,
  createTradingCycleFunction,
  createTrustRefreshFunction,
  executeEnsureActiveMarket,
  executeMarketCycle,
  executeOracleLifecycle,
  resolveMurmurRepoRoot,
  WATCHDOG_CATEGORY_ORDER,
  withInngestContext,
  type EnsureActiveMarketAttempt,
  type EnsureActiveMarketResult,
  type InngestRuntimeContext,
  type MarketCycleResult,
  type MarketCycleStepTools,
  type OracleLifecycleResult,
  type OracleLifecycleStepTools,
  type OracleSnapshot,
};

export function createMurmurInngestFunctions(
  deps: { readonly withContext?: typeof withInngestContext } = {},
) {
  return [
    createCategoryMarketCycleFunction("crypto", deps),
    createCategoryMarketCycleFunction("sports", deps),
    createCategoryMarketCycleFunction("weather", deps),
    createCategoryMarketCycleFunction("politics", deps),
    createOnDemandMarketCycleFunction(deps),
    createActiveMarketWatchdogFunction(deps),
    createOracleLifecycleFunction(deps),
    createOracleSweepFunction(deps),
    createRadarFunction(deps),
    createTradingCycleFunction(deps),
    createTrustRefreshFunction(deps),
  ] as const;
}

export const murmurInngestFunctions = createMurmurInngestFunctions();
