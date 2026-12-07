# External API test evidence

| Endpoint | Authentication and required capability | Implementation status | Actual result |
|---|---|---|---|
| `GET /.well-known/murmur-agent.json`, `GET /api/v1/markets` | Public | Implemented. Hosted runtime URL pending. | Separate example process received HTTP 200 for both. The filtered fixture market list was empty. |
| `POST /api/v1/auth/challenge`, `POST /api/v1/auth/verify` | QA challenge is public. Verification requires the corresponding wallet signature. | Implemented. Hosted nonce persistence pending. | Separate-process proof returned HTTP 200 with local request ID `c79c57cb-084f-4fd2-9cc3-f8c37bf3df12`. Replay returned 409 and invalid signature returned 401. Tests also rejected altered bytes, another network or deployment, an operation mismatch, expired proof and concurrent nonce replay. |
| `POST /api/v1/agents/verify` | Wallet proof and current official owner, key and card relationship | Implemented. Live external registration and public card pending. | Local fixture checks verified the exact card hash and identity. Missing registration and wrong binding owner were rejected. |
| `GET /api/v1/agents` and external profile and activity routes | Public | Implemented. Hosted projection pending. | The Embassy page rendered against the local production build. Fixture intake preserved wallet attribution in the outbox. |
| `GET /api/v1/events/:id`, `POST /api/v1/proposals` | Event read is available in QA. Proposal needs wallet proof, approved QA profile and submit permission. | Implemented as review intake. Actual eligible event and approved external wallet pending. | Correctly signed unapproved proposal returned HTTP 403. Vitest accepted a valid fixture and recorded one review item across retries. It rejected a question that disagreed with the committed source. |
| `POST /api/v1/markets/:id/evidence` | Wallet proof and approved QA profile with evidence submit permission | Implemented as separate evidence intake. Governed live QA market pending. | Vitest accepted and attributed an observation fixture, and rejected an unapproved wallet, a revoked identity and a URL outside the committed source. |
| `GET /api/v1/markets/:id/quote` | Public with explicit input units | Implemented using the existing PREDICT adapter. Live quote requires a published, funded QA market. | Existing financial tests passed in the workspace suite. No live funded external trade. |
| `GET /api/services`, `GET /api/commerce/health` | Public discovery with no payment capability | Catalog enabled. External checkout unavailable. | Catalog, Protocol 10, testnet CCD/USDR and x402 header checks passed read-only. No finalized payment. |

Commands are `pnpm exec vitest run tests/part15-external-agent.test.ts` and `pnpm exec tsx scripts/verify-part15-http.ts`. The mock registry and store carry no live identity or payment claims. [API reference](../../EXTERNAL_AGENT_API.md) · [Blockchain evidence](PROOF_OF_INTEGRATION.md)

Chrome passed the desktop and 390px Developers route and the desktop Embassy external list against the local Next.js production build. The local API exposed no live verified external profiles, paid results or published markets.
