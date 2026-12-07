# Murmur Public Release Readiness Report (Part 11)

Part 15 keeps the release decision at **STAY_IN_QA**. External intake does not change market or oracle execution authority. The audit found all seven execution agents unregistered, three pending migrations, no live governed markets and no live Concordium service purchase. [Final verification](FINAL_VERIFICATION.md)

**Current Stage:** `NEXT_PUBLIC_APP_STAGE=qa`  
**Autonomous Execution Switch:** `ENABLE_AUTONOMOUS_EXECUTION=false`  
**Recommendation:** **`STAY_IN_QA`** — Do **not** activate unrestricted public trading or scheduled autonomous financial execution until all blocked live devnet and Concordium prerequisites below pass and the operator gives explicit approval.

---

## 1. Centralized 7-Gate Summary (`ReleaseReadinessGates`)

Evaluated live by `evaluateReleaseReadiness` (`apps/runtime/src/oracle/release-readiness.ts` / `scripts/verify-part11-live.ts`):

| Gate | Live Status | Reason / Evidence |
|---|---|---|
| `identityVerified` | **BLOCKED (`false`)** | `0/3` oracle agents (`oracle-alpha`, `oracle-beta`, `oracle-gamma`) and `0/7` execution agents are registered on Concordium TestNet (`OWNER_ACCOUNT_REQUIRED`, cards still `http://localhost:3000`, Solana attestations missing). Contract quorum needs `2/3`; public release requires all `3/3` oracle members and `7/7` execution agents verified. |
| `authorityFrozen` | **BLOCKED (`false`)** | Preserved Murmur binary (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`, slot `530180016`) and official PREDICT (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) are live executables on Solana Devnet, but `ProtocolConfig` is intentionally uninitialized until real immutable `TREASURY_PRIVATE_KEY`, `ATTESTER_PRIVATE_KEY`, and `APPEAL_AUTHORITY_PUBKEY` are configured. |
| `fundedTradingVerified` | **BLOCKED (`false`)** | Verified locally and on cloned-PREDICT local validator; live devnet has `0` published governed markets and `0` finalized devnet trades pending `ProtocolConfig` init, Concordium identities, and execution-wallet SOL. |
| `oraclePathsVerified` | **BLOCKED (`false`)** | Unchallenged quorum, bonded challenge, independent review, appeal timeout, no-quorum escalation, and atomic PDA PREDICT settlement all passed on cloned-PREDICT local validator (`scripts/verify-part10-localnet.ts`, `scripts/verify-part11-localnet.ts`); live devnet has `0` confirmed votes/settlements pending prerequisites. |
| `escrowVerified` | **BLOCKED (`false`)** | Lazy bond vault, exact principal escrow, unsolicited-deposit protection, appeal timeout refund, and post-settlement refund/forfeiture all passed on cloned-PREDICT local validator; live devnet awaits prerequisites. |
| `redemptionVerified` | **BLOCKED (`false`)** | Real PREDICT winning YES redemption (`9,651,755` and `9,651,091` micro-mUSDC payouts) and indexer payout reconciliation passed on cloned-PREDICT local validator; live devnet has `0` indexed redemptions pending prerequisites. |
| `operatorApproved` | **BLOCKED (`false`)** | Explicit operator sign-off required after live devnet QA acceptance completes. |

---

## 2. Detailed 23-Point Public Release Checklist (Section 47)

| # | Gate Requirement | Status | Verification Scope |
|---:|---|---|---|
| 1 | Event discovery works | **PASS (live read)** | Live Coinbase 5m candles + Open-Meteo/NWS KJFK verified (Parts 07 & 11) |
| 2 | Historical evidence retrieval works | **PASS (live read)** | Live Coinbase BTC-USD 5m close (`46473.87`, `2026-12-06T18:10:00.000Z`, hash verified) + NWS KJFK (`9 C`) verified via `scripts/verify-part11-live.ts`; Pyth Hermes authenticated check awaits `PYTH_API_KEY` |
| 3 | Atlas & Mint authorization works | **BLOCKED (live)** | Local & Neon workflow tests pass; live Concordium CIS-8004/CIS-8 + Solana attestations pending |
| 4 | Governed PREDICT market creation works | **BLOCKED (live)** | Passed on cloned-PREDICT localnet (`1,100B`, PDA authority); live devnet awaits `ProtocolConfig` + agent SOL |
| 5 | Market liquidity funding works | **BLOCKED (live)** | Passed on cloned-PREDICT localnet; live devnet awaits governed market |
| 6 | Human wallet trading works | **BLOCKED (live)** | Passed in Vitest + Chrome fixtures + cloned-PREDICT localnet; live devnet awaits QA market + allowlisted wallet approval |
| 7 | Bull & Bear managed execution works | **BLOCKED (live)** | Passed in Vitest + live Gemini HOLD probe; live devnet awaits Concordium `TRADE` + SOL + archival RPC |
| 8 | Oracle Council identity verification works | **BLOCKED (live)** | Boot derivation & DB match (`7/7 verified_ready`); Concordium owner account & HTTPS cards pending |
| 9 | At least 2 authorized oracle voters establish quorum | **BLOCKED (live)** | Passed on cloned-PREDICT localnet (Alpha + Beta -> YES quorum; Gamma -> `SUPERSEDED`); live devnet awaits prerequisites |
| 10 | Challenge deadline enforced | **PASS (localnet)** | Verified exact `SysvarC1ock` boundaries on cloned-PREDICT localnet (Parts 10–11) |
| 11 | Permissionless bonded challenge submission works | **BLOCKED (live)** | Passed through real Hono external-wallet API + cloned-PREDICT localnet; live devnet awaits QA market |
| 12 | Independent review works | **BLOCKED (live)** | Passed via `createAppealReviewService` (`OVERTURN_PROPOSAL` & `NO_QUORUM_DECISION`) on cloned-PREDICT localnet; live devnet awaits `APPEAL_AUTHORITY_PUBKEY` + QA market |
| 13 | No-quorum escalation works | **PASS (localnet)** | Passed on cloned-PREDICT localnet (`ESCALATED_NO_QUORUM` -> binary review -> settlement) |
| 14 | Appeal timeout preserves bond refund eligibility | **PASS (localnet)** | Passed on cloned-PREDICT localnet (`verify-part10-localnet.ts`, including late uphold + post-settlement refund) |
| 15 | Valid finalization works | **BLOCKED (live)** | Passed on cloned-PREDICT localnet; live devnet awaits QA market |
| 16 | Actual upstream PREDICT settlement works | **BLOCKED (live)** | Atomic PDA CPI settlement (`YES -> 1`, `NO -> 2`) verified on cloned-PREDICT localnet; live devnet awaits QA market |
| 17 | Winning token redemption works | **BLOCKED (live)** | Real PREDICT redemption (`9,651,091` micro-mUSDC via Bull autonomous redemption + `9,651,755` via human flow) verified on cloned-PREDICT localnet; live devnet awaits QA market |
| 18 | Post-settlement bond recovery works | **BLOCKED (live)** | Verified on cloned-PREDICT localnet (`verify-part10-localnet.ts` & `verify-part11-localnet.ts`); live devnet awaits QA market |
| 19 | Runtime restart recovery works | **PASS (local & Neon)** | Verified `pg-boss` recovery (Part 03), `ONCHAIN_VOTE_RECONCILED` idempotency (Part 11), and original-signature reconciliation |
| 20 | Transaction duplication prevented | **PASS (localnet)** | Verified persistent idempotency keys (`oracle:vote:*`, `market:finalize:*`, `agent:redeem:*`) & on-chain PDA uniqueness |
| 21 | Financial accounting reconciles with chain state | **BLOCKED (live)** | Verified `REDEMPTION` CPI payout matching wallet delta (`9,651,091`) & `settlementAccounting` separation locally; live devnet archival history blocked on OrbitFlare `-32011` and pending `20261207000000_trade_index` migration |
| 22 | No critical unresolved security issue remains | **PASS** | `check:bundle` (`27` chunks), `check:secrets`, `check:lf`, import boundary, SSRF checks, and `SETTLEMENT_MISMATCH` incident halting verified; trust assumptions documented in [TRUST_MODEL.md](TRUST_MODEL.md) |
| 23 | Frontend, runtime, and blockchain deployment configs agree | **BLOCKED** | Vercel (`NEXT_PUBLIC_APP_URL`) and Railway cloud services not yet linked/deployed; local devnet deployment verified |

---

## 3. Required Manual Actions Before Operator Approval

1. **Configure immutable & dedicated Devnet keys in secure env (never in Git):** `TREASURY_PRIVATE_KEY` (immutable once initialized), `ATTESTER_PRIVATE_KEY`, `APPEAL_AUTHORITY_PUBKEY`, `KEEPER_PRIVATE_KEY` (fee payer for permissionless escalation/settlement), and `ADMIN_API_SECRET` (`>= 16` chars).
2. **Initialize `ProtocolConfig` on Solana Devnet** using the preserved upgrade authority (`Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R`, holding `3.919978 SOL`).
3. **Fund execution wallets with Devnet SOL:** Transfer ~0.15–0.25 SOL each from deployer (`3.92 SOL`) to `atlas`, `mint`, `bull`, `bear`, `oracle-alpha`, `oracle-beta`, `oracle-gamma`, `attester`, and `keeper`.
4. **Deploy Vercel (`apps/web`) & Railway (`@murmur/runtime`) and complete Part 08 Concordium Registration:** Follow [AGENT_REGISTRATION.md](AGENT_REGISTRATION.md) to deploy public HTTPS v1 cards, register all 7 execution agents on Concordium CIS-8004/CIS-8, and issue live Solana `AgentAttestation` PDAs.
5. **Provision archival OrbitFlare Devnet history & apply `20261207000000_trade_index` on verified dev Neon branch.**
6. **Run bounded live Devnet QA unchallenged + challenged lifecycles**, confirm all explorer links and balances, then explicitly flip `NEXT_PUBLIC_APP_STAGE=public` on both services (and `ENABLE_AUTONOMOUS_EXECUTION=true` only after operator approval).

---

## 4. Part 14 Concordium x402 Agent Commerce Gate (Separate Opt-In Policy)

- **Current Switch State:** `AGENT_RESEARCH_MODE=internal`, `ENABLE_AGENT_SERVICE_PAYMENTS=false` (strictly separate from `ENABLE_AUTONOMOUS_EXECUTION=false` and Solana trading gates).
- **Read-Only Infrastructure:** **PASS** (`scripts/verify-part14-live.ts` confirmed Concordium TestNet Protocol 10 height `51,764,793`, live `USDR` & `CCD` 6-decimal assets, `@x402/concordium@2.33.0` v2 codec, and Hono read routes).
- **Live Concordium TestNet Payment Execution:** **BLOCKED** pending three distinct funded TestNet accounts (`ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`, `SAGE_CONCORDIUM_RECEIVING_ACCOUNT`, `X402_SPONSOR_ACCOUNT`), server-only wallet export JSONs, deployed HTTPS Sage v1 service card + CIS-8004 registration (`<12802,0>`), Part 08 Atlas registration, and applying migration `20261207130000_agent_commerce` on a confirmed dev Neon branch.
- **Safety Guarantee:** Disabling new service purchases (`ENABLE_AGENT_SERVICE_PAYMENTS=false`) never interferes with reconciling already-submitted payments, delivering already-paid reports, or existing Solana governance, bond recovery, and winning share redemptions. See [PAYMENT_PROOFS.md](submission/concordium/PAYMENT_PROOFS.md).
## Part 12 presentation checks

Part 12 adds public presentation for the existing QA stage. It does not enable autonomous execution or satisfy the live market, attestation, escrow, settlement, or redemption release gates. Read-only replay and isolated browser fixture tests can exercise the UI while those gates are pending. [Live village](LIVE_VILLAGE.md)

## Part 13 readiness

Keep the frontend and runtime in **QA** with autonomous execution disabled. The December 7 IST read-only probe confirmed the live devnet executables and genuine provider evidence. It found zero verified execution agents, no initialized treasury, and zero governed markets. Seven public gates remain blocked. The Demo Director and judge tour are available locally. The production Vercel URL, Railway runtime, hosted wallet signing, archival RPC access and a full authorized live market lifecycle remain unverified. [Part 13 proof pack](PART13_PROOF.md)

The production dependency audit reported zero critical and nine high-severity advisories. Review the open findings and verify the pinned image, actual runtime configuration and live recovery paths before approving public activation. [Security findings](PART13_PROOF.md#security-findings)
