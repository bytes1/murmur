/**
 * @murmur/database — server-only NeonDB PostgreSQL access layer.
 *
 * - Application queries run over Neon's pooled endpoint (`DATABASE_URL`) via Prisma 7 + `@prisma/adapter-pg`.
 * - Migrations, `pg-boss` (`pgboss` schema), and session-dependent operations run over
 *   Neon's direct unpooled endpoint (`DATABASE_URL_UNPOOLED`).
 * - Prisma exclusively manages the `public` schema; `pg-boss` exclusively manages `pgboss`.
 */

import type pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";
import {
  createManagedNeonPool,
  DATABASE_SCHEMAS,
  type NeonDatabaseConfig,
  redactDatabaseUrl,
  validateNeonDatabaseConfig,
  withNeonRetry,
} from "./neon";

export * from "./neon";
export * from "./outbox";
export { PrismaClient } from "./generated/prisma/client";
export type { Prisma } from "./generated/prisma/client";

export interface SchemaIsolationReport {
  readonly publicTables: string[];
  readonly pgBossTables: string[];
  readonly pgBossSchema: string;
  readonly isolated: boolean;
}

export interface MurmurDatabase {
  readonly config: NeonDatabaseConfig;
  readonly prisma: PrismaClient;
  readonly pooledPool: pg.Pool;
  readonly directPool: pg.Pool;
  pingPooled(): Promise<{ ok: boolean; latencyMs: number; error?: string }>;
  pingDirect(): Promise<{ ok: boolean; latencyMs: number; error?: string }>;
  inspectSchemas(): Promise<SchemaIsolationReport>;
  disconnect(): Promise<void>;
}

export function createMurmurDatabase(
  config: NeonDatabaseConfig,
  opts: { onPoolError?: (poolKind: "pooled" | "direct", err: Error) => void } = {},
): MurmurDatabase {
  const pooledPool = createManagedNeonPool(config.pooledUrl, {
    max: config.appPoolMax,
    applicationName: "murmur-runtime-pooled",
    onError: (err) => opts.onPoolError?.("pooled", err),
  });

  const directPool = createManagedNeonPool(config.directUrl, {
    max: config.directPoolMax,
    applicationName: "murmur-runtime-direct",
    onError: (err) => opts.onPoolError?.("direct", err),
  });

  const adapter = new PrismaPg(pooledPool, {
    schema: DATABASE_SCHEMAS.application,
    disposeExternalPool: false,
    onPoolError: (err) => opts.onPoolError?.("pooled", err),
  });

  const prisma = new PrismaClient({ adapter });

  return {
    config,
    prisma,
    pooledPool,
    directPool,
    async pingPooled() {
      const started = Date.now();
      try {
        await withNeonRetry(() => prisma.$queryRawUnsafe("SELECT 1 AS ok"));
        return { ok: true, latencyMs: Date.now() - started };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : "Pooled DB ping failed",
        };
      }
    },
    async pingDirect() {
      const started = Date.now();
      try {
        await withNeonRetry(() => directPool.query("SELECT 1 AS ok"));
        return { ok: true, latencyMs: Date.now() - started };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : "Direct DB ping failed",
        };
      }
    },
    async inspectSchemas() {
      const res = await withNeonRetry(() =>
        directPool.query<{ table_schema: string; table_name: string }>(
          `SELECT table_schema, table_name
           FROM information_schema.tables
           WHERE table_type = 'BASE TABLE'
             AND table_schema IN ($1, $2)
           ORDER BY table_schema, table_name`,
          [DATABASE_SCHEMAS.application, config.pgBossSchema],
        ),
      );
      const publicTables = res.rows
        .filter((r) => r.table_schema === DATABASE_SCHEMAS.application)
        .map((r) => r.table_name);
      const pgBossTables = res.rows
        .filter((r) => r.table_schema === config.pgBossSchema)
        .map((r) => r.table_name);
      const hasPrismaTableInPgBoss = pgBossTables.some((name) =>
        ["Agent", "Market", "ActivityEvent", "_prisma_migrations"].includes(name),
      );
      const hasPgBossTableInPublic = publicTables.some((name) =>
        ["job", "archive", "queue", "schedule", "version"].includes(name),
      );
      return {
        publicTables,
        pgBossTables,
        pgBossSchema: config.pgBossSchema,
        isolated: !hasPrismaTableInPgBoss && !hasPgBossTableInPublic,
      };
    },
    async disconnect() {
      await prisma.$disconnect();
      await Promise.allSettled([pooledPool.end(), directPool.end()]);
    },
  };
}

export function createMurmurDatabaseFromEnv(
  env: Record<string, string | undefined> = process.env,
): MurmurDatabase {
  const config = validateNeonDatabaseConfig(env);
  return createMurmurDatabase(config, {
    onPoolError: (poolKind, err) => {
      console.warn(
        `[@murmur/database] transient ${poolKind} Neon pool error (${redactDatabaseUrl(
          poolKind === "pooled" ? config.pooledUrl : config.directUrl,
        )}): ${err.message}`,
      );
    },
  });
}
