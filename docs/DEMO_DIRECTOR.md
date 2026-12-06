# Demo Director

Open `/admin/demo` on the QA frontend. The public `/tour` links directly to the village, 2D map, markets, Agent Embassy, News Guild, Oracle Tribunal, and portfolio. The district links use the existing village camera and navigation.

## Operator setup

1. Keep both deployments on `NEXT_PUBLIC_APP_STAGE=qa` and keep `ENABLE_AUTONOMOUS_EXECUTION=false`.
2. Set `ENABLE_DEMO_DIRECTOR=true` on the QA runtime. Set a high-entropy `ADMIN_API_SECRET` in the runtime's secret store and set `RUNTIME_ALLOWED_ORIGIN` to the exact frontend origin. Start with one runtime replica for operator sessions. [Deployment runbook](DEPLOYMENT.md)
3. Sign in at `/admin/demo` using the operator credential. The runtime exchanges it for a single-session bearer token with a 15-minute expiry. The browser keeps the token in memory. Logout or a runtime restart invalidates the session. Browser requests require the configured origin, and the runtime bounds the request size and rate.
4. Review the boot state, seven release gates, and chain status before opening the QA execution tab. The credential authorizes requesting a predefined workflow. The requested workflow still checks its stage, configuration, financial rules, identity, and chain state.

## Modes

| Mode | What to look for |
|---|---|
| Live observation | Current activity and stream status. The shared village activity subscriber reconnects and replays missed events. |
| Authorized QA execution | Six walkthroughs and allowlisted triggers. A request UUID and persistent QA task correlate the operator's request and downstream job. The worker atomically claims a queued task. An interrupted dispatch that may already have reached a downstream service is marked for reconciliation. |
| Historical replay | An authenticated read of up to 100 stored activity events for a published, non-smoke QA market. It preserves timestamps and evidence hashes and checks recorded signatures on Solana devnet. Missing RPC history is labeled unverified. Replay data stays outside the live activity store. |

`QUEUED`, `RUNNING`, and `DISPATCHED` refer to the Demo Director request. `HANDLED` means the called service returned. Consult the underlying task, market, and devnet signature for the financial result. If the operator retries an unchanged request from the form, the same request ID selects the original run. A separately initiated request still goes through the downstream workflow's own idempotency, authorization and intent reconciliation.

Workflow requests expire after two minutes or at session expiry, whichever is earlier. The recovery job requeues unclaimed requests within that window. Stale claimed requests require reconciliation. Keep the live oracle and transaction recovery services running when changing the operator view or disabling Demo Director.

## Walkthroughs

| Scenario | Start here | Verify the result |
|---|---|---|
| Birth of a market | Run Echo discovery, select a due pipeline task and resume it if eligible. Echo, Sage, Atlas, Sentinel, Keeper and Mint share the existing durable pipeline. | Compare the source report, proposal, authorization, treasury allocation, creation and funding records. Open the published market in the village. |
| Autonomous traders | Run Bull and Bear analysis independently. Inspect the decision state before requesting an eligible QA trade. | Show a real HOLD, a policy rejection, or a finalized swap. Refresh the existing index checkpoint and inspect the trade ledger. |
| Human participation | Open a published QA market and approve an eligible test trade with an external Wallet Standard wallet. | Compare the wallet signature with on-chain trade and portfolio balances. |
| Oracle resolution | Let the observation timestamp pass. Request eligible evidence and a council evaluation, then inspect the Tribunal. | Check evidence hash, vote, quorum, and original challenge deadline. If due, request keeper processing and verify the upstream PREDICT settlement and redemption eligibility. |
| Challenge and independent review | Use an existing legitimately disputed QA market or approve a genuine challenge with an external wallet. | Verify the posted bond, independent review and evidence, settlement, and bond entitlement. Use the isolated validator for deliberate adversarial cases. |
| Verifiable agent identity | Open the Embassy, inspect the registry and key binding, then request reverification or a configured refresh. | Check Agent Card bytes, owner-backed CIS registration, capability and attestation expiry. |
| Agent commerce (Part 14) | Open `/services` and select the `Agent commerce` scenario in Demo Director (`commerce_purchase`) for a discovered future event awaiting research. | Inspect the x402 v2 quote, finalized Concordium TestNet transaction link, sponsor microCCD fee, delivered report SHA-256 hash, and resulting `MarketProposal` (`paidResearchRequestId`). Requires `AGENT_RESEARCH_MODE=paid` and `ENABLE_AGENT_SERVICE_PAYMENTS=true` on QA; never bypasses identity or spending limits. |

Save a scenario to persist it independently of the browser session. After signing in again, resume the same walkthrough and its workflow history. Bind an oracle or challenge scenario to a published QA market to see its observation, challenge or review deadline. Use the Tribunal for the current chain details. Each step is requested separately. Closing a walkthrough blocks unclaimed steps associated with it. Dispatched steps and legitimate settlement or recovery continue through their existing services.

Human signatures and an independent review still require their respective external wallets. The current QA environment has no governed markets or verified execution identities for a live walkthrough.

## Verification

`pnpm exec vitest run tests/part13-demo-director.test.ts` covers credentials, allowed origin, expiry, logout, rate limits, strict request parameters and the read-only replay boundary. Run `pnpm exec tsx scripts/verify-part12-live.ts` for the separately scoped real QA outbox and stream check. Current deployment and chain receipts are in the [Part 13 audit and proof pack](PART13_PROOF.md).
