import type { MurmurDatabase, Prisma } from "@murmur/database";
import {
  buildPredictClaimWinningsInstructions,
  PREDICT_DEVNET_CONFIG,
  PublicKey,
  SOLANA_DEVNET_GENESIS_HASH,
  type HttpSolanaRpcClient,
} from "@murmur/solana/client";
import {
  deriveSolanaKeypairFromMasterSeed,
  SolanaTransactionManager,
  type Keypair,
} from "@murmur/solana/server";
import type { BootAssertionResult } from "../agents/boot-assertions";
import { readOracleState } from "../api/oracle-state";
import type { RuntimeConfig } from "../config";
import { PrismaTransactionIntentStore } from "../markets/service";
import { readTradingWallet } from "../trading/wallet";

const TRADING_AGENTS = [
  { id: "bull" as const, index: 2 },
  { id: "bear" as const, index: 3 },
] as const;

export interface AgentRedemptionOutcome {
  readonly agentId: "bull" | "bear";
  readonly marketId: string;
  readonly status:
    | "REDEEMED"
    | "NO_WINNING_SHARES"
    | "NOT_SETTLED"
    | "RECONCILIATION_REQUIRED"
    | "BLOCKED"
    | "FAILED";
  readonly winningOutcome: "YES" | "NO" | null;
  readonly sharesMicro: string;
  readonly collateralReceivedMicro: string | null;
  readonly txSignature: string | null;
  readonly detail: string;
}

/**
 * Autonomous Bull & Bear winning outcome redemption.
 * Explicitly treated as legitimate asset recovery (separate from speculative trading),
 * so it remains available even when new speculative trading is disabled, subject to boot integrity.
 */
export function createAgentRedemptionService(deps: {
  readonly db: MurmurDatabase;
  readonly runtime: RuntimeConfig;
  readonly boot: BootAssertionResult;
  readonly rpc: HttpSolanaRpcClient;
  readonly allowLocalnetGenesis?: boolean;
  readonly keypairOverride?: (agentId: "bull" | "bear") => Keypair;
}) {
  const { db, runtime, boot, rpc } = deps;
  const manager = new SolanaTransactionManager({
    rpc,
    store: new PrismaTransactionIntentStore(db),
  });

  function resolveTraderSigner(agentId: "bull" | "bear", index: number): Keypair {
    if (deps.keypairOverride) return deps.keypairOverride(agentId);
    if (
      boot.mode !== "verified_ready" ||
      !boot.signingEnabled ||
      !runtime.agentMasterSeedBase64
    ) {
      throw new Error("AGENT_BOOT_SIGNING_LOCKED");
    }
    return deriveSolanaKeypairFromMasterSeed(
      runtime.agentMasterSeedBase64,
      index,
      runtime.agentDerivationVersion,
    ).keypair;
  }

  async function redeemAgentForMarket(
    agentId: "bull" | "bear",
    marketId: string,
  ): Promise<AgentRedemptionOutcome> {
    if (!deps.allowLocalnetGenesis) {
      if ((await rpc.getGenesisHash()) !== SOLANA_DEVNET_GENESIS_HASH) {
        return {
          agentId,
          marketId,
          status: "BLOCKED",
          winningOutcome: null,
          sharesMicro: "0",
          collateralReceivedMicro: null,
          txSignature: null,
          detail: "Devnet genesis check failed.",
        };
      }
    }

    const market = await db.prisma.market.findUniqueOrThrow({
      where: { id: marketId },
      include: {
        proposal: {
          select: {
            canonicalRulesText: true,
            resolutionRulesJson: true,
            selectedMechanism: true,
          },
        },
      },
    });
    const oracle = await readOracleState(rpc, market);
    if (
      oracle.settlement !== "VERIFIED" ||
      (oracle.finalOutcome !== "YES" && oracle.finalOutcome !== "NO")
    ) {
      return {
        agentId,
        marketId,
        status: "NOT_SETTLED",
        winningOutcome: null,
        sharesMicro: "0",
        collateralReceivedMicro: null,
        txSignature: null,
        detail: "Upstream PREDICT settlement is not verified; redemption unavailable.",
      };
    }

    const entry = TRADING_AGENTS.find((t) => t.id === agentId)!;
    let signer: Keypair;
    try {
      signer = resolveTraderSigner(agentId, entry.index);
    } catch (error) {
      return {
        agentId,
        marketId,
        status: "BLOCKED",
        winningOutcome: oracle.finalOutcome,
        sharesMicro: "0",
        collateralReceivedMicro: null,
        txSignature: null,
        detail: error instanceof Error ? error.message : "Signer unavailable.",
      };
    }

    const walletAddress = signer.publicKey.toBase58();
    const winningMint =
      oracle.finalOutcome === "YES" ? market.yesMint : market.noMint;
    const targetMints = [winningMint, PREDICT_DEVNET_CONFIG.collateralMint];
    const before = await readTradingWallet(rpc, walletAddress, targetMints);
    const winningShares = before.holdings.get(winningMint) ?? 0n;

    if (winningShares <= 0n) {
      return {
        agentId,
        marketId,
        status: "NO_WINNING_SHARES",
        winningOutcome: oracle.finalOutcome,
        sharesMicro: "0",
        collateralReceivedMicro: null,
        txSignature: null,
        detail: `${agentId} holds zero winning ${oracle.finalOutcome} shares.`,
      };
    }

    const idempotencyKey = `agent:redeem:${agentId}:${market.id}`;
    const ixs = buildPredictClaimWinningsInstructions({
      signer: signer.publicKey,
      market: new PublicKey(market.chainAddress),
    });

    const exec = await manager.executeIdempotent({
      idempotencyKey,
      actorAgentId: agentId,
      actorWallet: walletAddress,
      actionType: "AGENT_REDEMPTION",
      marketId: market.id,
      instructions: ixs,
      feePayer: signer,
      metadata: {
        winningOutcome: oracle.finalOutcome,
        sharesBeforeMicro: winningShares.toString(),
        collateralBeforeMicro: before.collateral.toString(),
      },
      confirmationPolicy: { maxTimeoutMs: 30_000, pollIntervalMs: 500 },
    });

    if (exec.status === "timeout_unknown" || exec.status === "expired_unknown") {
      return {
        agentId,
        marketId,
        status: "RECONCILIATION_REQUIRED",
        winningOutcome: oracle.finalOutcome,
        sharesMicro: winningShares.toString(),
        collateralReceivedMicro: null,
        txSignature: exec.signature,
        detail: "Agent redemption confirmation status is unknown.",
      };
    }
    if (exec.status === "failed") {
      return {
        agentId,
        marketId,
        status: "FAILED",
        winningOutcome: oracle.finalOutcome,
        sharesMicro: winningShares.toString(),
        collateralReceivedMicro: null,
        txSignature: exec.signature,
        detail: exec.error ?? "Agent winning redemption failed.",
      };
    }

    const after = await readTradingWallet(rpc, walletAddress, targetMints);
    const received =
      after.collateral > before.collateral
        ? after.collateral - before.collateral
        : 0n;

    await db.prisma.$transaction(async (tx) => {
      await tx.agentDecision.create({
        data: {
          agentId,
          marketId: market.id,
          decisionType: "AGENT_REDEMPTION",
          action: "REDEEM_WINNINGS",
          rationale: `Redeemed ${winningShares.toString()} winning ${oracle.finalOutcome} shares for ${received.toString()} micro-mUSDC.`,
          policyApproved: true,
          policyReason: "VERIFIED_UPSTREAM_SETTLEMENT_RECOVERY",
          txSignature: exec.signature,
        },
      });
      await tx.activityEvent.upsert({
        where: { eventId: `oracle:redemption:${exec.signature}` },
        update: {},
        create: {
          eventId: `oracle:redemption:${exec.signature}`,
          type: "oracle.redemption_confirmed",
          agentId,
          marketId: market.id,
          txSignature: exec.signature,
          stage: runtime.appStage,
          payloadJson: {
            actorClass: "FIRST_PARTY_AGENT",
            wallet: walletAddress,
            winningOutcome: oracle.finalOutcome,
            sharesMicro: winningShares.toString(),
            collateralReceivedMicro: received.toString(),
          } as Prisma.InputJsonValue,
        },
      });
    });

    return {
      agentId,
      marketId,
      status: "REDEEMED",
      winningOutcome: oracle.finalOutcome,
      sharesMicro: winningShares.toString(),
      collateralReceivedMicro: received.toString(),
      txSignature: exec.signature,
      detail: `Redeemed ${received.toString()} micro-mUSDC for ${agentId}.`,
    };
  }

  async function scanSettledMarketsForAgentRedemptions(): Promise<
    AgentRedemptionOutcome[]
  > {
    const settledMarkets = await db.prisma.market.findMany({
      where: {
        isSmokeTest: false,
        publishedAt: { not: null },
        marketRecordPda: { not: null },
        onchainStatus: "SETTLED",
      },
      orderBy: { updatedAt: "desc" },
      take: 25,
      select: { id: true },
    });
    const results: AgentRedemptionOutcome[] = [];
    for (const market of settledMarkets) {
      for (const trader of TRADING_AGENTS) {
        const outcome = await redeemAgentForMarket(trader.id, market.id).catch(
          (err): AgentRedemptionOutcome => ({
            agentId: trader.id,
            marketId: market.id,
            status: "FAILED",
            winningOutcome: null,
            sharesMicro: "0",
            collateralReceivedMicro: null,
            txSignature: null,
            detail: err instanceof Error ? err.message : "Redemption error",
          }),
        );
        if (outcome.status !== "NO_WINNING_SHARES") {
          results.push(outcome);
        }
      }
    }
    return results;
  }

  return { redeemAgentForMarket, scanSettledMarketsForAgentRedemptions };
}
