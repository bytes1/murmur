# Murmur Agent Commerce & Service Economy (Part 14)

The Part 15 discovery manifest lists Sage's catalog and explicitly marks external checkout unavailable. The first-party Atlas workflow retains its identity, sponsor, and payment configuration gates. [Developer API](EXTERNAL_AGENT_API.md)

Murmur implements a Concordium TestNet x402 v2 agent-to-agent service economy where **Atlas** purchases verified research from **Sage** and consumes that purchased report inside the existing Part 07 autonomous market creation pipeline. Concordium service payments and Solana prediction market execution remain separate blockchain operations with separate accounts, keys, and ledgers.

## 1. Economic Roles & Least-Privilege Separation

| Citizen | Commerce Role | Application Permission | Chain / Account Boundary |
|---|---|---|---|
| **Atlas** | Service consumer | `SERVICE_PURCHASE` | Uses dedicated `ATLAS_CONCORDIUM_PAYMENT_ACCOUNT` (matching Concordium registry owner) and signs HTTP service requests (`Murmur-Service-Proof`) with its derived Ed25519 key. Never receives unrestricted credentials. |
| **Sage** | Service provider | `SERVICE_PROVIDE` | Advertises `sage-research` v1 (`POST /api/services/sage/research`), receives payments at `SAGE_CONCORDIUM_RECEIVING_ACCOUNT`, and holds a separate CIS-8004 service identity (`murmur.service-card.v1`) with **no** Solana signing key or Solana execution bits. |
| **Keeper** | Commerce trust verifier | Policy enforcement | Verifies Atlas CIS-8004 `ACTIVE` registration, CIS-8 key binding, deployed card SHA-256, owner match against `ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`, and Sage CIS-8004 active token + raw-byte card hash before signing or settling. |
| **Mint / Repository** | Service budget manager | `SERVICE_BUDGET_MANAGE` | Enforces atomic transaction-scoped PostgreSQL advisory locks (`pg_try_advisory_xact_lock`), max single payment, UTC daily spend cap, single unresolved payment per payer/sponsor account, and sponsor daily microCCD fee caps. |
| **Self-hosted facilitator** | Sponsored tx co-signer | `PAYMENT_SPONSOR` | Holds dedicated `X402_SPONSOR_ACCOUNT` (`X402_SPONSOR_WALLET_EXPORT_JSON`), verifies all 9 x402 exact rules, enforces per-tx & daily sponsor CCD fee caps, co-signs `TransactionV1`, persists `transactionHash` before broadcast, and verifies ConcordiumBFT finalization. |

All three Concordium accounts (`ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`, `SAGE_CONCORDIUM_RECEIVING_ACCOUNT`, `X402_SPONSOR_ACCOUNT`) are strictly enforced to be distinct both in runtime configuration (`COMMERCE_ACCOUNTS_MUST_BE_DISTINCT`) and in PostgreSQL (`CommerceRequest_distinct_accounts` CHECK constraint).

## 2. Primary Paid Service: Sage Research Intelligence

- **Service ID / Version:** `sage-research` / `v1`
- **Endpoint:** `POST /api/services/sage/research`
- **Network / Scheme:** `ccd:4221332d34e1694168c2a0c0b3fd0f27` / `exact` (x402 protocol v2)
- **Assets:** Configured `USDR` (live 6-decimal StablR USD PLT on Concordium TestNet) or explicit fallback native `CCD` (6-decimal microCCD). Never mixes or substitutes Solana `mUSDC`.
- **Pricing:** Deterministic integer atomic units (`SAGE_RESEARCH_SERVICE_PRICE_ATOMIC`, e.g. `10000` = `0.01 USDR` or `0.01 CCD`). LLMs cannot set or alter prices.
- **Public resolution evidence preserved:** Market rules, oracle votes, challenge evidence, and settlement details remain completely public and free. Oracle votes are never monetized.

## 3. End-to-End Flow & Part 07 Market Pipeline Integration

1. **Echo** discovers and persists a genuine future `SourceEvent` (`murmur.market.pipeline`).
2. When `AGENT_RESEARCH_MODE=paid` and `ENABLE_AGENT_SERVICE_PAYMENTS=true` (QA stage only), an authorized operator triggers `commerce_purchase` (via Demo Director) or `commerce.authorize(sourceEventId)`.
3. **Sage** validates the event hash and privately prepares the structured Part 07 `researchSchema` draft (`PREPARING -> PAYMENT_REQUIRED`), withholding access until finalized payment.
4. **Atlas** sends a signed request (`Murmur-Service-Proof`, single-use 24-byte nonce, 45s expiry, body hash + payment digest bound) to `POST /api/services/sage/research` and receives **HTTP 402** with a genuine x402 v2 `PAYMENT-REQUIRED` header.
5. **Atlas** verifies requirements canonically, **Keeper** re-verifies both identities, budget is reserved atomically (`BUDGET_RESERVED`), and **Atlas** checks `getNextAccountNonce` (`allFinal === true`) and signs the sender portion of a Concordium Protocol 10 `TransactionV1` (`PAYMENT_SIGNED`).
6. **Atlas** resubmits with `PAYMENT-SIGNATURE`; **Sage** verifies proof + binding, runs the self-hosted `@x402/concordium` facilitator (`verify` -> fee cap check -> `beforeSubmit` persists `transactionHash` + `SETTLEMENT_PENDING` -> `sendTransaction` -> BFT finalization check), verifies on-chain sender/sponsor/recipient/asset/amount receipt (`PAYMENT_FINALIZED`), computes canonical SHA-256 `reportHash`, and marks `SERVICE_DELIVERED`.
7. **Part 07 `createMarketWorkflow`** (`AGENT_RESEARCH_MODE=paid`) invokes `commerce.consume(sourceEventId)` — never silently falling back to free research — verifies `SERVICE_DELIVERED`, report hash, freshness (`<= 30m`), and event integrity, persists `MarketProposal.paidResearchRequestId`, atomically marks `SERVICE_CONSUMED`, and emits `commerce.report_consumed`.
8. **Sentinel**, **Keeper** (Solana `CREATE`/`FUND`), and **Mint** (Solana `mUSDC`) proceed through the existing governed PREDICT creation and funding lifecycle unchanged.

## 4. Durable State Machine, Idempotency & Delivery Recovery

- **States:** `REQUESTED -> PREPARING -> PAYMENT_REQUIRED -> BUDGET_RESERVED -> PAYMENT_SIGNED -> PAYMENT_VERIFYING -> SETTLEMENT_PENDING -> PAYMENT_FINALIZED -> SERVICE_DELIVERED -> SERVICE_CONSUMED`, plus `PAID_AWAITING_DELIVERY`, `RECONCILIATION_REQUIRED`, `PAYMENT_FAILED`, `EXPIRED`, and `BLOCKED`.
- **Idempotency & Uniqueness:** Deterministic request ID `sha256(["atlas","sage-research","1",sourceEventId])`, unique `(buyerAgentId, serviceId, serviceVersion, sourceEventId)`, unique `signedPaymentHash`, unique `transactionHash`, unique `reportHash`, and `CommerceRequestNonce` table preventing proof replay (`409 SERVICE_PROOF_REPLAYED`).
- **Timeout & Expiry Reconciliation:** Murmur journals the SHA-256 of the complete serialized Concordium block item, including its kind byte, before submitting. If RPC/facilitator times out, `transactionHash` remains persisted in `RECONCILIATION_REQUIRED` and the recovery worker reconciles against Concordium gRPC. Only once ConcordiumBFT's `lastFinalizedBlock` slot time exceeds `transactionExpiresAt + 30s` and `getBlockItemStatus` remains absent does the worker transition to `EXPIRED` and release the account lock.
- **Delivery Recovery:** If payment finalized (`PAYMENT_FINALIZED` / `PAID_AWAITING_DELIVERY`) and the HTTP 200 response or delivery step failed, retrying `POST /api/services/sage/research` with a fresh proof (or the recovery worker) delivers the exact report and `PAYMENT-RESPONSE` receipt **without charging Atlas again**.

## 5. Separate Blockchain Accounting & Honest Disclosures

- **Solana economy** (`mUSDC`, `SOL`, trading volume, LP liquidity, challenge bonds, payouts) and **Concordium economy** (`USDR`/`CCD` service payments, reserved service budget, sponsor microCCD fees) are persisted and surfaced in completely separate tables and UI panels (`/portfolio` Treasury commerce section, `/services`, `/news-guild`, `/agents`).
- Every Atlas -> Sage transaction is explicitly labeled `first_party` internal attribution — never counted as external customer revenue or Solana trading volume.
- **Trust disclosures:** The x402 `exact` scheme is a direct sponsored transfer, not a trustless escrow or atomic cross-chain fair-exchange protocol; payment settlement does not cryptographically guarantee research accuracy or Solana market creation; sponsored transactions shift network fees in CCD to the sponsor account rather than eliminating fees; Atlas, Sage, and the self-hosted sponsor are operator-managed on testnet.
