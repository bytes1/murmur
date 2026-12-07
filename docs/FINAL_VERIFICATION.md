# Murmur final verification

**Release state** Restricted QA. The user’s Part 13 Solana snapshot is `b13aad5` and the Part 14 baseline is `92cd2c4`. The preserved Murmur program and official PREDICT executable were read from Solana devnet. Part 15 uses separate Prisma tables and leaves program layouts and transaction signing boundaries in place.

## Implementation matrix

| Part | Status | Verification scope |
|---|---|---|
| 01 Workspace and release policy | PASS | Shared stage policy, lint, build and runtime checks |
| 02 Authority and upstream integrations | PASS | Frozen PDA, official PREDICT deployment and cloned-program lifecycle |
| 03 Neon and durable runtime | PARTIAL | Pooled and direct live reads. Hosted Railway readiness pending. |
| 04 Governance and PREDICT adapter | PARTIAL | Executable confirmed on devnet. Immutable runtime configuration pending. |
| 05 3D village | PASS | Local desktop district navigation and mobile 2D fallback |
| 06 Human wallet trading | PARTIAL | Wallet signing, quote and browser fixtures. Funded live QA trade pending. |
| 07 Discovery and market pipeline | PARTIAL | Real data read, typed research and proposal validation. Live governed creation pending. |
| 08 Concordium trust | PARTIAL | Registry, gRPC and local card integrity. Live registrations and bindings pending. |
| 09 Agent trading and indexer | PARTIAL | Trading policy and index regressions. Archival RPC and index migration pending. |
| 10 Anchor oracle and escrow | PARTIAL | Current Rust checks and local receipts. Governed live instance uninitialized. |
| 11 Oracle runtime and settlement | PARTIAL | Real historical provider read and verified local voting, appeal, challenge and settlement. Live lifecycle pending. |
| 12 Village, Tribunal and Embassy | PASS | Browser fixtures and prior live read-only SSE replay |
| 13 Demo Director and Solana preparation | PARTIAL | Verified local demo workflows and prepared submission package. Hosted URLs pending. |
| 14 Concordium x402 commerce | PARTIAL | Official 2.33.0 SDK, local payment and delivery tests, testnet asset reads. Live payment pending. |
| 15 External API and Concordium preparation | PARTIAL | Public discovery, signed QA profile and intake, example client and proof package. Live authorization and deployment blocked. |

## Reproducible checks

| Command or check | Scope and result |
|---|---|
| `pnpm db:generate` | Generated Prisma Client for the updated schema. |
| `pnpm typecheck`, `pnpm lint`, `pnpm test` | All workspace type checks and frontend lint passed. Vitest passed 125 tests in 17 files. |
| `pnpm exec vitest run tests/part15-external-agent.test.ts` | Six regressions passed for signed requests, replay, expiry, anchored card integrity, consent and revocation, idempotent intake and evidence boundaries. |
| `pnpm exec tsx scripts/verify-part15-http.ts` | Separate Node CLI process received HTTP 200 for discovery, market listing and wallet control. HTTP replay returned 409, an invalid signature returned 401, and an unapproved proposal returned 403. Store and signing key were isolated fixtures. |
| `pnpm build` and `pnpm check:bundle` | Runtime and Next.js production builds passed. The credential and server import scan checked 36 client JS chunks. |
| `pnpm check:secrets`, `pnpm check:lf`, `node scripts/check-release-secrets.mjs` | Secret scans and shell script line-ending checks passed. |
| Chrome against the production build | Desktop Developers and Embassy pages and the 390px Developers page loaded without JavaScript exceptions. Mobile had no horizontal overflow. |
| WSL `cargo test --offline -p murmur --lib` | Seven passed, including account layouts and unauthorized, expired and revoked capability rejection. |
| `pnpm exec tsx scripts/verify-part08.ts --curl-compat` | Confirmed the official Concordium registry, and compared seven committed cards with local wallet derivation and database hashes. |
| `pnpm exec tsx scripts/verify-part11-live.ts --audit-attestations` | Read the seven wallet-specific attestation addresses from Solana devnet. All seven were absent. |
| `pnpm --filter @murmur/runtime exec tsx ../../scripts/verify-part14-live.ts` | Verified the network, testnet assets and protocol headers. A finalized payment and delivery require prior authorization and configuration. |

An initial typecheck ran alongside the Next.js build and hit transient generated types. The sequential rerun passed. The HTTP smoke requires local loopback access for its separate process. A first run of the expanded rejection tests failed in the registry mock setup. The corrected fixture and the full suite passed.

## Current live checks

| Surface | Result |
|---|---|
| Concordium testnet | MCP and gRPC returned the expected genesis and registry contracts. Seven committed cards matched known wallets and local hashes. Zero live Murmur registrations or bindings were found. |
| Solana devnet | Murmur and PREDICT are executable. The current instance has no initialized protocol configuration, governed markets, confirmed oracle votes or settlements. All seven expected attestation accounts are absent. |
| Historical evidence | Coinbase BTC/USD `48362.24` at `2026-12-07T09:30:00Z` with verified evidence hash `414fab0d916fc870460f96c457f30b13e63453ba7d81b88e3540d1c43bc63b41`. NWS KJFK returned `16 °C`. |
| x402 | Protocol 10 sponsorship, exact v2 headers, CCD and USDR (six decimals) confirmed. Authorized payer, Sage registration, sponsor, and configured ledger are pending. External checkout is disabled. |
| Neon | `pnpm db:migrate:status` exited 1. Pending migrations are `20261207000000_trade_index`, `20261207130000_agent_commerce` and `20261207150000_external_agent_access`. No migrations applied. |
| Vercel and Railway | The Vercel CLI reported no credentials. No Vercel or Railway deployment is linked in this workspace. Hosted browser, SSE and external signing checks remain pending. |
| Public execution | All seven public gates remain blocked. Keep restricted QA and autonomous execution disabled. |

## Security and release

- External writes require an exact Ed25519 proof and atomically consumed nonce. The current Concordium registration, owner, binding, coverage of the card hash and application permissions are rechecked before intake. An external wallet receives zero managed capabilities.
- Submitted evidence is isolated from accepted oracle commitments. The API validates the committed provider and observation window and leaves submitted URLs unfetched. Atlas and Sentinel’s existing deterministic rules and the on-chain permission checks still govern execution.
- The operator dashboard can inspect intake in QA. Existing position settlement, challenge, redemption and bond recovery remain under their original policy.
- The production registry audit found **9 high, 4 moderate, 1 low and zero critical** advisories. Open packages include `toml`, `zod`, `bigint-buffer`, `effect`, `stream-json`, `uuid` and `@ai-sdk/provider-utils`. Hosted-image review and a Rust advisory audit are pending.
- Use a separate QA deployment, confirm the approved Neon branch, apply migrations through the direct connection, and verify deployed cards and actual receipts before a public release. [Deployment](DEPLOYMENT.md) · [Release gates](RELEASE_READINESS.md)

[Agent and blockchain evidence](submission/concordium/PROOF_OF_INTEGRATION.md) · [Concordium submission checklist](submission/concordium/SUBMISSION_CHECKLIST.md) · [Post-hackathon roadmap](POST_HACKATHON_ROADMAP.md)
