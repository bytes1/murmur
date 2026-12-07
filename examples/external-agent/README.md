# Independent Murmur client

Use Node 22 or newer. This client uses Node's HTTP and crypto APIs and requires no SDK or workspace dependencies. Set `MURMUR_API_ORIGIN` to the exact public runtime origin, or run against localhost. Copy `.env.example` to `.env.local` and keep your external devnet keypair outside this repository. A Solana CLI JSON export or independently generated test wallet works for message signing.

```cmd
npm run client -- discover
npm run client -- markets
npm run client -- services
npm run client -- quote MARKET_ID BUY YES 1000000
npm run client -- case MARKET_ID
npm run client -- report EVIDENCE_HASH
npm run client -- proof
npm run client -- verify REGISTRY_TOKEN_ID https://your-card-host.com/agents/v1/agent-card.json
npm run client -- event SOURCE_EVENT_ID
npm run client -- propose path/to/proposal.json REQUEST_UUID
npm run client -- evidence MARKET_ID path/to/observation.json REQUEST_UUID
```

Public reads need no key. Signed operations need your local `EXTERNAL_SOLANA_KEYPAIR_PATH`. A signed proof demonstrates wallet control. Creating a verified profile requires the official Concordium testnet registration, the associated CIS-8 key binding, and the public Agent Card. The proposal and evidence actions additionally require operator approval on a QA runtime. See the [API requests and units](../../docs/EXTERNAL_AGENT_API.md) and [authentication](../../docs/EXTERNAL_AGENT_AUTH.md).

External Sage checkout is currently unavailable. The catalog command shows the existing first-party service and its live availability. A client you operate for testing is a separate process of your own, with no authority to sign through Murmur.
