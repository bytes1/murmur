# Live village and Oracle Tribunal

## Stream and initial state

The Next.js client reads the Railway Hono runtime identified by `NEXT_PUBLIC_RUNTIME_URL`. On entry, it combines `/api/config`, `/api/agents`, and `/api/markets` with the persisted `/api/activity?limit=80` snapshot. The activity response supplies its stage and latest sequence watermark. The browser opens `/api/events?cursor=<watermark>` and accepts the server’s `caught_up` comment after persisted replay. The Hono service reads the existing Neon outbox. No database migration is required for Part 12.

The shared browser subscription accepts a frame only when its parsed ID agrees with the event’s sequence and configured stage. Sequence comparisons use integers without JavaScript floating-point conversion. The feed retains 100 events and deduplicates by the original event ID. Hono rereads a bounded recent overlap every 20 seconds to recover late DB commits that received an earlier sequence. Late records can enter the feed without replacing newer visual state. This overlap is a bounded recovery window. Transactions delayed beyond it require separate reconciliation.

The stream handles named events, chunk boundaries, heartbeats, exponential backoff and abort on a hidden tab or last unsubscribe. It catches up through bounded HTTP activity reads during retry. Snapshot and replay events refresh views without triggering animations or notifications. Private fields are excluded by an explicit outbox read allowlist. Public browser routes use the runtime’s existing CORS policy and stage. No credential enters the stream.

## Citizen and hub behavior

| Citizens | Destination |
|---|---|
| Echo and Sage | News Guild |
| Atlas and Sentinel | Town Hall |
| Keeper | Agent Embassy |
| Mint | Treasury |
| Bull and Bear | Registered market hub when category is available, otherwise Crypto District |
| Oracle Alpha, Beta, Gamma, and Vigil | Oracle Temple |

The village routes new recognized activity into the existing collision-aware waypoint controller. Each citizen has one current visual command. Duplicate and older commands are ignored and lower-priority work cannot interrupt a fresh confirmed, blocked, or failed activity. Those decisions time out automatically. Ambient patrols remain separately labeled, including when activity is unavailable. Follow mode centers the existing camera on the selected citizen while preserving orbit and zoom. Reduced-motion settings and the 2D map remain available. The market hub previews, live status, preparation guide, public event links, and recent activity are available without a wallet.

The stream is shared across the village, market pages, Tribunal, Embassy activity and research displays. Market query invalidation is coalesced for five seconds. The browser refreshes visible queries by HTTP as a secondary recovery route. Only recent live notifications are surfaced, one at a time. Unknown event types can appear in the feed without moving an avatar.

## Live handoffs and replay

Open **Live** in the 3D village or **Village activity** on the 2D map. Recent recorded steps identify the citizen and district, include public receipts and source evidence where available, and can be followed explicitly. **Watch next** follows the next fresh streamed update. **Replay last run** reads the newest recorded Inngest run and shows it one step at a time. The replay label and purple district highlights distinguish history from current activity. Reduced-motion settings start replay in manual mode.

Inngest records handoffs when the receiving step starts. Echo passes the source to Sage, Sage's assessment goes to Atlas, Atlas passes the draft to Sentinel for validation, and Atlas's registered market goes to Mint when funding begins. Older records can still appear as workflow steps. Sender and recipient cues require explicit actor IDs on the stored event. The activity panel links to the matching public source fingerprint in the News Guild. These views use the existing HTTP and SSE activity APIs and add no model calls.

Only fresh live events can create temporary speech bubbles. The overview shows up to two active cues, and street view includes more detail. District cards and both maps show active work. Replay uses the same labels and links, and shows a recorded stop reason when available.

## Transparency routes

- Open **Markets** in the village or visit **Town Hall** for configured discovery slots and stage-scoped run outcomes. Choose **Follow run** or **Follow market** to see recorded activity from discovery through execution. New live activity from that workflow can move the 3D camera to the relevant citizen. The schedule reflects deployment configuration, even if an Inngest schedule is paused in its dashboard.
- Open a citizen to read their latest recorded work and evidence. Evidence and transaction links come from public activity. Citizen interactions read stored records and do not issue model calls.
- **Oracle Temple** shows the observation countdown and confirmed votes for a governed case, with a link to the Tribunal. **Agent Embassy** shows Atlas's registry, wallet binding and Solana attestation receipts when available. The 2D map includes these previews, citizen panels and the market timeline.

- `/oracle` shows a stage-scoped queue of governed markets and displays chain state when available. Open `/oracle/<market-id>` for the case council, individual vote references, immutable rules, timeline, deadlines, and the existing Part 11 challenge, review, escrow and redemption controls. The case list is paginated and filters its current page.
- `/oracle/evidence/<sha256>` shows the stored canonical text and verifies its exact UTF-8 bytes with browser SHA-256. Documents are stage scoped. A matching commitment identifies the published document. Evidence provenance and source validity remain separate checks.
- `/agents#agent-<id>` links to one of the twelve citizens. Expand their recent public activity. Bull and Bear reuse indexed performance and holdings. Trust receipts and capabilities come from the existing Keeper and Concordium interfaces.
- `/news-guild` reads recorded source events, the latest workflow stage and links to their published markets. Treasury is accessible in the existing portfolio and shows the configured wallet, live balances and recent Mint operations when available.

The external wallet signs existing Part 11 transaction messages. The runtime validates the selected action, wallet, committed policy, deadlines and current upstream account. Case screens surface chain disagreement instead of reporting settlement. Part 12 never authorizes an agent, enables public trading, or changes the settlement policy.

## Handoff for later parts

Use `/village` for public activity, `/health` for runtime status, `/api/activity?limit=20` for a watermark, and `/api/events?cursor=<sequence>` for replay. Inspect `/api/research/reports`, `/api/markets`, `/api/tribunal/cases`, `/api/markets/<id>/resolution`, `/api/evidence/<sha256>` and `/api/agents/<id>` before recording a demonstration. The Part 11 workflow entry points in `HANDOFF.md` remain the only source of approved financial execution. Use a separate explicit public type and payload allowlist before adding x402 or external-agent events. Unknown actors remain feed-only. Do not represent isolated screenshot fixtures as a live QA session.

From Windows CMD run `pnpm exec tsx scripts/verify-part12-live.ts` for a read-only Hono/Neon snapshot and two replay sessions. Keep `NEXT_PUBLIC_APP_STAGE=qa` and `ENABLE_AUTONOMOUS_EXECUTION=false` until the documented live gates pass. [Release readiness](RELEASE_READINESS.md)

## Interface validation

| Interface | Desktop | Mobile | Actual data and limitations |
|---|---|---|---|
| Village and market hubs | Production Chrome fixture verified the canvas, four round trips, streamed event display and follow control | Wallet state and village return exercised at mobile width | Read-only replay reached live Neon. Live work animation awaits new persisted QA activity. |
| Tribunal | Case and evidence views passed with isolated fixtures | Case fits the tested 390-pixel viewport | Case directory read returned no governed QA markets. Real vote, appeal, bond and redemption actions retain existing contract gates. |
| Embassy | Profile and Bull/Bear performance fixture passed | Mobile wallet and existing responsive navigation passed | Live citizen count is 12 and verified count is 0. Individual revoked and expired display paths come from the existing identity renderer. |
| News Guild and treasury | Fixture source report and portfolio navigation passed | Portfolio passed at mobile widths | Live reports returned zero and the protocol treasury is uninitialized. |

Ten animation-frame intervals sampled in the desktop software-rendered Chrome fixture produced a 16.7 ms median. That sample reflects one test environment. Further mobile device and assistive-technology testing remains open.

## Part 14 live commerce synchronization

- **Outbox & SSE allowlist:** `packages/database/src/outbox.ts` allowlists `serviceRequestId`, `serviceId`, `buyerAgentId`, `serviceProviderId`, `concordiumTxHash`, `asset`, `amountAtomic`, `decimals`, and `reportHash` for `commerce.*` events (`service_requested`, `payment_required`, `payment_approved`, `payment_signed`, `payment_verifying`, `payment_pending`, `payment_finalized`, `payment_failed`, `payment_rejected`, `service_delivered`, `service_delivery_failed`, `report_consumed`, `reconciliation_required`). Raw signed payments and private credentials never enter the stream.
- **Village citizen routing:** Active `commerce.*` events route Atlas to `news-guild` alongside Sage; `commerce.report_consumed` routes Atlas back to `town-hall` to begin proposal generation. `commerce.payment_finalized` requires a valid 64-hex `concordiumTxHash` (`status === "confirmed"`) before dispatching a confirmed notice or animation; unconfirmed payment events are suppressed from finalized visuals.
- **Live commerce surfaces:** `/services` displays the service catalog and dedicated `commerce.` activity stream; `/news-guild`, `/agents`, and `/portfolio` automatically refresh via `useMarketEvents()` when `commerce.*` events arrive. [Agent commerce](AGENT_COMMERCE.md)
