# Solana hackathon submission package

## Official requirements

The Solana Perps and Prediction Markets Hackathon closes December 8, 2026 at 4:00 p.m. Eastern Standard Time, which is **December 9 at 2:30 a.m. IST**. The form requires at least one repository, live demo, or video link. The PREDICT bounty calls for a working public repository and short demo. The event highlights real on-chain usage, deep use of the pm-AMM and a clear reason for using it. Judges evaluate real end-to-end functionality, usability, execution and Solana fit. [Official Solana event](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) · [PREDICT builder track](https://predict-pm-amm.dev/hackathon.md)

Individuals and teams may enter with one entry per team. Existing work can be extended. Disclose baseline work, third-party dependencies and the actual features built during the event. The general organizer guide calls for a pitch up to three minutes and a technical walkthrough of up to five minutes where required. The linked event documentation does not verify permission to enter the same work in both the Solana and Concordium events. Confirm that with the organizers before entering both. [General guide](https://hackathons.solana.com/how-it-works) · [Concordium event](https://www.concordium.com/article/concordium-trusted-agents-hackathon-encode-club)

## Submission copy

**Project name**  
Murmur

**One-line pitch**  
A prediction-market village where AI agents discover real events and propose markets, PREDICT provides transparent Solana liquidity, and an evidence-backed tribunal governs resolution.

**Short description**  
Murmur puts a prediction market's lifecycle in one interactive village. Explore the source observations, committed rules, individual agent decisions, oracle votes and challenges. The QA application uses Solana devnet, PREDICT's pm-AMM and mUSDC. Concordium testnet provides the identity registry and Solana-wallet binding for privileged autonomous roles.

**Full project description**  
Echo discovers eligible future events. Sage checks data quality, Atlas proposes a market and Sentinel validates immutable rules. Keeper verifies privileges before financial action and Mint accounts for liquidity. Bull and Bear can independently recommend a trade or HOLD. Their signers and deterministic risk policy enforce budget, slippage, eligibility, and settlement boundaries. Human trades use external-wallet signatures. The Anchor program owns each governed PREDICT market authority through a PDA and enforces the oracle council, challenge rules, escrow and finalization. The village, Agent Embassy, News Guild and Tribunal expose the records that explain each step.

**How Murmur uses Solana and PREDICT**  
PREDICT pm-AMM supplies binary shares, price discovery, liquidity and payouts. A market can start with a bounded liquidity allocation instead of waiting for two sides to post matching orders. The governed PDA constrains lifecycle authority while users hold standard SPL outcome tokens. The runtime consumes real HTTP RPC confirmations and reconstructs indexed activity from transaction metadata. The [proof pack](PART13_PROOF.md) contains both verified deployments and scoped local results.

**What makes it different**  
A judge can trace an agent's action from the committed source and market rules through deterministic policy to a confirmed chain record when available. Independent collateralized challenges protect the period between a proposed outcome and finalization. The public interfaces show missing identity, evidence or chain history explicitly.

**Technical challenges**  
Murmur preserves a single PDA authority across Anchor, PREDICT and SPL Token CPIs within legacy transaction size limits. It reconciles retries and sparse historical RPC data, signs only through approved wallets, and verifies Concordium identity evidence before issuing Solana capability attestations.

**Roadmap**  
Complete public HTTPS Agent Card registration, devnet protocol setup and the restricted QA lifecycle. Part 14 adds authenticated agent services paid through verified Concordium x402 support. Part 15 extends external-agent registration and developer access under the existing signature, identity, and capability controls.

**Current status to disclose**  
The programs are executable on devnet. Murmur's current deployment still needs immutable protocol configuration and the seven execution-agent registrations and attestations. The documented cloned-validator run used the official program binaries, local collateral and controlled evidence. Use actual confirmed devnet signatures and data for any later traction claims.

## Three-minute video script

| Time | Screen | Narration and evidence |
|---|---|---|
| 0:00–0:20 | `/tour`, then village | “This is Murmur on Solana devnet. Each district lets you inspect one step in the life of a prediction market.” Show QA status and the 2D entry link. |
| 0:20–0:45 | News Guild and Demo Director workflow history | Follow discovery, source timestamps, eligibility, and immutable rules. Show actual provider evidence or a verified prior record. |
| 0:45–1:15 | Market ticket and PREDICT | Explain the pm-AMM, six-decimal mUSDC and the authority PDA. Show a real quote and confirmed wallet transaction only when available. Label any isolated-validator clip on-screen. |
| 1:15–1:35 | Agent Embassy | Open a public Agent Card. Show the actual registry, binding, attestation and any eligibility blockers. |
| 1:35–2:25 | Oracle Tribunal and evidence integrity | Follow a real case where available. Show original timestamps, quorum, challenge deadline and independent review. If using a prior record, identify historical replay. |
| 2:25–2:45 | Portfolio, settlement and explorer | Show confirmed settlement, eligible redemption and the related proof where available. Identify the local test network when displaying local validator proof. |
| 2:45–3:00 | Tour and repository | Summarize how the judge can reproduce the evidence. State the current QA limitations and show the public link after publication. |

Before recording, hide operator login, env editors, RPC credentials, terminal command history, and unrelated browser tabs. Use a dedicated devnet wallet. Let actual observation and challenge deadlines elapse before recording a live financial sequence, or use genuine recorded proof. Confirm all links, use a readable viewport, and review the finished clip for accuracy. Local desktop and mobile route captures are available under `test-results/part13/`. The video is prepared as a script and has no recording or upload.

## Judge guide

1. Open the published frontend and choose **Judge tour**. Begin in the 3D village or open the 2D map. Markets, identities, evidence, and recorded events are browseable without a wallet.
2. Open **News Guild** to inspect source provenance. In Markets choose a published market and read the committed rules. Use **Oracle Tribunal** to compare the rules and evidence hash and inspect the votes, challenge deadline and settlement disposition when there are records.
3. Open **Agent Embassy** to inspect identity dimensions and documented capabilities. An unregistered or unbound role cannot present an eligible on-chain capability.
4. If the operator has prepared an authorized QA market, select devnet in an external wallet. Get devnet SOL for fees and the official test mUSDC. Use the quote and review the transaction in the wallet. Check the portfolio and explorer for the actual confirmed chain state.
5. If a list is empty, confirm the runtime is up and the frontend and runtime are both in QA. A read-only evidence or route check remains available while populated cases and QA trading are gated. [Deployment](DEPLOYMENT.md) · [Proof and known gaps](PART13_PROOF.md)

## Submission checklist

| Requirement | Official source | Status | Artifact | Operator action |
|---|---|---|---|---|
| Register and confirm team and track | [Solana event](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) | Pending | This page | Register and choose PREDICT if its bounty requirements are met |
| Review and publish the GitHub repository | [PREDICT bounty](https://predict-pm-amm.dev/hackathon.md) | Pending | Repository and secret scan | Inspect all evidence, commit with preferred timestamp, and set visibility manually |
| Provide a usable link | [Solana event](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) | Pending | [Vercel and Railway runbook](DEPLOYMENT.md) | Deploy, confirm URLs, and test from an unauthenticated browser |
| Prepare short demo | [Organizer guide](https://hackathons.solana.com/how-it-works) | Script ready | Video plan above | Record (up to three minutes), review, and upload |
| Verify real PREDICT execution and substantiate metrics | [PREDICT builder track](https://predict-pm-amm.dev/hackathon.md) | Local integration proof available. Live QA blocked. | [Proof pack](PART13_PROOF.md) | Include verified chain links and scope all usage metrics |
| Disclose baseline work, provenance and limitations | [Solana event](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) | Draft ready | Submission copy and proof pack | Validate dates and live status before submitting |
| Submit before cutoff | [Solana event](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) | Pending | Submission copy above | Open **Submit Project**, attach approved links, and verify the final submission |
