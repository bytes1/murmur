# Part 13 audit and proof pack

## Implementation audit for Parts 01–12

`VERIFIED` denotes the scope in the evidence column. A live write gate may remain blocked even when the same workflow runs on an isolated validator. Local validator signatures and fixtures belong to local test evidence.

| Part | Capability | Status | Source and evidence |
|---|---|---|---|
| 01 | Monorepo, Next.js frontend and stage policy | VERIFIED | [Workspace](../pnpm-workspace.yaml), [stage policy](../packages/core/src/policy/stage.ts), [stage tests](../tests/stage-policy.test.ts) |
| 02, 04 | Official PREDICT create, fund and trade integration | VERIFIED | Cloned official PREDICT and Metaplex binaries. [PDA spike](../tests/part02-integration.test.ts), [runtime adapter tests](../tests/part04-governance-adapter-gateway.test.ts), [local acceptance](../scripts/verify-part11-localnet.ts) |
| 02 | OrbitFlare RPC and archival history | PARTIALLY_IMPLEMENTED | Read-only probe confirmed devnet genesis and both executables. Archival lookups returned `-32011`. [Integration notes](INTEGRATION.md) |
| 03 | Neon persistence and pg-boss workflow recovery | VERIFIED | Pooled and direct QA read probes, isolated schemas, durable task and outbox reads. [Bootstrap tests](../tests/part03-runtime-and-bootstrap.test.ts) |
| 03 | Railway runtime deployment | BLOCKED | [Railway config](../railway.json) and [runtime image](../Dockerfile.runtime) exist. No deployed service URL or cloud worker/health proof. |
| 05 | 3D village, hubs and mobile fallback | VERIFIED | [Village tests](../tests/part05-village-world.test.ts), 3D and 2D routes. Mobile validation uses the actual fallback route. |
| 06 | Human external-wallet trading | BLOCKED | [External-wallet tests](../tests/part06-human-trading.test.ts) verify unchanged messages and real signer requirements. Live prepared QA market and approved wallet flow await prerequisites. |
| 07 | Discovery and research | VERIFIED | Coinbase and weather provider reads, Sage and Atlas baseline in Part 07, [workflow tests](../tests/part07-workflows.test.ts). Pyth authenticated history requires its key. Sports are a browsable category with no approved sports discovery or settlement provider. |
| 07 | Proposal creation and deterministic market validation | VERIFIED | [Proposal policy](../apps/runtime/src/workflows/proposals.ts), [pipeline tests](../tests/part07-workflows.test.ts) cover canonical rules and rejected proposals. |
| 07 | Treasury allocation, market creation and liquidity on devnet | BLOCKED | The workflow and accounting exist. Isolated on-chain creation and funding succeeded. Live requires protocol configuration, verified capabilities and devnet balances. [Finance workflow](../apps/runtime/src/workflows/finance.ts) |
| 08 | Concordium identities, Solana capability attestations and cross-chain authorization | BLOCKED | Registry reads and enforcement tests pass. Live QA has zero verified agents and requires public HTTPS cards, Concordium owner approvals, and the attester. [Trust tests](../tests/part08-concordium-trust.test.ts), [registration runbook](AGENT_REGISTRATION.md) |
| 09 | Autonomous trading and budget policy | BLOCKED | Workflow review and policy fixtures exercise HOLD, limits, and related recovery. Live needs market, TRADE rights, current index and agent SOL. [Trading tests](../tests/part09-trading-indexer.test.ts) |
| 09 | Indexing and portfolio analytics | PARTIALLY_IMPLEMENTED | Decoder, deduplication, observed-only analytics and checkpoints covered. Live historical indexing depends on archival RPC and the pending trade-index migration check. [Indexer notes](INDEXER.md) |
| 10 | Anchor oracle governance | VERIFIED | Preserved devnet program is executable and ProgramData was verified. Seven current Rust unit tests passed. The deployed instance still needs its immutable protocol configuration. [Contract layouts and trust](ORACLE_CONTRACT.md) |
| 11 | Historical evidence retrieval and evaluator | VERIFIED | Coinbase BTC/USD and NWS observations returned real values. Current probe recomputed the canonical Coinbase evidence hash. [Oracle tests](../tests/part11-oracle-runtime.test.ts) |
| 11 | Oracle votes, no-quorum timeout and settlement | BLOCKED | The current cloned-validator run confirmed these paths. Live requires eligible markets, funded council, and recognized attestations. [Release gates](RELEASE_READINESS.md) |
| 11 | Challenge escrow, independent appeal and bond recovery | BLOCKED | The current isolated run confirmed the challenge, appeal outcome, settlement and refund. Live independent reviewer and governed market are pending. [Challenge contract](ORACLE_CONTRACT.md) |
| 11 | Winning token redemption | BLOCKED | The current real local PREDICT payout matched indexer accounting. Devnet currently has no governed settled market or indexed qualifying redemption. [Redemption service](../apps/runtime/src/oracle/redemption.ts) |
| 12 | Live SSE, reconnect, deduplication and replay | VERIFIED | One real persisted QA event replayed from a lower cursor and was omitted at the watermark. [Outbox and activity tests](../tests/part12-live-activity.test.ts), [QA probe](../scripts/verify-part12-live.ts) |
| 12 | Embassy, Tribunal, News Guild and Treasury presentation | VERIFIED | [Embassy](AGENT_EMBASSY.md), [Tribunal](TRIBUNAL_UI.md), [runtime public routes](../apps/runtime/src/api/app.ts). Empty and unverified states were available without a wallet. Live treasury remains uninitialized. |
| 05–13 | Mobile and accessibility | PARTIALLY_IMPLEMENTED | Responsive paths and keyboard-operable tour controls. Full screen reader coverage and deployed-device profiling remain unverified. |
| 01–13 | Cloud deployment, live E2E, public activation | BLOCKED | See the deployment table and [release readiness](RELEASE_READINESS.md). |

## Deployment and public chain references

| Component | Deployment location | Actual URL or public identifier | Verification | Outstanding |
|---|---|---|---|---|
| Frontend | Vercel, `apps/web` | Pending | Local build and route checks | `vercel whoami` returned no credentials. Link the project, configure the QA origin, and verify deployed routes and cards. |
| Runtime | Railway, repository root | Pending | Dockerfile reviewed and Node bundle built | Link service, run predeploy against verified Neon branch, probe HTTPS health and unbuffered SSE |
| Neon | Current QA connection | Private | Live read-only isolation, QA state and persisted outbox. Prisma found three migration files. | `20261207000000_trade_index` is pending. Confirm the authorized branch before applying it. |
| OrbitFlare | Solana devnet | Private | Devnet genesis and executable reads passed | Archival history access and published-market index |
| Murmur | Solana devnet | [A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f](https://explorer.solana.com/address/A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f?cluster=devnet) | Executable, [ProgramData](https://explorer.solana.com/address/6wqQwG4c6HmtedeLgZDFyMWMpyAS1VpPYpy8z8XZL87S?cluster=devnet), slot 530180016 | Protocol config and live governed market. Deploy signature was unavailable on the current history endpoint. |
| PREDICT | Solana devnet | [GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y](https://explorer.solana.com/address/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet) | Official executable | Proof of a governed Murmur market on devnet |
| mUSDC | Solana devnet | [3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ](https://explorer.solana.com/address/3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ?cluster=devnet) | Official six-decimal collateral mint | QA funding |
| Concordium CIS-8004 and CIS-8 | Concordium testnet | [Registry 12802,0](https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=12802&dcontractAddressSubIndex=0), [key binding 12801,0](https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=12801&dcontractAddressSubIndex=0) | Registry coordinates recorded. Zero verified agents in the QA probe. | Seven owner-authorized registrations, bindings and Solana attestations |

### Historical evidence control

The Part 13 read-only probe obtained Coinbase BTC/USD close `46152.03` at `2026-12-06T19:05:00.000Z`. It verified evidence SHA-256 `2654e93a9780f6e4013d0b80e0579bbccff86b3eb4ffac43545702d3e3eb0d1b`. NWS KJFK returned `9.4 °C` for `2026-12-06T18:33:00.000Z`. These provider checks have no associated governed-market vote or settlement.

### Cloned PREDICT validator receipts

`pnpm exec tsx scripts/verify-part11-localnet.ts` exited 0 on a fresh WSL validator with the real PREDICT and Metaplex programs cloned from devnet. The script used local mUSDC, isolated wallets, known observation fixtures, and the validator's real clock. The chain results cover PREDICT creation, SPL liquidity funding and buy, council quorum, a bonded challenge, independent appeal with refund, no-quorum escalation, upstream settlement and a winning redemption of **9,651,534 micro-mUSDC** reconciled against the index. The ledger and these signatures are local.

| Operation | Local transaction signature |
|---|---|
| Create funded-market candidate | `5Jv4yKdnQWFj9kgXQ46RyGvxJxb9jf1BDg1qBPUFiJUctDzMQsea3zDfQAZDSHNpiRWy9ceBMffcL5ZzMDA26Y1v` |
| Fund PREDICT liquidity | `4Uz1YC6eozcf5hbAzqchEeH4QyEarYkPhQ8wUTVY82NoVjBJZgkdW6Lh2EC3mszBY9tswGGmxMni3rQbohvRmqX2` |
| Buy YES | `3wKSagEceXvR4uSnGiksbFyrHEqAGyqsmAfp4VJ6d7cffFBvkLiB2hzZzbzb2CAAGVB9vMSKM791RyosUYTP2Nqq` |
| Quorum vote | `3hQoyBhju74DKxL2qVJps69rfZpUsKUE3pnYErTLG7Y4PjRWWEb5mHtyQE3u2CQdt41oQM9mcDJMxN19CSQ6r1gX` |
| Challenge bond | `5EvGPosysjYmNdA8c7tQHqKQ8BPvoLW99tFFo6hj7SkW2qDcpSiBTuPhyi1vEchjkkcUzDAaLqgwCn2sfmrVVZu7` |
| Independent review | `4A8pFi6EZEFSaGxPnXqY2WNEmZGoYNWVrFTvSjgsbZu3NaH2X3g25Drw31u9cWRKJm7X479BaXwbTtXYeYbfqvdF` |
| Bond refund | `2DBkt7KyU6mbWfc8EtaEraP3NrbSr26WTo3g69qwrLCag1AnFUkZRjVZELkr3YRcWGwNYwFs2fDbVuuzuGvaxk2z` |
| No-quorum escalation | `2fVkwEboEFzgKBHUfrZGNXFGCEfTVdHzFXfrmqJkJWnahNEiW1WDRTau9iRHkuSfN3dLKMipempMPGsvSyn2vjPm` |
| Settle unchallenged market | `5hSwJ6BJvARJtaFmEdYGLZmMG6vZ9PpBRet41LjjK4TmNKKExYAuwHinwZth7NNkreTByEhxvPxiRZL7JKYeVSim` |
| Redeem winning shares | `3upg4JTwdKBiMGv1pKo1T3EHYd66EvcTTdm5wW2ZPi9rpr8sdHcMCUuPW7RLPgP1ukxtVRzkr8EPBtDH9xwQCMRT` |

### Financial and trust checks

- Review the conserved escrow principal, CPI constraints, authority and mint checks, one-vote-per-member rule, quorum, exact deadlines, no-quorum escalation and post-settlement bond recovery in [Oracle contract](ORACLE_CONTRACT.md). The Rust unit tests include frozen account sizes, role/capability revocation and exact deadline boundaries.
- The local application suite exercises treasury allocation and race handling, unsigned-message tampering, bounded trading and portfolio classification, canonical evidence integrity, provider URL restrictions, replay protection and settlement mismatch halting. [Tests](../tests)
- AI output is constrained by strict proposal and recommendation schemas. Deterministic validators choose eligible evidence, source and execution authority. The runtime treats HOLD and a rejected proposal or trade as valid results of analysis. [Market workflow](../apps/runtime/src/workflows/index.ts), [Trading workflow](../apps/runtime/src/trading/workflow.ts), [Council](../apps/runtime/src/oracle/council-workflows.ts)

## Security findings

| Issue | Severity | Affected component | Resolution | Verification | Release impact |
|---|---|---|---|---|---|
| Container omitted boot-time public manifest and Agent Cards | High | Railway boot integrity | Copy the public agent assets and exclude local env, keys and build outputs from Docker context | Config and local bundle reviewed. Docker daemon and cloud build unverified. | Requires deployed boot check |
| API health returned dependency errors and integrity mismatch detail | Medium | Runtime | Expose health booleans and counts. Log fixed connection and queue failure reasons. | Local health regressions | Review cloud logs after deployment |
| Privileged trigger request and recovery boundary | High | Demo Director | QA-only typed controls, 15-minute token, origin check, size/rate limits, durable intent dispatch and failure states | Local auth tests and existing workflow tests | Requires real QA launch |
| Unbounded RPC request and stream resources | Medium | Runtime | Bound RPC bodies, cache entries and request buckets. Cap simultaneous SSE connections and release a slot when a stream closes. | Runtime tests | Measure capacity on deployed runtime |
| Current production dependency advisories | High | Node dependency graph | Registry audit reported 9 high, 4 moderate, 1 low and zero critical initially. `bigint-buffer` has no upstream patch and native build is disabled. Remaining advisories were recorded for `toml`, `effect`, `zod`, `stream-json`, `uuid` and `@ai-sdk/provider-utils`. | Audit is unsuppressed. Cargo audit command unavailable on the WSL host. | Open pending dependency compatibility and reachability review |
| Third-party attester and independent review | High trust dependency | Protocol | Existing role separation and PDA checks. Runtime obtains Concordium evidence before issuing Solana attestations. | Contract and integration tests. Pending live records. | All public approvals remain gated |

The release scanner checks reachable Git history and compares current secret values in memory against text bundles and QA logs. Inspect screenshots visually before publication. See [trust model](TRUST_MODEL.md) and [security notes](SECURITY.md).

## Part 13 acceptance and evidence

| Check | Status | Evidence |
|---|---|---|
| Protected credentials, origin, expiry, logout, size and rate bounds | PASS | Demo route tests |
| Idempotent durable action dispatch | PASS | Concurrent dispatcher test with a local test store and worker. The underlying financial lifecycle was verified on the validator. |
| Public tour, visible QA status, district camera link, mobile fallback and operator shell | PASS | Local production build in Chrome, captured without mock browser responses |
| Historical replay and saved scenarios against a populated QA market | BLOCKED | Current QA has no governed markets for a complete live demonstration |
| Legal deadlines, escrow, appeal, settlement and winning redemption | PASS | Isolated cloned PREDICT lifecycle above |
| Deployment, live wallet trading and live executed scenarios | BLOCKED | Missing cloud access, approved migration, live trust/configuration and funded governed QA market |
| High-severity dependency remediation and Rust advisory audit | BLOCKED | Node advisory report remains open. WSL has no Cargo Audit executable. |
| Concordium x402 and complete external agent onboarding | DEFERRED | Parts 14 and 15 |

Browser timings are one local headless Chrome run using the production build. The desktop tour (1350 × 920) recorded 42 ms TTFB, 262 ms DOMContentLoaded and 720 ms first contentful paint. The 3D district entry recorded 60 ms, 152 ms and 304 ms. The warm mobile tour (390 × 844) recorded 11 ms, 267 ms and 196 ms, and the mobile 2D map recorded 23 ms, 178 ms and 164 ms. The existing village fixture harness measured a 16.7 ms median across ten software-rendered frame intervals. Hosted and low-power hardware benchmarks remain pending.

Evidence files are in ignored `test-results/part13/`. The judge tour, desktop 3D village, mobile 2D map and operator login screenshots show the actual local QA interface. The browser timing log, cloned validator log and live read-only probe are stored in the same directory. The separately labeled `regression/` captures are local UI fixtures for wallet selection, theme, order entry, portfolio, Oracle Tribunal, evidence verification and SSE-driven citizen follow. They are browser regression test evidence.
