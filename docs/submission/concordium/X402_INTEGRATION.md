# Concordium Submission — x402 v2 Protocol Integration

## Official Specification & Installed SDK Versions

- **x402 Protocol Version:** `2` (`exact` scheme, Concordium Protocol 10 sponsored `TransactionV1`)
- **Specification:** `https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_concordium.md`
- **Installed Packages (`apps/runtime/package.json`):**
  - `@x402/core@2.33.0`
  - `@x402/concordium@2.33.0`
  - `@concordium/web-sdk@12.1.0`

## Live Verified Concordium TestNet Parameters

- **gRPC Node:** `grpc.testnet.concordium.com:20000` (TLS)
- **CAIP-2 Network:** `ccd:4221332d34e1694168c2a0c0b3fd0f27`
- **Genesis Block Hash:** `4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796`
- **Verified Protocol Version:** `10` (native sponsored transactions active)
- **Verified Finalized Height:** `51,764,793`
- **Supported Assets:**
  - Primary PLT: `USDR` (StablR USD, `decimals: 6`, verified live on TestNet)
  - Explicit fallback: `CCD` (`decimals: 6`, microCCD)

## Sanitized HTTP 402 Payment Requirement Example

Initial authenticated `POST /api/services/sage/research` without `PAYMENT-SIGNATURE` returns HTTP `402 Payment Required` with the x402 v2 `PAYMENT-REQUIRED` header decoding to:

```json
{
  "x402Version": 2,
  "resource": {
    "url": "https://<runtime-origin>/api/services/sage/research",
    "description": "Sage Research Intelligence",
    "mimeType": "application/json"
  },
  "accepts": [
    {
      "scheme": "exact",
      "network": "ccd:4221332d34e1694168c2a0c0b3fd0f27",
      "asset": "USDR",
      "amount": "10000",
      "payTo": "<SAGE_CONCORDIUM_RECEIVING_ACCOUNT>",
      "maxTimeoutSeconds": 90,
      "extra": {
        "feePayer": "<X402_SPONSOR_ACCOUNT>",
        "requestId": "<64-hex-deterministic-request-id>",
        "requestHash": "<64-hex-canonical-terms-hash>",
        "expiresAt": "2026-12-07T00:05:00.000Z"
      }
    }
  ]
}
```

## Security & Trust Disclosures

- `POST /api/services/sage/research` is bound to Atlas via signed `Murmur-Service-Proof` (body hash, payment header hash, single-use nonce persisted in `CommerceRequestNonce`, 45s validity window) and rate-limited (`30 req/min`).
- The embedded self-hosted facilitator enforces `TransactionV1`, all 9 `@x402/concordium` rules, energy-to-microCCD fee caps, pre-broadcast `transactionHash` persistence, and post-finalization on-chain receipt matching.
- Sponsored transactions transfer network fee cost in CCD to `X402_SPONSOR_ACCOUNT`; fees are recorded separately (`sponsorFeeMicroCcd`) and never hidden or claimed free.
- x402 `exact` settlement does not provide atomic cross-chain fair exchange with Solana or guarantee LLM research accuracy; Sentinel continues independently validating all market proposals.
