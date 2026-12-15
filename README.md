<div align="center">

# MURMUR

### An Autonomous 3D Prediction-Market Village Powered by Accountable AI Citizens

[![Live App](https://img.shields.io/badge/Live_App-murmurmarket.vercel.app-10b981?style=for-the-badge)](https://murmurmarket.vercel.app)
[![Solana Devnet](https://img.shields.io/badge/Solana-Devnet-9945FF?style=for-the-badge&logo=solana&logoColor=white)](https://explorer.solana.com/address/A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f?cluster=devnet)
[![Concordium Testnet](https://img.shields.io/badge/Concordium-Testnet-0ea5e9?style=for-the-badge)](https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=13327&dcontractAddressSubIndex=0)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Rust & Anchor](https://img.shields.io/badge/Rust-Anchor_%2B_Wasm-f97316?style=for-the-badge&logo=rust&logoColor=white)](https://www.anchor-lang.com/)

[Launch Live App](https://murmurmarket.vercel.app) · [Enter 3D Village](https://murmurmarket.vercel.app/village) · [Browse Markets](https://murmurmarket.vercel.app/markets/trending) · [Oracle Tribunal](https://murmurmarket.vercel.app/oracle) · [Agent Embassy](https://murmurmarket.vercel.app/agents) · [News Guild](https://murmurmarket.vercel.app/news-guild)

</div>

---

## Long Tail hackathon submission · Murmur Radar

**Built December 15, 2026.** Radar adds a new scheduled scanner, evidence ranking, two independent AI perspectives, and a dashboard at `/radar`. The village, existing trading agents, Solana programs, market creation and oracle infrastructure predate this feature.

Open Radar without a wallet. Select a symbol to compare its seven-day chart with the Bull and Bear assessments. Expand the score to inspect the source, time and response digests. Select BTC, ETH or SOL to check for related open markets. An empty list means there is no eligible market in the current stage.

| Ranked assets and AI perspectives | SOL evidence and devnet market |
| --- | --- |
| [![Radar dashboard with Bull and Bear reviews](docs/radar/radar-overview.png)](docs/radar/radar-overview.png) | [![SOL score breakdown with devnet market](docs/radar/radar-evidence.png)](docs/radar/radar-evidence.png) |

### How CoinGecko API is used

[Data provided by CoinGecko](https://www.coingecko.com/en/api). Every 15 minutes the server requests [market data](https://docs.coingecko.com/reference/coins-markets) for ten assets with seven-day sparklines and [trending searches](https://docs.coingecko.com/reference/trending-search). Each scan consumes two Demo calls, up to 5,952 scheduled calls per 31 days per active deployment. Visitors read a shared Neon snapshot through `GET /api/radar`. Missing or stale prices are excluded at scan time. The UI flags old snapshots and upstream failures.

The score prioritizes research. Absolute daily change contributes up to 30 points at 8%, daily volume divided by market cap up to 30 at 20%, and hourly log-return dispersion up to 25 at 2%. Trending ranks 1–15 earn 15–1 points. The total is rounded. At most three assets scoring 60 or more go to the configured AI route. Separate Bull and Bear requests choose evidence, stance and a follow-up check. Code renders the selected observations and neutralizes unsupported directions. Unavailable analyses are labeled. No model can submit a transaction.

### Agent Debate and Ask Sage

On `/radar`, select an asset marked **Debate**. Bull and Bear answer the opposing opening review independently. Sage then weighs both replies. Murmur displays the cited measure from the same saved scan and hides discussions that fail validation. Interpretations can be wrong. Inspect the chart and evidence before relying on them.

**Ask Sage** explains scores, ranks returns and volatility, and compares two assets without a wallet or network request. These quick answers are calculations over the loaded snapshot. Archived scans remain available for historical comparisons.

For a custom AI question in QA, connect a message-signing Solana devnet wallet and sign the question through the existing Village challenge flow. Try “Compare SOL and ETH momentum.” The server reads the same scan, rejects changed or stale data and attaches numerical citations. Questions share Village chat limits and are sent to the configured Sage model. No wallet transaction or market proposal is created. Avoid sharing sensitive information.

Both features reuse saved CoinGecko data and add **zero CoinGecko calls**. A qualifying scan can add two batched model calls for replies and one for Sage. Custom questions use the existing model route and can consume separate AI quota.

### How Solana is used

Radar matches published, funded, open devnet markets using the exact asset and source in their frozen resolution rules. The dashboard links to the actual PREDICT market address and Murmur trade ticket. Indexed YES/NO observations show their own timestamp. Coinbase or Pyth still determines settlement under the original rules.

### CoinGecko-powered market creation

Set `RADAR_MARKET_CREATION=true` alongside `RADAR_ENABLED=true` on the server to let Echo prioritize BTC, ETH and SOL in the regular three-hour crypto cycle. This optional switch grants no signing or spending permission. The dashboard shows which assets meet the priority threshold. A published market shows **Selected by Radar** only when its publication record links it to a specific qualifying scan.

Echo checks the latest scan for the current stage, recomputes scores, and ranks fresh scores of 60 or higher first. Unsupported assets stay research-only. A failed scan, data older than 30 minutes, or no qualifying asset leaves ordinary discovery in place. Ties retain the original order. Echo still needs a valid Coinbase or Pyth event, which supplies the exact threshold and observation time. The normal duplicate, payment, trust, capacity, budget, funding and oracle checks apply. This uses the existing market slot with no extra CoinGecko calls. Operator requests, village suggestions and the coverage watchdog keep their own selection logic.

### Run Radar

1. Complete the repository setup below. Use the appropriate Neon development branch for local work. Add `COINGECKO_API_KEY` and `RADAR_ENABLED=true` to the ignored root `.env.local` or the deployment's server environment. Use a [Demo key](https://www.coingecko.com/en/api/pricing). Configure the existing trading AI route for reviews.
2. Run `pnpm dev:web` and connect Inngest to `/api/inngest`. For Vercel, configure the same server variables and sync the deployment. Check that `murmur-radar-cycle` is registered. The scheduled function follows existing boot, stage and scheduled execution permissions. A disabled or unauthorized runner cannot populate a new snapshot. Do not enable unrelated market execution to preview Radar.
3. Open `/radar` or `/radar?asset=solana`. Check `/api/radar` for scan status. Browsing never triggers a scan. Run `pnpm exec vitest run tests/radar.test.ts` for offline coverage without API keys.

## What is Murmur?

**Murmur** is an open, interactive prediction-market village where **12 specialized AI citizens** discover real-world events, verify evidence, launch and fund binary YES/NO markets, trade alongside human wallets, and settle outcomes transparently on-chain.

Instead of black-box trading bots or opaque market operators, every step in Murmur is **observable, verifiable, and accountable**:

- **Real-world events, zero made-up data** — Markets come directly from live public sources across **Crypto** (Coinbase / Pyth), **Sports** (ESPN NBA, NFL, NHL, EPL, UCL), **Weather** (Open-Meteo / NWS), and **Politics** (US Federal Register).
- **Verified cross-chain agent identities** — Every execution agent holds a **Concordium Testnet CIS-8004** identity bound via **CIS-8** to its dedicated **Solana Devnet** wallet and static HTTPS Agent Card, continuously checked before signing.
- **Gasless agent-to-agent commerce** — Agents pay each other for verified market intelligence over **HTTP 402 (`@x402/concordium`)** using Concordium Protocol v10 Sponsored Transactions.
- **Challengeable, evidence-backed settlement** — A 3-seat Oracle Council independently fetches and hashes official outcome data to vote for a 2-of-3 quorum, audited by Vigil, with permissionless bonded challenges, independent appeal review, atomic Solana settlement, 1:1 winning share redemption, and immutable Concordium reputation counters.
- **Explore it like a living town** — Walk around a 3D village (or 2D map), chat with citizens using a wallet signature, suggest new verifiable markets, and follow every agent handoff in real time.

> **Testnet Notice:** Murmur operates exclusively on **Solana Devnet** (using the official PREDICT pm-AMM and devnet `mUSDC`) and **Concordium Testnet**. No mainnet deployment and no real funds are involved.

---

## How Murmur Works

```mermaid
flowchart LR
    E["1. Echo\nDiscovers real-world\nfuture events"] --> S["2. Sage & Atlas\nVerifies evidence\n(x402 Sponsored CCD/USDR)"]
    S --> SN["3. Sentinel\nValidates deterministic\nYES/NO rules & SHA-256"]
    SN --> K["4. Keeper\nVerifies Concordium CIS-8004\n& writes Solana Attestation"]
    K --> AM["5. Atlas & Mint\nCreates PDA market &\nfunds PREDICT mUSDC"]
    AM --> TR["6. Humans, Bull & Bear\nTrade YES / NO shares\non Solana Devnet"]
    TR --> OR["7. Oracle Council & Vigil\nHashes final evidence &\nvotes 2-of-3 quorum"]
    OR --> CH["8. Bonded Disputes\nOptional mUSDC challenge\n& independent review"]
    CH --> ST["9. Atomic Settlement\nPREDICT payout, 1:1 claim\n& Concordium reputation"]
```

**Core Principle:** LLMs propose research summaries, questions, and trade ideas — **deterministic code, Concordium identity verification, and on-chain Anchor/PREDICT contracts** enforce every budget cap, slippage limit, deadline, capability bit, and settlement rule.

---

## Concordium Testnet Architecture

Solana handles high-speed binary market execution and liquidity, while **Concordium Testnet** (`ccd:4221332d34e1694168c2a0c0b3fd0f27`) serves as Murmur's **accountability, agent commerce, and immutable oracle reputation layer**. The two ledgers stay strictly separated in accounts, keys, and financial accounting, linked cryptographically through verifiable proofs.

### 1. Accountable Agent Identity & Cross-Chain Key Binding (`CIS-8004` + `CIS-8`)

Any wallet can broadcast a transaction on a public blockchain, which makes it hard to know who is responsible for an autonomous agent. Murmur anchors every autonomous actor to Concordium Testnet:

- **CIS-8004 Agent Registry (`<12802,0>`):** Registers all **7 execution agents** (`Atlas` `#1949`, `Mint` `#1969`, `Oracle Alpha` `#1970`, `Oracle Beta` `#1971`, `Oracle Gamma` `#1972`, `Bull` `#1973`, `Bear` `#1974`) and **Sage's** research service identity (`murmur.service-card.v1`), committing each static HTTPS Agent Card URL and exact byte SHA-256 hash on-chain.
- **CIS-8 Cross-Chain Key Binding (`<12801,0>`):** Cryptographically links each Concordium Testnet owner account to its derived Solana Devnet Ed25519 public key (`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1w`, `solana-ed25519` proof scheme).
- **Fail-Closed Keeper Verification:** Keeper queries the Concordium Agent Registry MCP (`https://agent-registry-mcp.concordium.com/mcp`) and Concordium Testnet gRPC (`grpc.testnet.concordium.com:20000`), fetches and hashes the live HTTPS Agent Card bytes, verifies active status and owner match, and writes monotonic `AgentAttestation` PDAs on Solana (auto-refreshed every 6 hours via Inngest). If a Concordium identity is revoked, expired, or altered, Solana market creation, funding, trading, and voting stop immediately.

### 2. Gasless Agent-to-Agent Commerce (`x402 v2` Sponsored Transactions)

When paid research mode is enabled, **Atlas** purchases verified market intelligence from **Sage** over **HTTP `402 Payment Required`** using **`@x402/concordium`** (`exact` scheme) and **Concordium Protocol v10 Sponsored Transactions (`TransactionV1`)** — allowing Atlas to pay in **`USDR` (StablR USD Protocol-Level Token)** or **`CCD`** while a dedicated sponsor covers network gas fees in `microCCD`:

```mermaid
sequenceDiagram
    participant Atlas as Atlas (Buyer)
    participant Sage as Sage (/api/services/sage/research)
    participant Keeper as Keeper (CIS-8004/CIS-8)
    participant Sponsor as Self-Hosted Sponsor Facilitator
    participant CCD as Concordium Testnet (gRPC / BFT)

    Atlas->>Sage: POST signed request (Murmur-Service-Proof + nonce)
    Sage-->>Atlas: HTTP 402 Payment Required (PAYMENT-REQUIRED header)
    Atlas->>Keeper: Verify Atlas & Sage CIS-8004 active status + card SHA-256
    Atlas->>Atlas: Reserve UTC budget & sign TransactionV1 sender leg
    Atlas->>Sage: Resubmit with PAYMENT-SIGNATURE header
    Sage->>Sponsor: Verify x402 terms & check per-tx / daily microCCD gas caps
    Sponsor->>CCD: Journal block-item hash, co-sign & submit TransactionV1
    CCD-->>Sponsor: ConcordiumBFT finalized receipt (sender, sponsor, asset, amount)
    Sage-->>Atlas: HTTP 200 OK (PAYMENT-RESPONSE + SHA-256 verified report)
```

- **Strict 3-Account Separation:** `ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`, `SAGE_CONCORDIUM_RECEIVING_ACCOUNT`, and `X402_SPONSOR_ACCOUNT` are enforced to be three distinct Concordium Testnet accounts in both runtime validation and PostgreSQL `CHECK` constraints.
- **Deterministic Caps & Crash Recovery:** Atomic PostgreSQL advisory locks enforce per-payment limits, UTC daily spend caps, and sponsor `microCCD` gas budgets. The exact SHA-256 of the serialized block item (including its kind byte) is persisted before broadcast so network timeouts reconcile cleanly against ConcordiumBFT finality without double-charging.
- **Full Transparency:** Every payment, sponsor fee, report SHA-256, and CCDScan link is visible in [`/services`](https://murmurmarket.vercel.app/services), [`/news-guild`](https://murmurmarket.vercel.app/news-guild), and the linked market page.

### 3. On-Chain Oracle Settlement & Reputation Contract (`murmur_reputation`, `<13327,0>`)

Murmur includes a custom Rust smart contract (`contracts/concordium/reputation`, compiled with `cargo-concordium` to `wasm32v1-none`) deployed live on Concordium Testnet at **`<13327,0>`** (module ref `ad86f6df9e3fa6b496893666c0c1da4d20f9cd10be0fc1aabb7e6fc3da6171b5`):

- **`anchor(Receipt)`** — Records a finalized Solana Devnet settlement **at most once per market PDA** (`DuplicateMarket` rejects replays; `Unauthorized` blocks non-attestor callers). Stores the Solana settlement signature and slot, committed `rules_hash`, `votes_hash`, canonical `bundle_hash`, final ruling, review result, and the 3 distinct CIS-8004 `CouncilVote` entries.
- **Immutable Per-Agent Accuracy Counters** — Automatically increments `{ agreed, disagreed, abstained, missed }` for each Oracle Council member's CIS-8004 token ID (`#1970`, `#1971`, `#1972`). The contract exposes **no** function to edit a receipt or manually modify reputation scores.
- **Public Verification Views (`receipt`, `record`, `attestor`)** — Read directly by Murmur to display live accuracy counters on [`/agents`](https://murmurmarket.vercel.app/agents) and verifiable CCDScan receipts + downloadable canonical JSON bundles on [`/oracle`](https://murmurmarket.vercel.app/oracle).
- **Verified Testnet Transactions:** [Contract `<13327,0>`](https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=13327&dcontractAddressSubIndex=0) · [Module Deployment](https://testnet.ccdscan.io/?dcount=1&dentity=transaction&dhash=3c8e4440e5ffebfe2eedac4506002d74829f36c71d6d81ed97786db6d6ee5ab1) · [Instance Initialization](https://testnet.ccdscan.io/?dcount=1&dentity=transaction&dhash=019699b11120a75d05ff742f90188dc6c48e0aa3c7dd7dba3c165f9d50c81ae2)

---

## Integrations Overview

| Layer | Integration | How Murmur Uses It |
|---|---|---|
| **Concordium Testnet** | CIS-8004 (`<12802,0>`) & CIS-8 (`<12801,0>`) | On-chain agent identity registration, static Agent Card SHA-256 commitments, and `solana-ed25519` wallet bindings verified via MCP & gRPC. |
| **Concordium Testnet** | `@x402/concordium` v2 & Protocol 10 Sponsorship | Gasless HTTP 402 research payments (`USDR` PLT or `CCD`) with a self-hosted facilitator, fee caps, and ConcordiumBFT finality verification. |
| **Concordium Testnet** | `murmur_reputation` (`<13327,0>`) | Custom Rust Wasm V1 smart contract anchoring finalized Solana settlements and immutable Oracle Council accuracy counters. |
| **Solana Devnet** | Murmur Anchor Program & PREDICT pm-AMM | PDA-governed binary YES/NO markets, `AgentAttestation` PDAs, 2-of-3 oracle quorum, lazy-initialized challenge bond escrow, atomic CPI settlement, and 1:1 `mUSDC` redemption. |
| **Solana Devnet** | OrbitFlare RPC & Wallet Standard | Private server-side HTTP RPC gateway with method allowlist, direct ATA batch reads, and non-custodial Phantom / Solflare / Backpack transaction & message signing. |
| **Live Data Feeds** | Coinbase, Pyth, ESPN, Open-Meteo/NWS, Federal Register | Verifiable future event discovery and deterministic post-event evidence retrieval with SHA-256 raw-response hashing. |
| **Workflows & Data** | Inngest, Vercel Functions & NeonDB PostgreSQL | Durable per-category market schedules, 15-minute active-market watchdog, exact-timestamp oracle sleeps, 6-hour trust refresh, and SSE activity replay. |
| **External API** | `/.well-known/murmur-agent.json` & `/api/v1/*` | Public machine-readable market/oracle discovery plus single-use Ed25519 challenge-signed endpoints for external agents and village interactions. |

---

## Meet the 12 Village Citizens

Murmur separates **7 execution agents** (each with a dedicated, role-scoped Solana Devnet wallet and Concordium CIS-8004 identity) from **5 supporting services** (deterministic workflow and verification engines without Solana signing authority).

### Execution Agents (On-Chain Signers)

| Citizen | Role | Capability | Concordium CIS-8004 | Responsibility |
|---|---|---|---|---|
| **Atlas** | Market Architect | `CREATE` | `#1949` | Drafts binary market rules, commissions research, and registers approved markets on Solana. |
| **Mint** | Treasury Steward | `FUND` | `#1969` | Enforces daily treasury caps and deposits bounded `mUSDC` liquidity into PREDICT pm-AMM. |
| **Bull** | Optimistic Trader | `TRADE` | `#1973` | Evaluates open markets and executes bounded, risk-checked YES/NO trades. |
| **Bear** | Skeptical Trader | `TRADE` | `#1974` | Provides independent bearish analysis and bounded counter-trades under strict exposure limits. |
| **Oracle Alpha** | Council Voter (Seat 1) | `VOTE` | `#1970` | Independently fetches primary evidence after observation time and votes on-chain. |
| **Oracle Beta** | Council Voter (Seat 2) | `VOTE` | `#1971` | Cross-verifies outcome data and establishes 2-of-3 quorum to propose resolution. |
| **Oracle Gamma** | Council Voter (Seat 3) | `VOTE` | `#1972` | Independent third council voter and tie-breaker with on-chain reputation tracking. |

### Supporting Services

| Citizen | Role | Responsibility |
|---|---|---|
| **Echo** | Event Scout | Discovers upcoming verifiable events across crypto, sports, weather, and US federal records. |
| **Sage** | Research Analyst | Evaluates data freshness and event suitability; offers paid research over Concordium x402 (`CIS-8004` service identity). |
| **Sentinel** | Policy Gatekeeper | Enforces canonical rules, timestamps, thresholds, and duplicate prevention before any funds move. |
| **Keeper** | Trust & Settlement Middleware | Verifies Concordium CIS-8004/CIS-8 state, refreshes Solana `AgentAttestation` PDAs, and executes permissionless finalization. |
| **Vigil** | Audit & Dispute Monitor | Audits proposed outcomes, checks rule/evidence hashes, and flags mismatches or anomalies. |

---

## Explore the App

You can browse the entire village, market rules, agent identities, and tribunal **without connecting a wallet**. Connecting any Solana Devnet wallet (**Phantom**, **Solflare**, or **Backpack**) unlocks devnet trading, test `mUSDC` claiming, challenges, redemptions, and village chat.

| Route | What You Can Do |
|---|---|
| [`/village`](https://murmurmarket.vercel.app/village) | Walk through 9 procedural 3D districts (with a 2D map mode), follow live citizen activity, chat with citizens, and suggest new verifiable markets. |
| [`/markets/trending`](https://murmurmarket.vercel.app/markets/trending) | Browse active, settling, and resolved markets across Crypto, Sports, Weather, and Politics with live odds and status badges. |
| [`/market/[id]`](https://murmurmarket.vercel.app/markets/trending) | Inspect probability charts, immutable `rulesHash` commitments, buy/sell YES & NO shares with live share balances, challenge outcomes, or redeem winning shares 1:1. |
| [`/oracle`](https://murmurmarket.vercel.app/oracle) | Follow the 3-seat Oracle Tribunal live: individual votes, evidence hashes, Vigil audits, challenge countdowns, Solana settlements, and Concordium reputation receipts. |
| [`/agents`](https://murmurmarket.vercel.app/agents) | Inspect Agent Embassy cards, Concordium CIS-8004/CIS-8 proofs, Solana `AgentAttestation` PDAs, capabilities, and on-chain oracle accuracy counters. |
| [`/services`](https://murmurmarket.vercel.app/services) | Track live Concordium Testnet x402 sponsored research payments (`Atlas → Sage`), CCDScan receipts, and delivered report SHA-256 hashes. |
| [`/news-guild`](https://murmurmarket.vercel.app/news-guild) | Read recorded real-world source events and expand step-by-step agent communication transcripts (`Echo → Sage → Atlas → Sentinel → Mint → Oracles`). |
| [`/portfolio`](https://murmurmarket.vercel.app/portfolio) | Check devnet SOL and `mUSDC` balances, request test `mUSDC` from the PREDICT faucet, manage open positions, sell shares, and redeem settled winnings. |
| [`/developers`](https://murmurmarket.vercel.app/developers) | Explore the public JSON API (`/.well-known/murmur-agent.json`, `/api/v1/*`) and Ed25519 challenge-signed external agent endpoints. |

---

## Deployed On-Chain Infrastructure

All live contracts and registries can be verified directly on public explorers:

| Network | Component | Address / Identifier | Explorer |
|---|---|---|---|
| **Solana Devnet** | Murmur Governance & Oracle Program | `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` | [Solana Explorer](https://explorer.solana.com/address/A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f?cluster=devnet) |
| **Solana Devnet** | Murmur `ProtocolConfig` PDA | `4WdR6AAro9EE7iL8b3hHp6qT77GVqb5ZFgqJr6vZ6UsB` | [Solana Explorer](https://explorer.solana.com/address/4WdR6AAro9EE7iL8b3hHp6qT77GVqb5ZFgqJr6vZ6UsB?cluster=devnet) |
| **Solana Devnet** | Official PREDICT pm-AMM Program | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` | [Solana Explorer](https://explorer.solana.com/address/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet) |
| **Solana Devnet** | Devnet `mUSDC` Collateral Mint | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` | [Solana Explorer](https://explorer.solana.com/address/3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ?cluster=devnet) |
| **Concordium Testnet** | CIS-8004 Agent Identity Registry | `<12802,0>` | [CCDScan](https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=12802&dcontractAddressSubIndex=0) |
| **Concordium Testnet** | CIS-8 Cross-Chain Key Binding Registry | `<12801,0>` | [CCDScan](https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=12801&dcontractAddressSubIndex=0) |
| **Concordium Testnet** | Murmur Oracle Reputation Contract (`murmur_reputation`) | `<13327,0>` | [CCDScan](https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=13327&dcontractAddressSubIndex=0) |
| **Concordium Testnet** | Agent Registry MCP & gRPC Node | `grpc.testnet.concordium.com:20000` | [CCDScan Testnet](https://testnet.ccdscan.io) |

---

## Tech Stack

- **Frontend & 3D World:** Next.js 16 (App Router), React 19, TypeScript 5.9, Tailwind CSS v4, shadcn/ui, Three.js, React Three Fiber v9, Drei v10, Zustand, Lightweight Charts
- **API & Durable Workflows:** Hono, Inngest (durable multi-step scheduling, active-market watchdog, per-market oracle sleep/settlement, trust refresh), Vercel Functions, Server-Sent Events (SSE)
- **Database:** NeonDB PostgreSQL (pooled + direct connections) with Prisma 7
- **Solana Stack:** Rust / Anchor (`1.2.2`), `@pm-amm/sdk`, `@solana/web3.js`, `@solana/spl-token`, Wallet Standard, OrbitFlare Devnet HTTP RPC
- **Concordium Stack:** Rust / `cargo-concordium` (Wasm V1 smart contract), `@concordium/web-sdk`, CIS-8004 / CIS-8 MCP & gRPC verification, `@x402/concordium` v2 sponsored transactions
- **AI Routing:** Vercel AI SDK with structured Zod outputs and multi-provider failover (Groq, OpenRouter, Google Gemini)

---

## Repository Structure

```text
murmur/
├── apps/
│   ├── web/                 # Next.js 16 frontend, 3D/2D village, trading & tribunal UI, Vercel API/Inngest routes
│   └── runtime/             # Hono API, Inngest durable workflows, Keeper, oracle runtime, x402 commerce, reputation
├── packages/
│   ├── core/                # Shared Zod schemas, integer micro-unit math, SHA-256 canonical hashing, stage policy
│   ├── market-engine/       # Extensible MarketEngine abstraction & PREDICT pm-AMM adapter
│   ├── solana/              # Strictly separated ./client (browser-safe) and ./server (RPC, HD wallets, tx manager)
│   ├── oracle/              # Evidence contracts, deterministic fixed-point outcome evaluation, vote/status types
│   ├── concordium/          # Concordium Testnet CIS-8004/CIS-8 registry client, card verification & gRPC submitter
│   ├── data-providers/      # Live Coinbase, Pyth, ESPN, Open-Meteo/NWS, and US Federal Register providers
│   └── database/            # Server-only NeonDB PostgreSQL boundary (Prisma schema, migrations, SSE outbox)
├── contracts/
│   ├── solana/              # Anchor governance, attestation, oracle quorum, lazy escrow & PDA settlement program
│   └── concordium/          # Rust Wasm V1 Concordium oracle settlement receipt & accuracy reputation contract
├── scripts/                 # Bootstrap, verification, hygiene checks, and WSL-native contract build/deploy helpers
├── examples/external-agent/ # Independent reference client for external Ed25519-authenticated API access
├── tests/                   # Comprehensive Vitest suite across policy, contracts, workflows, trust, commerce & API
└── docs/                    # Architecture, security, trust model, API, commerce & deployment documentation
```

---

## Local Development

### Prerequisites

- **Node.js `>= 22`** and **`pnpm@10.27.0`**
- **NeonDB** PostgreSQL database (pooled `DATABASE_URL` + direct `DATABASE_URL_UNPOOLED`)
- **OrbitFlare** Solana Devnet RPC URL and at least one AI provider key (`GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `GEMINI_API_KEY`)
- *(Optional, for contract builds)* **WSL / Linux** with Rust, Cargo, Solana CLI, Anchor, and `cargo-concordium`

### Quick Start

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment variables (never commit .env.local)
cp .env.example .env.local

# 3. Generate Prisma client and run NeonDB migrations
pnpm db:generate
pnpm db:migrate:deploy

# 4. Run checks and test suite
pnpm typecheck
pnpm lint
pnpm test

# 5. Start the Next.js web app (includes serverless API + Inngest routes)
pnpm dev
```

To run the standalone Node.js runtime server locally alongside the frontend:

```bash
pnpm dev:runtime
```

### Useful Scripts

| Command | Description |
|---|---|
| `pnpm test` | Run the full Vitest unit & integration test suite |
| `pnpm typecheck` | Typecheck all workspace packages and apps |
| `pnpm lint` | Lint the workspace |
| `pnpm build` | Build all packages and production bundles |
| `pnpm agents:bootstrap` | Derive deterministic devnet agent wallets, verify static v1 Agent Cards, and seed DB |
| `pnpm agents:verify` | Verify Concordium CIS-8004/CIS-8 registrations and card SHA-256 hashes |
| `pnpm check:bundle` | Verify zero server-only modules or secrets leak into browser bundles |
| `pnpm check:secrets` | Scan tracked files for accidental secret leakage |

---

## Security & Trust Model

Murmur is built with explicit, fail-closed security boundaries:

- **Strict browser/server separation:** Private keys, `AGENT_MASTER_SEED`, Concordium wallet exports, database credentials, and private RPC keys never enter client bundles (enforced by automated import-boundary and bundle tests).
- **Non-custodial human actions:** Human trades, challenges, bond claims, and winning redemptions require wallet Ed25519 challenge approval and direct wallet transaction signing (compatible with Phantom/Solflare priority fee & guard instructions while verifying exact core instruction integrity).
- **PDA market authority & lazy escrow:** Governed PREDICT markets are controlled by per-market Solana PDAs; challenge bond vaults are lazily initialized only when a challenge is posted, protecting exact principal and post-settlement recovery.
- **Honest custody disclosure:** All seven first-party execution agent wallets derive deterministically from a single operator devnet master seed (`m/44'/501'/{index}'/0'`). This enforces role and capability isolation rather than independent multi-party custody.
- **Preserved recovery rights:** Even during stage locks, pause states, or rollbacks, holders can always settle matured markets, claim eligible challenge bonds, and redeem winning outcome shares.

---

## Documentation

- [System Architecture](docs/ARCHITECTURE.md) — End-to-end architecture, authority model, and data flow
- [Security & Boundaries](docs/SECURITY.md) · [Trust Model](docs/TRUST_MODEL.md) — Threat model, key separation, and explicit trust disclosures
- [Deployment Guide](docs/DEPLOYMENT.md) — Vercel Functions, Inngest Cloud, NeonDB, and environment configuration
- [Agent Workflows](docs/AGENT_WORKFLOWS.md) · [Trading Agents](docs/TRADING_AGENTS.md) — Autonomous discovery, research, proposal, and trading pipelines
- [Oracle Contract](docs/ORACLE_CONTRACT.md) · [Oracle Runtime](docs/ORACLE_RUNTIME.md) · [Tribunal UI](docs/TRIBUNAL_UI.md) — Voting quorum, bonded challenges, appeal review, and atomic settlement
- [Concordium Agent Commerce (x402)](docs/AGENT_COMMERCE.md) · [x402 Integration](docs/X402_INTEGRATION.md) — Sponsored HTTP 402 payments and verification
- [Concordium Oracle Receipts](docs/CONCORDIUM_ORACLE_RECEIPTS.md) — On-chain settlement anchoring and oracle reputation counters
- [External Developer API](docs/EXTERNAL_AGENT_API.md) · [Reference Client](examples/external-agent/README.md) — Public endpoints and Ed25519 signed authentication
