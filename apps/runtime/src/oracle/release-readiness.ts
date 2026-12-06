import {
  areReleaseGatesSatisfied,
  type ReleaseReadinessGates,
} from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import {
  deriveProtocolConfigPda,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
  type HttpSolanaRpcClient,
} from "@murmur/solana/client";
import type { BootAssertionResult } from "../agents/boot-assertions";
import type { Keeper } from "../agents/keeper";
import type { RuntimeConfig } from "../config";
import type { ReleaseGateCheckItem, ReleaseReadinessReport } from "./types";

export async function evaluateReleaseReadiness(deps: {
  readonly db: MurmurDatabase;
  readonly runtime: RuntimeConfig;
  readonly boot: BootAssertionResult;
  readonly rpc: HttpSolanaRpcClient;
  readonly keeper?: Keeper;
  readonly operatorApproved?: boolean;
}): Promise<ReleaseReadinessReport> {
  const { db, runtime, boot, rpc, keeper } = deps;
  const [murmurAcc, predictAcc, configAcc] = await rpc
    .getMultipleAccountsBase64(
      [
        MURMUR_PROGRAM_ID,
        PREDICT_DEVNET_CONFIG.programId,
        deriveProtocolConfigPda()[0].toBase58(),
      ],
      "confirmed",
    )
    .then((r) => r.value)
    .catch(() => [null, null, null]);

  const murmurExecutable = Boolean(murmurAcc?.executable);
  const predictExecutable = Boolean(predictAcc?.executable);
  const protocolConfigInitialized = Boolean(
    configAcc && configAcc.owner === MURMUR_PROGRAM_ID,
  );

  const citizens = keeper ? await keeper.listPublicCitizens().catch(() => []) : [];
  const executionAgents = citizens.filter((c) => c.kind === "execution_agent");
  const eligibleOracles = executionAgents.filter(
    (c) =>
      c.capability === "VOTE" && c.trust.dimensions.executionEligible,
  );
  const atlasEligible = executionAgents.some(
    (c) => c.id === "atlas" && c.trust.dimensions.executionEligible,
  );
  const mintEligible = executionAgents.some(
    (c) => c.id === "mint" && c.trust.dimensions.executionEligible,
  );
  const allSevenEligible =
    executionAgents.length === 7 &&
    executionAgents.every((c) => c.trust.dimensions.executionEligible);

  const [
    publishedMarkets,
    confirmedTrades,
    confirmedVotes,
    confirmedChallenges,
    settledMarkets,
    confirmedRedemptions,
    mismatchIncidents,
  ] = await Promise.all([
    db.prisma.market.count({
      where: { isSmokeTest: false, publishedAt: { not: null }, marketRecordPda: { not: null } },
    }),
    db.prisma.trade.count({ where: { confirmation: "FINALIZED" } }),
    db.prisma.oracleVote.count({ where: { txSignature: { not: null } } }),
    db.prisma.challenge.count({ where: { challengeTxSignature: { not: null } } }),
    db.prisma.resolution.count({
      where: { status: "SETTLED", settleTxSignature: { not: null } },
    }),
    db.prisma.indexedMarketEvent.count({ where: { kind: "REDEMPTION" } }),
    db.prisma.market.count({ where: { onchainStatus: "SETTLEMENT_MISMATCH" } }),
  ]).catch(() => [0, 0, 0, 0, 0, 0, 0]);

  const gates: ReleaseReadinessGates = {
    identityVerified: allSevenEligible,
    authorityFrozen: murmurExecutable && predictExecutable && protocolConfigInitialized,
    fundedTradingVerified: publishedMarkets > 0 && confirmedTrades > 0,
    oraclePathsVerified: confirmedVotes >= 2 && settledMarkets > 0 && mismatchIncidents === 0,
    escrowVerified: confirmedChallenges > 0,
    redemptionVerified: confirmedRedemptions > 0,
    operatorApproved: Boolean(deps.operatorApproved),
  };

  const items: ReleaseGateCheckItem[] = [
    {
      id: "boot_integrity",
      title: "Deterministic seed / card / DB boot integrity",
      status: boot.mode === "verified_ready" ? "PASS" : "BLOCKED",
      detail: `mode=${boot.mode}, verifiedAgents=${boot.agents.filter((a) => a.status === "ok").length}`,
    },
    {
      id: "deployed_programs",
      title: "Preserved Murmur & official PREDICT devnet executables",
      status: murmurExecutable && predictExecutable ? "PASS" : "BLOCKED",
      detail: `murmur=${murmurExecutable}, predict=${predictExecutable}`,
    },
    {
      id: "protocol_config",
      title: "On-chain ProtocolConfig initialized with immutable treasury & attester",
      status: protocolConfigInitialized ? "PASS" : "BLOCKED",
      detail: protocolConfigInitialized
        ? "ProtocolConfig initialized on devnet"
        : "Pending real immutable TREASURY, ATTESTER, and APPEAL_AUTHORITY configuration",
    },
    {
      id: "concordium_identities",
      title: "Concordium CIS-8004/CIS-8 bindings & Solana attestations (all 7 execution agents)",
      status: allSevenEligible ? "PASS" : "BLOCKED",
      detail: `atlas=${atlasEligible}, mint=${mintEligible}, eligibleOracles=${eligibleOracles.length}/3 (contract quorum needs 2/3; release policy requires 3/3 available)`,
    },
    {
      id: "governed_markets_and_trading",
      title: "Live devnet governed market creation, funding & finalized trades",
      status: publishedMarkets > 0 && confirmedTrades > 0 ? "PASS" : "BLOCKED",
      detail: `publishedMarkets=${publishedMarkets}, finalizedTrades=${confirmedTrades}`,
    },
    {
      id: "oracle_voting_and_settlement",
      title: "Live devnet oracle voting, quorum, finalization & PREDICT settlement",
      status:
        mismatchIncidents > 0
          ? "FAIL"
          : confirmedVotes >= 2 && settledMarkets > 0
            ? "PASS"
            : "BLOCKED",
      detail: `confirmedVotes=${confirmedVotes}, settledMarkets=${settledMarkets}, mismatchIncidents=${mismatchIncidents}`,
    },
    {
      id: "challenge_and_escrow",
      title: "Live devnet bonded challenge, review & post-settlement bond recovery",
      status: confirmedChallenges > 0 ? "PASS" : "BLOCKED",
      detail: `confirmedChallenges=${confirmedChallenges} (verified on cloned-PREDICT local validator; live devnet awaits prerequisites)`,
    },
    {
      id: "winning_redemption",
      title: "Live devnet winning outcome redemption & reconciled accounting",
      status: confirmedRedemptions > 0 ? "PASS" : "BLOCKED",
      detail: `indexedRedemptions=${confirmedRedemptions} (verified on cloned-PREDICT local validator)`,
    },
    {
      id: "operator_approval",
      title: "Explicit operator approval for public stage activation",
      status: gates.operatorApproved ? "PASS" : "BLOCKED",
      detail: `runtimeStage=${runtime.appStage}, autonomousExecutionEnabled=${runtime.autonomousExecutionEnabled}`,
    },
  ];

  const releaseReady = areReleaseGatesSatisfied(gates) && mismatchIncidents === 0;
  return {
    evaluatedAtUtc: new Date().toISOString(),
    runtimeStage: runtime.appStage,
    autonomousExecutionEnabled: runtime.autonomousExecutionEnabled,
    releaseReady,
    gates,
    items,
    recommendation: releaseReady
      ? "ELIGIBLE_FOR_OPERATOR_APPROVAL"
      : "STAY_IN_QA",
  };
}
