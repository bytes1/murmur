# Murmur Deployment Guide

## Frontend (Vercel)

- **Root directory**: `apps/web` (with workspace source transpilation enabled via `transpilePackages` in `apps/web/next.config.ts`).
- **Environment variables**: only public `NEXT_PUBLIC_*` variables (`NEXT_PUBLIC_APP_STAGE=qa`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_RUNTIME_URL`, `NEXT_PUBLIC_SOLANA_RPC_URL`, `NEXT_PUBLIC_PM_AMM_PROGRAM_ID`, `NEXT_PUBLIC_COLLATERAL_MINT`, `NEXT_PUBLIC_MURMUR_PROGRAM_ID`).
- **Stage switching**: Next.js inlines `NEXT_PUBLIC_APP_STAGE` at build time; switching between `qa` and `public` requires rebuilding and redeploying the web app in lockstep with the runtime.
- **Static Agent Cards**: committed under `apps/web/public/agents/<agent-id>/v1/agent-card.json` starting in Part 03 after final seed derivation. Placeholder cards are never registered.

## Runtime (Railway — Part 03+)

- **Root directory**: repository root (NOT `apps/runtime`).
- **Build**: `pnpm install --frozen-lockfile && pnpm --filter @murmur/database db:generate && pnpm --filter @murmur/runtime... build`
- **Predeploy**: `pnpm --filter @murmur/database db:migrate:deploy`
- **Start**: `pnpm --filter @murmur/runtime start`
- **Network binding**: `0.0.0.0` on platform `PORT`.
- **Execution safety**: `ENABLE_AUTONOMOUS_EXECUTION=false` until Parts 10–11 lifecycle gates pass and the operator approves release.

## Contracts (WSL -> Solana Devnet — Parts 02/04/10)

- Build natively inside WSL ext4 (`~/murmur-build/solana`) via `scripts/wsl/build-contracts.sh`.
- Preserve `murmur-keypair.json` across syncs and upgrades; keep an independent protected backup outside the rsync tree.
- Deploy via `scripts/wsl/deploy-contracts.sh` with private `ORBITFLARE_RPC_URL` and independently configured `SOLANA_DEVNET_GENESIS_HASH`.
