import { createHash } from "node:crypto";
import type { MurmurDatabase, Prisma } from "@murmur/database";
import {
  buildClaimChallengeBondInstruction,
  buildEscalateExpiredInstruction,
  buildFinalizeResolutionInstruction,
  PublicKey,
  SOLANA_DEVNET_GENESIS_HASH,
  type HttpSolanaRpcClient,
} from "@murmur/solana/client";
import { SolanaTransactionManager, type Keypair } from "@murmur/solana/server";
import { readOracleState } from "../api/oracle-state";
import type { RuntimeConfig } from "../config";
import { PrismaTransactionIntentStore } from "../markets/service";
import type { OracleRuntimeConfig } from "./config";
import { getPublicEvidenceByHash } from "./evidence-store";

export interface SettlementKeeperResult {
  readonly marketId: string;
  readonly action:
    | "SYNCED"
    | "ESCALATED_APPEAL_TIMEOUT"
    | "ESCALATED_NO_QUORUM"
    | "SETTLED"
    | "BOND_CLAIMED"
    | "SETTLEMENT_MISMATCH_INCIDENT"
    | "RECONCILIATION_REQUIRED"
    | "WAITING"
    | "NO_FEE_PAYER";
  readonly onchainStatus: string;
  readonly settlement: "PENDING" | "VERIFIED" | "MISMATCH";
  readonly txSignature: string | null;
  readonly detail: string;
}

export function createSettlementKeeper(deps: {
  readonly db: MurmurDatabase;
  readonly runtime: RuntimeConfig;
  readonly config: OracleRuntimeConfig;
  readonly rpc: HttpSolanaRpcClient;
  readonly feePayer?: Keypair | null;
  readonly allowLocalnetGenesis?: boolean;
}) {
  const { db, runtime, config, rpc } = deps;
  const manager = new SolanaTransactionManager({
    rpc,
    store: new PrismaTransactionIntentStore(db),
  });
  const feePayer = deps.feePayer ?? config.keeperFeePayer;

  async function withMarketLock<T>(
    marketId: string,
    fn: () => Promise<T>,
  ): Promise<T | null> {
    const key = createHash("sha256").update(`settlement:${marketId}`).digest().readInt32BE(0);
    const client = await db.directPool.connect();
    let locked = false;
    let broken = false;
    try {
      locked = !!(
        await client.query<{ locked: boolean }>(
          "SELECT pg_try_advisory_lock(9012, $1::integer) AS locked",
          [key],
        )
      ).rows[0]?.locked;
      if (!locked) return null;
      return await fn();
    } finally {
      if (locked) {
        try {
          await client.query("SELECT pg_advisory_unlock(9012, $1::integer)", [key]);
        } catch {
          broken = true;
        }
      }
      client.release(broken);
    }
  }

  async function emit(
    eventId: string,
    type: string,
    marketId: string,
    payload: Record<string, unknown>,
    txSignature?: string | null,
  ) {
    await db.prisma.activityEvent.upsert({
      where: { eventId },
      update: {},
      create: {
        eventId,
        type,
        agentId: "keeper",
        marketId,
        txSignature: txSignature ?? undefined,
        stage: runtime.appStage,
        payloadJson: payload as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Reconcile NeonDB Market / Resolution / Challenge rows from authoritative on-chain state.
   */
  async function syncOnchainToDb(
    market: { id: string; winningSide: number },
    oracle: Awaited<ReturnType<typeof readOracleState>>,
    sigs?: { finalize?: string | null; settle?: string | null; bondClaim?: string | null },
  ) {
    const winningSide =
      oracle.settlement === "VERIFIED"
        ? oracle.finalOutcome === "YES"
          ? 1
          : oracle.finalOutcome === "NO"
            ? 2
            : 0
        : market.winningSide;

    await db.prisma.$transaction(async (tx) => {
      await tx.market.update({
        where: { id: market.id },
        data: {
          onchainStatus:
            oracle.settlement === "MISMATCH"
              ? "SETTLEMENT_MISMATCH"
              : oracle.onchainStatus,
          winningSide,
        },
      });
      await tx.resolution.upsert({
        where: { marketId: market.id },
        create: {
          marketId: market.id,
          status:
            oracle.settlement === "MISMATCH"
              ? "SETTLEMENT_MISMATCH"
              : oracle.onchainStatus,
          proposedOutcome: oracle.proposedOutcome,
          proposedAtUtc: oracle.proposedAt ? new Date(oracle.proposedAt) : null,
          finalOutcome: oracle.finalOutcome,
          challengeDeadlineUtc: oracle.challengeDeadline
            ? new Date(oracle.challengeDeadline)
            : null,
          initialVoteDeadlineUtc: oracle.initialVoteDeadline
            ? new Date(oracle.initialVoteDeadline)
            : null,
          appealDeadlineUtc: oracle.appealDeadline
            ? new Date(oracle.appealDeadline)
            : null,
          finalizeTxSignature: sigs?.finalize ?? null,
          settleTxSignature: sigs?.settle ?? null,
        },
        update: {
          status:
            oracle.settlement === "MISMATCH"
              ? "SETTLEMENT_MISMATCH"
              : oracle.onchainStatus,
          proposedOutcome: oracle.proposedOutcome,
          proposedAtUtc: oracle.proposedAt ? new Date(oracle.proposedAt) : null,
          finalOutcome: oracle.finalOutcome,
          challengeDeadlineUtc: oracle.challengeDeadline
            ? new Date(oracle.challengeDeadline)
            : null,
          initialVoteDeadlineUtc: oracle.initialVoteDeadline
            ? new Date(oracle.initialVoteDeadline)
            : null,
          appealDeadlineUtc: oracle.appealDeadline
            ? new Date(oracle.appealDeadline)
            : null,
          ...(sigs?.finalize ? { finalizeTxSignature: sigs.finalize } : {}),
          ...(sigs?.settle ? { settleTxSignature: sigs.settle } : {}),
        },
      });

      if (oracle.challenge) {
        await tx.challenge.upsert({
          where: { marketId: market.id },
          create: {
            marketId: market.id,
            challengerWallet: oracle.challenge.challenger,
            bondAmountMicro: oracle.challenge.bond.amountMicro,
            evidenceHash: oracle.challenge.evidenceHash,
            appealDeadlineUtc: oracle.challenge.appealDeadline
              ? new Date(oracle.challenge.appealDeadline)
              : new Date(),
            reviewOutcome: oracle.challenge.reviewOutcome,
            reviewEvidenceHash: oracle.challenge.reviewEvidenceHash,
            reviewedAtUtc: oracle.challenge.reviewedAt
              ? new Date(oracle.challenge.reviewedAt)
              : null,
            bondClaimed: oracle.challenge.bond.claimed,
            bondClaimTxSignature: sigs?.bondClaim ?? null,
          },
          update: {
            reviewOutcome: oracle.challenge.reviewOutcome,
            reviewEvidenceHash: oracle.challenge.reviewEvidenceHash,
            reviewedAtUtc: oracle.challenge.reviewedAt
              ? new Date(oracle.challenge.reviewedAt)
              : null,
            bondClaimed: oracle.challenge.bond.claimed,
            ...(sigs?.bondClaim ? { bondClaimTxSignature: sigs.bondClaim } : {}),
          },
        });
      }
    });
  }

  /**
   * Monitor challenge state, process expired timeouts / no-quorum escalations,
   * execute permissionless PDA atomic finalization + PREDICT settlement,
   * detect settlement mismatches, and optionally trigger permissionless fixed-destination bond recovery.
   */
  async function processMarket(
    marketId: string,
    opts: { executeWrites?: boolean; claimEligibleBond?: boolean } = {},
  ): Promise<SettlementKeeperResult> {
    const res = await withMarketLock(marketId, async (): Promise<SettlementKeeperResult> => {
      if (!deps.allowLocalnetGenesis) {
        if ((await rpc.getGenesisHash()) !== SOLANA_DEVNET_GENESIS_HASH) {
          throw new Error("DEVNET_REQUIRED");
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
      await syncOnchainToDb(market, oracle);

      // 1. Critical incident check: NEVER continue automated settlement on mismatch!
      if (oracle.settlement === "MISMATCH") {
        await emit(
          `oracle:mismatch:${market.id}:${oracle.slot}`,
          "oracle.settlement_mismatch",
          market.id,
          {
            murmurOutcome: oracle.finalOutcome,
            upstreamOutcome: oracle.upstreamOutcome,
            onchainStatus: oracle.onchainStatus,
            severity: "CRITICAL",
          },
        );
        return {
          marketId: market.id,
          action: "SETTLEMENT_MISMATCH_INCIDENT",
          onchainStatus: oracle.onchainStatus,
          settlement: "MISMATCH",
          txSignature: null,
          detail: `CRITICAL: Murmur (${oracle.finalOutcome}) disagrees with PREDICT (${oracle.upstreamOutcome ?? "unresolved"}). Automated settlement halted.`,
        };
      }

      const nowUnix = oracle.clockAt
        ? Math.floor(Date.parse(oracle.clockAt) / 1000)
        : Math.floor(Date.now() / 1000);

      // 2. Challenge detection notification (even in read-only mode)
      if (oracle.onchainStatus === "DISPUTED" && oracle.challenge) {
        const evidenceDoc = await getPublicEvidenceByHash(
          db,
          oracle.challenge.evidenceHash,
        );
        await emit(
          `oracle:challenge-detected:${market.id}:${oracle.challenge.address}`,
          "oracle.challenge_detected",
          market.id,
          {
            challenger: oracle.challenge.challenger,
            bondAmountMicro: oracle.challenge.bond.amountMicro,
            evidenceHash: oracle.challenge.evidenceHash,
            offchainEvidenceAvailable: Boolean(evidenceDoc?.verified),
            appealDeadline: oracle.challenge.appealDeadline,
          },
        );
        await emit(
          `oracle:appeal-required:${market.id}:${oracle.challenge.address}`,
          "oracle.appeal_review_required",
          market.id,
          {
            appealAuthority: oracle.appealAuthority,
            appealDeadline: oracle.challenge.appealDeadline,
          },
        );
      }

      const canWrite = Boolean(opts.executeWrites ?? true);
      const recordKey = new PublicKey(oracle.marketRecord);

      // 3. Process appeal timeout or no-quorum escalation (permissionless escalate_expired)
      const appealTimedOut =
        oracle.onchainStatus === "DISPUTED" &&
        oracle.appealDeadline !== null &&
        nowUnix >= Math.floor(Date.parse(oracle.appealDeadline) / 1000);
      const noQuorumExpired =
        oracle.onchainStatus === "OPEN" &&
        oracle.initialVoteDeadline !== null &&
        nowUnix >= Math.floor(Date.parse(oracle.initialVoteDeadline) / 1000);

      if (canWrite && (appealTimedOut || noQuorumExpired)) {
        if (!feePayer) {
          return {
            marketId: market.id,
            action: "NO_FEE_PAYER",
            onchainStatus: oracle.onchainStatus,
            settlement: oracle.settlement,
            txSignature: null,
            detail: "Escalation is due on-chain, but no keeper fee payer is configured.",
          };
        }
        const reason = appealTimedOut ? "appeal_timeout" : "no_quorum";
        const key = `market:escalate:${market.id}:${reason}`;
        const ix = buildEscalateExpiredInstruction(feePayer.publicKey, recordKey);
        const exec = await manager.executeIdempotent({
          idempotencyKey: key,
          actorAgentId: "keeper",
          actorWallet: feePayer.publicKey.toBase58(),
          actionType: "ORACLE_ESCALATE",
          marketId: market.id,
          instructions: [ix],
          feePayer,
          metadata: { reason },
          beforeSign: async () => {
            const fresh = await readOracleState(rpc, market);
            if (fresh.onchainStatus !== oracle.onchainStatus) {
              throw new Error(`STATE_CHANGED:${fresh.onchainStatus}`);
            }
          },
          confirmationPolicy: { maxTimeoutMs: 30_000, pollIntervalMs: 500 },
        });
        if (exec.status === "timeout_unknown" || exec.status === "expired_unknown") {
          return {
            marketId: market.id,
            action: "RECONCILIATION_REQUIRED",
            onchainStatus: oracle.onchainStatus,
            settlement: oracle.settlement,
            txSignature: exec.signature,
            detail: "Escalation transaction status is unknown; awaiting reconciliation.",
          };
        }
        if (exec.status === "confirmed") {
          const updated = await readOracleState(rpc, market);
          await syncOnchainToDb(market, updated);
          await emit(
            `oracle:${reason}:${exec.signature}`,
            appealTimedOut ? "oracle.appeal_timeout" : "oracle.resolution_escalated",
            market.id,
            {
              reason,
              onchainStatus: updated.onchainStatus,
              bondDisposition: updated.challenge?.bond.disposition ?? null,
            },
            exec.signature,
          );
          return {
            marketId: market.id,
            action: appealTimedOut
              ? "ESCALATED_APPEAL_TIMEOUT"
              : "ESCALATED_NO_QUORUM",
            onchainStatus: updated.onchainStatus,
            settlement: updated.settlement,
            txSignature: exec.signature,
            detail: appealTimedOut
              ? "Appeal timeout processed; market escalated and challenger bond refund preserved."
              : "No-quorum deadline passed; market escalated awaiting independent binary review.",
          };
        }
      }

      // 4. Permissionless atomic PDA finalization + PREDICT upstream settlement
      const eligibleUnchallenged =
        oracle.onchainStatus === "PROPOSED" &&
        oracle.challenge === null &&
        oracle.challengeDeadline !== null &&
        nowUnix >= Math.floor(Date.parse(oracle.challengeDeadline) / 1000);
      const eligibleReviewed =
        oracle.onchainStatus === "REVIEWED" &&
        (oracle.finalOutcome === "YES" || oracle.finalOutcome === "NO");

      if (canWrite && (eligibleUnchallenged || eligibleReviewed)) {
        if (!feePayer) {
          return {
            marketId: market.id,
            action: "NO_FEE_PAYER",
            onchainStatus: oracle.onchainStatus,
            settlement: oracle.settlement,
            txSignature: null,
            detail: "Finalization is eligible on-chain, but no keeper fee payer is configured.",
          };
        }
        const key = `market:finalize:${market.id}`;
        const ix = buildFinalizeResolutionInstruction(feePayer.publicKey, {
          marketSeed: Buffer.from(market.marketSeedHex, "hex"),
          upstreamMarket: new PublicKey(market.chainAddress),
        });
        const exec = await manager.executeIdempotent({
          idempotencyKey: key,
          actorAgentId: "keeper",
          actorWallet: feePayer.publicKey.toBase58(),
          actionType: "MARKET_FINALIZE_SETTLE",
          marketId: market.id,
          instructions: [ix],
          feePayer,
          metadata: {
            expectedOutcome:
              oracle.onchainStatus === "REVIEWED"
                ? oracle.finalOutcome
                : oracle.proposedOutcome,
            authorityMode: market.authorityMode,
          },
          beforeSign: async () => {
            // Re-read chain state right before signing to defeat challenge/finalize race!
            const fresh = await readOracleState(rpc, market);
            if (fresh.onchainStatus === "DISPUTED" || fresh.challenge && fresh.onchainStatus !== "REVIEWED") {
              throw new Error("FINALIZE_BLOCKED_BY_ACTIVE_DISPUTE");
            }
            if (fresh.onchainStatus === "SETTLED") {
              throw new Error("ALREADY_SETTLED");
            }
            if (fresh.onchainStatus !== "PROPOSED" && fresh.onchainStatus !== "REVIEWED") {
              throw new Error(`FINALIZE_INVALID_STATE:${fresh.onchainStatus}`);
            }
          },
          confirmationPolicy: { maxTimeoutMs: 30_000, pollIntervalMs: 500 },
        });

        if (exec.status === "timeout_unknown" || exec.status === "expired_unknown") {
          return {
            marketId: market.id,
            action: "RECONCILIATION_REQUIRED",
            onchainStatus: oracle.onchainStatus,
            settlement: oracle.settlement,
            txSignature: exec.signature,
            detail: "Finalization transaction confirmation is unknown; reconciliation required before any retry.",
          };
        }
        if (exec.status === "confirmed") {
          const settled = await readOracleState(rpc, market);
          await syncOnchainToDb(market, settled, {
            finalize: exec.signature,
            settle: settled.settlement === "VERIFIED" ? exec.signature : null,
          });
          if (settled.settlement === "MISMATCH") {
            await emit(
              `oracle:mismatch-post-settle:${exec.signature}`,
              "oracle.settlement_mismatch",
              market.id,
              {
                murmurOutcome: settled.finalOutcome,
                upstreamOutcome: settled.upstreamOutcome,
              },
              exec.signature,
            );
            return {
              marketId: market.id,
              action: "SETTLEMENT_MISMATCH_INCIDENT",
              onchainStatus: settled.onchainStatus,
              settlement: "MISMATCH",
              txSignature: exec.signature,
              detail: "CRITICAL: Post-finalization upstream PREDICT state disagreed with Murmur.",
            };
          }
          await emit(
            `oracle:settled:${exec.signature}`,
            "oracle.market_settled",
            market.id,
            {
              finalOutcome: settled.finalOutcome,
              upstreamOutcome: settled.upstreamOutcome,
              settledAt: settled.settledAt,
            },
            exec.signature,
          );
          return {
            marketId: market.id,
            action: "SETTLED",
            onchainStatus: settled.onchainStatus,
            settlement: settled.settlement,
            txSignature: exec.signature,
            detail: `Finalized and settled atomically via PDA CPI (${settled.finalOutcome}).`,
          };
        }
      }

      // 5. Optional permissionless fixed-destination challenge bond payout
      if (
        canWrite &&
        opts.claimEligibleBond &&
        oracle.challenge?.bond.eligible &&
        !oracle.challenge.bond.claimed &&
        oracle.challenge.bond.beneficiary
      ) {
        if (!feePayer) {
          return {
            marketId: market.id,
            action: "NO_FEE_PAYER",
            onchainStatus: oracle.onchainStatus,
            settlement: oracle.settlement,
            txSignature: null,
            detail: "Challenge bond is eligible for fixed-destination claim, but no keeper fee payer is configured.",
          };
        }
        const key = `market:bond-claim:${market.id}`;
        const ix = buildClaimChallengeBondInstruction({
          payer: feePayer.publicKey,
          marketRecord: recordKey,
          beneficiary: new PublicKey(oracle.challenge.bond.beneficiary),
        });
        const exec = await manager.executeIdempotent({
          idempotencyKey: key,
          actorAgentId: "keeper",
          actorWallet: feePayer.publicKey.toBase58(),
          actionType: "CHALLENGE_BOND_CLAIM",
          marketId: market.id,
          instructions: [ix],
          feePayer,
          metadata: {
            beneficiary: oracle.challenge.bond.beneficiary,
            disposition: oracle.challenge.bond.disposition,
            amountMicro: oracle.challenge.bond.amountMicro,
          },
          confirmationPolicy: { maxTimeoutMs: 30_000, pollIntervalMs: 500 },
        });
        if (exec.status === "confirmed") {
          const updated = await readOracleState(rpc, market);
          await syncOnchainToDb(market, updated, { bondClaim: exec.signature });
          const isRefund =
            oracle.challenge.bond.disposition === "REFUND_CHALLENGER";
          await emit(
            `oracle:bond-claim:${exec.signature}`,
            isRefund
              ? "oracle.challenge_bond_refunded"
              : "oracle.challenge_bond_forfeited",
            market.id,
            {
              beneficiary: oracle.challenge.bond.beneficiary,
              amountMicro: oracle.challenge.bond.amountMicro,
              disposition: oracle.challenge.bond.disposition,
            },
            exec.signature,
          );
          return {
            marketId: market.id,
            action: "BOND_CLAIMED",
            onchainStatus: updated.onchainStatus,
            settlement: updated.settlement,
            txSignature: exec.signature,
            detail: `Bond ${oracle.challenge.bond.disposition} paid to fixed beneficiary ${oracle.challenge.bond.beneficiary}.`,
          };
        }
      }

      return {
        marketId: market.id,
        action: oracle.settlement === "VERIFIED" ? "SYNCED" : "WAITING",
        onchainStatus: oracle.onchainStatus,
        settlement: oracle.settlement,
        txSignature: null,
        detail: `Reconciled on-chain state (${oracle.status}, settlement=${oracle.settlement}).`,
      };
    });

    if (!res) {
      return {
        marketId,
        action: "WAITING",
        onchainStatus: "UNKNOWN",
        settlement: "PENDING",
        txSignature: null,
        detail: "Settlement keeper lock busy for this market.",
      };
    }
    return res;
  }

  return { processMarket, syncOnchainToDb };
}
