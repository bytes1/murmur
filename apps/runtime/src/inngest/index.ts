import {
  createMarketCycleFunction,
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
import { createTradingCycleFunction } from "./trading-cycle";
import { createTrustRefreshFunction } from "./trust-refresh";
import { withInngestContext, resolveMurmurRepoRoot, type InngestRuntimeContext } from "./context";

export * from "./client";
export {
  createMarketCycleFunction,
  createOracleLifecycleFunction,
  createOracleSweepFunction,
  createTradingCycleFunction,
  createTrustRefreshFunction,
  executeMarketCycle,
  executeOracleLifecycle,
  resolveMurmurRepoRoot,
  withInngestContext,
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
    createMarketCycleFunction(deps),
    createOracleLifecycleFunction(deps),
    createOracleSweepFunction(deps),
    createTradingCycleFunction(deps),
    createTrustRefreshFunction(deps),
  ] as const;
}

export const murmurInngestFunctions = createMurmurInngestFunctions();
