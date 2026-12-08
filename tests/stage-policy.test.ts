import { describe, expect, it } from "vitest";
import {
  DEFAULT_RELEASE_GATES,
  evaluateStagePolicy,
  parseAppStage,
  parseBooleanSwitch,
  type ReleaseReadinessGates,
} from "@murmur/core";

const ALL_GATES_PASSED: ReleaseReadinessGates = {
  identityVerified: true,
  authorityFrozen: true,
  fundedTradingVerified: true,
  oraclePathsVerified: true,
  escrowVerified: true,
  redemptionVerified: true,
  operatorApproved: true,
};

describe("Centralized QA / Public Stage Policy (section 7.1)", () => {
  it("defaults NEXT_PUBLIC_APP_STAGE to qa and rejects invalid values", () => {
    expect(parseAppStage(undefined)).toBe("qa");
    expect(parseAppStage("")).toBe("qa");
    expect(parseAppStage("  ")).toBe("qa");
    expect(parseAppStage("qa")).toBe("qa");
    expect(parseAppStage("public")).toBe("public");

    expect(() => parseAppStage("production")).toThrow(/Invalid NEXT_PUBLIC_APP_STAGE/);
    expect(() => parseAppStage("mainnet")).toThrow(/Invalid NEXT_PUBLIC_APP_STAGE/);
    expect(() => parseAppStage("QA")).toThrow(/Invalid NEXT_PUBLIC_APP_STAGE/);
  });

  it("parses boolean switches strictly with false default", () => {
    expect(parseBooleanSwitch(undefined)).toBe(false);
    expect(parseBooleanSwitch("")).toBe(false);
    expect(parseBooleanSwitch("false")).toBe(false);
    expect(parseBooleanSwitch("true")).toBe(true);
    expect(() => parseBooleanSwitch("1")).toThrow(/Invalid boolean/);
    expect(() => parseBooleanSwitch("yes")).toThrow(/Invalid boolean/);
  });

  it("restricts QA trading/creation to authenticated allowlisted wallets while allowing exploration and recovery", () => {
    const anonymousDecision = evaluateStagePolicy({
      frontendStage: "qa",
      runtimeStage: "qa",
      autonomousExecutionEnabled: true,
      releaseGates: DEFAULT_RELEASE_GATES,
      authenticatedWallet: null,
      qaAllowlist: ["QaWallet1111111111111111111111111111111111"],
    });

    expect(anonymousDecision.canExploreAndRead).toBe(true);
    expect(anonymousDecision.canCreateNewMarket).toBe(false);
    expect(anonymousDecision.canSubmitNewTrade).toBe(false);
    expect(anonymousDecision.canRunAutonomousExecution).toBe(false);
    expect(anonymousDecision.canSubmitEvidence).toBe(true);
    expect(anonymousDecision.canSubmitChallenge).toBe(true);
    expect(anonymousDecision.canClaimChallengeBond).toBe(true);
    expect(anonymousDecision.canTriggerSettlement).toBe(true);
    expect(anonymousDecision.canRedeemExistingPosition).toBe(true);

    const allowlistedDecision = evaluateStagePolicy({
      frontendStage: "qa",
      runtimeStage: "qa",
      autonomousExecutionEnabled: false,
      releaseGates: DEFAULT_RELEASE_GATES,
      authenticatedWallet: "QaWallet1111111111111111111111111111111111",
      qaAllowlist: ["QaWallet1111111111111111111111111111111111"],
      authorizedQaJob: true,
    });

    expect(allowlistedDecision.canCreateNewMarket).toBe(true);
    expect(allowlistedDecision.canSubmitNewTrade).toBe(true);
    expect(allowlistedDecision.canRunAuthorizedQaJob).toBe(true);
    expect(allowlistedDecision.canRunAutonomousExecution).toBe(false);
  });

  it("fails closed in public stage when release readiness gates are incomplete", () => {
    const decision = evaluateStagePolicy({
      frontendStage: "public",
      runtimeStage: "public",
      autonomousExecutionEnabled: true,
      releaseGates: {
        ...ALL_GATES_PASSED,
        escrowVerified: false,
      },
    });

    expect(decision.releaseReadinessPassed).toBe(false);
    expect(decision.pendingReleaseGates).toEqual(["escrowVerified"]);
    expect(decision.canCreateNewMarket).toBe(false);
    expect(decision.canSubmitNewTrade).toBe(false);
    expect(decision.canRunAutonomousExecution).toBe(false);
    expect(decision.canRedeemExistingPosition).toBe(true);
    expect(decision.canClaimChallengeBond).toBe(true);
  });

  it("enables public trading when gates pass while keeping autonomous execution an independent server switch", () => {
    const manualOnly = evaluateStagePolicy({
      frontendStage: "public",
      runtimeStage: "public",
      autonomousExecutionEnabled: false,
      releaseGates: ALL_GATES_PASSED,
    });

    expect(manualOnly.releaseReadinessPassed).toBe(true);
    expect(manualOnly.canCreateNewMarket).toBe(true);
    expect(manualOnly.canSubmitNewTrade).toBe(true);
    expect(manualOnly.canRunAutonomousExecution).toBe(false);

    const autonomous = evaluateStagePolicy({
      frontendStage: "public",
      runtimeStage: "public",
      autonomousExecutionEnabled: true,
      releaseGates: ALL_GATES_PASSED,
    });

    expect(autonomous.canRunAutonomousExecution).toBe(true);
  });

  it("disables new risk on stage mismatch and incident rollback while preserving all recovery rights", () => {
    const mismatch = evaluateStagePolicy({
      frontendStage: "public",
      runtimeStage: "qa",
      autonomousExecutionEnabled: true,
      releaseGates: ALL_GATES_PASSED,
      authenticatedWallet: "QaWallet1111111111111111111111111111111111",
      qaAllowlist: ["QaWallet1111111111111111111111111111111111"],
    });

    expect(mismatch.stageMismatch).toBe(true);
    expect(mismatch.canCreateNewMarket).toBe(false);
    expect(mismatch.canSubmitNewTrade).toBe(false);
    expect(mismatch.canRunAutonomousExecution).toBe(false);
    expect(mismatch.canSubmitEvidence).toBe(true);
    expect(mismatch.canSubmitChallenge).toBe(true);
    expect(mismatch.canClaimChallengeBond).toBe(true);
    expect(mismatch.canTriggerSettlement).toBe(true);
    expect(mismatch.canRedeemExistingPosition).toBe(true);

    const rollback = evaluateStagePolicy({
      frontendStage: "public",
      runtimeStage: "public",
      autonomousExecutionEnabled: true,
      releaseGates: ALL_GATES_PASSED,
      incidentRollbackActive: true,
    });

    expect(rollback.incidentRollbackActive).toBe(true);
    expect(rollback.canCreateNewMarket).toBe(false);
    expect(rollback.canSubmitNewTrade).toBe(false);
    expect(rollback.canRunAutonomousExecution).toBe(false);
    expect(rollback.canClaimChallengeBond).toBe(true);
    expect(rollback.canRedeemExistingPosition).toBe(true);
    expect(rollback.canTriggerSettlement).toBe(true);
  });

  it("allows any authenticated external wallet to trade in QA only when qaOpenTrading is explicitly enabled, without opening creation or bypassing public gates", () => {
    const publicTester = evaluateStagePolicy({
      frontendStage: "qa",
      runtimeStage: "qa",
      autonomousExecutionEnabled: true,
      releaseGates: DEFAULT_RELEASE_GATES,
      authenticatedWallet: "TesterWallet22222222222222222222222222222222",
      qaAllowlist: [],
      qaOpenTrading: true,
    });

    expect(publicTester.canSubmitNewTrade).toBe(true);
    expect(publicTester.canCreateNewMarket).toBe(false);
    expect(publicTester.canRunAutonomousExecution).toBe(false);

    const anonymous = evaluateStagePolicy({
      frontendStage: "qa",
      runtimeStage: "qa",
      autonomousExecutionEnabled: false,
      releaseGates: DEFAULT_RELEASE_GATES,
      authenticatedWallet: null,
      qaAllowlist: [],
      qaOpenTrading: true,
    });
    expect(anonymous.canSubmitNewTrade).toBe(false);

    const rollbackLocked = evaluateStagePolicy({
      frontendStage: "qa",
      runtimeStage: "qa",
      autonomousExecutionEnabled: false,
      releaseGates: DEFAULT_RELEASE_GATES,
      authenticatedWallet: "TesterWallet22222222222222222222222222222222",
      qaAllowlist: [],
      qaOpenTrading: true,
      incidentRollbackActive: true,
    });
    expect(rollbackLocked.canSubmitNewTrade).toBe(false);

    const publicStillGated = evaluateStagePolicy({
      frontendStage: "public",
      runtimeStage: "public",
      autonomousExecutionEnabled: false,
      releaseGates: DEFAULT_RELEASE_GATES,
      authenticatedWallet: "TesterWallet22222222222222222222222222222222",
      qaOpenTrading: true,
    });
    expect(publicStillGated.canSubmitNewTrade).toBe(false);
  });
});
