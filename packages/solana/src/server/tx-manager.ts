import { Keypair, Transaction, TransactionInstruction } from "@solana/web3.js";
import {
  confirmTransactionHttpOnly,
  encodeBytesToBase64,
  measureAndAssertLegacyTxSize,
  type HttpConfirmationPolicy,
  type HttpSolanaRpcClient,
} from "../client/index";

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros++;
  }
  let value = 0n;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8n) | BigInt(bytes[i]!);
  }
  let encoded = "";
  while (value > 0n) {
    const rem = Number(value % 58n);
    encoded = BASE58_ALPHABET[rem]! + encoded;
    value /= 58n;
  }
  return "1".repeat(leadingZeros) + encoded;
}

export type PersistedTransactionStatus =
  | "PREPARED"
  | "SUBMITTED"
  | "CONFIRMED"
  | "FAILED"
  | "EXPIRED_UNKNOWN"
  | "TIMEOUT_UNKNOWN";

export interface PersistedTransactionIntent {
  readonly idempotencyKey: string;
  readonly actorAgentId: string | null;
  readonly actorWallet: string;
  readonly actionType: string;
  readonly marketId: string | null;
  readonly signature: string | null;
  readonly lastValidBlockHeight: bigint | null;
  readonly status: string;
  readonly errorMessage: string | null;
  readonly metadataJson: unknown;
}

export interface TransactionIntentStore {
  findByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<PersistedTransactionIntent | null>;
  upsertPrepared(input: {
    idempotencyKey: string;
    actorAgentId?: string | null;
    actorWallet: string;
    actionType: string;
    marketId?: string | null;
    metadataJson?: Record<string, unknown>;
  }): Promise<PersistedTransactionIntent>;
  markSubmitted(input: {
    idempotencyKey: string;
    signature: string;
    lastValidBlockHeight: bigint;
    metadataJson?: Record<string, unknown>;
  }): Promise<void>;
  markResult(input: {
    idempotencyKey: string;
    status: PersistedTransactionStatus;
    errorMessage?: string | null;
    metadataJson?: Record<string, unknown>;
  }): Promise<void>;
}

export interface ExecuteTransactionParams {
  readonly idempotencyKey: string;
  readonly actorAgentId?: string | null;
  readonly actorWallet: string;
  readonly actionType: string;
  readonly marketId?: string | null;
  readonly instructions: readonly TransactionInstruction[];
  readonly feePayer: Keypair;
  readonly additionalSigners?: readonly Keypair[];
  readonly confirmationPolicy?: Partial<HttpConfirmationPolicy>;
  /**
   * Optional idempotent business-state guard checked before rebuilding/re-signing
   * after an `EXPIRED_UNKNOWN` or `TIMEOUT_UNKNOWN` intent. If it returns true,
   * the manager refuses to duplicate the on-chain action and marks the intent reconciled.
   */
  readonly checkOnChainAlreadyApplied?: () => Promise<boolean>;
  readonly metadata?: Record<string, unknown>;
}

export interface ExecuteTransactionResult {
  readonly status: "confirmed" | "already_confirmed" | "failed" | "expired_unknown" | "timeout_unknown";
  readonly signature: string;
  readonly slot?: number;
  readonly serializedByteLength?: number;
  readonly simulatedUnitsConsumed?: number;
  readonly error?: string;
}

/**
 * Server-side HTTP-only transaction execution, simulation, intent persistence,
 * and idempotent retry/reconciliation manager.
 *
 * Guarantees:
 * 1. Simulates transactions before signing/broadcasting (zero fee burn on deterministic failures).
 * 2. Persists `TransactionIntent` signature + `lastValidBlockHeight` BEFORE broadcast.
 * 3. Uses pure HTTP confirmation polling (zero WebSocket dependency).
 * 4. On retry with the same `idempotencyKey`, reconciles prior signature AND business state
 *    before ever building a fresh transaction — preventing duplicate markets or liquidity deposits.
 */
export class SolanaTransactionManager {
  private readonly rpc: HttpSolanaRpcClient;
  private readonly store: TransactionIntentStore;

  constructor(params: {
    readonly rpc: HttpSolanaRpcClient;
    readonly store: TransactionIntentStore;
  }) {
    this.rpc = params.rpc;
    this.store = params.store;
  }

  async executeIdempotent(
    params: ExecuteTransactionParams,
  ): Promise<ExecuteTransactionResult> {
    // 1. Check existing intent for idempotency & reconciliation before touching the chain.
    const existing = await this.store.findByIdempotencyKey(params.idempotencyKey);
    if (existing) {
      if (existing.status === "CONFIRMED" && existing.signature) {
        return {
          status: "already_confirmed",
          signature: existing.signature,
        };
      }

      if (
        existing.signature &&
        (existing.status === "SUBMITTED" ||
          existing.status === "EXPIRED_UNKNOWN" ||
          existing.status === "TIMEOUT_UNKNOWN")
      ) {
        const reconciled = await this.reconcileSignature(
          existing.idempotencyKey,
          existing.signature,
          existing.lastValidBlockHeight,
        );
        if (reconciled === "confirmed") {
          return {
            status: "already_confirmed",
            signature: existing.signature,
          };
        }
        if (reconciled === "still_in_flight") {
          // Blockhash still valid: continue polling the existing signature instead of double-sending!
          const poll = await confirmTransactionHttpOnly({
            rpc: this.rpc,
            signature: existing.signature,
            lastValidBlockHeight: Number(existing.lastValidBlockHeight ?? 0n),
            policy: params.confirmationPolicy,
          });
          return this.persistPollOutcome(params.idempotencyKey, poll);
        }
      }

      // Before rebuilding a fresh tx after an unknown/failed attempt, check on-chain business state.
      if (params.checkOnChainAlreadyApplied) {
        const applied = await params.checkOnChainAlreadyApplied();
        if (applied) {
          const sig = existing.signature ?? "reconciled-on-chain";
          await this.store.markResult({
            idempotencyKey: params.idempotencyKey,
            status: "CONFIRMED",
            errorMessage: null,
            metadataJson: {
              ...(params.metadata ?? {}),
              reconciledFromOnChainState: true,
            },
          });
          return {
            status: "already_confirmed",
            signature: sig,
          };
        }
      }
    }

    // 2. Persist PREPARED intent before building/signing.
    await this.store.upsertPrepared({
      idempotencyKey: params.idempotencyKey,
      actorAgentId: params.actorAgentId ?? null,
      actorWallet: params.actorWallet,
      actionType: params.actionType,
      marketId: params.marketId ?? null,
      metadataJson: params.metadata,
    });

    // 3. Fetch fresh blockhash + lastValidBlockHeight and assemble legacy transaction.
    const { blockhash, lastValidBlockHeight } =
      await this.rpc.getLatestBlockhash("confirmed");
    const tx = new Transaction({
      feePayer: params.feePayer.publicKey,
      recentBlockhash: blockhash,
    });
    for (const ix of params.instructions) {
      tx.add(ix);
    }

    // Deduplicate signers (payer may equal creator!)
    const signerMap = new Map<string, Keypair>();
    signerMap.set(params.feePayer.publicKey.toBase58(), params.feePayer);
    for (const extra of params.additionalSigners ?? []) {
      signerMap.set(extra.publicKey.toBase58(), extra);
    }
    const signers = Array.from(signerMap.values());

    // Assert packet fits legacy 1,232-byte limit BEFORE signing/simulating.
    const sizeCheck = measureAndAssertLegacyTxSize(tx);

    // 4. Sign and simulate BEFORE broadcast.
    tx.sign(...signers);
    const rawSignedBytes = tx.serialize();
    const rawSignedBase64 = encodeBytesToBase64(rawSignedBytes);
    const sigBytes = tx.signatures[0]?.signature;
    if (!sigBytes) {
      throw new Error("Signed transaction is missing primary signature bytes.");
    }
    const signature = encodeBase58(sigBytes);

    const simulation = await this.rpc.simulateTransactionBase64(rawSignedBase64, {
      commitment: "confirmed",
      sigVerify: true,
      replaceRecentBlockhash: false,
    });

    if (simulation.err) {
      const simErrMsg = `Simulation failed: ${JSON.stringify(simulation.err)}${simulation.logs?.length ? ` | logs: ${simulation.logs.slice(-4).join(" ; ")}` : ""}`;
      await this.store.markResult({
        idempotencyKey: params.idempotencyKey,
        status: "FAILED",
        errorMessage: simErrMsg,
        metadataJson: {
          ...(params.metadata ?? {}),
          serializedByteLength: sizeCheck.serializedByteLength,
          simulatedUnitsConsumed: simulation.unitsConsumed ?? null,
          simulationLogs: simulation.logs ?? [],
        },
      });
      return {
        status: "failed",
        signature,
        serializedByteLength: sizeCheck.serializedByteLength,
        simulatedUnitsConsumed: simulation.unitsConsumed,
        error: simErrMsg,
      };
    }

    // 5. Persist signature + lastValidBlockHeight BEFORE broadcasting to RPC.
    await this.store.markSubmitted({
      idempotencyKey: params.idempotencyKey,
      signature,
      lastValidBlockHeight: BigInt(lastValidBlockHeight),
      metadataJson: {
        ...(params.metadata ?? {}),
        serializedByteLength: sizeCheck.serializedByteLength,
        simulatedUnitsConsumed: simulation.unitsConsumed ?? null,
      },
    });

    // 6. Broadcast signed transaction over HTTP and poll purely via HTTP.
    try {
      await this.rpc.sendTransactionBase64(rawSignedBase64, {
        skipPreflight: true, // Already simulated with sigVerify=true above
        preflightCommitment: "confirmed",
        maxRetries: 0,
      });
    } catch (sendErr) {
      // Do NOT immediately mark failed without checking status — network blip could still land tx.
      const statusCheck = await this.rpc
        .getSignatureStatuses([signature], false)
        .catch(() => [null]);
      if (!statusCheck[0]) {
        const msg = sendErr instanceof Error ? sendErr.message : String(sendErr);
        await this.store.markResult({
          idempotencyKey: params.idempotencyKey,
          status: "FAILED",
          errorMessage: `sendTransaction rejected: ${msg}`,
        });
        return {
          status: "failed",
          signature,
          serializedByteLength: sizeCheck.serializedByteLength,
          simulatedUnitsConsumed: simulation.unitsConsumed,
          error: msg,
        };
      }
    }

    const poll = await confirmTransactionHttpOnly({
      rpc: this.rpc,
      signature,
      lastValidBlockHeight,
      policy: params.confirmationPolicy,
      resendRawTxBase64: rawSignedBase64,
    });

    return this.persistPollOutcome(
      params.idempotencyKey,
      poll,
      sizeCheck.serializedByteLength,
      simulation.unitsConsumed,
    );
  }

  private async reconcileSignature(
    idempotencyKey: string,
    signature: string,
    lastValidBlockHeight: bigint | null,
  ): Promise<"confirmed" | "failed" | "expired" | "still_in_flight"> {
    const statuses = await this.rpc.getSignatureStatuses([signature], false);
    const status = statuses[0];
    if (status) {
      if (status.err) {
        await this.store.markResult({
          idempotencyKey,
          status: "FAILED",
          errorMessage: JSON.stringify(status.err),
        });
        return "failed";
      }
      if (
        status.confirmationStatus === "confirmed" ||
        status.confirmationStatus === "finalized"
      ) {
        await this.store.markResult({
          idempotencyKey,
          status: "CONFIRMED",
          errorMessage: null,
        });
        return "confirmed";
      }
    }

    const tx = await this.rpc.getTransactionSafe(signature, "confirmed");
    if (tx) {
      if (tx.meta?.err) {
        await this.store.markResult({
          idempotencyKey,
          status: "FAILED",
          errorMessage: JSON.stringify(tx.meta.err),
        });
        return "failed";
      }
      await this.store.markResult({
        idempotencyKey,
        status: "CONFIRMED",
        errorMessage: null,
      });
      return "confirmed";
    }

    if (lastValidBlockHeight !== null) {
      const currentHeight = await this.rpc.getBlockHeight("confirmed");
      if (BigInt(currentHeight) <= lastValidBlockHeight) {
        return "still_in_flight";
      }
    }
    return "expired";
  }

  private async persistPollOutcome(
    idempotencyKey: string,
    poll: Awaited<ReturnType<typeof confirmTransactionHttpOnly>>,
    serializedByteLength?: number,
    simulatedUnitsConsumed?: number,
  ): Promise<ExecuteTransactionResult> {
    if (poll.status === "confirmed") {
      await this.store.markResult({
        idempotencyKey,
        status: "CONFIRMED",
        errorMessage: null,
        metadataJson: {
          slot: poll.slot,
          serializedByteLength: serializedByteLength ?? null,
          simulatedUnitsConsumed: simulatedUnitsConsumed ?? null,
        },
      });
      return {
        status: "confirmed",
        signature: poll.signature,
        slot: poll.slot,
        serializedByteLength,
        simulatedUnitsConsumed,
      };
    }

    if (poll.status === "failed") {
      await this.store.markResult({
        idempotencyKey,
        status: "FAILED",
        errorMessage: poll.error,
      });
      return {
        status: "failed",
        signature: poll.signature,
        serializedByteLength,
        simulatedUnitsConsumed,
        error: poll.error,
      };
    }

    const mappedStatus: PersistedTransactionStatus =
      poll.status === "expired_unknown" ? "EXPIRED_UNKNOWN" : "TIMEOUT_UNKNOWN";
    await this.store.markResult({
      idempotencyKey,
      status: mappedStatus,
      errorMessage:
        poll.status === "expired_unknown"
          ? `Blockheight ${poll.observedBlockHeight} exceeded lastValidBlockHeight ${poll.lastValidBlockHeight}; outcome unknown pending reconciliation`
          : "Confirmation polling timed out; outcome unknown pending reconciliation",
    });

    return {
      status: poll.status,
      signature: poll.signature,
      serializedByteLength,
      simulatedUnitsConsumed,
    };
  }
}
