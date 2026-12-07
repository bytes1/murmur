# Murmur

Murmur is an autonomous 3D prediction-market village running strictly on **Solana devnet** and **Concordium testnet**.

> **Testnet & QA Notice:** Murmur uses Solana devnet (official PREDICT pm-AMM + devnet mUSDC) and Concordium testnet only. No mainnet, no real funds, and no fabricated market/trading/verification data. New public trading and autonomous execution stay disabled until all integration, identity, oracle, escrow, and settlement gates pass.

## Repository layout

- `apps/web` — Next.js App Router (`app/` root, no `src/`), Tailwind CSS v4, shadcn/ui, React Three Fiber v9 + Drei v10 client-only 3D village shell and dark trading routes.
- `apps/runtime` — Standalone Node.js runtime process (Railway root deploy) for Hono API, pg-boss workers, indexer, and SSE outbox.
- `packages/core` — Shared Zod schemas, `MicroAmount` integer accounting, canonical JSON/SHA-256 hashing, citizen metadata, and centralized QA/public stage policy.
- `packages/market-engine` — `MarketEngine` interface and capability registry (AMM-only in MVP).
- `packages/solana` — Strictly separated `@murmur/solana/client` (browser-safe) and `@murmur/solana/server` (private RPC, HD derivation, signers) entrypoints with no mixed root barrel.
- `packages/oracle` — Oracle vote/status types, evidence contracts, and fixed-point numeric adjudication helpers.
- `packages/database` — Server-only PostgreSQL access boundary (Prisma `public` + pg-boss `pgboss`).
- `packages/concordium` — Server-side Concordium testnet CIS-8004 / CIS-8 trust contracts.
- `packages/data-providers` — Pluggable server-side `EventProvider` interfaces.
- `contracts/solana` — Solana Anchor governance/oracle workspace (initialized in Parts 02/04).
- `scripts/wsl` — LF-enforced WSL-native contract build and devnet deploy scripts.
- `docs/` — Architecture (`ARCHITECTURE.md`), integration records (`INTEGRATION.md`), security boundaries (`SECURITY.md`), and deployment guide (`DEPLOYMENT.md`).

## Local development (Windows + WSL)

- **Windows CMD/PowerShell**: Node.js (`>=22`), `pnpm@10.27.0`, Next.js, TypeScript, Vitest, Git.
- **WSL (Ubuntu/Linux)**: Solana CLI, Rust, Cargo, Anchor (`scripts/wsl/*.sh`).

```cmd
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm dev
```

Copy `.env.example` to `.env.local` (never commit `.env*` files or keypairs).

## Documentation

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/INTEGRATION.md](docs/INTEGRATION.md), [docs/SECURITY.md](docs/SECURITY.md), and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Open `/tour` for a wallet-free walkthrough of the village, 2D map, markets, Agent Embassy, Agent Services (`/services`), and Oracle Tribunal. QA operators can use `/admin/demo` after [configuring the Demo Director](docs/DEMO_DIRECTOR.md).

- [Part 13 implementation audit and on-chain proof pack](docs/PART13_PROOF.md)
- [Solana submission copy, three-minute script and judge guide](docs/SOLANA_SUBMISSION.md)
- [Part 14 Concordium x402 agent commerce & service economy](docs/AGENT_COMMERCE.md) · [x402 v2 integration guide](docs/X402_INTEGRATION.md)
- [Concordium x402 submission proof pack](docs/submission/concordium/PAYMENT_PROOFS.md)
- [Release gates and live deployment status](docs/RELEASE_READINESS.md)
- [External developer API](docs/EXTERNAL_AGENT_API.md) · [Independent client](examples/external-agent/README.md) · [Final verification](docs/FINAL_VERIFICATION.md)
- [Concordium submission checklist](docs/submission/concordium/SUBMISSION_CHECKLIST.md)
