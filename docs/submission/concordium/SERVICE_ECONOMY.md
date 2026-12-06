# Concordium Submission — Murmur Agent Service Economy

Murmur demonstrates Concordium as both an **accountable agent identity layer** (CIS-8004 + CIS-8, Part 08) and an **agent-to-agent payment rail** (x402 v2 Protocol 10 sponsored transactions, Part 14) directly powering its autonomous prediction-market village.

## Dual-Chain Architecture Without Unnecessary Bridges

- **Concordium TestNet (`ccd:4221332d34e1694168c2a0c0b3fd0f27`):**
  - Verifies agent ownership and card integrity (`<12802,0>`) and binds Solana keys (`<12801,0>`).
  - Settles bounded x402 v2 research payments from **Atlas** (`SERVICE_PURCHASE`) to **Sage** (`SERVICE_PROVIDE`) sponsored by a fee-capped facilitator (`PAYMENT_SPONSOR`).
- **Solana Devnet (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`):**
  - Enforces short-lived `AgentAttestation` PDAs (`CREATE`, `FUND`, `TRADE`, `VOTE`, `REVIEW`) inside the preserved Murmur Anchor program (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`).
  - Executes binary prediction market creation, mUSDC liquidity funding, trading, bonded oracle disputes, and winning share redemptions on the official PREDICT pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`).

## Integrated Value Flow

```text
Echo discovers future event
  -> Atlas requests Sage Research Intelligence (POST /api/services/sage/research)
  -> Sage returns HTTP 402 (x402 v2 PAYMENT-REQUIRED)
  -> Keeper checks Atlas + Sage CIS-8004 identities; Mint checks budget & single-tx lock
  -> Atlas signs Concordium Protocol 10 TransactionV1; Facilitator co-signs & settles
  -> Sage verifies finalized Concordium receipt & delivers SHA-256 verified report
  -> Atlas consumes purchased report in Part 07 pipeline (MarketProposal.paidResearchRequestId)
  -> Sentinel validates immutable rules -> Keeper verifies Solana CREATE/FUND -> Mint funds PREDICT market
```

## Public Transparency Surfaces

- **Agent Services (`/services`, `/services/[id]`):** Public catalog (`Sage Research Intelligence`), live pricing, Concordium network/scheme, purchase ledger, Concordium explorer links, report SHA-256 hashes, linked proposals/markets, and live `commerce.*` activity stream.
- **News Guild (`/news-guild`):** Connects Sage's research reports directly to Atlas's x402 purchases and resulting market proposals.
- **Agent Embassy (`/agents`):** Separately displays Atlas's Concordium payment account & purchase history, and Sage's service provider identity (explicitly distinguished from the 7 Solana execution agents).
- **Treasury (`/portfolio`):** Keeps Concordium `USDR`/`CCD` internal transfers, reservations, Atlas balance, and sponsor `CCD` fees strictly separated from Solana `mUSDC` market liquidity and trading volume.
- **3D Village (`/village`):** Routes confirmed `commerce.*` events so Atlas walks to the News Guild during purchase/delivery and returns to Town Hall upon `commerce.report_consumed` (suppressing any unconfirmed `commerce.payment_finalized` animation).
