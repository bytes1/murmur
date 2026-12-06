# Concordium Submission — Agent Commerce Verification & Test Results

## Automated Workspace Checks

| Check | Command | Result |
|---|---|---|
| TypeScript (`9/9` packages) | `pnpm.cmd typecheck` | **PASS** |
| ESLint (`apps/web`) | `pnpm.cmd lint` | **PASS** (`0` errors, `0` warnings) |
| Full Vitest Suite (`16` files) | `pnpm.cmd test` | **PASS** (`119/119` tests, incl. `tests/part14-agent-commerce.test.ts` `6/6` and updated `tests/import-boundary.test.ts` `5/5`) |
| Runtime Production Bundle | `pnpm.cmd --filter @murmur/runtime build` | **PASS** (`Built apps/runtime/dist/server.mjs`) |
| Web Production Build (`15` routes) | `pnpm.cmd --filter @murmur/web build` | **PASS** (`/services`, `/services/[id]`, `/news-guild`, `/agents`, `/portfolio`, `/tour`, `/admin/demo`, `/village`, `/oracle` compiled & prerendered) |
| Production Client Bundle Audit | `pnpm.cmd check:bundle` | **PASS** (`35` client JS chunks scanned; zero `@x402/*`, wallet exports, or server secrets) |
| Workspace Secret Scan | `pnpm.cmd check:secrets` | **PASS** (`0` leaks) |
| Release History & Artifact Secret Scan | `node scripts/check-release-secrets.mjs` | **PASS** (`13` Git revisions + `28` text artifacts scanned, incl. `*_WALLET_EXPORT_JSON` patterns) |
| WSL Shell LF Check | `pnpm.cmd check:lf` | **PASS** (`3` shell scripts LF-only) |
| Live Concordium TestNet & Read Probe | `pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/verify-part14-live.ts` | **PASS (read-only)** (`protocolVersion: 10`, height `51,764,793`, `USDR` & `CCD` verified, `@x402/concordium@2.33.0` round-trip verified) |
| Sage Service Card Generator Dry-Run | `pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/prepare-sage-card.ts --account <TEST_ADDR>` | **PASS** (exact deterministic `murmur.service-card.v1` JSON + SHA-256 without writing placeholders) |

## Part 14 Unit & Integration Coverage (`tests/part14-agent-commerce.test.ts`)

1. **Configuration & Asset Guardrails:** Validated `USDR` and `CCD` testnet configs; verified rejection of mainnet (`CONCORDIUM_TESTNET_REQUIRED`), unsupported assets (`UNSUPPORTED_COMMERCE_ASSET`), remote facilitator override (`COMMERCE_REQUIRES_LOCAL_FACILITATOR`), duplicate payer/recipient/sponsor accounts (`COMMERCE_ACCOUNTS_MUST_BE_DISTINCT`), and inverted price/per-payment/daily limits (`INVALID_COMMERCE_BUDGET`).
2. **Budget, Concurrency & Sponsor Fee Caps:** Verified single-payment limit (`SERVICE_PAYMENT_LIMIT`), UTC daily spend cap (`SERVICE_DAILY_LIMIT`), insufficient balance (`INSUFFICIENT_SERVICE_BALANCE`), advisory lock contention (`COMMERCE_RESERVATION_BUSY`), single active payment per payer/sponsor (`COMMERCE_ACCOUNT_ALREADY_RESERVED`), and daily sponsor microCCD fee cap (`SPONSOR_DAILY_FEE_LIMIT`).
3. **Full x402 v2 Protocol, Delivery Recovery & Part 07 Consumption:** Verified genuine HTTP `402` + `PAYMENT-REQUIRED` (`x402Version: 2`, `exact`, `feePayer`), `PAYMENT-SIGNATURE` settlement, `PAYMENT-RESPONSE` receipt, canonical `reportHash`, lost-response HTTP 200 recovery without re-charging, `409 SERVICE_PROOF_REPLAYED`, `409 PAYMENT_REQUEST_BINDING_MISMATCH`, duplicate `authorize` idempotency, strict fail-closed `PAID_RESEARCH_AWAITING_DELIVERY` (no silent fallback to free research), and Part 07 `MarketProposal.paidResearchRequestId` + `SERVICE_CONSUMED` transition.
4. **Timeout, Restart & Expiry Reconciliation:** Verified post-submit RPC timeout transitions to `RECONCILIATION_REQUIRED` with persisted `transactionHash` and hides unfinalized hashes on public read routes; confirmed later finalization completes delivery without re-signing; verified permanently expired un-included transactions (`finalizedBlock.blockSlotTime > transactionExpiresAt + 30s`) transition safely to `EXPIRED`, releasing account locks.
5. **Identity & Signed Proof Binding:** Verified Ed25519 `Murmur-Service-Proof` signing/verification, body/payment-digest tampering rejection, 45s expiry enforcement, revoked Atlas rejection (`ATLAS_COMMERCE_IDENTITY_UNVERIFIED`), payer-owner mismatch rejection (`ATLAS_PAYER_REGISTRY_OWNER_MISMATCH`), and missing Sage CIS-8004 token rejection (`SAGE_REGISTRY_IDENTITY_REQUIRED`).
6. **Public API, Outbox Redaction & Live Village Routing:** Verified `/api/services`, `/api/commerce/requests/:id`, `/api/agents/sage/services`, `/api/treasury/commerce`, stripping of `signedPayment`/`walletExportJson` in `outbox.ts`, confirmed-only `commerce.payment_finalized` routing to `news-guild`, and `commerce.report_consumed` routing Atlas back to `town-hall`.

## Blocked Live Tests

- **Live Concordium TestNet Payment Execution:** **BLOCKED** pending operator TestNet accounts (`ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`, `SAGE_CONCORDIUM_RECEIVING_ACCOUNT`, `X402_SPONSOR_ACCOUNT`), wallet export JSON credentials, Sage CIS-8004 registration, and Neon migration `20261207130000_agent_commerce`.
- **Cross-Chain Live Solana Market Creation After Paid Research:** **BLOCKED** pending the Concordium prerequisites above plus Solana `ProtocolConfig` initialization, Part 08 Atlas/Mint/Oracle registrations, and execution-wallet Devnet SOL.
