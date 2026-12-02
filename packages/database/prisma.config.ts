import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "prisma/config";

function loadRepoEnvFile(filename: string): Record<string, string> {
  const envPath = resolve(import.meta.dirname, "..", "..", filename);
  if (!existsSync(envPath)) return {};
  const out: Record<string, string> = {};
  for (const rawLine of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const fileEnv = {
  ...loadRepoEnvFile(".env"),
  ...loadRepoEnvFile(".env.local"),
};

/**
 * Prisma CLI migrations MUST use Neon's direct unpooled connection (`DATABASE_URL_UNPOOLED`)
 * so PgBouncer transaction pooling never breaks advisory locks or DDL migrations.
 * Falls back to a syntactically valid placeholder ONLY during offline `prisma generate` / `validate`.
 */
const directUrl =
  process.env.DATABASE_URL_UNPOOLED?.trim() ||
  fileEnv.DATABASE_URL_UNPOOLED?.trim() ||
  "postgresql://placeholder:placeholder@localhost:5432/murmur?sslmode=require";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: directUrl,
  },
});
