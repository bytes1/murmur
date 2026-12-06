import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import {
  PUBLIC_RPC_METHOD_ALLOWLIST,
  SOLANA_MAX_LEGACY_TX_BYTES,
  type AllowedPublicRpcMethod,
} from "@murmur/solana/client";
import { redactRpcUrl } from "@murmur/solana/server";

export interface RpcGatewayOptions {
  readonly upstreamRpcUrl: string;
  readonly fetchImpl?: typeof fetch;
  readonly maxBodyBytes?: number;
  readonly maxBatchSize?: number;
  readonly rateLimitPerMinute?: number;
  readonly upstreamTimeoutMs?: number;
  readonly maxRateLimitRetries?: number;
  readonly readOnly?: boolean;
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: unknown[];
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const ALLOWED_METHODS = new Set<string>(PUBLIC_RPC_METHOD_ALLOWLIST);

const SAFE_READ_CACHE_TTL_MS: Partial<Record<AllowedPublicRpcMethod, number>> = {
  getGenesisHash: 10 * 60_000,
  getMinimumBalanceForRentExemption: 5 * 60_000,
  getEpochInfo: 5_000,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeRpcError(
  id: string | number | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function validateAndSanitizeRpcItem(item: unknown, readOnly = false):
  | { ok: true; request: JsonRpcRequest }
  | { ok: false; response: JsonRpcResponse } {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return { ok: false, response: makeRpcError(null, -32600, "Invalid JSON-RPC request object") };
  }
  const rec = item as Record<string, unknown>;
  const id =
    typeof rec.id === "string" || typeof rec.id === "number" || rec.id === null
      ? rec.id
      : null;

  if (rec.jsonrpc !== "2.0" || typeof rec.method !== "string" || !rec.method.trim()) {
    return { ok: false, response: makeRpcError(id, -32600, "Invalid JSON-RPC 2.0 envelope") };
  }

  const method = rec.method.trim();
  if (!ALLOWED_METHODS.has(method) || (readOnly && method === "sendTransaction")) {
    return {
      ok: false,
      response: makeRpcError(
        id,
        -32601,
        `Method "${method}" is not permitted by the Murmur public RPC gateway.`,
      ),
    };
  }

  if (rec.params !== undefined && !Array.isArray(rec.params)) {
    return {
      ok: false,
      response: makeRpcError(id, -32602, "JSON-RPC params must be an array"),
    };
  }

  const params = Array.isArray(rec.params) ? [...rec.params] : [];

  if (method === "getMultipleAccounts") {
    if (!Array.isArray(params[0]) || params[0].length > 50) {
      return {
        ok: false,
        response: makeRpcError(
          id,
          -32602,
          "getMultipleAccounts requires an address array of at most 50 keys.",
        ),
      };
    }
  }

  if (method === "sendTransaction" || method === "simulateTransaction") {
    const rawTx = params[0];
    if (typeof rawTx !== "string" || rawTx.length === 0 || rawTx.length > 2_048) {
      return {
        ok: false,
        response: makeRpcError(
          id,
          -32602,
          `${method} requires a bounded encoded transaction payload.`,
        ),
      };
    }
    const opts =
      params[1] && typeof params[1] === "object" && !Array.isArray(params[1])
        ? (params[1] as Record<string, unknown>)
        : {};
    const encoding = opts.encoding ?? "base64";
    if (encoding === "base64") {
      const byteLen = Buffer.from(rawTx, "base64").length;
      if (byteLen === 0 || byteLen > SOLANA_MAX_LEGACY_TX_BYTES) {
        return {
          ok: false,
          response: makeRpcError(
            id,
            -32602,
            `${method} raw payload (${byteLen} bytes) exceeds Solana packet limit (${SOLANA_MAX_LEGACY_TX_BYTES} bytes).`,
          ),
        };
      }
    }
    if (method === "sendTransaction" && typeof opts.maxRetries === "number" && opts.maxRetries > 3) {
      params[1] = { ...opts, maxRetries: 3 };
    }
  }

  // OrbitFlare devnet returns -32011 if searchTransactionHistory: true; sanitize safely.
  if (method === "getSignatureStatuses") {
    if (!Array.isArray(params[0]) || params[0].length === 0 || params[0].length > 25) {
      return {
        ok: false,
        response: makeRpcError(
          id,
          -32602,
          "getSignatureStatuses requires 1..25 signatures.",
        ),
      };
    }
    const opts =
      params[1] && typeof params[1] === "object" && !Array.isArray(params[1])
        ? (params[1] as Record<string, unknown>)
        : {};
    params[1] = { ...opts, searchTransactionHistory: false };
  }

  return {
    ok: true,
    request: {
      jsonrpc: "2.0",
      id,
      method,
      params,
    },
  };
}

/**
 * Creates a hardened HTTP-only JSON-RPC gateway handler for `/api/rpc` (spec section 3.2).
 *
 * - Fixed private OrbitFlare upstream (never exposes credentials or allows arbitrary URL forwarding).
 * - Strict method allowlist (denies unlisted methods explicitly with `-32601`).
 * - Body size cap, batch cap, per-IP sliding-window rate limit, short safe-read cache,
 *   bounded 429 retry/backoff, and OrbitFlare `-32011` sanitization.
 * - Zero WebSocket proxy support.
 */
export function createRpcGatewayHandler(options: RpcGatewayOptions) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const maxBodyBytes = options.maxBodyBytes ?? 128 * 1024;
  const maxBatchSize = options.maxBatchSize ?? 10;
  const rateLimitPerMinute = options.rateLimitPerMinute ?? 120;
  const upstreamTimeoutMs = options.upstreamTimeoutMs ?? 12_000;
  const maxRateLimitRetries = options.maxRateLimitRetries ?? 2;
  const redactedUpstream = redactRpcUrl(options.upstreamRpcUrl);

  const ipBuckets = new Map<string, number[]>();
  const readCache = new Map<string, { expiresAt: number; result: unknown }>();
  const limitBody = bodyLimit({ maxSize: maxBodyBytes, onError: (c) =>
    c.json(makeRpcError(null, -32600, `Request body exceeds ${maxBodyBytes} byte gateway limit`), 413) });
  let lastSweep = 0;

  function checkRateLimit(ipKey: string): { allowed: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    const cutoff = now - 60_000;
    if (now - lastSweep >= 60_000) {
      for (const [key, timestamps] of ipBuckets) if ((timestamps.at(-1) ?? 0) <= cutoff) ipBuckets.delete(key);
      lastSweep = now;
    }
    if (ipBuckets.size >= 4096 && !ipBuckets.has(ipKey)) return { allowed: false, retryAfterSeconds: 60 };
    const timestamps = (ipBuckets.get(ipKey) ?? []).filter((t) => t > cutoff);
    if (timestamps.length >= rateLimitPerMinute) {
      const oldest = timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + 60_000 - now) / 1_000));
      ipBuckets.set(ipKey, timestamps);
      return { allowed: false, retryAfterSeconds };
    }
    timestamps.push(now);
    ipBuckets.set(ipKey, timestamps);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  async function forwardSingleToUpstream(req: JsonRpcRequest): Promise<JsonRpcResponse> {
    const id = req.id ?? null;
    const ttl = SAFE_READ_CACHE_TTL_MS[req.method as AllowedPublicRpcMethod];
    const cacheParams = ttl ? JSON.stringify(req.params ?? []) : "";
    const cacheKey = ttl && cacheParams.length <= 256 ? `${req.method}:${cacheParams}` : null;

    if (cacheKey) {
      const hit = readCache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        return { jsonrpc: "2.0", id, result: hit.result };
      }
    }

    let attempt = 0;
    while (true) {
      attempt++;
      let upstreamRes: Response;
      try {
        upstreamRes = await fetchImpl(options.upstreamRpcUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: req.method,
            params: req.params ?? [],
          }),
          signal: AbortSignal.timeout(upstreamTimeoutMs),
        });
      } catch (err) {
        if (attempt <= maxRateLimitRetries) {
          await sleep(250 * 2 ** (attempt - 1));
          continue;
        }
        console.warn(
          `[@murmur/runtime:rpc-gateway] upstream=${redactedUpstream} method=${req.method} transport_error`,
        );
        return makeRpcError(
          id,
          -32002,
          `Upstream RPC unavailable: ${err instanceof Error ? err.name : "network error"}`,
        );
      }

      if (upstreamRes.status === 429 && attempt <= maxRateLimitRetries) {
        const retryHeader = upstreamRes.headers.get("retry-after");
        const retrySec = retryHeader ? Number.parseInt(retryHeader, 10) : NaN;
        const waitMs =
          Number.isFinite(retrySec) && retrySec > 0
            ? Math.min(retrySec * 1_000, 4_000)
            : 350 * 2 ** (attempt - 1);
        await sleep(waitMs);
        continue;
      }

      if (!upstreamRes.ok) {
        return makeRpcError(
          id,
          -32003,
          `Upstream RPC returned HTTP ${upstreamRes.status}`,
        );
      }

      let body: JsonRpcResponse;
      try {
        body = (await upstreamRes.json()) as JsonRpcResponse;
      } catch {
        return makeRpcError(id, -32004, "Upstream RPC returned malformed JSON");
      }

      if (body.error) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: body.error.code,
            message: body.error.message,
          },
        };
      }

      if (cacheKey && ttl) {
        if (readCache.size >= 128 && !readCache.has(cacheKey)) readCache.delete(readCache.keys().next().value!);
        readCache.set(cacheKey, {
          expiresAt: Date.now() + ttl,
          result: body.result,
        });
      }

      return {
        jsonrpc: "2.0",
        id,
        result: body.result,
      };
    }
  }

  async function handleRpcGateway(c: Context) {
    const ipKey =
      c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim().slice(0, 64) ||
      c.req.header("x-real-ip")?.trim().slice(0, 64) ||
      "local";

    const rate = checkRateLimit(ipKey);
    if (!rate.allowed) {
      c.header("Retry-After", String(rate.retryAfterSeconds));
      return c.json(
        makeRpcError(null, -32029, "Rate limit exceeded on Murmur RPC gateway"),
        429,
      );
    }

    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, "utf8") > maxBodyBytes) {
      return c.json(
        makeRpcError(
          null,
          -32600,
          `Request body exceeds ${maxBodyBytes} byte gateway limit`,
        ),
        413,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return c.json(makeRpcError(null, -32700, "Parse error: invalid JSON"), 400);
    }

    if (Array.isArray(parsed)) {
      if (parsed.length === 0 || parsed.length > maxBatchSize) {
        return c.json(
          makeRpcError(
            null,
            -32600,
            `JSON-RPC batch size must be 1..${maxBatchSize} requests`,
          ),
          400,
        );
      }

      const responses = await Promise.all(
        parsed.map(async (item) => {
          const check = validateAndSanitizeRpcItem(item, options.readOnly);
          if (!check.ok) return check.response;
          return forwardSingleToUpstream(check.request);
        }),
      );
      return c.json(responses, 200);
    }

    const check = validateAndSanitizeRpcItem(parsed, options.readOnly);
    if (!check.ok) {
      const status = check.response.error?.code === -32601 ? 403 : 400;
      return c.json(check.response, status);
    }

    const response = await forwardSingleToUpstream(check.request);
    return c.json(response, 200);
  }
  return async (c: Context) => {
    const rejected = await limitBody(c, async () => {
      c.res = await handleRpcGateway(c);
    });
    return rejected ?? c.res;
  };
}

export function createRpcGatewayApp(options: RpcGatewayOptions): Hono {
  const app = new Hono();
  app.post("/api/rpc", createRpcGatewayHandler(options));
  return app;
}
