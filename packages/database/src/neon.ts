import pg from "pg";

export const DATABASE_SCHEMAS = Object.freeze({
  application: "public",
  queue: "pgboss",
} as const);

const FORBIDDEN_LOCAL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "0.0.0.0",
  "postgres",
  "postgresql",
  "host.docker.internal",
]);

const TRANSIENT_PG_CODES = new Set([
  "57P01", // admin_shutdown (e.g. Neon scale-to-zero suspend/restart)
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now (compute waking up)
  "08000", // connection_exception
  "08003", // connection_does_not_exist
  "08006", // connection_failure
  "08P01", // protocol_violation on dropped socket
  "53300", // too_many_connections
]);

const TRANSIENT_ERROR_PATTERNS = [
  /ECONNRESET/i,
  /ETIMEDOUT/i,
  /EPIPE/i,
  /ECONNREFUSED/i,
  /Connection terminated unexpectedly/i,
  /timeout expired/i,
  /the database system is starting up/i,
  /Client has encountered a connection error/i,
];

export interface NeonDatabaseConfig {
  /** Neon pooled connection string (-pooler host) used exclusively for application queries. */
  readonly pooledUrl: string;
  /** Neon direct unpooled connection string used for Prisma migrations, pg-boss, and session ops. */
  readonly directUrl: string;
  /** Dedicated pg-boss schema (defaults to "pgboss", never "public"). */
  readonly pgBossSchema: string;
  readonly pooledHostIsPooler: boolean;
  readonly directHostIsPooler: boolean;
  readonly appPoolMax: number;
  readonly directPoolMax: number;
}

export function redactDatabaseUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const dbName = parsed.pathname.replace(/^\//, "") || "default";
    return `${parsed.protocol}//***@${parsed.host}/${dbName}`;
  } catch {
    return "[invalid-database-url]";
  }
}

function parseAndValidateNeonUrl(
  rawUrl: string | undefined,
  envName: "DATABASE_URL" | "DATABASE_URL_UNPOOLED",
): URL {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    throw new Error(
      `${envName} is required. Configure NeonDB connection strings in .env.local or deployment secrets.`,
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${envName} is not a valid PostgreSQL connection URL.`);
  }

  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(
      `${envName} must use postgresql:// or postgres:// protocol (got "${parsed.protocol}").`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (
    FORBIDDEN_LOCAL_HOSTS.has(host) ||
    host.endsWith(".railway.internal") ||
    host.endsWith(".local")
  ) {
    throw new Error(
      `${envName} points to forbidden non-Neon host "${host}". NeonDB is the exclusive PostgreSQL provider (no local, Docker, or Railway Postgres).`,
    );
  }

  const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
  if (sslMode === "disable") {
    throw new Error(`${envName} must not disable SSL (sslmode=disable is forbidden).`);
  }

  return parsed;
}

/**
 * Validates NeonDB dual-connection configuration (`DATABASE_URL` pooled +
 * `DATABASE_URL_UNPOOLED` direct) and schema separation (`public` vs `pgboss`).
 */
export function validateNeonDatabaseConfig(env: {
  DATABASE_URL?: string;
  DATABASE_URL_UNPOOLED?: string;
  PG_BOSS_SCHEMA?: string;
  DB_APP_POOL_MAX?: string;
  DB_DIRECT_POOL_MAX?: string;
}): NeonDatabaseConfig {
  const pooledParsed = parseAndValidateNeonUrl(env.DATABASE_URL, "DATABASE_URL");
  const directParsed = parseAndValidateNeonUrl(
    env.DATABASE_URL_UNPOOLED,
    "DATABASE_URL_UNPOOLED",
  );

  const pgBossSchema = env.PG_BOSS_SCHEMA?.trim() || DATABASE_SCHEMAS.queue;
  if (pgBossSchema === DATABASE_SCHEMAS.application) {
    throw new Error(
      'PG_BOSS_SCHEMA must be isolated from Prisma "public" schema (use "pgboss").',
    );
  }
  if (!/^[a-z_][a-z0-9_]{0,30}$/.test(pgBossSchema)) {
    throw new Error(
      `Invalid PG_BOSS_SCHEMA "${pgBossSchema}". Expected lowercase identifier.`,
    );
  }

  const pooledHostIsPooler = pooledParsed.hostname.includes("-pooler");
  const directHostIsPooler = directParsed.hostname.includes("-pooler");
  if (directHostIsPooler) {
    throw new Error(
      "DATABASE_URL_UNPOOLED must use Neon's direct (non-pooler) hostname for Prisma migrations and pg-boss.",
    );
  }

  const appPoolMax = Math.max(
    2,
    Math.min(20, Number.parseInt(env.DB_APP_POOL_MAX ?? "10", 10) || 10),
  );
  const directPoolMax = Math.max(
    2,
    Math.min(10, Number.parseInt(env.DB_DIRECT_POOL_MAX ?? "5", 10) || 5),
  );

  return {
    pooledUrl: pooledParsed.toString(),
    directUrl: directParsed.toString(),
    pgBossSchema,
    pooledHostIsPooler,
    directHostIsPooler,
    appPoolMax,
    directPoolMax,
  };
}

/**
 * Ensures TLS is enabled for Neon connections and strips deprecated libpq-only
 * query flags that can conflict with `pg`'s explicit `ssl` object if needed.
 */
export function buildNeonPgPoolConfig(
  connectionString: string,
  opts: {
    max: number;
    applicationName: string;
    connectionTimeoutMillis?: number;
    idleTimeoutMillis?: number;
  },
): pg.PoolConfig {
  return {
    connectionString,
    max: opts.max,
    min: 0,
    idleTimeoutMillis: opts.idleTimeoutMillis ?? 20_000,
    connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 15_000,
    allowExitOnIdle: true,
    application_name: opts.applicationName,
    ssl: {
      rejectUnauthorized: true,
    },
  };
}

export function createManagedNeonPool(
  connectionString: string,
  opts: {
    max: number;
    applicationName: string;
    onError?: (err: Error) => void;
  },
): pg.Pool {
  const pool = new pg.Pool(buildNeonPgPoolConfig(connectionString, opts));
  pool.on("error", (err) => {
    // Prevent Neon scale-to-zero idle disconnects from triggering unhandled pool errors.
    if (opts.onError) {
      opts.onError(err);
    }
  });
  return pool;
}

export function isTransientNeonError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const errObj = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (typeof errObj.code === "string" && TRANSIENT_PG_CODES.has(errObj.code)) {
    return true;
  }
  const msg = typeof errObj.message === "string" ? errObj.message : "";
  if (TRANSIENT_ERROR_PATTERNS.some((re) => re.test(msg))) {
    return true;
  }
  if (errObj.cause && errObj.cause !== error) {
    return isTransientNeonError(errObj.cause);
  }
  return false;
}

export async function withNeonRetry<T>(
  operation: () => Promise<T>,
  opts: { maxAttempts?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 4;
  const baseDelayMs = opts.baseDelayMs ?? 350;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts || !isTransientNeonError(error)) {
        throw error;
      }
      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}
