import {
  DEFAULT_HTTP_CONFIRMATION_POLICY,
  type HttpConfirmationPolicy,
  type SolanaCommitment,
  type TransactionPollResult,
} from "./constants";

export interface JsonRpcErrorObject {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcResponse<T = unknown> {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: T;
  readonly error?: JsonRpcErrorObject;
}

export class SolanaHttpRpcError extends Error {
  readonly code: number;
  readonly method: string;
  readonly httpStatus?: number;
  readonly data?: unknown;

  constructor(params: {
    message: string;
    code: number;
    method: string;
    httpStatus?: number;
    data?: unknown;
  }) {
    super(params.message);
    this.name = "SolanaHttpRpcError";
    this.code = params.code;
    this.method = params.method;
    this.httpStatus = params.httpStatus;
    this.data = params.data;
  }
}

export interface HttpSolanaRpcClientOptions {
  readonly endpoint: string;
  readonly fetchImpl?: typeof fetch;
  readonly requestTimeoutMs?: number;
  readonly maxRateLimitRetries?: number;
  readonly headers?: Record<string, string>;
}

export interface SignatureStatusEntry {
  readonly slot: number;
  readonly confirmations: number | null;
  readonly err: unknown | null;
  readonly confirmationStatus?: SolanaCommitment | null;
}

export interface LatestBlockhashValue {
  readonly blockhash: string;
  readonly lastValidBlockHeight: number;
}

export interface SimulationValue {
  readonly err: unknown | null;
  readonly logs: string[] | null;
  readonly unitsConsumed?: number;
}

const COMMITMENT_RANK: Record<SolanaCommitment, number> = {
  processed: 1,
  confirmed: 2,
  finalized: 3,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isOrbitFlareHistoryUnavailableError(err: unknown): boolean {
  if (err instanceof SolanaHttpRpcError && err.code === -32011) {
    return true;
  }
  if (err instanceof Error && err.message.includes("-32011")) {
    return true;
  }
  return false;
}

/**
 * Browser- and Node-safe HTTP-only JSON-RPC client for Solana.
 *
 * Intentionally avoids WebSocket subscriptions (`signatureSubscribe` / `confirmTransaction`)
 * so browser clients talking to `/api/rpc` and server executors talking directly to OrbitFlare
 * share deterministic HTTP-only confirmation semantics.
 */
export class HttpSolanaRpcClient {
  readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly maxRateLimitRetries: number;
  private readonly headers: Record<string, string>;
  private nextId = 1;

  constructor(options: HttpSolanaRpcClientOptions) {
    if (!options.endpoint || !options.endpoint.trim()) {
      throw new Error("HttpSolanaRpcClient requires a non-empty HTTP endpoint.");
    }
    this.endpoint = options.endpoint.trim();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.requestTimeoutMs = options.requestTimeoutMs ?? 12_000;
    this.maxRateLimitRetries = options.maxRateLimitRetries ?? 3;
    this.headers = {
      "content-type": "application/json",
      ...(options.headers ?? {}),
    };
  }

  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    const id = this.nextId++;
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    });

    let attempt = 0;
    while (true) {
      attempt++;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);

      let response: Response;
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: "POST",
          headers: this.headers,
          body,
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        if (attempt <= this.maxRateLimitRetries) {
          await sleep(250 * 2 ** (attempt - 1));
          continue;
        }
        throw new SolanaHttpRpcError({
          message: `HTTP RPC network error on ${method}: ${err instanceof Error ? err.message : String(err)}`,
          code: -32000,
          method,
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.status === 429 && attempt <= this.maxRateLimitRetries) {
        const retryAfterHeader = response.headers.get("retry-after");
        const retryAfterSec = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : NaN;
        const delayMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1_000, 5_000)
            : 400 * 2 ** (attempt - 1);
        await sleep(delayMs);
        continue;
      }

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new SolanaHttpRpcError({
          message: `HTTP ${response.status} from Solana RPC gateway on ${method}${text ? `: ${text.slice(0, 200)}` : ""}`,
          code: -32000,
          method,
          httpStatus: response.status,
        });
      }

      const payload = (await response.json()) as JsonRpcResponse<T>;
      if (payload.error) {
        if (payload.error.code === 429 && attempt <= this.maxRateLimitRetries) {
          await sleep(400 * 2 ** (attempt - 1));
          continue;
        }
        throw new SolanaHttpRpcError({
          message: `Solana RPC error (${payload.error.code}) on ${method}: ${payload.error.message}`,
          code: payload.error.code,
          method,
          data: payload.error.data,
        });
      }

      return payload.result as T;
    }
  }

  getGenesisHash(): Promise<string> {
    return this.call<string>("getGenesisHash", []);
  }

  getBlockHeight(commitment: SolanaCommitment = "confirmed"): Promise<number> {
    return this.call<number>("getBlockHeight", [{ commitment }]);
  }

  async getLatestBlockhash(
    commitment: SolanaCommitment = "confirmed",
  ): Promise<LatestBlockhashValue> {
    const res = await this.call<{ value: LatestBlockhashValue }>("getLatestBlockhash", [
      { commitment },
    ]);
    return res.value;
  }

  async isBlockhashValid(
    blockhash: string,
    commitment: SolanaCommitment = "confirmed",
  ): Promise<boolean> {
    const res = await this.call<{ value: boolean }>("isBlockhashValid", [
      blockhash,
      { commitment },
    ]);
    return Boolean(res.value);
  }

  getMinimumBalanceForRentExemption(dataLength: number): Promise<number> {
    return this.call<number>("getMinimumBalanceForRentExemption", [dataLength]);
  }

  async getSlot(commitment: SolanaCommitment = "confirmed"): Promise<number> {
    return this.call<number>("getSlot", [{ commitment }]);
  }

  async getBalance(
    pubkey: string,
    commitment: SolanaCommitment = "confirmed",
  ): Promise<number> {
    const res = await this.call<{ value: number }>("getBalance", [
      pubkey,
      { commitment },
    ]);
    return res.value;
  }

  async getAccountInfoBase64(
    pubkey: string,
    commitment: SolanaCommitment = "confirmed",
  ): Promise<{
    slot: number;
    value: {
      data: [string, "base64"];
      executable: boolean;
      lamports: number;
      owner: string;
    } | null;
  }> {
    const res = await this.call<{
      context: { slot: number };
      value: {
        data: [string, "base64"];
        executable: boolean;
        lamports: number;
        owner: string;
      } | null;
    }>("getAccountInfo", [pubkey, { encoding: "base64", commitment }]);
    return { slot: res.context.slot, value: res.value };
  }

  async getMultipleAccountsBase64(
    pubkeys: readonly string[],
    commitment: SolanaCommitment = "confirmed",
  ): Promise<{
    slot: number;
    value: Array<{
      data: [string, "base64"];
      executable: boolean;
      lamports: number;
      owner: string;
    } | null>;
  }> {
    if (pubkeys.length === 0) {
      return { slot: 0, value: [] };
    }
    const res = await this.call<{
      context: { slot: number };
      value: Array<{
        data: [string, "base64"];
        executable: boolean;
        lamports: number;
        owner: string;
      } | null>;
    }>("getMultipleAccounts", [pubkeys, { encoding: "base64", commitment }]);
    return { slot: res.context.slot, value: res.value };
  }

  async getTokenAccountBalance(
    tokenAccount: string,
    commitment: SolanaCommitment = "confirmed",
  ): Promise<{ amount: string; decimals: number } | null> {
    try {
      const res = await this.call<{
        value: { amount: string; decimals: number };
      }>("getTokenAccountBalance", [tokenAccount, { commitment }]);
      return res.value;
    } catch (err) {
      if (
        err instanceof SolanaHttpRpcError &&
        (err.code === -32602 || err.message.toLowerCase().includes("could not find account"))
      ) {
        return null;
      }
      throw err;
    }
  }

  async simulateTransactionBase64(
    txBase64: string,
    opts: {
      commitment?: SolanaCommitment;
      sigVerify?: boolean;
      replaceRecentBlockhash?: boolean;
    } = {},
  ): Promise<SimulationValue> {
    const res = await this.call<{ value: SimulationValue }>("simulateTransaction", [
      txBase64,
      {
        encoding: "base64",
        commitment: opts.commitment ?? "confirmed",
        sigVerify: opts.sigVerify ?? false,
        replaceRecentBlockhash: opts.replaceRecentBlockhash ?? true,
      },
    ]);
    return res.value;
  }

  async sendTransactionBase64(
    txBase64: string,
    opts: {
      skipPreflight?: boolean;
      preflightCommitment?: SolanaCommitment;
      maxRetries?: number;
    } = {},
  ): Promise<string> {
    return this.call<string>("sendTransaction", [
      txBase64,
      {
        encoding: "base64",
        skipPreflight: opts.skipPreflight ?? false,
        preflightCommitment: opts.preflightCommitment ?? "confirmed",
        maxRetries: opts.maxRetries ?? 0,
      },
    ]);
  }

  /**
   * Always defaults `searchTransactionHistory` to `false` to prevent OrbitFlare `-32011` errors.
   */
  async getSignatureStatuses(
    signatures: readonly string[],
    searchTransactionHistory = false,
  ): Promise<Array<SignatureStatusEntry | null>> {
    const res = await this.call<{ value: Array<SignatureStatusEntry | null> }>(
      "getSignatureStatuses",
      [signatures, { searchTransactionHistory }],
    );
    return res.value;
  }

  async getTransactionSafe(
    signature: string,
    commitment: "confirmed" | "finalized" = "confirmed",
  ): Promise<{ slot: number; meta: { err: unknown | null } | null } | null> {
    try {
      return await this.call<{ slot: number; meta: { err: unknown | null } | null } | null>(
        "getTransaction",
        [
          signature,
          {
            encoding: "json",
            commitment,
            maxSupportedTransactionVersion: 0,
          },
        ],
      );
    } catch (err) {
      if (isOrbitFlareHistoryUnavailableError(err)) {
        return null;
      }
      throw err;
    }
  }
}

function meetsCommitment(
  observed: SolanaCommitment | null | undefined,
  desired: SolanaCommitment,
): boolean {
  if (!observed) return false;
  return COMMITMENT_RANK[observed] >= COMMITMENT_RANK[desired];
}

export interface ConfirmTransactionHttpParams {
  readonly rpc: HttpSolanaRpcClient;
  readonly signature: string;
  readonly lastValidBlockHeight: number;
  readonly policy?: Partial<HttpConfirmationPolicy>;
  /**
   * Optional signed raw tx bytes (base64). If provided, re-broadcasts the identical
   * signed bytes periodically while blockheight has not expired (never mutates/re-signs).
   */
  readonly resendRawTxBase64?: string;
  readonly resendEveryPolls?: number;
}

/**
 * Pure HTTP-only transaction confirmation polling with blockheight expiry & bounded timeout.
 *
 * Strictly obeys spec section 3.2:
 * - Zero WebSocket subscriptions.
 * - Uses `searchTransactionHistory: false` during polling (OrbitFlare `-32011` safe).
 * - Treats blockheight expiry and timeout as `*_unknown`, NEVER as proof of failure.
 */
export async function confirmTransactionHttpOnly(
  params: ConfirmTransactionHttpParams,
): Promise<TransactionPollResult> {
  const policy: HttpConfirmationPolicy = {
    ...DEFAULT_HTTP_CONFIRMATION_POLICY,
    ...(params.policy ?? {}),
  };
  const deadlineMs = Date.now() + policy.maxTimeoutMs;
  const resendEveryPolls = params.resendEveryPolls ?? 3;
  let pollCount = 0;

  while (Date.now() < deadlineMs) {
    pollCount++;

    const statuses = await params.rpc.getSignatureStatuses(
      [params.signature],
      policy.searchTransactionHistory,
    );
    const status = statuses[0];
    if (status) {
      if (status.err) {
        return {
          status: "failed",
          signature: params.signature,
          error: typeof status.err === "string" ? status.err : JSON.stringify(status.err),
        };
      }
      if (meetsCommitment(status.confirmationStatus, policy.commitment)) {
        return {
          status: "confirmed",
          signature: params.signature,
          slot: status.slot,
        };
      }
    }

    const observedBlockHeight = await params.rpc.getBlockHeight("confirmed");
    if (observedBlockHeight > params.lastValidBlockHeight) {
      // One final reconciliation check before returning expired_unknown.
      const finalStatuses = await params.rpc.getSignatureStatuses(
        [params.signature],
        policy.searchTransactionHistory,
      );
      const finalStatus = finalStatuses[0];
      if (finalStatus) {
        if (finalStatus.err) {
          return {
            status: "failed",
            signature: params.signature,
            error:
              typeof finalStatus.err === "string"
                ? finalStatus.err
                : JSON.stringify(finalStatus.err),
          };
        }
        if (meetsCommitment(finalStatus.confirmationStatus, policy.commitment)) {
          return {
            status: "confirmed",
            signature: params.signature,
            slot: finalStatus.slot,
          };
        }
      }

      // Gracefully check getTransaction (handles OrbitFlare -32011 safely).
      const finalTx = await params.rpc.getTransactionSafe(
        params.signature,
        policy.commitment === "finalized" ? "finalized" : "confirmed",
      );
      if (finalTx) {
        if (finalTx.meta?.err) {
          return {
            status: "failed",
            signature: params.signature,
            error: JSON.stringify(finalTx.meta.err),
          };
        }
        return {
          status: "confirmed",
          signature: params.signature,
          slot: finalTx.slot,
        };
      }

      return {
        status: "expired_unknown",
        signature: params.signature,
        lastValidBlockHeight: params.lastValidBlockHeight,
        observedBlockHeight,
      };
    }

    // Re-send identical signed bytes only while blockhash is still valid.
    if (
      params.resendRawTxBase64 &&
      pollCount > 1 &&
      pollCount % resendEveryPolls === 0
    ) {
      await params.rpc
        .sendTransactionBase64(params.resendRawTxBase64, {
          skipPreflight: true,
          maxRetries: 0,
        })
        .catch(() => undefined);
    }

    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) break;
    await sleep(Math.min(policy.pollIntervalMs, remainingMs));
  }

  return {
    status: "timeout_unknown",
    signature: params.signature,
  };
}
