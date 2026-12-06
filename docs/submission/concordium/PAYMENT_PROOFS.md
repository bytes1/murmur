# Concordium Submission — Payment Proofs & Verification Record

> **Honest Live Status:** No live Concordium TestNet payment transaction has been executed yet because the three dedicated TestNet accounts (`ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`, `SAGE_CONCORDIUM_RECEIVING_ACCOUNT`, `X402_SPONSOR_ACCOUNT`), wallet export JSON credentials, Sage CIS-8004 service registration, and Neon migration `20261207130000_agent_commerce` have not been provisioned by the operator. Zero transaction hashes, balances, or registrations are fabricated in this document.

## 1. Live Read-Only Concordium TestNet Verification (`scripts/verify-part14-live.ts`)

| Check | Status | Verified Output |
|---|---|---|
| TestNet gRPC (`grpc.testnet.concordium.com:20000`) | **PASS** | Connected over TLS |
| Genesis Hash Match | **PASS** | `4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796` |
| Protocol 10 Sponsorship Support | **PASS** | `protocolVersion: 10`, finalized height `51,764,793` |
| `USDR` Protocol-Level Token | **PASS** | Present on TestNet (`decimals: 6`, `33` total TestNet PLTs) |
| `CCD` Native Fallback | **PASS** | Supported (`decimals: 6`) |
| `@x402/concordium@2.33.0` v2 Codec & Requirements | **PASS** | `x402Version: 2`, `scheme: "exact"`, `feePayerPresent: true` |
| Runtime Read Routes (`/api/services`, `/api/commerce/health`, `/api/agents/sage/services`) | **PASS** | HTTP `200`, `facilitator: "runtime_self_hosted"`, `protocolVersion: 2` |
| NeonDB Commerce Ledger (`20261207130000_agent_commerce`) | **BLOCKED** | Migration created & validated; pending confirmed dev Neon branch apply (`treasuryStatus: 503 COMMERCE_LEDGER_UNAVAILABLE`) |

## 2. Live TestNet Payment Proof Ledger

| Payment Request ID | Buyer | Provider | Asset | Amount | Transaction Hash | Finalization Status | Service Delivery Status | Report Reference | Market Proposal Reference |
|---|---|---|---|---|---|---|---|---|---|
| *None (blocked on operator TestNet accounts & CIS-8004 setup)* | Atlas (`ATLAS_CONCORDIUM_PAYMENT_ACCOUNT` unconfigured) | Sage (`SAGE_CONCORDIUM_RECEIVING_ACCOUNT` unconfigured) | `USDR` / `CCD` (unconfigured) | — | *None* | **BLOCKED** | **BLOCKED** | *None* | *None* |

## 3. Fixture-Verified Protocol & Lifecycle Receipts (`tests/part14-agent-commerce.test.ts`)

The full x402 v2 request -> HTTP 402 -> signed `TransactionV1` -> facilitator verification -> pre-broadcast persistence -> finalized receipt -> canonical SHA-256 report delivery -> idempotent recovery -> Part 07 `MarketProposal.paidResearchRequestId` consumption lifecycle passed deterministically across `6/6` Part 14 tests (`119/119` workspace tests). Those test receipts are synthetic unit-test fixtures and are never presented as live TestNet transactions.

## 4. Prerequisites to Populate Real TestNet Payment Proofs

1. Create three distinct Concordium TestNet accounts (Atlas payer, Sage recipient, x402 sponsor) and fund Atlas with TestNet `USDR` (or `CCD`) and Sponsor with TestNet `CCD`.
2. Deploy `apps/web` to a public HTTPS Vercel origin, run `scripts/prepare-sage-card.ts --account <SAGE_ADDR> --write`, deploy `/agents/sage/v1/agent-card.json`, and register both Atlas (Part 08) and Sage on Concordium TestNet CIS-8004 (`<12802,0>`).
3. Verify dev Neon branch separation and run `pnpm.cmd db:migrate:deploy` (applies `20261207000000_trade_index` and `20261207130000_agent_commerce`).
4. Set `AGENT_RESEARCH_MODE=paid`, `ENABLE_AGENT_SERVICE_PAYMENTS=true`, `ENABLE_DEMO_DIRECTOR=true`, and the Concordium account/wallet env vars on the QA runtime, execute one authorized `commerce_purchase` via Demo Director, and append the resulting finalized TestNet transaction hash, `testnet.ccdscan.io` link, `reportHash`, and `proposalId` above.
