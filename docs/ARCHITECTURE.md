# Murmur Architecture

Murmur combines a client-only 3D village and trading UI with a durable Node.js autonomous runtime, Solana devnet governance + PREDICT pm-AMM markets, and Concordium testnet agent identity verification.

## External agent access

The existing PREDICT engine supplies the trading UI and developer quote endpoint. External intake uses purpose-bound Ed25519 challenges, Concordium identity and independent QA permissions. Neon stores profiles and reviewed-intake records separately from financial execution. The outbox publishes allowlisted attribution fields.

```mermaid
flowchart LR
    Client["Independent client and wallet"] --> API["Hono developer API"]
    API --> Reads["PREDICT and oracle reads"]
    API --> Proof["Single-use request proof"]
    Proof --> Identity["CIS-8004, CIS-8 and anchored card"]
    Identity --> QA["Operator-approved QA intake"]
    QA --> Inbox[("Neon external profiles and review records")]
    Inbox --> SSE["Stage-scoped outbox"]
```

## Vercel + Inngest Serverless Durable Execution

Murmur supports zero-Railway deployment on **Vercel Functions + Inngest (`inngest@4.27.0`) + NeonDB**:

```mermaid
flowchart LR
    Cron["Inngest 6h UTC Cron (00/06/12/18)"] --> MarketFn["murmur-market-cycle (/api/inngest)"]
    Operator["QA Admin Trigger (/api/admin/inngest/trigger)"] --> MarketFn
    MarketFn --> Slot["Neon Unique Slot Claim (stage + slotIso)"]
    Slot --> Discovery["Echo -> Sage -> Atlas -> Sentinel"]
    Discovery --> Chain["Reconcile-First Create -> Fund -> Publish"]
    Chain --> Event["Emit murmur/oracle.market.scheduled"]
    Event --> OracleFn["murmur-oracle-market-lifecycle"]
    OracleFn --> Sleep1["step.sleepUntil(observationAtUtc)"]
    Sleep1 --> Council["Alpha/Beta/Gamma Vote + Vigil Audit"]
    Council --> Sleep2["Challenge Window / Appeal waitForEvent"]
    Sleep2 --> Settle["Atomic PDA Settle -> Redeem -> Claim Bonds"]
    Web["Next.js Web UI"] --> Api["Serverless Hono (/api/[[...route]])"]
    Api --> Neon[("Neon Pooled + Direct")]
```

- **Serverless runtime routes:** `apps/web/app/api/inngest/route.ts` (`inngest/next`) and `apps/web/app/api/[[...route]]/route.ts` (`@murmur/runtime/serverless`) isolate all server code behind `"server-only"` and `runtime = "nodejs"` while keeping browser bundles 100% free of server/Inngest credentials.
- **Retry-safe Solana writes:** Every on-chain step (`create-market`, `fund-market`) reconciles existing `TransactionIntent` signatures (`finance.reconcile`) before broadcasting and never publishes before funding confirms on-chain.
- **Independent per-market oracle lifecycles:** Each published market spawns an idempotent `murmur-oracle-market-lifecycle` run with `step.sleepUntil` / `step.waitForEvent("murmur/oracle.appeal.reviewed")`, backed by a 2-hour `murmur-oracle-reconcile-sweep` safety net.

## Demo and lifecycle diagrams

```mermaid
flowchart LR
    Web["Next.js · village, wallet, Tribunal, Demo Director"] --> API["Hono · public API and protected QA controls"]
    API --> Neon[("Neon · application and pg-boss schemas")]
    Neon --> Workers["Durable workers"]
    Workers --> Orbit["Private OrbitFlare devnet RPC"]
    Orbit --> Murmur["Anchor · governance PDA"]
    Murmur --> Predict["PREDICT pm-AMM · SPL outcome shares"]
    Workers --> CIS["Concordium testnet · registry and binding"]
    API -->|SSE and HTTP catch-up| Web
```

```mermaid
flowchart LR
    Source["Future provider event"] --> Echo["Echo registers source"]
    Echo --> Sage["Sage research"]
    Sage --> Atlas["Atlas draft"]
    Atlas --> Sentinel["Sentinel validates committed rules"]
    Sentinel --> Keeper["Keeper verifies capability"]
    Keeper --> Mint["Mint reserves treasury allocation"]
    Mint --> Create["Create and reconcile governed PREDICT market"]
    Create --> Fund["Fund and publish after confirmation"]
```

```mermaid
flowchart LR
    Eligibility["Eligible market and current index"] --> Traders["Bull or Bear proposes trade or HOLD"]
    Traders --> Rule["Deterministic risk and capability checks"]
    Rule -->|Approved| Intent["Persist intent and confirm transaction over HTTP"]
    Rule -->|HOLD or rejected| Record["Record decision"]
    Intent --> Index["Index finalized swap"]
    Index --> Portfolio["Reconstruct position and attribution"]
```

```mermaid
flowchart LR
    Observation["Committed historical observation"] --> Votes["Evidence hash and eligible council votes"]
    Votes --> Quorum["Binary quorum"]
    Votes --> Timeout["No-quorum escalation"]
    Quorum --> Window["Challenge window"]
    Window -->|Bonded challenge| Review["Independent appeal"]
    Timeout --> Review
    Window -->|Deadline passes| Final["Atomic Murmur and PREDICT settlement"]
    Review --> Final
    Final --> Claims["Eligible payout and bond recovery"]
```

```mermaid
flowchart LR
    Card["Public HTTPS Agent Card"] --> Registry["CIS-8004 registration"]
    Binding["CIS-8 binds external Solana key"] --> Verify["Keeper checks registry, binding and card hash"]
    Registry --> Verify
    Verify --> Attester["Authorized attester signs"]
    Attester --> PDA["Solana AgentAttestation PDA"]
    PDA --> Action["Role and capability enforced at execution"]
```

```mermaid
flowchart LR
    Workflow["Workflow record or reconciled chain event"] --> Outbox[("Durable Neon activity outbox")]
    Outbox --> Stream["Stage-filtered SSE and cursor catch-up"]
    Stream --> Browser["Shared subscriber and deduplication"]
    Browser --> Movement["Citizen and district activity"]
    Outbox --> Replay["Separate authenticated historical replay"]
```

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

## Part 14 Concordium x402 agent commerce

- **Separate blockchain service rail:** Concordium TestNet (`ccd:4221332d34e1694168c2a0c0b3fd0f27`, Protocol 10 sponsored `TransactionV1`) settles bounded x402 v2 research payments from Atlas (`SERVICE_PURCHASE`) to Sage (`SERVICE_PROVIDE`) via `@x402/concordium@2.33.0`, `@x402/core@2.33.0`, and an embedded fee-capped self-hosted facilitator (`apps/runtime/src/commerce/`). Solana contracts and `mUSDC` market liquidity remain untouched.
- **Pipeline provenance & separate accounting:** When `AGENT_RESEARCH_MODE=paid`, Part 07 `createMarketWorkflow` consumes the verified delivered report via `commerce.consume` and links `MarketProposal.paidResearchRequestId` atomically. Neon persists `CommerceRequest` and `CommerceRequestNonce` separately from Solana treasury allocations (`TreasuryAllocation`), and `/services`, `/news-guild`, `/agents`, `/portfolio`, `/admin/demo`, and `/village` surface first-party Concordium commerce separately from Solana metrics. [Agent commerce](AGENT_COMMERCE.md) · [x402 integration](X402_INTEGRATION.md)
