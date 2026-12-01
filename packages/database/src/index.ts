/**
 * @murmur/database — server-only PostgreSQL access boundary.
 * Prisma manages the `public` schema; pg-boss manages the `pgboss` schema.
 * Full schema and migrations are implemented in Part 03.
 */

export const DATABASE_SCHEMAS = Object.freeze({
  application: "public",
  queue: "pgboss",
} as const);

export interface DatabaseConfig {
  readonly databaseUrl: string;
  readonly pgBossSchema: string;
}

export function assertDatabaseConfig(env: {
  DATABASE_URL?: string;
  PG_BOSS_SCHEMA?: string;
}): DatabaseConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for @murmur/database runtime use.");
  }
  const pgBossSchema = env.PG_BOSS_SCHEMA?.trim() || DATABASE_SCHEMAS.queue;
  if (pgBossSchema === DATABASE_SCHEMAS.application) {
    throw new Error(
      'PG_BOSS_SCHEMA must be isolated from Prisma "public" schema.',
    );
  }
  return { databaseUrl, pgBossSchema };
}
