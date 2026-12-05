# Murmur Agent Registration & Attestation Runbook (Part 08)

## 1. Prerequisites

Before registering execution agents on Concordium TestNet or writing Solana Devnet attestations, ensure:

1. **Deterministic Seed & Bootstrap (`Part 03`):**
   - `AGENT_MASTER_SEED` (64-byte base64) and `AGENT_WALLET_DERIVATION_VERSION=1` are set identically in `.env.local` and Railway.
   - `pnpm.cmd agents:bootstrap` has been run so all 7 execution agents and 5 supporting citizens exist in NeonDB.
2. **Public HTTPS Agent Cards (`Vercel`):**
   - Choose a stable public Vercel HTTPS origin and set `NEXT_PUBLIC_APP_URL` to that origin in the local and deployment environments.
   - Run `pnpm.cmd agents:cards --prepare` on the development branch. The command checks that the existing wallets, card bytes and Neon records agree and that registration has not started. It writes the seven HTTPS cards and their manifest locally.
   - Commit the generated cards and manifest manually, then deploy `apps/web` to the configured origin. Run `pnpm.cmd agents:cards --sync` to check the exact deployed bytes and update the card hashes in Neon in a single transaction. Restart the runtime with the same origin and deployed manifest.
   - Once registered on Concordium CIS-8004, **never** silently mutate v1 card bytes; publish a new card version (`v2`) and update the registry URI/hash explicitly if metadata changes.
3. **Concordium TestNet Owner Account:**
   - Open Concordium Wallet for Web in testnet mode, create an identity with the Concordium testnet identity provider, create an account, and use **Activity → Request CCD** when the faucet is available for that account. [Concordium wallet setup](https://docs.concordium.com/en/mainnet/tutorials/setup-env.html) · [Request test CCD](https://docs.concordium.com/en/mainnet/tutorials/plt/request-ccd.html)
   - Set `CONCORDIUM_OWNER_ACCOUNT=<Base58 AccountAddress>` in `.env.local`.
   - For automated CLI submission, export the Concordium wallet JSON to a gitignored path (e.g. `.keys/concordium-testnet-wallet.export`) and set `CONCORDIUM_OWNER_WALLET_FILE=.keys/concordium-testnet-wallet.export`.
   - If you prefer manual signing in `concordium-client` or a hardware/browser wallet, omit `CONCORDIUM_OWNER_WALLET_FILE` and pass `--export-dir .local-trust-bundles`.
4. **Solana Devnet Governance Program & Attester Key:**
   - Deploy `murmur` (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`) and initialize `ProtocolConfig` on Solana Devnet.
   - Generate a dedicated `ATTESTER_PRIVATE_KEY` (separate from `AGENT_MASTER_SEED`, `TREASURY_PRIVATE_KEY`, and `SETTLEMENT_PRIVATE_KEY`), fund it with devnet SOL, and configure it as `ProtocolConfig.attester`.
   - Confirm the prerequisites with `pnpm.cmd exec tsx scripts/verify-part04-devnet.ts`. Keep `ENABLE_AUTONOMOUS_EXECUTION=false`.

---

## 2. Priority Registration Order

`pnpm.cmd agents:register` processes execution agents in governance-first priority order:

1. `atlas` (`CREATE`, index `0`)
2. `mint` (`FUND`, index `1`)
3. `oracle-alpha` (`VOTE`, index `4`)
4. `oracle-beta` (`VOTE`, index `5`)
5. `oracle-gamma` (`VOTE`, index `6`)
6. `bull` (`TRADE`, index `2`)
7. `bear` (`TRADE`, index `3`)

Supporting citizen services (`echo`, `sage`, `sentinel`, `keeper`, `vigil`) are **not** registered on Concordium.

---

## 3. CLI Commands

### Check Current On-Chain & Local Status (Read-Only)

```bat
pnpm.cmd agents:register --status
```

### Register All (or One) Execution Agent on Concordium TestNet

Automated submission (when `CONCORDIUM_OWNER_WALLET_FILE` is set):

```bat
pnpm.cmd agents:register
pnpm.cmd agents:register --agent atlas
```

Export the next unsigned binary parameter for manual owner signing:

```bat
pnpm.cmd agents:register --agent atlas --dry-run --export-dir .local-trust-bundles
```

If Atlas has no binding, the bundle prepares the CIS-8 step first. Authorize its testnet transaction in the owner wallet, wait for finalization, then rerun the command to get the CIS-8004 registration step. Save the two finalized transaction hashes. Re-running with an already verified registration reuses its token. A pending automated submission is reconciled by its original transaction hash.

On Windows, if the local MCP response fails because of malformed transfer framing, append `--curl-compat` to these registration and card-finalization commands. This uses the same pinned official endpoint. The read-only end-to-end registry probe is `pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/verify-part08.ts --curl-compat`.

### Verify Cross-Chain Trust & Update NeonDB Snapshots

```bat
pnpm.cmd agents:verify
pnpm.cmd agents:verify --agent atlas
```

### Issue or Refresh Short-Lived Solana `AgentAttestation` PDAs

Inspect read-only PDA state without submitting transactions:

```bat
pnpm.cmd agents:attest --dry-run
```

Submit `upsert_agent_attestation` updates after configuring the dedicated `ATTESTER_PRIVATE_KEY` and setting `ENABLE_AGENT_ATTESTATION_WRITES=true`:

```bat
pnpm.cmd agents:attest
pnpm.cmd agents:attest --agent atlas
```

---

## 4. Protected Admin Operations

Configure a strong secret (`>= 16` chars) in `ADMIN_API_SECRET` on the runtime server:

- `GET /api/admin/trust/status` — inspect verification states, TTL settings, and pending `AGENT_ATTESTATION` intents.
- `POST /api/admin/agents/:id/verify` — trigger immediate read-only Keeper verification.
- `POST /api/admin/agents/:id/attest` — refresh Solana `AgentAttestation` PDA when eligible.
- `POST /api/admin/agents/:id/disable` — immediately disable local Murmur execution privileges (`OPERATOR_DISABLED`) and enqueue Solana attestation deactivation.
- `POST /api/admin/agents/:id/propagate-revocation` — retry on-chain Solana attestation deactivation (`active = false`, monotonic `revision + 1`).
