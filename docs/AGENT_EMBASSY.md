# Agent Embassy interface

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

External actors may appear in the public activity feed using confirmed chain metadata. Adding accounts, permissions, new avatar routes or x402 operations remains work for later parts. [Trust model](TRUST_MODEL.md)
