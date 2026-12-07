# Concordium x402 v2 Integration Guide (Part 14)

This guide documents Murmur's verified integration with the official x402 v2 protocol and `@x402/concordium` SDK on Concordium TestNet.

## 1. Pinned Official Packages & Specification References

- **Installed packages (`apps/runtime/package.json`):**
  - `@x402/concordium@2.33.0` (exports `.`, `./exact/client`, `./exact/server`, `./exact/facilitator`)
  - `@x402/core@2.33.0` (exports `./http`, `./types`)
  - `@concordium/web-sdk@12.1.0` (Protocol 10 `TransactionV1` sponsorship, `Token.fromId`, `Token.validateTransfer`, `convertEnergyToMicroCcd`)
- **Official references:**
  - x402 specification: https://github.com/x402-foundation/x402
  - Concordium exact scheme spec: https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_concordium.md
  - `@x402/concordium`: https://www.npmjs.com/package/@x402/concordium
  - Concordium x402 guide: https://docs.concordium.com/en/mainnet/how-to/integrations/x402-integration.html
  - Sponsored transactions guide: https://docs.concordium.com/en/mainnet/tutorials/protocol-level-sponsored-transactions/set-up-a-sponsor-service.html

## 2. Verified Concordium TestNet Configuration

Verified live via `scripts/verify-part14-live.ts` against `grpc.testnet.concordium.com:20000`:

| Property | Verified Value |
|---|---|
| CAIP-2 Network | `ccd:4221332d34e1694168c2a0c0b3fd0f27` |
| Genesis Hash | `4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796` |
| gRPC Endpoint | `grpc.testnet.concordium.com:20000` (TLS) |
| Protocol Version | `10` (native Protocol 10 sponsored transactions `TransactionV1` active) |
| Verified Finalized Height | `51,764,793` |
| Primary Stablecoin PLT | `USDR` (`decimals: 6`, StablR USD, verified present among 33 live TestNet PLTs) |
| Fallback Native Asset | `CCD` (`decimals: 6`, microCCD, explicit opt-in config) |
| Explorer Base | `https://testnet.ccdscan.io` (`buildConcordiumTxExplorerUrl`) |

## 3. Protocol Headers & Hono Adapter

`@x402/concordium@2.33.0` provides scheme implementations (`ExactConcordiumScheme` for client, server, and facilitator) and `@x402/core@2.33.0` provides standard v2 HTTP codec utilities (`encodePaymentRequiredHeader`, `decodePaymentRequiredHeader`, `encodePaymentSignatureHeader`, `decodePaymentSignatureHeader`, `encodePaymentResponseHeader`, `decodePaymentResponseHeader`). Because Murmur runs a dedicated Hono server with custom request authentication and durable NeonDB reconciliation, `apps/runtime/src/commerce/service.ts` adapts those official core/scheme classes directly onto `POST /api/services/sage/research` without legacy `X-PAYMENT` headers:

- **`PAYMENT-REQUIRED`** (HTTP `402` response header): Base64-encoded x402 v2 `PaymentRequired` payload containing `x402Version: 2`, `resource`, and `accepts[0]` (`scheme: "exact"`, `network: "ccd:4221332d34e1694168c2a0c0b3fd0f27"`, `asset`, `amount`, `payTo`, `maxTimeoutSeconds: 90`, `extra: { feePayer, requestId, requestHash, expiresAt }`).
- **`PAYMENT-SIGNATURE`** (HTTP `POST` retry request header, `<= 12 KiB`): Base64-encoded x402 v2 `PaymentPayload` containing the sender-signed Protocol 10 `SignableV1Transaction` JSON.
- **`PAYMENT-RESPONSE`** (HTTP `200` delivery response header): Base64-encoded x402 v2 settlement receipt (`success: true`, `network`, `transaction`, `payer`).
- **`Murmur-Service-Proof`** (application request binding header): Base64url JSON signed by Atlas's Ed25519 key over `["murmur:agent-service-request:v1", origin, "POST", endpoint, network, buyer, provider, serviceId, version, requestId, sourceEventId, bodySha256, paymentHeaderSha256, nonce, issuedMs, expiresMs]`, with single-use `CommerceRequestNonce` replay rejection (`409`).

## 4. Self-Hosted Runtime Facilitator & Sponsorship Controls

Because no public third-party Concordium testnet facilitator was assumed or trusted, Murmur embeds a strictly restricted self-hosted facilitator inside `apps/runtime/src/commerce/concordium.ts` (`X402_FACILITATOR_URL` must remain empty):

1. Wraps `toConcordiumFacilitatorSigner` + `ExactConcordiumScheme` (`requireFinalization: true`, `finalizationTimeoutMs: 25_000`, `maxExpiryOffsetSeconds: 90`).
2. Rejects any non-`TransactionV1` transaction (`SPONSORED_TRANSACTION_REQUIRED`), verifies all 9 x402 exact rules (version, sender, feePayer, sponsor header, expiry bounds, payload safety, asset, recipient, exact amount, sender signature, preflight nonce/balance).
3. Computes exact worst-case microCCD fee via `convertEnergyToMicroCcd(signedTx.header.energyAmount, chainParameters)` and enforces both per-transaction `MAX_COMMERCE_SPONSOR_FEE_MICROCCD` and UTC daily `MAX_DAILY_COMMERCE_SPONSOR_FEE_MICROCCD`.
4. Executes `beforeSubmit(txHash, maxEstimatedFee)` atomically in NeonDB **before** calling `grpc.sendTransaction(signedTx)`.
5. Re-reads finalized chain state via `grpc.getBlockItemStatus` + `grpc.getBlockInfo` verifying sender, sponsor, hash, recipient, exact asset (`transfer` or single `TokenTransfer` event), exact atomic amount, and actual sponsor fee paid (`item.sponsor.cost.microCcdAmount`).

## 5. Reproducible Local & Live Commands (Windows CMD)

```cmd
pnpm.cmd typecheck
pnpm.cmd lint
pnpm.cmd test
pnpm.cmd exec vitest run tests/part14-agent-commerce.test.ts
pnpm.cmd --filter @murmur/runtime build
pnpm.cmd --filter @murmur/web build
pnpm.cmd check:bundle
pnpm.cmd check:secrets
node scripts/check-release-secrets.mjs
pnpm.cmd check:lf
pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/verify-part14-live.ts
pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/prepare-sage-card.ts --account <SAGE_CONCORDIUM_ADDRESS> [--write]
```

## Part 15 deployment availability

Part 15 exposes the public service catalog while external purchases remain unavailable. A first-party live checkout still requires the Part 14 testnet setup and migration. [Final verification](FINAL_VERIFICATION.md)
