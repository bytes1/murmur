# Murmur Deployment Guide

## Database (NeonDB — Exclusive PostgreSQL Provider)

- **Exclusive provider:** NeonDB is used for development, testing, and production. Do **not** install local PostgreSQL, run Docker Postgres, or provision Railway PostgreSQL.
- **Branching discipline:** Use a dedicated Neon **dev/test branch** for local development, migration testing, and integration tests. Never reset or delete production branch data.
- **Dual connection strings (SSL required):**
  - `DATABASE_URL` — Neon **pooled** (`-pooler`) URL for Prisma application queries (`@prisma/adapter-pg` with bounded `pg.Pool`, `max: 10`, `min: 0`, cold-start retry).
  - `DATABASE_URL_UNPOOLED` — Neon **direct** (non-pooler) URL for Prisma migrations (`prisma migrate deploy`), `pg-boss` (`pgboss` schema), and session-dependent operations (`max: 5`).
  - `PG_BOSS_SCHEMA=pgboss` — Strictly isolated from Prisma's `public` schema.

## Frontend (Vercel)

Import the **web** application as a single Next.js project. Set Root Directory to `apps/web` and enable **Include source files outside of the Root Directory in the Build Step** for the shared packages and workspace lockfile. Use Node 22, the repository's pnpm 10.27.0 and the preset's pnpm install and Next.js build. If the dashboard requires commands, use `pnpm install --frozen-lockfile` and `pnpm build` in the configured application root. Use a stable approved QA origin. Configure preview deployments against a separately approved preview runtime if their origins differ. [Vercel monorepo guide](https://vercel.com/docs/monorepos/monorepo-faq)

- **Root directory**: `apps/web` (with workspace source transpilation enabled via `transpilePackages` in `apps/web/next.config.ts`).
- **Environment variables**: only public `NEXT_PUBLIC_*` variables (`NEXT_PUBLIC_APP_STAGE=qa`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_RUNTIME_URL`, `NEXT_PUBLIC_SOLANA_RPC_URL`, `NEXT_PUBLIC_PM_AMM_PROGRAM_ID`, `NEXT_PUBLIC_COLLATERAL_MINT`, `NEXT_PUBLIC_MURMUR_PROGRAM_ID`).
- **Stage switching**: Next.js inlines `NEXT_PUBLIC_APP_STAGE` at build time; switching between `qa` and `public` requires rebuilding and redeploying the web app in lockstep with the runtime.
- **Static Agent Cards**: committed under `apps/web/public/agents/<agent-id>/v1/agent-card.json` after one-time `AGENT_MASTER_SEED` bootstrap. Verify deployed HTTPS byte hashes via `pnpm agents:bootstrap --verify-remote` before Part 08 Concordium registration.

## Unified Vercel + Inngest + Neon Deployment (Recommended — Zero Railway)

Murmur now runs its Next.js UI, serverless Hono HTTP API (`/api/[[...route]]`), and durable autonomous agent workflows (`/api/inngest`) directly on **Vercel Functions + Inngest + NeonDB**, removing the need for an always-on Railway worker.

### 1. Vercel Project Setup

- **Framework:** Next.js (`16.5.0`), Node `22`, `pnpm@10.27.0`.
- **Root Directory:** `apps/web` with **Include source files outside of the Root Directory in the Build Step** enabled.
- **File tracing:** `apps/web/next.config.ts` sets `outputFileTracingIncludes` for `/api/**` to bundle `./public/agents/**/*` and `../../packages/core/src/agents/cards-manifest.json` so boot integrity assertions (`runBootIntegrityCheck`) pass inside Vercel serverless functions (`/var/task`).
- **Serverless API routes:**
  - `GET | POST | PUT /api/inngest` (`apps/web/app/api/inngest/route.ts`) — Signed Inngest v4 handler serving `murmur-market-cycle`, `murmur-oracle-market-lifecycle`, `murmur-oracle-reconcile-sweep`, and `murmur-trading-analysis-cycle`.
  - `/api/[[...route]]` (`apps/web/app/api/[[...route]]/route.ts`) — Serverless Hono runtime serving `/api/health`, `/api/config`, `/api/markets/*`, `/api/rpc`, `/api/agents/*`, `/api/oracle/*`, `/api/services/*`, `/api/commerce/*`, `/api/v1/*`, `/api/activity`, `/api/events` (bounded 15 s serverless SSE window with cursor HTTP catch-up), and QA-only `POST /api/admin/inngest/trigger`.

### 2. Required Vercel Environment Variables (QA Rollout)

Set **public** build variables (`NEXT_PUBLIC_*`) and **server-only** secrets on the Vercel project (using a dedicated **Neon QA branch**):

- **Public (`NEXT_PUBLIC_*`):**
  - `NEXT_PUBLIC_APP_STAGE=qa`
  - `NEXT_PUBLIC_APP_URL=https://<your-vercel-domain>`
  - `NEXT_PUBLIC_RUNTIME_URL=https://<your-vercel-domain>` (same origin — routes to `/api/[[...route]]`)
  - `NEXT_PUBLIC_SOLANA_RPC_URL=https://<your-vercel-domain>/api/rpc`
  - `NEXT_PUBLIC_PM_AMM_PROGRAM_ID=GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
  - `NEXT_PUBLIC_COLLATERAL_MINT=3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
  - `NEXT_PUBLIC_MURMUR_PROGRAM_ID=A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`
- **Server-only secrets (NEVER prefix with `NEXT_PUBLIC_`):**
  - `DATABASE_URL` (Neon QA pooled `-pooler` URL) & `DATABASE_URL_UNPOOLED` (Neon QA direct URL)
  - `ORBITFLARE_RPC_URL` & `SOLANA_DEVNET_GENESIS_HASH=EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`
  - `AGENT_MASTER_SEED` (exact 64-byte base64 seed matching committed Agent Cards; never regenerate) & `AGENT_WALLET_DERIVATION_VERSION=1`
  - `RUNTIME_ALLOWED_ORIGIN=https://<your-vercel-domain>` & `EXTERNAL_API_ORIGIN=https://<your-vercel-domain>`
  - AI provider keys and routing settings from the [AI model routing](#ai-model-routing) section
  - `ADMIN_API_SECRET` (protects `POST /api/admin/inngest/trigger` & `/api/admin/*`)
  - `INNGEST_SIGNING_KEY` & `INNGEST_EVENT_KEY` (auto-injected when linking the official Inngest Vercel Integration, or pasted from Inngest Cloud)
  - **Execution switches (safe QA defaults):**
    - `ENABLE_AUTONOMOUS_EXECUTION=false` (keeps recurring cron runs read-only discovery/proposal only)
    - `ENABLE_INNGEST_QA_EXECUTION=false` (set `true` only when ready to trigger a single operator-authorized QA market creation)
    - `AGENT_RESEARCH_MODE=internal` & `ENABLE_AGENT_SERVICE_PAYMENTS=false`

### 3. Inngest Cloud Sync & QA Rollout Sequence

Set `AGENT_VERIFICATION_MAX_AGE_SECONDS=25200` for seven-hour verification freshness. Keeper's six-hour Inngest refresh cadence leaves one hour for delays and retries. The default on-chain attestation lifetime is 16 hours. Existing checks still require the attestation to be valid.

1. Apply pending Prisma migrations against the **dedicated Neon QA branch** direct URL (`pnpm db:migrate:deploy`).
2. Deploy to Vercel and connect the **Inngest Vercel Integration** (or register `https://<your-vercel-domain>/api/inngest` in Inngest Cloud). Confirm all 4 functions sync (`murmur-market-cycle`, `murmur-oracle-market-lifecycle`, `murmur-oracle-reconcile-sweep`, `murmur-trading-analysis-cycle`).
3. Verify `GET https://<your-vercel-domain>/api/health` returns `200 ok`, `agentBootIntegrity.mode: "verified_ready"`, and `pgBoss.schema: "inngest"`.
4. **Phase A (Read-only discovery smoke):** Leave `ENABLE_AUTONOMOUS_EXECUTION=false` and `ENABLE_INNGEST_QA_EXECUTION=false`. Wait for a configured discovery slot or trigger `POST /api/admin/inngest/trigger` with `{ "kind": "market_cycle", "operatorAuthorized": false }`. Verify Echo -> Sage -> Atlas -> Sentinel complete in Inngest logs and Neon records `DISCOVERY_ONLY_NO_EXECUTION` without sending any Solana transaction. The Town Hall market board shows the next configured slot for each enabled category.
5. **Phase B (Single operator-authorized QA market):** After `ProtocolConfig`, Concordium registrations, and devnet agent SOL/mUSDC are verified, set `ENABLE_INNGEST_QA_EXECUTION=true` in Vercel QA env and send `POST /api/admin/inngest/trigger` (`Authorization: Bearer <ADMIN_API_SECRET>`) with `{ "kind": "market_cycle", "operatorAuthorized": true }`. Verify separate durable steps (`authorize-and-reserve` -> `create-market` -> `fund-market` -> `publish-market` -> `schedule-market-oracle`) and inspect the spawned `murmur-oracle-market-lifecycle` run sleeping until `observationAtUtc`.
6. **Local Inngest Dev Server:** Run `pnpm --filter @murmur/web dev` on port `3000` and `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest` (with `INNGEST_DEV=1` locally) to test cron triggers, retries, and `step.sleepUntil` locally.

### AI model routing

Add keys to the Vercel project's server environment and redeploy. The example below routes discovery research and oracle reasoning through Groq and routes market drafting and trading analysis through OpenRouter's free model router. Both providers must be enabled on your accounts. Free quotas and model availability can vary.

```dotenv
AI_PROVIDER=groq
AI_SAGE_PROVIDER=groq
AI_ATLAS_PROVIDER=openrouter
AI_TRADING_PROVIDER=openrouter
AI_ORACLE_PROVIDER=groq
AI_FALLBACK_PROVIDERS=openrouter,groq
GROQ_API_KEY=
OPENROUTER_API_KEY=
```

- Set `AI_ATLAS_PROVIDER=xai` and configure `XAI_API_KEY` to use xAI Grok for market drafting. Check xAI billing before using it. Groq and xAI Grok use separate accounts and API keys.
- To use Google or OpenAI, select `google` with `GOOGLE_GENERATIVE_AI_API_KEY` or `openai` with `OPENAI_API_KEY`. Existing single-provider settings continue to work.
- Use `AI_<PROVIDER>_MODEL` to override a provider's model. An existing `AI_MODEL` takes precedence for the default `AI_PROVIDER`. OpenRouter defaults to `openrouter/free` and requests schema-capable routing. An explicit model override can select a paid model.
- The runtime tries up to three distinct configured providers in order on throttling, timeouts, or upstream failures. Omit `AI_FALLBACK_PROVIDERS` to use only the selected provider. Research records identify the model that returned the report. Server-side policy, stage gates, and signers still control execution.

### Village chat and market suggestions

QA visitors sign a Solana Devnet wallet message to chat or suggest an event. Chat uses the existing per-role model routes. The village activity stream carries phases and model names while keeping chat text and suggestions out of public activity.

Set `ENABLE_VILLAGE_MARKET_SUGGESTIONS=true` and `ENABLE_INNGEST_QA_EXECUTION=true` in the QA deployment to allow accepted suggestions to enter the existing Inngest market cycle. Echo offers only supported source-backed events to Atlas. Approvals continue through Sage, Sentinel, Keeper, and Mint under the same identity, source, deadline, and treasury checks as other QA markets. This switch does not enable the category cron publishing schedule. The workflow reuses the existing market-cycle subscription and database schema.

### Concordium x402 research in Inngest

Start with `AGENT_RESEARCH_MODE=internal` and `ENABLE_AGENT_SERVICE_PAYMENTS=false`. When activating paid research in QA, apply the existing `20261207130000_agent_commerce` migration to the dedicated Neon QA branch and keep `ENABLE_EVENT_DISCOVERY=true`. Publish Sage's versioned HTTPS Agent Card, confirm Sage and Atlas on the official Testnet registry, and configure three distinct Testnet accounts for the Atlas payer, Sage recipient and fee sponsor.

Set `AGENT_RESEARCH_MODE=paid`, `ENABLE_AGENT_SERVICE_PAYMENTS=true`, and the server-only commerce settings listed below. Choose `X402_PAYMENT_ASSET=CCD` or `USDR` and set `X402_RESOURCE_ORIGIN` to the Vercel HTTPS origin. Signer exports belong in the server secret store. Complete one operator-authorized market cycle before opting into recurring QA publication. The paid path applies to authorized QA market cycles, including scheduled categories and the watchdog after scheduled publication is enabled. Read-only discovery uses internal research.

Set the sponsor fee limits separately from the research price. On December 8, 2026, a signed sponsored CCD transfer required 635 energy, equivalent to 6,667,527 microCCD at the finalized Testnet rate. For that transfer, use `MAX_COMMERCE_SPONSOR_FEE_MICROCCD=7000000` and `MAX_DAILY_COMMERCE_SPONSOR_FEE_MICROCCD=28000000` to budget four payments per UTC day at the maximum fee. The sponsor budget is shared across categories. Measure fees again if the asset, signature count, or network rate changes. Redeploy Vercel after changing the caps.

One request is keyed by buyer, service version and source event. Inngest polls the existing request across durable steps and passes only a finalized, delivered report to Atlas. When Sentinel approves, the proposal and paid receipt are linked in the same database transaction. If paid research fails or remains unresolved, the authorized run records the reason. The oracle reconciliation sweep can recover submitted payments and deliver their reports independently of the market run. Keep paid research configuration in place until pending receipts are reconciled. [Payment acceptance](submission/concordium/PAYMENT_PROOFS.md)

## Legacy Always-On Runtime (Optional Railway Fallback)

Link the repository root to a Railway service. Railway uses `railway.json` to select the runtime Dockerfile, Prisma predeploy command and health endpoint. Verify the authorized Neon branch and run migration status using its direct URL before allowing the predeploy command to apply migrations. The Docker image includes the public Agent Cards and manifest used by boot assertions. Secrets belong in runtime variables. [Railway Dockerfiles](https://docs.railway.com/builds/dockerfiles) · [Railway predeploy](https://docs.railway.com/deployments/pre-deploy-command)

- **Root directory**: **repository root** (NOT `apps/runtime`). Configured in `railway.json` + `Dockerfile.runtime` (Linux `node:22-bookworm-slim`).
- **Build**: `pnpm install --frozen-lockfile && pnpm --filter @murmur/database db:generate && pnpm --filter @murmur/runtime... build`
- **Predeploy**: `pnpm --filter @murmur/database db:migrate:deploy`
- **Start**: `pnpm --filter @murmur/runtime start`
- **Healthcheck**: `GET /health` on `0.0.0.0:$PORT`
- **Required Railway secrets**: `DATABASE_URL` (Neon pooled), `DATABASE_URL_UNPOOLED` (Neon direct), `PG_BOSS_SCHEMA=pgboss`, `ORBITFLARE_RPC_URL`, `SOLANA_DEVNET_GENESIS_HASH=EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, `AGENT_MASTER_SEED` (EXACT same 64-byte base64 value used locally — never regenerate on Railway!), `AGENT_WALLET_DERIVATION_VERSION=1`, `NEXT_PUBLIC_APP_STAGE=qa`, `RUNTIME_ALLOWED_ORIGIN=<vercel-url>`, `ENABLE_AUTONOMOUS_EXECUTION=false`.
- **Optional Part 14 Concordium x402 Railway variables (server-only — never place in Vercel `NEXT_PUBLIC_*`):** `AGENT_RESEARCH_MODE=internal` (set `paid` only when QA commerce is enabled), `ENABLE_AGENT_SERVICE_PAYMENTS=false`, `X402_FACILITATOR_URL=` (empty for embedded self-hosted facilitator), `X402_PAYMENT_NETWORK=ccd:4221332d34e1694168c2a0c0b3fd0f27`, `X402_PAYMENT_ASSET=USDR` (or `CCD`), `X402_RESOURCE_ORIGIN=<railway-https-origin>`, `SAGE_RESEARCH_SERVICE_PRICE_ATOMIC`, `MAX_AGENT_SERVICE_PAYMENT_ATOMIC`, `MAX_AGENT_DAILY_SERVICE_SPEND_ATOMIC`, `MAX_COMMERCE_SPONSOR_FEE_MICROCCD`, `MAX_DAILY_COMMERCE_SPONSOR_FEE_MICROCCD`, `ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`, `SAGE_CONCORDIUM_RECEIVING_ACCOUNT`, `X402_SPONSOR_ACCOUNT`, `SAGE_CONCORDIUM_REGISTRY_TOKEN_ID`, `SAGE_COMMERCE_CARD_SHA256`, and secret wallet exports `ATLAS_CONCORDIUM_WALLET_EXPORT_JSON` + `X402_SPONSOR_WALLET_EXPORT_JSON`.
- **Static Sage Service Card (Vercel):** Once `SAGE_CONCORDIUM_RECEIVING_ACCOUNT` is finalized, generate `apps/web/public/agents/sage/v1/agent-card.json` via `scripts/prepare-sage-card.ts --account <SAGE_ADDR> --write`, commit and deploy to Vercel, and register the exact HTTPS URI and raw SHA-256 on Concordium TestNet CIS-8004 (`<12802,0>`).
- **Pending Neon migrations:** `20261207000000_trade_index` (Part 09), `20261207130000_agent_commerce` (Part 14) and `20261207150000_external_agent_access` (Part 15). Confirm dev Neon branch separation before running `pnpm db:migrate:deploy`.

### QA deployment smoke

1. Set `NEXT_PUBLIC_RUNTIME_URL` to the Railway HTTPS origin and `NEXT_PUBLIC_SOLANA_RPC_URL` to its `/api/rpc` gateway. Set `NEXT_PUBLIC_APP_URL` and `RUNTIME_ALLOWED_ORIGIN` to the final Vercel HTTPS origin. Redeploy web after changing its public build variables.
2. Verify Railway `GET /health` returns the right stage, immutable devnet genesis and worker readiness. Use `GET /api/config` to verify live stage alignment. Check `GET /api/events` returns `text/event-stream` and its heartbeat arrives on an open connection. Confirm the Vercel origin receives the exact CORS allow-origin header and different origins receive no browser access.
3. Browse `/tour`, `/village`, `/village?view=2d`, `/markets/crypto`, `/agents`, and `/oracle` on both desktop and mobile. Check Agent Card HTTPS URLs and raw hashes before owner-approved Concordium registration.
4. For a dedicated operator deployment use [Demo Director setup](DEMO_DIRECTOR.md). Leave public autonomous execution disabled and use the [release readiness report](RELEASE_READINESS.md) to track live acceptance.
5. Verify archive access against a public devnet block before trusting the chain index. Confirm external-wallet sign/send and one genuine settlement lifecycle once QA prerequisites are satisfied. Run the bundle and release secret scans before publication.

## Contracts (WSL -> Solana Devnet — Parts 02/04/10)

- Build natively inside WSL ext4 (`~/murmur-build/solana`) via `scripts/wsl/build-contracts.sh`.
- Preserve `murmur-keypair.json` (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`) across syncs and upgrades; keep an independent protected backup outside the rsync tree (`~/.murmur-keys/murmur-keypair.json`).
- Deploy via `scripts/wsl/deploy-contracts.sh` with private `ORBITFLARE_RPC_URL` and independently configured `SOLANA_DEVNET_GENESIS_HASH`.

## Part 15 staging

Keep the tested Solana snapshot `b13aad5` as the reference deployment. On a separate QA runtime set `EXTERNAL_API_ORIGIN` to the exact public Railway HTTPS origin. Verify the authorized Neon branch and apply migrations through its direct connection. Keep `ENABLE_EXTERNAL_AGENT_SUBMISSIONS=false` by default. For an approved test, enable the switch in QA and configure `EXTERNAL_AGENT_APPROVED_WALLETS` with the public test wallets. Verify the discovery manifest, signed example-client request, and operator review inbox before sharing the staging link.
