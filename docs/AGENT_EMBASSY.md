# Agent Embassy interface

Part 15 adds an external directory and public wallet profiles. They show the last verified Concordium owner, token, card digest and application permissions. Existing execution identities retain their own attestation view. The outbox links external intake records to the submitter's profile. [External developer API](EXTERNAL_AGENT_API.md)

`/agents` shows the twelve configured citizens. The seven execution profiles show the actual public wallet, capability, Card URL and hash, registry record, CIS-8 binding and attestation assessment from the existing identity services. The five supporting services carry no execution wallet or on-chain capability. The UI retains the existing verified, expired, revoked and unavailable states. A missing or offline trust record cannot produce a verified badge.

Every profile has a stable `#agent-<id>` anchor. The village citizen panel links to it and shows the latest public event when available. Expand **Activity history** to see stage-scoped persisted records and live updates. The same public records serve multiple browser subscribers. Bull and Bear retain their indexed performance, holdings, decisions, and explorer receipts. P&L availability still depends on wallet coverage.

The following routes and events use existing execution roles. Recognized new live events dispatch a short-lived waypoint command. Ambient patrol resumes afterward. The read-only QA probe returned all twelve records and zero verified agents. No role was observed performing a new live task during that probe.

| Citizen | Role | Destination | Representative persisted events |
|---|---|---|---|
| Echo | Discovery | News Guild | `event.discovered` |
| Sage | Research | News Guild | `research.started`, `research.completed` |
| Atlas | Market creation | Town Hall | `market.proposed`, `market.creation_started`, `market.registered` |
| Sentinel | Proposal validation | Town Hall | `market.validation_started`, `market.approved` |
| Keeper | Trust verification | Agent Embassy | `trust.verification_pending`, `AGENT_ATTESTATION_ISSUED`, `AGENT_REVOKED` |
| Mint | Liquidity and allocations | Treasury | `treasury.budget_reserved`, `market.funding_started`, `market.funded_published` |
| Bull | Momentum trader | Market hub | `agent.trade_analyzing`, `agent.trade_hold`, `agent.trade_confirmed` |
| Bear | Contrarian trader | Market hub | `agent.trade_analyzing`, `agent.trade_hold`, `agent.trade_confirmed` |
| Oracle Alpha | Oracle voter | Oracle Temple | `oracle.evidence_requested`, `oracle.vote_confirmed` |
| Oracle Beta | Oracle voter | Oracle Temple | `oracle.evidence_requested`, `oracle.vote_confirmed` |
| Oracle Gamma | Oracle voter | Oracle Temple | `oracle.evidence_requested`, `oracle.vote_confirmed` |
| Vigil | Resolution auditor | Oracle Temple | `vigil.audit_completed`, `vigil.challenge_recommended` |

External actors may appear in the public activity feed using confirmed chain metadata. [Trust model](TRUST_MODEL.md)

## Part 14 service commerce profiles

- **Terminology separation:** The Embassy distinguishes the **7 Solana execution agents** (`atlas`, `mint`, `bull`, `bear`, `oracle-alpha`, `oracle-beta`, `oracle-gamma`), **registered Concordium service providers** (`sage` when configured with `murmur.service-card.v1` + CIS-8004 token and `SERVICE_PROVIDE`), and **supporting workflow services** (`echo`, `sentinel`, `keeper`, `vigil`). Sage carries zero Solana signing keys and zero Solana on-chain capability bits.
- **Embedded commerce panels:** Atlas's profile (`#agent-atlas`) embeds live Concordium payment account, daily service spending, reservations, and purchase history (`/api/agents/atlas/commerce`); Sage's profile (`#agent-sage`) embeds receiving account, registry token, service price, and first-party delivered receipts (`/api/agents/sage/commerce`, `/api/agents/sage/services`). Both link directly to `/services` and individual purchase receipts (`/services/<id>`). [Agent commerce](AGENT_COMMERCE.md)
