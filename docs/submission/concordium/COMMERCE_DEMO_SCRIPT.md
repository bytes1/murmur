# Concordium Submission — Agent Commerce Demo Script

This walkthrough demonstrates Murmur's Concordium TestNet x402 v2 agent-to-agent commerce flow without fabricating transactions or bypassing identity/budget gates.

## Pre-Demo Verification Checklist

1. Confirm `NEXT_PUBLIC_APP_STAGE=qa` and `ENABLE_AUTONOMOUS_EXECUTION=false` on both Vercel and Railway.
2. Confirm `pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/verify-part14-live.ts` reports `liveTestnetPaymentReady: true` (Protocol 10 TestNet connected, `USDR` or `CCD` funded on Atlas, `CCD` funded on Sponsor, Atlas + Sage registered on CIS-8004 `<12802,0>`, migration `20261207130000_agent_commerce` applied).
3. Confirm `AGENT_RESEARCH_MODE=paid`, `ENABLE_AGENT_SERVICE_PAYMENTS=true`, and `ENABLE_DEMO_DIRECTOR=true` on the QA runtime.

## 3-Minute Live Walkthrough

1. **Open Agent Services (`/services`, no wallet required):**
   - Show **Sage Research Intelligence** advertised on `ccd:4221332d34e1694168c2a0c0b3fd0f27` (`x402 v2 exact`), fixed atomic price, configured asset (`USDR` or `CCD`), and Sage's CIS-8004 registry token reference.
2. **Open Agent Embassy (`/agents#agent-atlas` and `/agents#agent-sage`):**
   - Show **Atlas's** Concordium payment account, CIS-8004 registration + CIS-8 Solana binding, and daily service spend cap.
   - Show **Sage's** separate Concordium service provider identity (`SERVICE_PROVIDE`) with zero Solana signing keys or on-chain Solana voting/creation capabilities.
3. **Open QA Demo Director (`/admin/demo`) -> `Agent commerce` scenario:**
   - Sign in with operator session (`ADMIN_API_SECRET`).
   - Run `discover` (if no discovered future event is queued) to ingest a live Coinbase/NWS future `SourceEvent`.
   - Select the eligible discovered event and trigger **`Authorize eligible Sage research purchase`** (`commerce_purchase`).
   - Expand **Concordium commerce, quotes and deliveries** to inspect the persisted x402 v2 quote (`x402Version: 2`, `scheme: exact`, `payTo`, `feePayer`, `requestHash`, expiration).
4. **Watch Live Village & Finalization (`/village` & `/services/<requestId>`):**
   - Atlas walks to the **News Guild** as `commerce.payment_signed` / `commerce.payment_pending` arrive via SSE.
   - Once ConcordiumBFT finalizes (~10s), `commerce.payment_finalized` (`status: confirmed`) emits with the real 64-hex Concordium transaction hash.
   - Click **Finalized Concordium payment** to open `https://testnet.ccdscan.io/?dcount=1&dentity=transaction&dhash=<txHash>` showing sender (Atlas), recipient (Sage), exact asset transfer, and separate sponsor account fee.
5. **Inspect Delivered Report & Resulting Market Proposal (`/news-guild` & `/portfolio`):**
   - Show the SHA-256 `reportHash` linked to the delivered report and resulting `MarketProposal` (`paidResearchRequestId`) as Atlas walks back to **Town Hall** (`commerce.report_consumed`).
   - If Solana QA execution gates are also satisfied, continue through Sentinel/Keeper/Mint to show the published Devnet PREDICT market link alongside the Concordium payment proof.
   - Open **Treasury (`/portfolio`)** to show Concordium first-party transfers, reserved budget, Atlas balance, and sponsor CCD fees strictly separated from Solana mUSDC market liquidity.
