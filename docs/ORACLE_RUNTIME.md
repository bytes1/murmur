# Murmur Autonomous Oracle Runtime (Part 11)

This runbook documents the durable autonomous oracle council, historical evidence pipeline, deterministic adjudication, Vigil auditing, bonded challenge handling, independent appeal review, timeout/no-quorum escalation, atomic PDA settlement, bond recovery, and winning redemption workflows implemented in Part 11.

## 1. Architecture & Council Roles

Murmur's autonomous resolution pipeline runs independently inside `@murmur/runtime` (`apps/runtime/src/oracle/`) backed by NeonDB (`public` schema for Prisma, isolated `pgboss` schema for `pg-boss`) and private OrbitFlare Solana Devnet RPC:

- **Oracle Alpha (`oracle-alpha`, HD index `4`, `VOTE = 1 << 3`):** Primary deterministic evaluator. Independently fetches the committed historical observation, verifies the canonical rules hash against on-chain `MarketRecord`, evaluates the exact fixed-point rule, persists and re-hashes `OracleEvidenceDocumentV1`, verifies Concordium + Solana `VOTE` attestation via Keeper, and submits `submit_oracle_vote`.
- **Oracle Beta (`oracle-beta`, HD index `5`, `VOTE = 1 << 3`):** Independent verification agent. Independently fetches and validates the committed historical observation, optionally checks a supplementary crypto provider (`fetchSupplementaryCryptoReference`) strictly for anomaly detection (flagging divergence > 200 bps in `supplementaryCheck`), and never silently replaces the committed provider.
- **Oracle Gamma (`oracle-gamma`, HD index `6`, `VOTE = 1 << 3`):** Integrity and uncertainty evaluator. Independently fetches and validates the committed historical observation, applies stricter uncertainty/borderline-confidence screening (`GAMMA_BORDERLINE_CONFIDENCE_ABSTAIN`, `GAMMA_DELAYED_BORDERLINE_ABSTAIN`), and is always permitted to abstain (`UNKNOWN`). Gamma is never forced to agree with Alpha or Beta.
- **Vigil (`vigil`, supporting service, zero signing keys):** Resolution auditor (`apps/runtime/src/oracle/vigil.ts`). Inspects active proposals, disputes, escalations, and settlements; verifies committed rules hashes and persisted evidence hashes; recalculates committed outcomes deterministically; detects inconsistent votes, stalled deadlines, and `SETTLEMENT_MISMATCH` incidents; and publishes `vigil.*` audit events and challenge recommendations without ever spending treasury funds or fabricating disputes.

Each oracle council agent executes under its own PostgreSQL advisory lock (`pg_try_advisory_lock(9011, index)`), its own `AgentTask` (`idempotencyKey = oracle:vote:{marketId}:{oracleWallet}`), its own `AgentDecision` / `AgentMemory`, and its own persisted `Evidence` document.

## 2. Historical Evidence Providers & Deterministic Evaluation

- **Shared evaluator library (`@murmur/oracle`):**
  - `packages/oracle/src/evaluators/{price-threshold,candle-close,weather-threshold,price-direction}.ts`, `evaluation.ts`, `canonical-hash.ts`, `types.ts`.
  - Uses exact scaled `BigInt` decimal arithmetic (`compareFixedPointDecimals`, `scaleFixedPointDecimal`, `isDecimalRatioWithinBps`, `computeDecimalDivergenceBps`) with zero JavaScript floating-point comparisons.
  - Supports `GT`, `GTE`, `LT`, `LTE`, `EQ`, negative exponents, decimal normalization (`100.00 === 100`), rule version enforcement (`version === 1`), exact rules-hash matching, confidence bps bounds, and strict `UNKNOWN` handling on missing/stale/mismatched observations.
- **Historical provider clients (`packages/data-providers/src/historical.ts`):**
  - `coinbase-exchange`: `EXACT_CANDLE_CLOSE` on 300s UTC intervals; rejects incomplete candles until `closedAt + 15s`; parses raw JSON decimals via reviver without float rounding.
  - `pyth-hermes`: `FIRST_UPDATE_AT_OR_AFTER` with Bearer `PYTH_API_KEY`, exact feed ID, `prev_publish_time < target`, negative exponent preservation, and integer confidence bps validation.
  - `nws-station`: `LATEST_STATION_REPORT_AT_OR_BEFORE` actual `KJFK` station reports (`wmoUnit:degC`); rejects forecasts/reanalysis as observed outcomes and rejects contradictory duplicate timestamps.
  - Bounded exponential backoff retry (`fetchHistoricalObservationWithRetry`) applies only to transient `RATE_LIMIT` / `UNAVAILABLE` errors; never silently swaps committed providers.
- **AI integration (Section 16):** Optional Vercel AI SDK (`generateText` + `Output.object` + Zod, `ENABLE_ORACLE_AI_SUMMARIES=true`) may only summarize public evidence or anomaly notes with prompt-injection framing. Deterministic resolution remains 100% functional without any LLM provider; AI can never override deterministic outcomes or construct instructions.

## 3. Immutable Evidence Documents & Public Verification

- Domain-separated canonical schemas (`packages/oracle/src/canonical-hash.ts`):
  - `murmur.oracle-evidence.v1` (`OracleEvidenceDocumentV1`)
  - `murmur.challenge-evidence.v1` (`ChallengeEvidenceDocumentV1`)
  - `murmur.review-evidence.v1` (`ReviewEvidenceDocumentV1`)
- Consensus-critical fields are canonicalized and hashed separately from mutable presentation text; forbidden credential patterns (`Authorization:`, `Bearer`, `api_key=`, `private_key`) are rejected before persistence.
- `apps/runtime/src/oracle/evidence-store.ts` persists append-only rows in NeonDB `Evidence` and verifies round-trip SHA-256 equality before any vote, challenge, or review transaction is constructed.
- Public verification endpoint `GET /api/evidence/:hash` returns exact canonical bytes, parsed document, and live SHA-256 verification status so external users can compare against on-chain `OracleVote` and `ChallengeRecord` commitments.
- **Disclosure:** NeonDB is application storage, not decentralized immutable storage; tamper-evidence comes from comparing recomputed SHA-256 bytes against the on-chain Solana hash commitment.

## 4. Durable State Machine, Quorum & Authorization

- **Workflow states (`AgentTask`):**
  `DISCOVERED -> WAITING_FOR_OBSERVATION -> RETRIEVING_EVIDENCE -> EVIDENCE_VALIDATED -> EVALUATED -> AUTHORIZATION_CHECK -> VOTE_READY -> VOTE_SUBMITTED -> VOTE_CONFIRMED -> RECONCILED -> COMPLETED`, plus `RETRY_PENDING`, `ABSTAINED`, `BLOCKED`, `EXPIRED`, `SUPERSEDED`, `RECONCILIATION_REQUIRED`, and `FAILED`.
- Temporary provider unavailability while time remains schedules `RETRY_PENDING` rather than immediately casting an irreversible `UNKNOWN` vote.
- Before signing any vote, Keeper verifies Concordium CIS-8004 registration, owner commitment, deployed HTTPS card SHA-256, CIS-8 Solana key binding, active `VOTE` capability, and live on-chain `AgentAttestation` PDA against `SysvarC1ock`.
- On retries or runtime restarts, `council-workflows.ts` reconciles existing `OracleVote` PDAs and prior `TransactionIntent` signatures before building any new transaction; if on-chain quorum already transitioned `OPEN -> PROPOSED`, remaining voters cleanly enter `SUPERSEDED`.

## 5. Challenges, Independent Review, Timeouts & Settlement Keeper

- **Human challenge submission (`POST /api/oracle/actions/{challenge,prepare,submit}`):** External Solana Wallet Standard wallets sign an explicit authorization message (with forfeiture disclosure) and sign `challenge_resolution` directly. Ordinary human challengers never require Concordium registration. Challenge reference URLs pass strict SSRF validation (`validatePublicEvidenceUrl`).
- **Independent appeal review (`apps/runtime/src/oracle/appeal-review.ts` & `scripts/oracle-review.ts`):** Builds `AppealReviewPackage` (committed rules, verified votes, challenge evidence, deterministic re-evaluation, Vigil audit, bond policy). Enforces snapshotted `MarketRecord.appeal_authority` (never a council voter), rejects `UNKNOWN`, persists `ReviewEvidenceDocumentV1`, and prepares unsigned `resolve_challenge` for reviewer wallet approval.
- **Timeout & no-quorum escalation (`apps/runtime/src/oracle/settlement-keeper.ts`):** Permissionless `escalate_expired` transitions `DISPUTED -> ESCALATED` (`TimedOut`) at `now >= appealDeadline` (preserving challenger principal refund even after late review/settlement) and `OPEN -> ESCALATED` at `now >= initialVoteDeadline` without quorum.
- **Atomic PDA Settlement (`settlement-keeper.ts`):** Re-reads confirmed chain state immediately before signing `finalize_resolution` (`idempotencyKey = market:finalize:{marketId}`), invokes PREDICT `resolve_market` atomically via `[b"market_authority", market_seed]`, verifies upstream `resolved === true && winningSide === expected`, and halts automated execution with a `SETTLEMENT_MISMATCH` critical incident if Murmur and PREDICT ever disagree.
- **Bond recovery & winning redemption:**
  - `claim_challenge_bond` executes against the fixed contract beneficiary (`REFUND_CHALLENGER` or `FORFEIT_TREASURY`) after `REVIEWED`, `FINALIZED`, `SETTLED`, or `DISPUTED` timeout — never blocked by settlement or QA rollback.
  - Human redemption (`POST /api/trading/*` `kind: "claim"` & `GET /api/markets/:id/redemption?wallet=...`) requires verified upstream PREDICT settlement (`settlement === "VERIFIED"`).
  - Bull & Bear autonomous recovery (`apps/runtime/src/oracle/redemption.ts`, `idempotencyKey = agent:redeem:{agentId}:{marketId}`) redeems winning shares with each trader's dedicated HD wallet and reconciles collateral balance as legitimate asset recovery separate from speculative trading.

## 6. Durable Scheduling, Recovery & APIs

- **pg-boss queues (`MURMUR_QUEUES`):** `murmur.oracle.discover`, `murmur.oracle.vote`, `murmur.oracle.audit`, `murmur.oracle.timeout`, `murmur.oracle.settle`, and `murmur.oracle.redeem`, scheduled with deadline-aware `startAfter` timestamps around `observationAt`, `initialVoteDeadline`, `challengeDeadline`, and `appealDeadline` so future triggers survive Railway restarts.
- **Public read endpoints:** `/api/markets/:id/resolution`, `/api/markets/:id/oracle-votes`, `/api/markets/:id/evidence`, `/api/evidence/:hash`, `/api/markets/:id/challenge`, `/api/markets/:id/settlement`, `/api/markets/:id/redemption`, `/api/oracles/:id/activity`, `/api/oracle/health`.
- **Protected operator endpoints (`ADMIN_API_SECRET`):** `/api/admin/oracle/reviews`, `/api/admin/oracle/reviews/:marketId`, `/api/admin/oracle/audit/:marketId`, `/api/admin/oracle/reconcile/:marketId`, `/api/admin/release-readiness`.
- **Indexer & portfolio separation:** Finalized `REDEMPTION` (`payoutMicro`, `winningSide`, `sharesBurnedMicro`) and `CHALLENGE_BOND_DEPOSITED` / `REFUNDED` / `FORFEITED` events are tracked in `IndexedMarketEvent` and reported in `settlementAccounting` separately from trading `realizedMicro` / `unrealizedMicro` so returned bond principal is never counted as trading profit.

## 7. Trust Assumptions & Limitations

1. **Shared operator custody:** All 7 execution agent wallets (including Oracle Alpha, Beta, and Gamma) derive from one operator-controlled SLIP-0010 seed. Three oracle wallets represent independent execution/context workflows, not three independent custodial owners.
2. **Correlated evidence providers:** All three oracles evaluate the same committed provider (`coinbase-exchange`, `pyth-hermes`, or `nws-station`); provider outages or upstream data errors affect all three simultaneously. Evidence hashes prove integrity of committed bytes, not cryptographic on-chain price attestation.
3. **Trusted cross-chain attester & single appeal authority:** Solana relies on `ProtocolConfig.attester` to attest Concordium state and on a single snapshotted `appeal_authority` per market. Program upgrade authority remains active on `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R`.
4. **Devnet & QA only:** Maintain `NEXT_PUBLIC_APP_STAGE=qa` and `ENABLE_AUTONOMOUS_EXECUTION=false` until every gate in [RELEASE_READINESS.md](RELEASE_READINESS.md) is verified and explicitly approved by the operator.
## Part 12 public case interface

The Tribunal reads published, stage-matched cases from `/api/tribunal/cases` and uses the existing resolution, votes, evidence, challenge and redemption routes for details. The browser can verify the exact canonical evidence bytes. Challenge and appeal countdowns use a recent Solana Clock sample, with contract and runtime checks still deciding eligibility. [Live village and Tribunal](LIVE_VILLAGE.md)
