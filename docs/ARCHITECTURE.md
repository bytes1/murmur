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
4. **Complete Anchor Oracle Governance, Bond Escrow & Frozen PDA Authority (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`)**:
   - Frozen `PDA` market authority (`[b"market_authority", market_seed]`, zero-data System Program-owned signer PDA strictly separate from `MarketRecord`).
   - All five account layouts (`ProtocolConfig` 388B, `AgentAttestation` 199B, `MarketRecord` 510B, `OracleVote` 147B, `ChallengeRecord` 246B), enum discriminants, all 8 PDA seeds, and 64-byte `_reserved` tails remain backward-compatible with Part 04 compatibility fixtures (`contracts/solana/tests/fixtures/part04-account-fixtures.json`) on the same Program ID.
   - Part 10 implements the full 10-instruction governance lifecycle: `initialize_config`, `update_config` (immutable treasury), `upsert_agent_attestation`, `create_market` (verified active council `VOTE` attestations, distinct independent `appeal_authority`, zero bond vault allocated), `submit_oracle_vote` (2-of-3 binary quorum, `UNKNOWN` abstention, exact rules hash), `challenge_resolution` (permissionless mUSDC bond escrow with lazy canonical vault initialization), `resolve_challenge` (independent human or `REVIEW`-attested reviewer), `escalate_expired` (appeal timeout and no-quorum escalation), `finalize_resolution` (permissionless atomic PDA CPI into PREDICT `resolve_market` + upstream verification), and `claim_challenge_bond` (exact-principal refund/forfeiture decoupled from settlement).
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
9. **Durable discovery, trading, oracle & settlement runtime (`apps/runtime`):**
   - Neon records provider evidence, structured research, canonical proposals, treasury reservations, transaction intents, immutable canonical oracle/challenge/review evidence documents (`Evidence`), resolutions, votes, challenges, and stage-scoped activity. `pg-boss` wakes workflows and recovers due deadline-aware tasks (`murmur.oracle.{discover,vote,audit,timeout,settle,redeem}`) independently of the browser.
   - Keeper authorizes financial and oracle work through the shared stage policy and confirmed Concordium + Solana attestations. Mint publishes after registration and funding reconcile against the chain; Oracle Alpha/Beta/Gamma evaluate deterministically via `@murmur/oracle`; Vigil audits without signing; the Settlement Keeper finalizes atomically via PDA CPI into PREDICT; Bull/Bear autonomously redeem winning shares. [Workflow contracts](AGENT_WORKFLOWS.md) · [Oracle runtime](ORACLE_RUNTIME.md)
## Part 12 presentation

One browser activity subscription consumes the Hono SSE outbox with its persisted sequence watermark. Village navigation, market lists, the Tribunal, the Embassy and research views reuse that stream. Chain accounts determine oracle lifecycle and eligibility. [Live village](LIVE_VILLAGE.md)
