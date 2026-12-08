import { z } from "zod";

export const APP_STAGES = ["qa", "public"] as const;
export type AppStage = (typeof APP_STAGES)[number];

export const AppStageSchema = z.enum(APP_STAGES);

/**
 * Parse NEXT_PUBLIC_APP_STAGE strictly per spec section 7.1:
 * defaults to "qa" when undefined/empty, rejects any invalid value.
 */
export function parseAppStage(raw: string | undefined | null): AppStage {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return "qa";
  }
  const normalized = raw.trim();
  const parsed = AppStageSchema.safeParse(normalized);
  if (!parsed.success) {
    throw new Error(
      `Invalid NEXT_PUBLIC_APP_STAGE "${raw}". Expected "qa" or "public".`,
    );
  }
  return parsed.data;
}

/**
 * Parse strict server/env boolean switches such as ENABLE_AUTONOMOUS_EXECUTION.
 */
export function parseBooleanSwitch(
  raw: string | undefined | null,
  defaultValue = false,
): boolean {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return defaultValue;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  throw new Error(
    `Invalid boolean configuration value "${raw}". Expected "true" or "false".`,
  );
}

export const ReleaseReadinessGatesSchema = z.object({
  identityVerified: z.boolean(),
  authorityFrozen: z.boolean(),
  fundedTradingVerified: z.boolean(),
  oraclePathsVerified: z.boolean(),
  escrowVerified: z.boolean(),
  redemptionVerified: z.boolean(),
  operatorApproved: z.boolean(),
});

export type ReleaseReadinessGates = z.infer<typeof ReleaseReadinessGatesSchema>;

export const DEFAULT_RELEASE_GATES: Readonly<ReleaseReadinessGates> = Object.freeze({
  identityVerified: false,
  authorityFrozen: false,
  fundedTradingVerified: false,
  oraclePathsVerified: false,
  escrowVerified: false,
  redemptionVerified: false,
  operatorApproved: false,
});

export function areReleaseGatesSatisfied(gates: ReleaseReadinessGates): boolean {
  return (
    gates.identityVerified &&
    gates.authorityFrozen &&
    gates.fundedTradingVerified &&
    gates.oraclePathsVerified &&
    gates.escrowVerified &&
    gates.redemptionVerified &&
    gates.operatorApproved
  );
}

export function listPendingReleaseGates(
  gates: ReleaseReadinessGates,
): Array<keyof ReleaseReadinessGates> {
  const keys = Object.keys(gates) as Array<keyof ReleaseReadinessGates>;
  return keys.filter((key) => !gates[key]);
}

export interface StagePolicyInput {
  frontendStage: AppStage;
  runtimeStage: AppStage;
  /**
   * Server-only autonomous execution switch (ENABLE_AUTONOMOUS_EXECUTION).
   * Always false in browser evaluation contexts.
   */
  autonomousExecutionEnabled: boolean;
  releaseGates: ReleaseReadinessGates;
  incidentRollbackActive?: boolean;
  /**
   * Authenticated wallet address verified via wallet signature, never an unverified header/query.
   */
  authenticatedWallet?: string | null;
  qaAllowlist?: readonly string[];
  /**
   * Optional explicit opt-in switch (ALLOW_OPEN_QA_TRADING) allowing any authenticated
   * external devnet wallet to submit QA trades/faucet requests during open public devnet
   * testing without bypassing formal public release gates or enabling autonomous execution.
   */
  qaOpenTrading?: boolean;
  authorizedQaJob?: boolean;
}

export interface StagePolicyDecision {
  frontendStage: AppStage;
  runtimeStage: AppStage;
  stageMismatch: boolean;
  incidentRollbackActive: boolean;
  releaseReadinessPassed: boolean;
  pendingReleaseGates: Array<keyof ReleaseReadinessGates>;
  canExploreAndRead: true;
  canCreateNewMarket: boolean;
  canSubmitNewTrade: boolean;
  canRunAutonomousExecution: boolean;
  canRunAuthorizedQaJob: boolean;
  /**
   * Lawful recovery and lifecycle actions for existing positions remain preserved
   * even across QA mode, stage mismatch, incident lockdown, or rollback.
   */
  canSubmitEvidence: true;
  canSubmitChallenge: true;
  canClaimChallengeBond: true;
  canTriggerSettlement: true;
  canRedeemExistingPosition: true;
  blockingReasons: string[];
}

export function evaluateStagePolicy(
  input: StagePolicyInput,
): StagePolicyDecision {
  const stageMismatch = input.frontendStage !== input.runtimeStage;
  const incidentRollbackActive = input.incidentRollbackActive ?? false;
  const releaseReadinessPassed = areReleaseGatesSatisfied(input.releaseGates);
  const pendingReleaseGates = listPendingReleaseGates(input.releaseGates);

  const allowlist = input.qaAllowlist ?? [];
  const authenticatedWallet = input.authenticatedWallet ?? null;
  const hasAuthenticatedWallet =
    authenticatedWallet !== null && authenticatedWallet.length > 0;
  const isAllowlistedQaWallet =
    hasAuthenticatedWallet && allowlist.includes(authenticatedWallet);
  const isEligibleQaTrader =
    isAllowlistedQaWallet ||
    (Boolean(input.qaOpenTrading) && hasAuthenticatedWallet);

  const blockingReasons: string[] = [];

  if (stageMismatch) {
    blockingReasons.push(
      `Stage mismatch: frontend=${input.frontendStage} disagrees with runtime=${input.runtimeStage}. New trading and market creation disabled.`,
    );
  }
  if (incidentRollbackActive) {
    blockingReasons.push(
      "Incident or rollback lock active: new risk disabled while existing position recovery remains open.",
    );
  }
  if (input.runtimeStage === "public" && !releaseReadinessPassed) {
    blockingReasons.push(
      `Public release gates incomplete: ${pendingReleaseGates.join(", ")}. Failing closed for new risky actions.`,
    );
  }
  if (input.runtimeStage === "qa" && !isEligibleQaTrader) {
    blockingReasons.push(
      "QA staging mode: new market creation and trade submission require an authenticated allowlisted QA wallet.",
    );
  }

  let canCreateNewMarket = false;
  let canSubmitNewTrade = false;
  let canRunAutonomousExecution = false;
  let canRunAuthorizedQaJob = false;

  if (!stageMismatch && !incidentRollbackActive) {
    if (input.runtimeStage === "qa") {
      canCreateNewMarket = isAllowlistedQaWallet;
      canSubmitNewTrade = isEligibleQaTrader;
      canRunAuthorizedQaJob = Boolean(input.authorizedQaJob);
      canRunAutonomousExecution = false;
    } else if (input.runtimeStage === "public" && releaseReadinessPassed) {
      canCreateNewMarket = true;
      canSubmitNewTrade = true;
      canRunAutonomousExecution = input.autonomousExecutionEnabled;
      canRunAuthorizedQaJob = false;
    }
  }

  return {
    frontendStage: input.frontendStage,
    runtimeStage: input.runtimeStage,
    stageMismatch,
    incidentRollbackActive,
    releaseReadinessPassed,
    pendingReleaseGates,
    canExploreAndRead: true,
    canCreateNewMarket,
    canSubmitNewTrade,
    canRunAutonomousExecution,
    canRunAuthorizedQaJob,
    canSubmitEvidence: true,
    canSubmitChallenge: true,
    canClaimChallengeBond: true,
    canTriggerSettlement: true,
    canRedeemExistingPosition: true,
    blockingReasons,
  };
}
