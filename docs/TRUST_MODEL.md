# Murmur Cross-Chain Agent Trust Model (Part 08)

## External identity and intake

External profiles verify the owner, active token, CIS-8 key and exact Agent Card against the pinned Concordium testnet registry. The one-time proof names the request bytes and deployment. Independent QA permissions control intake. An approved profile receives zero managed Solana capabilities. External observations and candidates remain separate from protocol votes, treasury authorization and market creation. [External authentication](EXTERNAL_AGENT_AUTH.md)

## Demo Director operator boundary

The runtime permits a QA operator with a valid session to request predefined workflows. A stored Demo Director request authorizes dispatch within its short validity window. Identity, financial risk, market stage, oracle evidence, deadline and signer checks remain in the respective workflow services and on-chain program. Closing a walkthrough stops its unclaimed steps. Independently reconciled trades, settlements, bond recovery and redemptions continue under existing authority. Historical replay is read-only and marks unavailable transaction history as unverified. [Demo Director](DEMO_DIRECTOR.md)

## 1. Purpose and Honest Trust Scope

Murmur combines **Concordium TestNet** identity accountability with **Solana Devnet** execution enforcement:

1. **Concordium TestNet (`ccd:4221332d34e1694168c2a0c0b3fd0f27`)** anchors each execution agent to an accountable Concordium owner account via:
   - **CIS-8004 Agent Registry (`<12802,0>`)** — mints a non-fungible agent identity token referencing the agent's public HTTPS v1 Agent Card URI and exact raw-byte SHA-256 hash.
   - **CIS-8 External Key Registry (`<12801,0>`)** — records a cryptographic `solana-ed25519` proof over the canonical `CIS-8/v1/canonical` preimage binding the agent's Solana Devnet Ed25519 public key (`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1w`) to the same Concordium owner account.
2. **Keeper Trust Service (`apps/runtime/src/agents/keeper.ts`)** verifies finalized Concordium registry state, CIS-8 external key binding, SSRF-hardened exact-byte HTTPS Agent Card integrity, and boot-time HD wallet derivation before issuing or refreshing short-lived Solana attestations.
3. **Murmur Governance Program (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`)** is deployed and executable on Solana devnet (slot `530180016`, `ProgramData` `6wqQwG4c6HmtedeLgZDFyMWMpyAS1VpPYpy8z8XZL87S`, upgrade authority `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R`) and enforces active `CREATE`, council `VOTE`, and attested `REVIEW` attestations on-chain. `ProtocolConfig` initialization and live devnet attestations remain pending real immutable treasury, attester, and appeal-authority configuration.

### Mandatory Disclosures

- **Custody model.** All seven execution wallets share one operator-controlled SLIP-0010 seed. Compromise of that seed compromises every derived execution wallet. Wallet separation provides role-specific accounting and auditability.
- **Verification Scope:** Concordium CIS-8004/CIS-8 verification proves owner accountability, card integrity, and wallet binding. It does **not** guarantee model prediction accuracy, trading profitability, or error-free external data feeds.
- **Testnet / Devnet Only:** All operations use Concordium TestNet and Solana Devnet (`mUSDC` test collateral) with zero real-world monetary value.

---

## 2. Citizen Classification & Least-Privilege Capability Matrix

| Citizen | ID | Kind | HD Index | Assigned Capability | Bitmask | Concordium Registration |
| --- | --- | --- | --- | --- | --- | --- |
| Atlas | `atlas` | `execution_agent` | `0` | `CREATE` | `1` (`1 << 0`) | Required for execution |
| Mint | `mint` | `execution_agent` | `1` | `FUND` | `2` (`1 << 1`) | Required for execution |
| Bull | `bull` | `execution_agent` | `2` | `TRADE` | `4` (`1 << 2`) | Required for execution |
| Bear | `bear` | `execution_agent` | `3` | `TRADE` | `4` (`1 << 2`) | Required for execution |
| Oracle Alpha | `oracle-alpha` | `execution_agent` | `4` | `VOTE` | `8` (`1 << 3`) | Required for execution |
| Oracle Beta | `oracle-beta` | `execution_agent` | `5` | `VOTE` | `8` (`1 << 3`) | Required for execution |
| Oracle Gamma | `oracle-gamma` | `execution_agent` | `6` | `VOTE` | `8` (`1 << 3`) | Required for execution |
| Echo | `echo` | `supporting_service` | — | None | `0` | Not registered (no signing key) |
| Sage | `sage` | `supporting_service` | — | None | `0` | Not registered (no signing key) |
| Sentinel | `sentinel` | `supporting_service` | — | None | `0` | Not registered (no signing key) |
| Keeper | `keeper` | `supporting_service` | — | None | `0` | Not registered (no signing key) |
| Vigil | `vigil` | `supporting_service` | — | None | `0` | Not registered (no signing key) |

### Conflict-of-Interest Rules

- Oracle council agents (`oracle-alpha`, `oracle-beta`, `oracle-gamma`) hold `VOTE` (`8`) exclusively and are permanently barred from `CREATE`, `FUND`, and `TRADE`.
- Supporting services (`echo`, `sage`, `sentinel`, `keeper`, `vigil`) never hold Solana signing keys, never receive Concordium execution tokens, and never receive Solana `AgentAttestation` PDAs.

---

## 3. Multi-Dimension Verification Lifecycle

Keeper tracks and persists independent trust dimensions in NeonDB (`Agent` and `TrustVerification`):

1. **Boot Identity Integrity:** Derived Solana wallet and committed static v1 Agent Card SHA-256 match NeonDB `Agent` row (`verified_ready` required; mismatches lock signing at boot).
2. **Concordium CIS-8004 Registry Status:** `ACTIVE`, `REVOKED`, `UNREGISTERED`, `PENDING`, or `UNAVAILABLE` on `<12802,0>`.
3. **Owner verification.** The token owner and CIS-8 binding owner must both match the configured Concordium account. Neon stores a domain-separated SHA-256 commitment to the public owner address in the verification record. Public routes omit the owner address and private identity details.
4. **Deployed Agent Card Integrity:** SSRF-safe HTTPS fetch of `<NEXT_PUBLIC_APP_URL>/agents/<id>/v1/agent-card.json` pinning global IPv4 resolution, enforcing a 64 KiB cap, computing SHA-256 over exact raw response bytes **before** JSON parsing, and validating `AgentCardV1Schema` + EIP-8004/A2A metadata.
5. **CIS-8 External Key Binding:** `agent_by_external_reference` (`<12801,0>`, `solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1w`, `ed25519`, `solana-ed25519`) resolves back to the exact same CIS-8004 `tokenId`.
6. **Solana `AgentAttestation` PDA:** Derived at `["agent_attestation", wallet]`, verified against Solana `SysvarC1ock` chain time, matching `identityHash`, `registryCommitment`, `capabilityMask`, `active == true`, and `expiresAt > now`.

---

## 4. Solana Attestation Commitments, Freshness & Key Isolation

- **Domain-Separated Identity Commitment (`apps/runtime/src/agents/attestations.ts`):**
  - `identityHash`: canonical JSON SHA-256 over `{ domain: "murmur.agent-identity.v1", deployment: "murmur:solana:devnet:A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f", network: "ccd:4221332d34e1694168c2a0c0b3fd0f27", registry: "<12802,0>", keyRegistry: "<12801,0>", agentId, tokenId, ownerHash, cardHash, wallet }`.
  - `registryCommitment`: canonical JSON SHA-256 over `{ domain: "murmur.agent-registry.v1", deployment, network, registry, keyRegistry }`.
- **Bounded Windows:**
  - `AGENT_VERIFICATION_MAX_AGE_SECONDS` = `300` (5 minutes default).
  - `AGENT_ATTESTATION_TTL_SECONDS` = `1800` (30 minutes default).
  - `AGENT_ATTESTATION_REFRESH_SECONDS` = `600` (renews only when remaining lifetime drops below 10 minutes, preventing transaction spam).
- **Attester Key Separation:**
  - `ATTESTER_PRIVATE_KEY` is a dedicated server-only keypair matching `ProtocolConfig.attester`.
  - Keeper explicitly rejects `ATTESTER_PRIVATE_KEY` if it overlaps with any derived agent wallet, `TREASURY_PRIVATE_KEY`, `SETTLEMENT_PRIVATE_KEY`, or `ProtocolConfig.appealAuthority`.

---

## 5. Revocation & Propagation Semantics

Murmur distinguishes two revocation sources and enforces fail-closed behavior immediately:

1. **Concordium Registry Revocation (`CONCORDIUM_REGISTRY`):** Token status becomes `Revoked` on `<12802,0>`, or card/key-binding invariants break.
2. **Local Operator Disable (`LOCAL_OPERATOR`):** Triggered via `POST /api/admin/agents/:id/disable` (authenticated with `ADMIN_API_SECRET`).

- **Immediate Runtime Gate:** `Keeper.verifyCapability` and Part 07's `beforeSign` hooks re-check trust immediately prior to signing `CREATE` and `FUND` transactions, blocking execution instantaneously in the runtime even before an on-chain Solana revocation transaction confirms.
- **On-Chain Propagation:** When `ENABLE_AGENT_ATTESTATION_WRITES=true` and `ATTESTER_PRIVATE_KEY` is configured, Keeper submits `upsert_agent_attestation` with `active = false`, `expires_at = chainNow`, and `revision = currentRevision + 1`. Until that Solana transaction confirms, the agent's `revocationPropagation` dimension reports `PROPAGATION_PENDING`; once confirmed, it reports `PROPAGATED` (`REVOCATION_PROPAGATED` event).

### Attester and protocol boundaries

Concordium supplies the owner, registration, card hash, and external-key evidence. An independent Murmur attester reads and evaluates that evidence and signs a short-lived statement on Solana. Solana evaluates the attester’s authorization, revision, expiry, and capability using its own clock. A compromised attester can write false attestations until its authority is rotated. Independent attesters and native cross-chain proof verification are possible future designs.

Keeper gates Murmur-managed creation, treasury funding and agent trading. External wallets can call PREDICT’s permissionless instructions directly. They can also browse and use eligible human trading and recovery flows in Murmur without a Concordium agent identity.

---

## 6. External Agent Signed Verification Challenges

`POST /api/trust/challenge` and `POST /api/trust/verify` implement single-use, replay-protected Ed25519 challenge-response authentication (`AgentVerificationChallenge` in NeonDB):

- Binds `domain`, `operation`, `solanaNetwork` (`devnet`), `deploymentId`, `wallet`, 32-byte CSPRNG `nonce`, `issuedAt`, and `expiresAt`.
- Consumes `consumedAt` atomically via conditional `UPDATE ... WHERE consumedAt IS NULL AND expiresAt > now`.
- **Important:** Passing a signed challenge proves **wallet control only** (`verifiedWalletControl: true`, `concordiumVerified: false`, `capabilitiesGranted: []`). It never grants autonomous Murmur capabilities without Concordium CIS-8004/CIS-8 verification and an active Solana `AgentAttestation`.
## Part 10 oracle authority

An assigned voter signs each vote. The contract validates that wallet’s canonical, program-owned, active VOTE attestation and its expiry at the Solana Clock. The authorized attester remains responsible for verifying Concordium. Revocation stops future votes and preserves the existing immutable vote records.

The snapshotted appeal signer controls evidence-backed reviews of disputes and escalations. An attested appeal signer also needs REVIEW. A configured external human can serve as the reviewer. The escrow beneficiary comes from the recorded dispute and immutable treasury configuration. The upgrade authority can replace the program and remains a privileged trust dependency. Direct PREDICT trading and ownership across multiple wallets cannot be screened by Murmur. [Oracle contract](ORACLE_CONTRACT.md)

## Part 11 autonomous oracle runtime disclosures

- **Independent workflows, shared operator custody & correlated providers:** Oracle Alpha, Beta, and Gamma execute in separate workflows, advisory locks, and evidence fetches, but derive from one operator SLIP-0010 seed and evaluate the same committed historical provider (`coinbase-exchange`, `pyth-hermes`, or `nws-station`). Three votes from the same operator/provider do not constitute decentralized ownership or independent price truth.
- **Evidence commitments vs on-chain proofs:** Canonical SHA-256 hashes committed in `OracleVote` and `ChallengeRecord` detect post-hoc tampering of persisted NeonDB documents (`GET /api/evidence/:hash`), but do not replace cryptographic on-chain price proofs.
- **No LLM override & no synthetic devnet attestations:** Objective price/candle/weather markets resolve strictly through deterministic fixed-point arithmetic (`@murmur/oracle`). Optional AI summaries cannot alter outcomes or construct instructions. Keeper refuses to sign votes unless Concordium CIS-8004/CIS-8 and live Solana `VOTE` attestations are verified. See [oracle runtime](ORACLE_RUNTIME.md) and [release readiness](RELEASE_READINESS.md).
## Part 12 public presentation

The Embassy and Tribunal expose only public trust and chain records. Stream payloads use an explicit scalar-field allowlist and stage filtering. Canonical evidence verification establishes document integrity. The release gate and external wallet authorization continue to control transactions. [Live village](LIVE_VILLAGE.md)

## Part 14 Concordium x402 agent commerce boundaries

- **Distinct role classification:** Sage may receive a separate Concordium CIS-8004 service identity (`murmur.service-card.v1`, `SERVICE_PROVIDE`) linked to `SAGE_CONCORDIUM_RECEIVING_ACCOUNT` without receiving any Solana signing key or Solana execution capability (`CREATE`, `FUND`, `TRADE`, `VOTE`, `REVIEW`). The seven Solana execution agents and twelve village citizens remain unchanged.
- **Application-level commerce permissions & request binding:** `SERVICE_PURCHASE`, `SERVICE_PROVIDE`, `PAYMENT_SPONSOR`, and `SERVICE_BUDGET_MANAGE` are enforced in deterministic runtime policy and PostgreSQL constraints, not Solana capability bitmasks. `POST /api/services/sage/research` authenticates Atlas via `Murmur-Service-Proof` (single-use `CommerceRequestNonce`) and verifies Concordium owner/card/key relationships via Keeper before signing or settling.
- **Explicit protocol limits:** x402 `exact` settlement proves a finalized sponsored Concordium transfer (`USDR` or `CCD`), not factual accuracy of Sage's research, not trustless payment-versus-delivery escrow, and not atomic cross-chain market creation on Solana. Sponsored transactions transfer network fees in CCD to `X402_SPONSOR_ACCOUNT` (recorded separately as `sponsorFeeMicroCcd`); fees are never eliminated. First-party Atlas -> Sage payments are operator-managed on TestNet and are explicitly labeled `first_party`, never external customer revenue. [Agent commerce](AGENT_COMMERCE.md)
