import {
  DEFAULT_RELEASE_GATES,
  evaluateStagePolicy,
  parsePublicEnv,
  type PublicEnv,
  type StagePolicyDecision,
} from "@murmur/core";

export function getPublicEnv(): PublicEnv {
  const browserOrigin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : undefined;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || browserOrigin;
  const runtimeUrl = process.env.NEXT_PUBLIC_RUNTIME_URL?.trim() || appUrl;
  const solanaRpcUrl =
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() ||
    (runtimeUrl ? `${runtimeUrl.replace(/\/+$/, "")}/api/rpc` : undefined);

  return parsePublicEnv({
    NEXT_PUBLIC_APP_STAGE: process.env.NEXT_PUBLIC_APP_STAGE,
    NEXT_PUBLIC_APP_URL: appUrl,
    NEXT_PUBLIC_RUNTIME_URL: runtimeUrl,
    NEXT_PUBLIC_SOLANA_RPC_URL: solanaRpcUrl,
    NEXT_PUBLIC_PM_AMM_PROGRAM_ID: process.env.NEXT_PUBLIC_PM_AMM_PROGRAM_ID,
    NEXT_PUBLIC_COLLATERAL_MINT: process.env.NEXT_PUBLIC_COLLATERAL_MINT,
    NEXT_PUBLIC_MURMUR_PROGRAM_ID: process.env.NEXT_PUBLIC_MURMUR_PROGRAM_ID,
  });
}

/**
 * Computes frontend-visible policy from build-inlined NEXT_PUBLIC_APP_STAGE.
 * Runtime stage/permissions are authoritative on the server and reconciled once
 * the runtime `/health` endpoint is active in Part 03+.
 */
export function getInitialFrontendStagePolicy(
  runtimeStageOverride?: "qa" | "public",
): StagePolicyDecision {
  const env = getPublicEnv();
  return evaluateStagePolicy({
    frontendStage: env.appStage,
    runtimeStage: runtimeStageOverride ?? env.appStage,
    autonomousExecutionEnabled: false,
    releaseGates: DEFAULT_RELEASE_GATES,
    authenticatedWallet: null,
    qaAllowlist: [],
  });
}
