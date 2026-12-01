# Murmur Architecture

Murmur combines a client-only 3D village and trading UI with a durable Node.js autonomous runtime, Solana devnet governance + PREDICT pm-AMM markets, and Concordium testnet agent identity verification.

## Core Principles

1. **Chain as source of truth**: UI and PostgreSQL reconcile against confirmed Solana devnet and Concordium testnet state; neither the UI nor database is authoritative for balances, votes, or final settlement.
2. **Strict browser/server boundary**:
   - `@murmur/solana/client` exports browser-safe devnet constants, HTTP RPC allowlists, confirmation polling types, and (from Part 04+) IDL/PDA/tx builders.
   - `@murmur/solana/server` exports private OrbitFlare RPC helpers, devnet genesis guards, HD wallet derivation (`m/44'/501'/{index}'/0'`), signers, and indexer utilities.
   - No mixed root barrel exists on `@murmur/solana`. Client modules in `apps/web` are prevented by ESLint rules and automated tests from importing `@murmur/solana/server`, `@murmur/database`, `@murmur/concordium`, `@murmur/data-providers`, or Node-only built-ins.
3. **Centralized QA/public release policy**:
   - `NEXT_PUBLIC_APP_STAGE` (`qa | public`, default `qa`, invalid values rejected) is evaluated through one shared policy module in `@murmur/core`.
   - `ENABLE_AUTONOMOUS_EXECUTION` is a separate server-only boolean switch defaulting to `false`.
   - Stage mismatch, incomplete release gates, or rollback disable new trading/market creation while keeping existing-position evidence, challenge, bond recovery, settlement, and redemption open.
4. **LLM vs deterministic separation**:
   - LLMs propose research/markets/strategies; deterministic TypeScript policy and on-chain Anchor rules enforce identity, budgets, slippage, deadlines, quorum, escrow, and settlement.
5. **Expandable 3D village + dark trading vertical slice**:
   - Client-only dynamic WebGL canvas (`apps/web/features/village`) with accessible 2D fallback and reduced-motion mode, plus clean dark trading hub shells (`apps/web/app/markets/[category]`, `/market/[id]`, `/oracle`, `/agents`, `/portfolio`).
