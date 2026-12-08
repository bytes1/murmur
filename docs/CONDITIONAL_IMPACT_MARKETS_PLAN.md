# Murmur conditional impact markets implementation plan

## Decision

Build conditional impact markets as a separate Murmur product at `/impact-markets`, with its own market listings, instruments, positions, funding limits, and rollout switch. Use the existing PREDICT pm-AMM for the **event odds**. For full conditional price exposure, build separate **YES-world and NO-world impact markets** that consume the event result. Existing Murmur markets can be linked as a parent only when their immutable rules, timing, and settlement authority are compatible.

PREDICT can create, trade, settle, and redeem binary markets using its existing mUSDC on Solana Devnet. Its documented settlement chooses a winning YES or NO token. Separate binary pools can trade joint outcomes, but cannot by themselves settle a position at an asset price or return inactive-world collateral. PREDICT's multi-outcome grouping also uses binary legs, so it does not supply those payout rules. [PREDICT Devnet builder kit](https://predict-pm-amm.dev/hackathon.md)

## Product mechanics

Each group links a binary event to separate asset markets for each outcome. An impact position takes cash-settled exposure to the asset price in the selected world. The proposed escrow returns committed margin when that world is inactive. The trading ticket shows the applicable fees and payout terms before the user signs.

## First product slice

Start with one measurable Devnet event and one asset. Example group:

| Market | Instrument | Settlement |
| --- | --- | --- |
| Will BTC/USD finish above the committed threshold? | Parent PREDICT binary | Murmur oracle finalizes event **A** from a committed BTC/USD candle. |
| SOL/USD if BTC finishes above the threshold | Separate YES-world SOL impact market | If **A** is YES, settle against the committed SOL/USD candle. Otherwise apply the inactive-world payout. |
| SOL/USD if BTC finishes at or below the threshold | Separate NO-world SOL impact market | If **A** is NO, settle against the same SOL/USD candle. Otherwise apply the inactive-world payout. |

Keep one verified parent link per group and one independent instrument per `(group, asset, world)`. Display both outcome worlds, the market question, open and close times in UTC, reference feed, payout terms, and explorer links. Show parent odds and each impact instrument's quote separately. An empty world shows available liquidity or no quote. Never derive an impact price from event odds.

## Phased build

### 1. Confirm compatibility and deliver the separate section

- Verify the exact deployed PREDICT program, pinned SDK, mUSDC mint, and Murmur authority mode. Exercise a parent market and two independent child test markets through create, fund, trade, finalize, and claim. Verify missing-data and cancellation paths against the deployed program before documenting any reclaim behavior.
- Add indexed group and instrument records with stable identities, an immutable rules hash, parent and child addresses, stage, time bounds, price feed and selection policy, and confirmed publication and settlement references. Use additive Neon migrations and stage-scoped read routes. Reuse the existing quote, wallet, explorer, and portfolio components where their payout semantics match.
- If an earlier PREDICT-only demo is useful, ship two explicitly labeled **scenario thresholds**. With **B** defined as SOL clearing a committed threshold, the child questions are `A AND B` and `NOT A AND B`. Each is a separate binary with its own pool, collateral and rules. Once eligible evidence resolves the predicates, the inactive branch resolves **NO**. A child's **NO** position therefore also wins when its parent world is inactive. Show joint-event prices and the ordinary binary payout in the ticket. Do not present these as conditional SOL prices or promise an inactive-branch refund. Skip this demo on the path to full impact markets if users only want price exposure.

### 2. Build bounded impact markets alongside PREDICT

- Implement a separate Solana Devnet Anchor program for impact groups, world books, matched positions, escrow, settlement and claims. PREDICT still supplies the parent. Use an audited on-chain adapter for Murmur's finalized parent record and matching upstream market, with checks for owners, program IDs, market address, rules hash and authority. Read the finalized outcome on-chain. Keep Neon as an index and workflow store.
- Start with direct mUSDC escrow, matched long and short orders, isolated position collateral, capped price ranges, and no leverage. Match at a published entry price. For each matched pair pre-fund the largest possible loss for each side over the immutable range. In the active world transfer signed P&L of `quantity × (bounded settle price − entry price)` from the losing side's margin to the winner. Each side claims its initial margin plus or minus that P&L. An inactive world returns each position's committed margin under this proposed design. An explicitly authorized void, as defined in the committed rules, returns escrow. Publish fee and rounding treatment before opening.
- Freeze new trades before the event observation and capture the exact committed asset observation even if event finality is delayed by a challenge. Require a finalized matching event outcome and qualifying price evidence before active-world settlement. Missing evidence, disputed outcomes, and provider gaps go to the published escalation and timeout rules. Claims must be idempotent and remain available after pauses. A second confirmation transaction must never pay the same entitlement twice.
- Keep initial quoting and fills simple. Use explicit funded orders or a controlled test liquidity provider. Leave transferable universe currencies, an impact AMM, leverage, and secondary exits for a later design phase. Add those only after testing payout accounting, price formation, unwind behavior and liquidity requirements independently.

### 3. Integrate Murmur agents and test the rollout

- Give conditional impact markets their own launch flag, QA limits, audit events, and proposal route. In the village, Atlas drafts a group, Sage checks the event and price feeds, Sentinel commits the exact rules, Keeper verifies authority, and Mint reserves per-group liquidity. Keep launch and settlement deterministic. The model cannot choose a result or bypass a treasury check.
- Register each instrument separately and publish the group only when all intended instruments and liquidity are verified. Persist idempotency by group and instrument. Reconcile partial funding and creation retries without duplicate deposits. Portfolio and market pages distinguish expiry, observation, dispute, finality, and claim availability.
- Start with one group, two wallets, and a small agreed Devnet budget. For the PREDICT-only option, budget three independent pools plus account rent and fees. For the impact program, budget the parent pool plus matched collateral in each world, escrow rent, and fees. Use the repository's existing Devnet RPC and configured treasury policy. Concordium Testnet can later anchor settlement receipts without being a dependency for payout.

## Acceptance gates

| Gate | Required evidence |
| --- | --- |
| Product separation | Dedicated impact market routes and instruments. Existing standard markets and positions still work. |
| PREDICT parent | Devnet signatures for create, fund, trade, finalized event outcome, and claim under the recorded authority mode. |
| Active and inactive worlds | Test both possible winners. Prove equal and opposite P&L in the active world, exact inactive-world margin return for the escrow design, and the disclosed treatment of fees. |
| Oracle and solvency | Test bound checks, stale or missing prices, invalid parent records, finality delays, rounding, cancellations, overflowing amounts, and aggregate escrow coverage under every allowed payout. |
| Recovery | Test duplicate creation, partial funding, concurrent fills, repeated claims, and a challenge that changes the provisional event outcome. Verify replay and pause behavior before opening the next group. |

**Recommended implementation order** is the separate section and one governed parent first, then the bounded impact escrow. Choose the joint-threshold demo only if the first release needs trades entirely on PREDICT. This plan makes no deployment or configuration changes.
