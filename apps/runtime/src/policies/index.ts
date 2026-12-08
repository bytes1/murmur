import {
  DEFAULT_RELEASE_GATES,
  evaluateStagePolicy,
  parseAppStage,
  parseBooleanSwitch,
  type AppStage,
  type ReleaseReadinessGates,
  type StagePolicyDecision,
} from "@murmur/core";

export interface RuntimeStageConfig {
  readonly runtimeStage: AppStage;
  readonly autonomousExecutionEnabled: boolean;
  readonly qaAllowlist: readonly string[];
  readonly openQaTrading?: boolean;
}

export function loadRuntimeStageConfig(
  env: Record<string, string | undefined>,
): RuntimeStageConfig {
  const runtimeStage = parseAppStage(env.NEXT_PUBLIC_APP_STAGE);
  const autonomousExecutionEnabled = parseBooleanSwitch(
    env.ENABLE_AUTONOMOUS_EXECUTION,
    false,
  );
  const qaAllowlist = (env.QA_ALLOWLISTED_WALLETS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const openQaTrading = parseBooleanSwitch(env.ALLOW_OPEN_QA_TRADING, false);

  return {
    runtimeStage,
    autonomousExecutionEnabled,
    qaAllowlist,
    openQaTrading,
  };
}

export function evaluateRuntimeRequestPolicy(params: {
  config: RuntimeStageConfig;
  frontendStage?: AppStage;
  releaseGates?: ReleaseReadinessGates;
  authenticatedWallet?: string | null;
  incidentRollbackActive?: boolean;
  authorizedQaJob?: boolean;
}): StagePolicyDecision {
  return evaluateStagePolicy({
    frontendStage: params.frontendStage ?? params.config.runtimeStage,
    runtimeStage: params.config.runtimeStage,
    autonomousExecutionEnabled: params.config.autonomousExecutionEnabled,
    releaseGates: params.releaseGates ?? DEFAULT_RELEASE_GATES,
    authenticatedWallet: params.authenticatedWallet ?? null,
    qaAllowlist: params.config.qaAllowlist,
    qaOpenTrading: params.config.openQaTrading ?? false,
    incidentRollbackActive: params.incidentRollbackActive ?? false,
    authorizedQaJob: params.authorizedQaJob ?? false,
  });
}
