# Murmur Deployment Guide

## Database (NeonDB — Exclusive PostgreSQL Provider)

- **Exclusive provider:** NeonDB is used for development, testing, and production. Do **not** install local PostgreSQL, run Docker Postgres, or provision Railway PostgreSQL.
- **Branching discipline:** Use a dedicated Neon **dev/test branch** for local development, migration testing, and integration tests. Never reset or delete production branch data.
- **Dual connection strings (SSL required):**
  - `DATABASE_URL` — Neon **pooled** (`-pooler`) URL for Prisma application queries (`@prisma/adapter-pg` with bounded `pg.Pool`, `max: 10`, `min: 0`, cold-start retry).
  - `DATABASE_URL_UNPOOLED` — Neon **direct** (non-pooler) URL for Prisma migrations (`prisma migrate deploy`), `pg-boss` (`pgboss` schema), and session-dependent operations (`max: 5`).
  - `PG_BOSS_SCHEMA=pgboss` — Strictly isolated from Prisma's `public` schema.

## Frontend (Vercel)

- **Root directory**: `apps/web` (with workspace source transpilation enabled via `transpilePackages` in `apps/web/next.config.ts`).
- **Environment variables**: only public `NEXT_PUBLIC_*` variables (`NEXT_PUBLIC_APP_STAGE=qa`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_RUNTIME_URL`, `NEXT_PUBLIC_SOLANA_RPC_URL`, `NEXT_PUBLIC_PM_AMM_PROGRAM_ID`, `NEXT_PUBLIC_COLLATERAL_MINT`, `NEXT_PUBLIC_MURMUR_PROGRAM_ID`).
- **Stage switching**: Next.js inlines `NEXT_PUBLIC_APP_STAGE` at build time; switching between `qa` and `public` requires rebuilding and redeploying the web app in lockstep with the runtime.
- **Static Agent Cards**: committed under `apps/web/public/agents/<agent-id>/v1/agent-card.json` after one-time `AGENT_MASTER_SEED` bootstrap. Verify deployed HTTPS byte hashes via `pnpm agents:bootstrap --verify-remote` before Part 08 Concordium registration.

## Runtime (Railway — Root Monorepo Deployment)

- **Root directory**: **repository root** (NOT `apps/runtime`). Configured in `railway.json` + `Dockerfile.runtime` (Linux `node:22-bookworm-slim`).
- **Build**: `pnpm install --frozen-lockfile && pnpm --filter @murmur/database db:generate && pnpm --filter @murmur/runtime... build`
- **Predeploy**: `pnpm --filter @murmur/database db:migrate:deploy`
- **Start**: `pnpm --filter @murmur/runtime start`
- **Healthcheck**: `GET /health` on `0.0.0.0:$PORT`
- **Required Railway secrets**: `DATABASE_URL` (Neon pooled), `DATABASE_URL_UNPOOLED` (Neon direct), `PG_BOSS_SCHEMA=pgboss`, `ORBITFLARE_RPC_URL`, `SOLANA_DEVNET_GENESIS_HASH=EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, `AGENT_MASTER_SEED` (EXACT same 64-byte base64 value used locally — never regenerate on Railway!), `AGENT_WALLET_DERIVATION_VERSION=1`, `NEXT_PUBLIC_APP_STAGE=qa`, `RUNTIME_ALLOWED_ORIGIN=<vercel-url>`, `ENABLE_AUTONOMOUS_EXECUTION=false`.

## Contracts (WSL -> Solana Devnet — Parts 02/04/10)

- Build natively inside WSL ext4 (`~/murmur-build/solana`) via `scripts/wsl/build-contracts.sh`.
- Preserve `murmur-keypair.json` (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`) across syncs and upgrades; keep an independent protected backup outside the rsync tree (`~/.murmur-keys/murmur-keypair.json`).
- Deploy via `scripts/wsl/deploy-contracts.sh` with private `ORBITFLARE_RPC_URL` and independently configured `SOLANA_DEVNET_GENESIS_HASH`.
