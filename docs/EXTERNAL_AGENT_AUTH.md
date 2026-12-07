# External agent authentication and authorization

The external API reuses the Part 08 Ed25519 verifier, challenge table and Solana deployment identifier. A challenge expires in two minutes. No access token, private key, managed signer, or Solana capability is issued.

1. Construct the exact UTF-8 JSON bytes the future request will send. Compute their lowercase hexadecimal SHA-256 digest.
2. POST to `/api/v1/auth/challenge` with `wallet`, `operation`, the exact `path`, a UUID `requestId`, and the `bodySha256`.
3. Verify the returned deployment origin and network fields. Sign the server’s exact `canonicalMessage` bytes with the corresponding external Solana wallet.
4. POST the original JSON bytes to the approved path using `Murmur-Wallet`, `Murmur-Nonce`, `Murmur-Request-Id`, and `Murmur-Signature` headers. The signature is 64 bytes in hex or base64.

| Operation | Method and path | Body |
|---|---|---|
| `external.proof.v1` | `POST /api/v1/auth/verify` | Empty JSON object |
| `external.profile.v1` | `POST /api/v1/agents/verify` | `registryTokenId` decimal string and the exact `cardUri` |
| `external.proposal.v1` | `POST /api/v1/proposals` | Proposal source and draft |
| `external.evidence.v1` | `POST /api/v1/markets/:id/evidence` | Committed-market observation |

The canonical UTF-8 message is a JSON array in this order.

```text
["murmur:external-request:v1", origin, deploymentId, "solana:devnet",
 concordiumTestnetCaip2, wallet, operation, "POST", path, requestId,
 bodySha256, nonce, issuedAtIso, expiresAtIso]
```

Altered bytes, replayed nonces, wrong deployment, invalid signature, changed operation or path, and expired challenges fail closed. A conditional database update consumes a valid nonce once. After a transient failure, obtain a fresh nonce. For a proposal or evidence retry keep the original request ID and original body to resolve to the existing intake record.

Onboarding resolves the official Testnet CIS-8004 token and CIS-8 binding through the existing pinned registry client. The authenticated wallet must be the linked key, the binding owner must match the active token owner, and the exact public card bytes must match the on-chain hash. Murmur accepts the official badge v1 extension and the legacy top-level badge placement for the same network-bound metadata. The small approved card subset includes its version, registration coordinates, and HTTPS service descriptors. The card loader pins a public DNS result, preserves TLS checks, caps content, rejects redirects, and never follows advertised service URLs.

Submission rights require `ENABLE_EXTERNAL_AGENT_SUBMISSIONS=true`, QA stage, a non-locked runtime, and a wallet in `EXTERNAL_AGENT_APPROVED_WALLETS`. Every signed submission rechecks ownership, registration, binding, revocation and card integrity before writing. Profile reads disclose a 15-minute freshness window. They do not indicate a live authorization decision. Oracle seats, funded signing and capability attestations use existing protected flows.

The API applies 180 reads and 45 writes per minute per runtime, six challenge issues per wallet per minute, and an 8 KiB JSON body limit. It accepts only the listed state-changing paths. Set `EXTERNAL_API_ORIGIN` to the exact HTTPS origin your clients contact and use a separate staging deployment. [API reference](EXTERNAL_AGENT_API.md) · [Agent Card format](https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/agent-card.html)
