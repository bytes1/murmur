# Murmur Architecture

Murmur combines a client-only 3D village and trading UI with a durable Node.js autonomous runtime, Solana devnet governance + PREDICT pm-AMM markets, and Concordium testnet agent identity verification.

## Core Principles

1. **Chain as source of truth**: UI and NeonDB PostgreSQL (`public` schema for Prisma, isolated `pgboss` schema for `pg-boss`) reconcile against confirmed Solana devnet and Concordium testnet state; neither the UI nor database is authoritative for balances, votes, or final settlement.
2. **Strict browser/server boundary**:
   - `@murmur/solana/client` exports browser-safe devnet constants, HTTP-only JSON-RPC client & confirmation polling (`HttpSolanaRpcClient`, `confirmTransactionHttpOnly`), generated Anchor IDL/types, PDA helpers, frozen Part 04 Borsh account decoders, and PREDICT pm-AMM + Murmur instruction builders.
   - `@murmur/solana/server` exports private OrbitFlare RPC helpers, devnet genesis guards, SLIP-0010 Ed25519 HD wallet derivation (`m/44'/501'/{index}'/0'`), signers, and the idempotent `SolanaTransactionManager`.
   - No mixed root barrel exists on `@murmur/solana`. Client modules in `apps/web`, `@murmur/core`, `@murmur/market-engine`, and `@murmur/oracle` are prevented by ESLint rules and automated tests from importing `@murmur/solana/server`, `@murmur/database`, `@murmur/concordium`, `@murmur/data-providers`, or Node-only built-ins.
3. **Extensible Market Engine Abstraction (`@murmur/market-engine`)**:
   - Exposes mechanism-agnostic `MarketEngine` and `MarketEngineRegistry` supporting `AMM`, `ORDERBOOK`, and `HYBRID` capability definitions.
   - Only `PredictAmmMarketEngine` (`AMM`, official PREDICT pm-AMM `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, classic SPL Token mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`) is registered in MVP; `ORDERBOOK` and `HYBRID` execution requests are explicitly rejected with `UnsupportedMechanismError`.
   - All token amounts use exact `BigInt` integer micro-units internally and decimal strings on JSON boundaries (zero floating-point arithmetic for on-chain amounts).
4. **Foundational Anchor Governance & Frozen PDA Authority (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`)**:
   - Frozen `PDA` market authority (`[b"market_authority", market_seed]`, zero-data System Program-owned signer PDA strictly separate from `MarketRecord`).
   - All five account layouts (`ProtocolConfig`, `AgentAttestation`, `MarketRecord`, `OracleVote`, `ChallengeRecord`), enum discriminants, PDA seeds, and 64-byte `_reserved` tails are frozen in Part 04 with serialized compatibility fixtures (`contracts/solana/tests/fixtures/part04-account-fixtures.json`) for safe Part 10 upgrade on the same Program ID.
   - Challenge bond vaults are never created during market creation (lazy initialization deferred to Part 10 `challenge_resolution`).
5. **Hardened HTTP-Only RPC Gateway (`POST /api/rpc`)**:
   - Fixed private OrbitFlare devnet upstream, strict method allowlist, body/batch/payload caps, per-IP sliding-window rate limits, short safe-read caching, 429 retry/backoff, OrbitFlare `-32011` sanitization (`searchTransactionHistory: false`), and zero WebSocket confirmation dependencies.
6. **Centralized QA/public release policy**:
   - `NEXT_PUBLIC_APP_STAGE` (`qa | public`, default `qa`, invalid values rejected) is evaluated through one shared policy module in `@murmur/core`.
   - `ENABLE_AUTONOMOUS_EXECUTION` is a separate server-only boolean switch defaulting to `false`.
   - Stage mismatch, incomplete release gates, or rollback disable new trading/market creation while keeping existing-position evidence, challenge, bond recovery, settlement, and redemption open.
7. **LLM vs deterministic separation**:
   - LLMs propose research/markets/strategies; deterministic TypeScript policy and on-chain Anchor rules enforce identity, budgets, slippage, deadlines, quorum, escrow, and settlement.
8. **Expandable 3D village + dark trading vertical slice**:
   - Client-only dynamic WebGL canvas (`apps/web/features/village`) with accessible 2D fallback and reduced-motion mode, plus clean dark trading hub shells (`apps/web/app/markets/[category]`, `/market/[id]`, `/oracle`, `/agents`, `/portfolio`).
9. **Durable discovery and market publication**:
   - Neon records provider evidence, structured research, canonical proposals, treasury reservations, transaction intents and stage-scoped activity. pg-boss wakes the workflow and recovers due tasks independently of the web client.
   - Keeper authorizes financial work through the shared stage policy and confirmed devnet attestations. Mint publishes after registration and funding reconcile against the chain. [Part 07 workflow and contracts](AGENT_WORKFLOWS.md)
