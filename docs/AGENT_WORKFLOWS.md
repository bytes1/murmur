# Part 07 market workflow

Scheduled discovery and research run in the persistent runtime. Set `ENABLE_EVENT_DISCOVERY=true` and configure the selected AI provider to run the pipeline through approval. Keep `ENABLE_AUTONOMOUS_EXECUTION=false` until the centralized trust, oracle and release gates have passed. QA discovery can persist proposals. It cannot authorize a scheduled devnet write.

## Job and state ownership

| Job | Behavior |
|---|---|
| `murmur.echo.discover` | Echo runs on startup and on a UTC cron interval, five minutes by default. It verifies a recent reference and historical observation, stores the source event and wakes the pipeline. |
| `murmur.market.pipeline` | Sage produces typed research, Atlas selects a predefined question and proposes probabilities and liquidity, Sentinel commits the validated rules, Keeper checks eligibility, and Mint handles reservation, funding and publication. |
| `murmur.market.recover` | Every minute a worker wakes a bounded batch of due tasks. Recovery can inspect financial work already in flight when discovery is disabled. |

`AgentTask` records intent, stage, state, attempt count, next run time, Sage's versioned research, and proposal/market references. The source ID keys the workflow. Crypto event IDs identify the asset and UTC event window across provider fallback. Stage transitions compare the previous task state and write the activity record in the same transaction. The canonical market fingerprint and PREDICT seed guard against duplicate proposals and on-chain markets.

`DISCOVERED → RESEARCHING → RESEARCHED → PROPOSED → VALIDATING → APPROVED → AWAITING_AUTHORIZATION → BUDGET_RESERVED → CREATING → REGISTERED → FUNDING → FUNDED → PUBLISHED`. Policy failures can become `REJECTED`; missing authorization or credentials cause a retryable `BLOCKED` state. Transient non-financial errors use bounded retries. Possibly submitted transactions use `RECONCILIATION_REQUIRED`, with the original signature and allocation retained until reconciled. A timeout or blockhash expiry alone cannot authorize a replacement. The recovery worker checks recorded signatures and chain state before resuming.

## Evidence and rules

- Coinbase Exchange serves BTC-USD, ETH-USD and SOL-USD five-minute candles. The observation is the close value of the candle whose UTC open equals the committed observation timestamp minus five minutes. A closed-bar safety delay excludes unfinished data.
- Pyth Hermes requires a bearer API key. The runtime verifies configured feed IDs, freshness, price confidence and the preceding publish time before accepting the first update at or after the committed UTC time. Discovery can fall back to Coinbase before the rules are committed.
- Optional weather uses a forecast from Open-Meteo for discovery and independently checks the NOAA/NWS KJFK ASOS reports. Settlement uses the admissible station report under the committed window. Preserve source evidence before provider retention expires.
- Canonical rule JSON commits provider, market category, source identifier, UTC selection semantics, permitted observation delay, exact decimal threshold and unit, comparison operator, trading and observation deadlines, unknown-data policy, and quorum, vote windows and bond. The core canonical JSON serializer and SHA-256 helper produce the hash registered with the market. Exact decimal comparisons preserve equality across differing decimal scales. Missing or inadmissible evidence returns `UNKNOWN`.
- The AI SDK's `generateText` and `Output.object` pass the model a normalized event rather than raw provider documents. Strict Zod schemas limit the response, which contains no signing actions, endpoint overrides or tools. Atlas selects from deterministic question variants. Unsupported requested mechanisms require an explicit AMM fallback before Sentinel can accept them.

## Devnet execution and publication

Keeper reads confirmed program-owned attestations and matches them to verified agent records. Atlas needs CREATE, Mint needs FUND, and the fixed oracle council needs VOTE. Capability checks use the existing centralized stage policy, boot verification, release gates and server-side switch. A production source for the final release attestations and oracle readiness is deferred to Parts 08–11.

Mint checks the devnet SOL and official mUSDC balances, derives rent and fee budgets for each leg, and serializes daily caps through a transaction-scoped PostgreSQL advisory lock. Independent reservations track creation SOL, funding SOL and mUSDC. A failed submitted transaction can still charge a fee, so its full SOL reservation counts against the daily cap and the workflow stops. A session advisory lock on the Neon direct connection serializes signing. Creation and governance registration use the frozen Part 04 PDA authority. An idempotent funding leg verifies the expected pool, Mint LP position and exact amount before publication.

Market publication stores the funded state, opening snapshot and `market.funded_published` activity together. It requires the confirmed funding intent, consumed liquidity allocation and verified chain accounts. Stage-scoped `/api/markets`, `/api/markets/:id` and `/api/stream` feed the existing category hubs. The detail payload includes the committed rules, source provider and initial prices. Activity rows have `workflowId`, `sourceEventId`, status, proposal ID and sanitized reason code where applicable. Chain-confirmed creation and publication activities also carry transaction references. Raw model output and provider bodies stay server-side.

## Working commands

- `pnpm exec tsx scripts/verify-part07.ts` checks actual providers, optionally the configured AI service, and the Neon schema. It is read-only.
- `pnpm exec tsx scripts/verify-part07-neon.ts --queue` exercises the workflow against Neon with a rollback-scoped model fixture and an isolated, disposable pg-boss queue. Use a development Neon branch.
- `pnpm exec tsx scripts/verify-part04-devnet.ts` checks devnet programs, protocol config and the required wallet balances without submitting a transaction.
- In Windows CMD use `set NODE_USE_SYSTEM_CA=1&&` before a command if the local TLS trust proxy requires the Windows certificate store.

## Part 09 trading and indexing

`murmur.trade.bull` and `murmur.trade.bear` evaluate independently. `murmur.trade.execute` advances a named decision. `murmur.trade.recover` reconciles signed work and expires stale unsigned work. The index sweep and market workers handle finalized chain receipts separately from trade execution. Keep the runtime execution switch disabled until the documented release gates are met. See [trading and QA policy](TRADING_AGENTS.md) and [indexer persistence and read APIs](INDEXER.md).
## Part 10 contract handoff

Use the committed rules and `/api/markets/<id>/oracle` for authoritative deadlines, council, votes, challenge and settlement. Review the typed builders, fixed payout destinations and original-signature reconciliation in the [oracle contract runbook](ORACLE_CONTRACT.md).

## Part 11 autonomous oracle, challenge, settlement & redemption runtime

- **Durable queues (`MURMUR_QUEUES`):** `murmur.oracle.discover`, `murmur.oracle.vote`, `murmur.oracle.audit`, `murmur.oracle.timeout`, `murmur.oracle.settle`, and `murmur.oracle.redeem`, scheduled with deadline-aware `startAfter` timestamps around `observationAt`, `initialVoteDeadline`, `challengeDeadline`, and `appealDeadline`.
- **Independent council execution:** `oracle-alpha`, `oracle-beta`, and `oracle-gamma` run under independent advisory locks (`9011`), independent `AgentTask` state machines (`oracle:vote:{marketId}:{oracleWallet}`), independent historical observations, and domain-separated canonical `Evidence` documents (`murmur.oracle-evidence.v1`) persisted and hash-verified before signing. Keeper enforces Concordium CIS-8004/CIS-8 and active Solana `VOTE` attestations before every signature.
- **Vigil & Settlement Keeper:** Vigil (`vigil`, non-signing) audits proposals, evidence hashes, deadlines, and upstream settlement agreement without spending funds. The Settlement Keeper reconciles confirmed chain state, executes permissionless `escalate_expired` on due appeal/no-quorum timeouts, executes permissionless atomic PDA `finalize_resolution` into PREDICT, halts immediately on `SETTLEMENT_MISMATCH`, and triggers fixed-destination `claim_challenge_bond` recovery.
- **Agent winning redemption:** Bull and Bear automatically scan verified settled markets and submit idempotent `buildPredictClaimWinningsInstructions` recovery (`agent:redeem:{agentId}:{marketId}`), preserved separately from speculative trading limits.
- See [oracle runtime runbook](ORACLE_RUNTIME.md) and [release readiness](RELEASE_READINESS.md).
## Part 12 observation

Use `/api/activity` for persisted workflow phases, `/api/events` for replay and `/api/research/reports` for stage-scoped source and published market context. User interfaces treat prepared actions as workflow activity and verified receipts as confirmed activity. [Live village](LIVE_VILLAGE.md)

## Part 14 paid research workflow (`AGENT_RESEARCH_MODE=paid`)

- **Durable queues (`MURMUR_QUEUES`):** `murmur.commerce.payment` executes durable x402 payment, verification, settlement, reconciliation, and delivery transitions (`REQUESTED -> PREPARING -> PAYMENT_REQUIRED -> BUDGET_RESERVED -> PAYMENT_SIGNED -> PAYMENT_VERIFYING -> SETTLEMENT_PENDING -> PAYMENT_FINALIZED -> SERVICE_DELIVERED -> SERVICE_CONSUMED`); `murmur.commerce.recover` sweeps pending, stalled, `RECONCILIATION_REQUIRED`, and `PAID_AWAITING_DELIVERY` requests every minute and cleans expired `CommerceRequestNonce` rows.
- **Part 07 integration:** When `AGENT_RESEARCH_MODE=paid`, `createMarketWorkflow`'s `RESEARCHING` step delegates to `commerce.consume(sourceEventId)` (blocking with `PAID_RESEARCH_AWAITING_DELIVERY` instead of silently falling back to free research), validates report hash & freshness (`<= 30m`), stores `MarketProposal.paidResearchRequestId`, atomically marks `CommerceRequest` `SERVICE_CONSUMED`, and emits `commerce.report_consumed`. Default mode remains `AGENT_RESEARCH_MODE=internal` with `ENABLE_AGENT_SERVICE_PAYMENTS=false`. [Agent commerce](AGENT_COMMERCE.md)
