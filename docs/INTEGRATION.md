# Murmur Integration Record

Updated after **Part 02 — Integration spike and authority freeze**. Every item distinguishes locally verified, cloned-binary verified, live devnet/testnet verified, and blocked external gates. Never commit secrets or API keys here.

---

## 1. Frozen Authority Decision (Part 02)

- **Selected Authority Mode:** **`PDA`** (`MARKET_AUTHORITY_MODE=PDA`) — frozen well within the 90-minute CPI timebox.
- **Preserved Murmur Program ID:** `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`
  - WSL workspace keypair: `~/murmur-build/solana/target/deploy/murmur-keypair.json` (`chmod 600`)
  - Independent WSL backup: `~/.murmur-keys/murmur-keypair.json` (`chmod 600`)
  - Verified preserved across rsync & rebuild via `scripts/wsl/build-contracts.sh`.
- **Per-Market Authority Signer PDA:**
  - Seeds: `[b"market_authority", market_seed]` (`market_seed: [u8; 32]`, deterministic SHA-256 of canonical market identity)
  - Account type: **zero-data System Program-owned signer PDA** (`11111111111111111111111111111111`, `dataLen = 0`), strictly separate from program-owned `MarketRecord`.
- **Measured CPI & Transaction Metrics (Agave 4.1.2 + Anchor 1.2.2 against cloned live devnet PREDICT + Metaplex binaries):**
  - `create_market_pda_spike` (System transfer + PREDICT `initialize_market` CPI + nested Metaplex Token Metadata CPIs for YES & NO mints):
    - **Compute units consumed:** `122,515 CU` (succeeded on first trial at `400,000 CU` limit)
    - **Serialized legacy transaction size:** **`735 bytes`** vs `1,232-byte` Solana packet limit (**497 bytes headroom — standard legacy transaction; NO v0/ALT required**)
    - **Exact rent + metadata lamports consumed from PDA:** **`39,167,840 lamports` (`0.03916784 SOL`)**
    - **Recommended bounded funding per market:** `45,000,000 lamports` (`0.045 SOL`, keeping ~0.0058 SOL safety headroom; hard program ceiling `200,000,000 lamports`)
  - `deposit_liquidity` (separate Mint-style tx into PDA-owned market):
    - **Compute units consumed:** `428,074 CU` (exceeded `400,000 CU` trial; **requires `CU.HEAVY` = `1,400,000 CU`**)
    - **Serialized legacy transaction size:** `457 bytes`
  - `swap` (`usdcToYes`, 5 mUSDC) against PDA-owned market with off-curve `creator_usdc` ATA (`allowOwnerOffCurve = true`):
    - **Compute units consumed:** `510,382 CU` (including 4 idempotent ATA creations)
    - **Serialized legacy transaction size:** `766 bytes`
    - **Off-curve PDA creator fee verified:** `50,000` micro-mUSDC (`0.05 mUSDC` = exact 1% creator share of 2% swap fee) credited to PDA's `creator_usdc` ATA.
  - `resolve_market_pda_spike` CPI:
    - **Pre-expiry:** properly rejected by PREDICT with `MarketNotExpired (6003)` after passing PDA authority signature check (`8,475 CU`).
    - **Post-expiry (`blockTime >= endTs`):** **SUCCEEDED** — `13,493 CU`, `350 bytes`, `resolved: true`, `winningSide: 1` (`YES`).
- **Trust disclosure:** Even under `PDA` authority, all seven Murmur execution agent wallets derive from one operator-controlled devnet `AGENT_MASTER_SEED`, the Concordium -> Solana attester is a trusted backend service, and the single appeal reviewer is a centralized MVP limitation.

---

## 2. OrbitFlare Private Devnet RPC & WebSocket (Verified Live)

- **Endpoint host:** `https://devnet.rpc.orbitflare.com?api_key=<redacted>` / `wss://devnet.rpc.orbitflare.com?api_key=<redacted>` (license key stored only in gitignored `.env.local`).
- **Cluster safety verified live:**
  - `getGenesisHash`: `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` (matches independently verified Solana devnet genesis hash)
  - `getVersion`: `solana-core 4.4.1`, `feature-set 2681577653`
  - `getBlockHeight`: `516534237` (live probe)
  - WebSocket (`slotSubscribe`): **CONNECTED & ACTIVE** (`{"jsonrpc":"2.0","result":7091,"id":1}`)
- **Important OrbitFlare devnet quirk discovered:**
  - Calling `getSignatureStatuses([sig], { searchTransactionHistory: true })` returns **`-32011: Transaction history is not available from this node`**.
  - **Required mitigation (encoded in `@murmur/solana/client` `DEFAULT_HTTP_CONFIRMATION_POLICY`):** Always poll `getSignatureStatuses` with `searchTransactionHistory: false` and handle `-32011` gracefully on `getTransaction`.
  - OrbitFlare devnet does not emit public quota headers on standard responses and does not support `requestAirdrop`.

---

## 3. PREDICT pm-AMM Devnet Integration

- **Verified live on OrbitFlare Devnet:**
  - Program ID: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (`executable: true`, owner `BPFLoaderUpgradeab1e11111111111111111111111`)
  - Collateral Mint (devnet mUSDC): `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (`decimals: 6`, `isInitialized: true`, owner `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` — classic SPL Token Program, NOT Token-2022)
- **Verified upstream SDK & IDL details (`@pm-amm/sdk@0.2.0`):**
  - `MarketAccount` current layout size: `443` bytes
  - Minimum market duration enforced on-chain: `300` seconds; market name: `1..=64` UTF-8 bytes
  - Swap fee: `200 bps` (2% on USDC leg: 50% `PROTOCOL_DAO = 4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph`, 50% `creator_usdc` with `allowOwnerOffCurve = true`)
  - `resolve_market` enum arg: `Side::Yes = 0`, `Side::No = 1`; stored `MarketAccount.winningSide`: `0 = UNRESOLVED`, `1 = YES`, `2 = NO`
  - Raw vs human units: `ix.*` builders and `send.swap` / `send.redeemPair` take raw 6-decimal micro-units; other `send.*` helpers take human units.
  - `@anchor-lang/core` is CJS: raw Node scripts use `.cjs` + `createRequire` against `@murmur/solana`.
- **Live Devnet Smoke Test Status:**
  - Isolated `smoke_test` wallet (gitignored `wallets/smoke-test-keypair.json`): `Cpx9aQEn5YgYM6dyUvSs2sS6gWKZJEKdwrwqQa5b2NpY`
  - **Live Devnet Faucet mUSDC Receipt (PASSED):** Received `1,000 mUSDC` in tx [`5r1LEhzjeFVRraULzgSMDhFECjA1oNZdutsH5HitsFcfq4hzzjQn8wB1CENQ22WrXDojSJuvVxYmU7MZ4z7SECiP`](https://explorer.solana.com/tx/5r1LEhzjeFVRraULzgSMDhFECjA1oNZdutsH5HitsFcfq4hzzjQn8wB1CENQ22WrXDojSJuvVxYmU7MZ4z7SECiP?cluster=devnet) (`sol: 0, solSkipped: "reserve"`).
  - **Live Devnet Create/Fund/Buy/Sell Smoke Txs (BLOCKED ON FREE DEVNET SOL):** Public devnet RPC `requestAirdrop` returned `410 Gone (The RPC faucet is closed on this cluster. Request test SOL at https://faucet.solana.com)` and PREDICT faucet SOL drip reserve is skipped. Once ~0.2 devnet SOL is funded to `Cpx9aQEn5YgYM6dyUvSs2sS6gWKZJEKdwrwqQa5b2NpY` (and ~2 devnet SOL to WSL deployer `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R` for Part 04 deployment), re-run `node scripts/smoke-test.cjs` to capture live devnet tx signatures.

---

## 4. Concordium Testnet Verification (Verified Live via MCP)

- **Official MCP Endpoint:** `https://agent-registry-mcp.concordium.com/mcp` (`200 OK`, `concordium-agent-registry-mcp v0.1.0`, 41 tools inspected)
- **Live TestNet Snapshot (`network_status` & `contract_info`):**
  - Network: `Concordium TestNet`
  - Node gRPC URL: `https://grpc.testnet.concordium.com:20000`
  - Observed finalized block height: `51,674,792` (`9ee1030e08ad1eac85a102bba0e550dc6333b3043d203619292b3a9732146f29`)
  - **CIS-8004 Agent Registry Contract:** `<12802, 0>` (module ref `0e57473715d1c2a364fa626b8783688db32b7fac9d0e2fc97043da91e1a7d3eb`; standards `CIS-0`, `CIS-2`, `CIS-8004`)
  - **CIS-8 External Key Registry Contract:** `<12801, 0>` (module ref `3236c12fade1b559935906df2e0e43a372234eac5d40599d6e6cb12cdd6b9afd`)
  - **Solana External Key Binding Support Confirmed:** `external_key_type = "ed25519"`, `proof_scheme = "solana-ed25519"` via `build_cis8_canonical_bytes` -> `build_cis8_register` -> `build_register` / `build_set_external_reference` -> `verify_agent_card` / `owner_of_key`.
  - Explorer: `https://testnet.ccdscan.io`
- **Live Registration Gate:** Deferred until Part 03 deploys final immutable static Agent Cards (zero placeholder cards registered) and user completes Concordium testnet owner account authorization in Part 08.

---

## 5. Historical Evidence Providers (Verified Live)

| Provider | Live Probe Result | Role in Murmur |
|---|---|---|
| Pyth Hermes (`https://pyth.dourolabs.app/hermes`) | `401 unauthorized` (without `PYTH_API_KEY`) | Optional if user configures `PYTH_API_KEY`; not required |
| **Coinbase Exchange 5m Candles** (`api.exchange.coinbase.com`) | **`200 OK`** (live UTC OHLCV candles, no key) | **Selected Primary Crypto Rule** (exchange-reported historical 5m candle close in UTC; decimal comparison; non-Pyth explicitly disclosed) |
| **Kraken 5m OHLC** (`api.kraken.com`) | **`200 OK`** (live UTC OHLC, no key) | Independent secondary crypto venue for corroboration/fallback |
| **Open-Meteo UTC Hourly** (`api.open-meteo.com`) | **`200 OK`** (live UTC hourly observations, no key) | Secondary weather provider (longer observation horizon) |

---

## 6. Pinned Workspace Dependencies & Toolchain

- **Windows Node / pnpm:** Node `>=22.0.0` (verified `v25.2.1`), `pnpm@10.27.0`, `typescript@5.9.3`, `vitest@3.2.4`
- **Web (`@murmur/web`):** `next@16.5.0`, `react@19.3.1`, `react-dom@19.3.1`, `tailwindcss@4.3.3`, `@tailwindcss/turbopack@4.3.3`, `shadcn@4.24.1`, `@base-ui/react@1.9.0`, `lucide-react@1.87.0`, `three@0.187.0`, `@types/three@0.187.0`, `@react-three/fiber@9.8.2`, `@react-three/drei@10.7.9`, `zustand@5.1.0`, `eslint-config-next@16.5.0`
- **Solana (`@murmur/solana` — single `@solana/web3.js` instance verified via `pnpm why`):** `@pm-amm/sdk@0.2.0`, `@solana/web3.js@1.98.4`, `@anchor-lang/core@1.0.3`, `@solana/spl-token@0.4.15`
- **Core:** `zod@3.25.76`
- **WSL Native Contract Toolchain:** `solana-cli 4.1.2 (Agave)`, `solana-test-validator 4.1.2`, `anchor-cli 1.2.2`, `anchor-lang 1.2.2`, `rustc 1.100.0`, `cargo 1.100.0`, SBF platform-tools `v1.57`, `/usr/bin/rsync`

---

## 7. Hackathon Deadlines & Eligibility Gate (User Confirmation Required)

- **Solana Perps & Prediction Markets Hackathon:** Publicly listed deadline **Dec 8, 2026 at 4:00 PM ET (9:00 PM UTC / Dec 9 02:30 IST)** — reconfirm exact cutoff in the submission portal.
- **Concordium Trusted Agents Hackathon (Encode Club):** Advertised deadline **Dec 9, 2026 at 23:59 UTC (Dec 10 05:29 IST)** — reconfirm in the Encode Club dashboard.
- **Dual-submission eligibility:** **UNCONFIRMED** — user must confirm written dual-submission permission with both organizers and disclose both submissions honestly.
