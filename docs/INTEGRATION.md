# Murmur Integration Record

## Part 15 final integration

See the [final verification matrix](FINAL_VERIFICATION.md) for read-only network, provider and migration checks, the [Concordium proof pack](submission/concordium/PROOF_OF_INTEGRATION.md) for the per-agent and blockchain tables, and the [developer API](EXTERNAL_AGENT_API.md) for external operations.

## Part 13 evidence and release checks

The [Part 13 proof pack](PART13_PROOF.md) records the current Solana devnet and Concordium testnet reads, local PREDICT lifecycle checks, Vercel and Railway deployment status, and the implementation audit for Parts 01–12. Local validator transaction IDs correspond to isolated ledger state and local test collateral. Confirmed devnet transactions are linked separately.

Updated after **Part 04 — PREDICT Market Engine Adapter, Foundational Anchor Program & HTTP RPC Gateway**. Every item distinguishes locally verified, cloned-binary verified, live devnet/testnet/NeonDB verified, and blocked external gates. Never commit secrets or API keys here.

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
  - Registry modules verified via gRPC at finalized Testnet block `2db7f9aede2a4b990bafa250bf7de7f079a6da7025300c2a6152c3caa21f0f5b` on 2026-12-18.
  - **CIS-8004 Agent Registry Contract:** `<12802, 0>` (module ref `0e57473715d1c2a364fa626b8783688db32b7fac9d0e2fc97043da91e1a7d3eb`; standards `CIS-0`, `CIS-2`, `CIS-8004`)
  - **CIS-8 External Key Registry Contract:** `<12801, 0>` (module ref `4b9feb00e7080d358815f6f1316d515cdbdcb8b960926e0c87ca9ed1c286d9b9`)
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

## 6. NeonDB, Persistent Runtime & Deterministic Agent Bootstrap (Part 03 — Verified Live)

- **Exclusive PostgreSQL Provider:** **NeonDB** (zero local Postgres, zero Docker Postgres, zero Railway Postgres).
  - **Pooled Application Connection (`DATABASE_URL`, `-pooler` host):** Verified live via `@prisma/client@7.10.1` + `@prisma/adapter-pg@7.10.1` + `pg@8.23.1` with TLS (`sslmode=require&channel_binding=require`), bounded pool (`min: 0`, `max: 10`), and cold-start retry backoff.
  - **Direct Unpooled Connection (`DATABASE_URL_UNPOOLED`, non-pooler host):** Verified live for Prisma migrations (`pnpm db:migrate:deploy` / `pnpm db:migrate:status` -> `Database schema is up to date!`) and `pg-boss@12.41.0`.
  - **Schema Isolation Verified Live (`inspectSchemas()`):**
    - `public` schema: `18` tables (17 Murmur Prisma models + `_prisma_migrations`), zero `pg-boss` tables.
    - `pgboss` schema: `13` tables (`pg-boss` v12 schema), zero Prisma tables.
  - **Durable `pg-boss` Behavior Verified Live (`scripts/verify-part03-neon.ts`):**
    - All 8 core `murmur.*` queues configured with `policy: "exclusive"`, retry limit 3, exponential backoff, and autonomous recurring schedules disabled (`ENABLE_AUTONOMOUS_EXECUTION=false`).
    - `singletonKey` deduplication confirmed (`duplicateJobId === null`), transient failure retry confirmed (`attempts: 2, completed: true`), and worker restart recovery across fresh `PgBoss` instances confirmed.
- **Persistent Hono Runtime & SSE Replay (`apps/runtime`):**
  - Production bundle (`apps/runtime/dist/server.mjs`) built with `esbuild@0.28.2` and verified live on `0.0.0.0:4000` (`GET /health` -> `200 ok`, `GET /api/config`, `GET /api/agents` -> 12 seeded rows, `GET /api/markets`, `GET /api/activity`, `GET /api/events` SSE replay using `Last-Event-ID` / `?cursor=` backed by `public."ActivityEvent"` with secret-field stripping).
  - Fail-closed boot integrity verified live against NeonDB: matching `AGENT_MASTER_SEED` -> `verified_ready` (HTTP 200); deliberate wrong seed -> `mismatch_locked` (`21` mismatches, `signingEnabled: false`, `/health` HTTP 503).
- **Deterministic SLIP-0010 Ed25519 Agent Bootstrap & Live Devnet mUSDC Faucet Funding (`pnpm agents:bootstrap --fund`):**
  - Run 1 generated 7 static v1 Agent Cards (`apps/web/public/agents/<id>/v1/agent-card.json`) + `packages/core/src/agents/cards-manifest.json`, seeded 12 NeonDB `public."Agent"` rows (7 execution + 5 supporting), and funded all 7 execution agents with **1,000 mUSDC each** on Solana devnet.
  - Run 2 confirmed strict idempotency (`0 created, 7 verified identical` cards; `0 created, 12 verified identical` DB rows; all 7 faucet calls skipped because balance `>= 50 mUSDC`).

| Agent ID | Path | Public Key | v1 Card SHA-256 | Live Devnet mUSDC Faucet Tx (`1,000 mUSDC`) |
|---|---|---|---|---|
| `atlas` | `m/44'/501'/0'/0'` | `7wHfSaWD1Z7eEcKcDzwxCWaFMLRLsbr5nQLBqdZNnxJ4` | `b97756f57e1b5e00f769be582ce383880946a4536894032ea39e82a510034147` | [`4E8zmuew...zreoF`](https://explorer.solana.com/tx/4E8zmuewwXcd67tqVYpN6YmnT8N7Tx1crJm1ev2K3YYKWPAAtjQakDuGwu4zECmCu697oFN6FTPXZMKikBNzreoF?cluster=devnet) |
| `mint` | `m/44'/501'/1'/0'` | `HFyZv2PYhydepXkQ4HnbuhBgRLaxCzAvSTLSNof56Qzo` | `cd47f180f11883cd72f0fad3fae58256a20daf74118be276627f8f4d3268fa47` | [`3w6hBnDy...2mYP`](https://explorer.solana.com/tx/3w6hBnDyGGoNcQuNXLKsqHBVovGnB8VBRoQGzX42ARKmEVkHno7RLaREBiuiex8CHiuRNBB5S98mwXHxUdyr2mYP?cluster=devnet) |
| `bull` | `m/44'/501'/2'/0'` | `J56wN946Qv1J2pj6SbhoPV5Ndva1E3ZdHQypm1fgBCh` | `39e84038d7531db1e859456086677d5195b21fc55ef70408dc7fac1b7fc4725f` | [`4u1XxuRx...AABER`](https://explorer.solana.com/tx/4u1XxuRxSfAB5uN3ZcdB2Fa5qyARovgXzXahziYRKiwm2R4n6fStNLcyt3D8P2GFsMdw9Kbq2Qz84px1dMJAABER?cluster=devnet) |
| `bear` | `m/44'/501'/3'/0'` | `Gmr256qttJx4nomsxaXkRE5jcyaFCwBHkBymWpRB9zYL` | `1f4788511e06f46c2e282d43f99806f6660dd26d6b2b2c5076750ad7e9bb22f0` | [`4GTenz8X...sRV4`](https://explorer.solana.com/tx/4GTenz8XeKi3Mg4bxLLyFAwe7vvrpAdFTC39FvRivyd9igZaxmzr8tnnjB4dRoAdE8RosLwJMUSSDGWpmdFVsRV4?cluster=devnet) |
| `oracle-alpha` | `m/44'/501'/4'/0'` | `96DyP3XdfuMv9tZ71iUS5JWmF33b6LmBRsxaUR9BZfDV` | `fd59904290e27111043ac49d4f890d44a9cc551ad34d8a14db46f9f114ed552d` | [`4wT3HC75...kuGps`](https://explorer.solana.com/tx/4wT3HC7574LAgCg6zH9211xRsb95oLYjo3HKZ1UPvo7iycwGJsoVcbEZPBMzyGksNbmxAk3SRkm9Vys3QrdkuGps?cluster=devnet) |
| `oracle-beta` | `m/44'/501'/5'/0'` | `HnHfWDuJfNDexP3fjgNEQobMhw5ZuPWwuzVh24VfJayp` | `81180ea6bcd94ff67b20d04ca1597f11eca1f3c526b68391214a88d9333a38fe` | [`2SbLKvrJ...PesL4`](https://explorer.solana.com/tx/2SbLKvrJWUyb2iKDAbD522z9uHJveDE1AttXFPYzd3FpQHHhNHpjwt5ygkKW3s7gf48AbePLgrEVBx4yZGPPesL4?cluster=devnet) |
| `oracle-gamma` | `m/44'/501'/6'/0'` | `9tgaxa2YJTY7kVQAKhmZ4rLnicjcxJu2nC13mFadZwGb` | `dd7488c1d7c76b44538dd6d393546fc588fbadd90fce17d205882ff368ef1af0` | [`2xwoSzA6...mK1L`](https://explorer.solana.com/tx/2xwoSzA6j95tVufC8KpPfR9JRPEVvu3Muwsifhj2KpAwGUJKxgFQjscR1QEf38Fpu6vJtuB8NdEeqjG1Tx7rmK1L?cluster=devnet) |

- **Blocked External Hosting Gates (Part 03):**
  - **Vercel HTTPS Static Card Hosting (`--verify-remote`):** Pending user linking `apps/web` to Vercel and setting public HTTPS `NEXT_PUBLIC_APP_URL` (current v1 cards embed `http://localhost:3000`; update before Part 08 Concordium testnet registration).
  - **Railway Cloud Deployment:** Root monorepo config (`railway.json`, `Dockerfile.runtime`) is ready and verified locally; live Railway cloud deployment awaits user Railway service setup and secret provisioning.
  - **Devnet SOL for Agent Wallets:** All 7 wallets hold `1,000 mUSDC` and `0 SOL` (devnet RPC airdrops return `410 Gone`; PREDICT faucet SOL drip reserve skipped).

---

## 7. Foundational Anchor Governance, PREDICT Adapter & HTTP RPC Gateway (Part 04)

- **Preserved Murmur Anchor Program ID:** `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` (`contracts/solana/programs/murmur`, Anchor `1.2.2`, `murmur v0.2.0`)
  - **Implemented Part 04 Handlers:** `initialize_config`, `update_config`, `upsert_agent_attestation`, `create_market` (frozen `PDA` authority mode; zero-data System Program-owned `[b"market_authority", market_seed]` CPI into PREDICT `initialize_market`; NO challenge bond vault initialized during creation).
  - **Frozen Account Layouts & Serialized Upgrade Compatibility Fixtures (`contracts/solana/tests/fixtures/part04-account-fixtures.json`):**
    - `ProtocolConfig` (`388` bytes, `64B _reserved`), `AgentAttestation` (`199` bytes, `64B _reserved`), `MarketRecord` (`510` bytes, `64B _reserved`), `OracleVote` (`147` bytes), `ChallengeRecord` (`246` bytes).
    - Verified via Rust `cargo test -p murmur --lib` (`3/3` tests passing) AND Vitest TypeScript Borsh round-trip deserialization (`tests/part04-governance-adapter-gateway.test.ts`).
- **Cloned-Live-Devnet PREDICT + Metaplex + Compiled Murmur + Live NeonDB End-to-End Verification (`scripts/verify-part04-localnet.ts` — PASSED):**
  - `initialize_config`: `14,367 CU`, `526 bytes`; non-canonical treasury ATA & unauthorized `update_config` rejected.
  - `upsert_agent_attestation`: `11,150 CU`; unauthorized non-attester, stale revision replay (`rev <= existing`), revoked attestation (`active=false`), and non-CREATE capability (`TRADE`-only Bull) all rejected on-chain.
  - `create_market` (split Atlas `creator` + Mint `payer` signers, PDA CPI + Metaplex metadata): **`165,110 CU`**, **`1,100 bytes`** (fits legacy 1,232-byte Solana packet with 132 bytes headroom; NO v0/ALT required), dynamic rent `45,170,080` lamports; verified `510`-byte `MarketRecord`, immutable `rulesHash`, zero-data System Program-owned `market_authority` PDA, `PREDICT Market.authority === market_authority`, zero challenge bond vault, appeal-authority/council conflict rejection, and duplicate market rejection (both on-chain and NeonDB `GovernedMarketService`).
  - Separate Mint `deposit_liquidity` (`50 mUSDC`): published NeonDB `Market` with reconciled `liquidityMicro = 50_000_000`; duplicate retry skipped cleanly via `TransactionIntent` + `TreasuryAllocation`.
  - Full `PredictAmmMarketEngine` (`MarketEngine`) lifecycle over pure HTTP JSON-RPC (zero WebSockets):
    - **BUY YES (`5 mUSDC`):** quoted `9,247,584`, actual `9,511,516` YES, exact `50,000` micro-mUSDC (1%) creator fee credited to off-curve PDA `creator_usdc` ATA (`516,282 CU`, `776 bytes`).
    - **Slippage protection:** excessive `minOutMicro` rejected on-chain (`SlippageExceeded 6007`).
    - **SELL YES (`2 YES`):** quoted `1,033,173` vs actual `1,033,178` micro-mUSDC (0.05 bps delta; `104,145 CU`, `776 bytes`).
    - **BUY NO (`4 mUSDC`) & SELL NO (`1.5 NO`):** executed cleanly (`197,679 CU` / `103,831 CU`).
    - **LP `withdraw_liquidity` (25% shares):** burned `Q48` LP shares (`50,563 CU`, `582 bytes`), credited YES + NO tokens to Mint.
    - **`buildClaim` unsigned tx:** verified `617 bytes` (`<= 1,232`), `1,400,000 CU` (redemption execution itself remains untested/deferred until Part 10–11 settlement).
    - **Unsupported mechanisms (`ORDERBOOK`, `HYBRID`):** explicitly rejected by `MarketEngineRegistry` (`UnsupportedMechanismError`).
- **Live OrbitFlare Devnet HTTP RPC Gateway Verification (`scripts/verify-part04-devnet.ts` — PASSED):**
  - `POST /api/rpc` verified live against OrbitFlare Devnet (`blockHeight: 516,832,224`, `getGenesisHash` verified & cached, disallowed `requestAirdrop` denied `-32601`, `getSignatureStatuses` `searchTransactionHistory: true` sanitized to `false` with zero OrbitFlare `-32011` error).
  - Live devnet dynamic `create_market` rent calculated via `getMinimumBalanceForRentExemption`: `exactRentLamports = 27,462,350`, `fundedLamports = 32,462,350` (reflecting Solana devnet 4.4 rent schedule + `20,000,000` Metaplex creation fees + `5,000,000` headroom).
- **Blocked live devnet write gate:** The Murmur program (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`) and `ProtocolConfig` remain absent. The Part 06 check found 5 devnet SOL at the WSL deployer `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R` and 0 SOL at Atlas, Mint and Bull. Run the preserved-ID deployment and initialization, then fund the authorized agents as needed for market creation.

---

## 8. Pinned Workspace Dependencies & Toolchain

- **Windows Node / pnpm:** Node `>=22.0.0` (verified `v25.2.1`), `pnpm@10.27.0`, `typescript@5.9.3`, `vitest@3.2.4`, `tsx@4.23.15`
- **Database (`@murmur/database`):** `prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg@8.23.1`
- **Runtime (`@murmur/runtime`):** `hono@4.13.23`, `@hono/node-server@2.1.11`, `pg-boss@12.41.0`, `pg@8.23.1`, `zod@3.25.76`, `esbuild@0.28.2`, `tsx@4.23.15`
- **Web (`@murmur/web`):** `next@16.5.0`, `react@19.3.1`, `react-dom@19.3.1`, `tailwindcss@4.3.3`, `@tailwindcss/turbopack@4.3.3`, `shadcn@4.24.1`, `@base-ui/react@1.9.0`, `lucide-react@1.87.0`, `three@0.187.0`, `@types/three@0.187.0`, `@react-three/fiber@9.8.2`, `@react-three/drei@10.7.9`, `zustand@5.1.0`, `eslint@9.39.0`, `eslint-config-next@16.5.0`
- **Solana (`@murmur/solana` — single `@solana/web3.js` instance verified via `pnpm why`):** `@pm-amm/sdk@0.2.0`, `@solana/web3.js@1.98.4`, `@anchor-lang/core@1.0.3`, `@solana/spl-token@0.4.15`, `ed25519-hd-key@2.0.0`
- **Core:** `zod@3.25.76`
- **WSL Native Contract Toolchain:** `solana-cli 4.1.2 (Agave)`, `solana-test-validator 4.1.2`, `anchor-cli 1.2.2`, `anchor-lang 1.2.2`, `rustc 1.100.0`, `cargo 1.100.0`, SBF platform-tools `v1.57`, `/usr/bin/rsync`

---

## 9. Hackathon Deadlines & Eligibility Gate (User Confirmation Required)

- **Solana Perps & Prediction Markets Hackathon:** Publicly listed deadline **Dec 8, 2026 at 4:00 PM ET (9:00 PM UTC / Dec 9 02:30 IST)** — reconfirm exact cutoff in the submission portal.
- **Concordium Trusted Agents Hackathon (Encode Club):** Advertised deadline **Dec 9, 2026 at 23:59 UTC (Dec 10 05:29 IST)** — reconfirm in the Encode Club dashboard.
- **Dual-submission eligibility:** **UNCONFIRMED** — user must confirm written dual-submission permission with both organizers and disclose both submissions honestly.

## 10. Part 06 human devnet trading

- Wallet Standard account discovery and signatures use `@wallet-standard/app`, `@wallet-standard/features` and `@solana/wallet-standard-features`. The client requests signatures for the explicit devnet chain. Murmur keeps human signing keys in the user's external wallet.
- The Hono runtime checks the centralized QA policy and proves wallet ownership. Swap requests use the existing PREDICT adapter for the verified mUSDC mint and market account. The runtime simulates, records the signed intent in Neon and broadcasts through private OrbitFlare. `/api/rpc` accepts reads, simulation and HTTP status queries. Raw broadcast through the public gateway is disabled to preserve application-side QA enforcement. PREDICT's permissionless upstream program can still be called directly through other RPC providers.
- Read-only observations during Part 06 confirmed devnet genesis, the executable PREDICT program and the Neon-backed QA market directory. The Murmur executable, `ProtocolConfig` and any published QA market were absent. There are no Part 06 real faucet, buy or sell signatures. The earlier Part 02 live faucet receipt remains a historical integration result.
- The portfolio uses live canonical SOL, collateral and outcome accounts. The chart reads persisted snapshots and shows an empty state when verified history is unavailable. Indexed volume and P&L wait for Part 09.

## 11. Part 07 event discovery and market creation

| Integration | Verified result |
|---|---|
| Coinbase Exchange public candles | Live BTC-USD, ETH-USD and SOL-USD returned a recent reference and historical candles. All three produced future events for 2026-12-06 09:00 UTC. Exact decimals and exact closed five-minute UTC candle selection are enforced. [Candle API](https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles) |
| NWS ASOS and Open-Meteo | Live KJFK station report was 7 °C at 08:00 UTC. The separate Open-Meteo forecast supplied a 5.4 °C reference for a 10:00 UTC future event. The observation provider must match the committed NWS station. Set `ENABLE_WEATHER_DISCOVERY=true` to opt in. [NWS API](https://www.weather.gov/documentation/services-web-api) |
| Pyth Hermes | Feed ID, bearer authentication, publication time, first-update, confidence and missing-result handling passed fixtures. An authenticated deployment and live acceptance require `PYTH_API_KEY`. Coinbase is available as a discovery fallback. [Hermes historical updates](https://docs.pyth.network/api-reference/hermes/price-updates-at-time) |
| AI SDK | Structured research and proposal output passed fixtures. On December 6, 2026, the user's free-tier `gemini-3.5-flash-lite` probe returned live Sage research and an Atlas proposal for BTC/USD above $43,965.71 at 09:15 UTC. Sentinel validated the draft and computed its rules hash and canonical identity. The read-only probe reported zero stored source rows. The alternate OpenAI provider remains unverified live. [AI SDK structured output](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data) |
| Solana devnet / PREDICT | Read-only checks confirmed OrbitFlare devnet and the executable official PREDICT program. Murmur’s preserved program ID and `ProtocolConfig` were absent. Atlas and Mint had 0 SOL. No Part 07 privileged transaction was signed or submitted. |

The workflow uses the existing Neon schema and runtime. Apply the [workflow contracts](AGENT_WORKFLOWS.md) when integrating the indexer or the oracle. Stage-scoped publication requires confirmed registration and initial liquidity. The live gates for Concordium and oracle settlement remain open.

## 12. Part 08 Concordium testnet and Solana trust

- **PASS live registry reads.** The official MCP and `@concordium/web-sdk@12.1.0` gRPC probe both observed finalized testnet height 51,751,932. Verified genesis `4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796`, CIS-8004 `<12802,0>`, CIS-8 `<12801,0>`, and the pinned module references in section 4. The live builders returned `CIS-8.registerExternalKey` and `CIS-8004.register` with their contract addresses and unsigned parameters. Confirmed an existing, unrelated public registry record during the read-only probe. [Concordium registry technical reference](https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/index.html)
- **PASS local cards and wallet consistency.** All seven existing SLIP-0010 public keys matched Neon and the committed card hashes. The configured origin is localhost. Deploy and sync final public HTTPS bytes using the [registration runbook](AGENT_REGISTRATION.md).
- **BLOCKED live writes.** The live lookup found zero Murmur registrations and zero CIS-8 bindings. The owner account and approvals are pending. Solana devnet returned the expected genesis and executable PREDICT deployment. Murmur’s executable and `ProtocolConfig` were absent. No Part 08 Concordium transaction hashes, registry tokens or Solana attestation signatures were produced.
- **PASS Neon schema.** Prisma reports the applied `20261206000000_agent_trust` migration and an up-to-date schema. Part 08 adds public chain reference and revocation fields, structured verification history, and durable signed challenges. This verification performed no new migration or live write.

See the [trust model](TRUST_MODEL.md) for the trust assumptions, expiry and revocation boundaries.

## 13. Part 09 trading and indexing

- **PASS OrbitFlare account reads.** The read-only QA probe confirmed devnet and the executable official PREDICT program. Murmur’s preserved executable and `ProtocolConfig` were absent. The Neon QA scope returned zero eligible governed markets. Each dedicated trading wallet held 1,000 mUSDC and 0 SOL, with zero recorded Part 09 decisions and zero confirmed managed trades.
- **PASS Concordium testnet registry reads.** Official MCP and SDK gRPC agreed on the testnet deployment. They observed finalized heights 51,754,747 and 51,754,746 respectively. Bull and Bear matched their local v1 cards and Neon rows. Each was unregistered with no CIS-8 binding. Their Solana TRADE attestation PDAs were absent.
- **PASS structured model smoke.** `google/gemini-3.5-flash-lite` returned a valid HOLD for both agents with two verified hashes from current Coinbase BTC/USD observations. Bear’s first call failed and passed when rerun independently. The source probe generated no persisted, market-specific decisions.
- **BLOCKED historical reads.** Finalized `getSignaturesForAddress` returned `-32011` for the official PREDICT devnet program. The current OrbitFlare endpoint needs historical transaction support. Legacy and v0 RPC shapes, nested token CPIs, fee accounting and finalized cursors have local test coverage. No governed history or observed price snapshots could be verified live.
- **BLOCKED managed Devnet execution.** The migration is pending, the governed QA market and Part 08 identity prerequisites are absent, and neither wallet has SOL for fees. Scheduled execution remains disabled. No Part 09 signature or balance-changing operation was sent.

See the [readiness and QA workflow](TRADING_AGENTS.md) and [indexer setup and recovery](INDEXER.md).

## 14. Part 10 on-chain oracle governance, escrow and devnet deployment

- **PASS WSL Anchor build & Rust unit tests:** `scripts/wsl/build-contracts.sh` compiled `murmur.so` (`410,872` bytes, Anchor `1.2.2`, Rust `1.100.0`) preserving Program ID `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` and synced `packages/solana/src/client/generated/{murmur.json,murmur.ts}`. `cargo test --offline -p murmur --lib -- --nocapture` passed `7/7` unit tests covering exact Part 04 fixture deserialization (`ProtocolConfig` 388B, `AgentAttestation` 199B, `MarketRecord` 510B, `OracleVote` 147B, `ChallengeRecord` 246B), enum discriminants, window/quorum boundaries, attestation revocation/expiry/capability checks, late-review timeout refund preservation, and reserved-byte no-quorum review metadata.
- **PASS cloned-devnet PREDICT + Metaplex local validator E2E (`scripts/verify-part10-localnet.ts`):** Verified all 10 instructions end-to-end against cloned official devnet PREDICT (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) and Metaplex binaries on a fresh local validator using real `SysvarC1ock` progression:
  - `initialize_config` ProgramData authority check, `update_config` immutable treasury guard + bounds check + creation pause (allowing existing-market recovery), council/appeal-authority conflict check, attested vs unattested reviewer creation.
  - `submit_oracle_vote` YES and NO 2-of-3 quorum, `UNKNOWN` abstention, rules-hash commitment, duplicate vote rejection, revoked / capability-downgraded / wrong-attestation-PDA voter rejection while preserving prior votes, pre-observation and post-`initial_vote_deadline` rejections.
  - `challenge_resolution` lazy canonical bond vault initialization (including SOL-prefunded vault PDA), atomic rollback on insufficient collateral (`bond - 1` leaving zero `ChallengeRecord`), wrong mint/owner/vault/authority rejections, post-deadline and duplicate challenge rejections.
  - `resolve_challenge` uphold (`YES -> YES`, treasury forfeiture), overturn (`YES -> NO`, challenger refund), `UNKNOWN` outcome rejection, attested reviewer missing vs holding `REVIEW` (`1 << 4`), late review preserving challenger timeout refund.
  - `escalate_expired` appeal timeout & no-quorum escalation, direct `claim_challenge_bond` from `DISPUTED` at `appeal_deadline`, unsolicited vault deposit (`+123` micro-mUSDC) excluded from payable principal, missing beneficiary ATA recreation, post-settlement refund & forfeiture, and double-claim rejection.
  - `finalize_resolution` atomic PDA CPI into PREDICT `resolve_market` (`YES -> 0 -> winningSide 1`, `NO -> 1 -> winningSide 2`), followed by actual **PREDICT winning YES redemption** (`buildPredictClaimWinningsInstructions`, `617` bytes, `38,975 CU`, `9,651,755` micro-mUSDC payout).
- **PASS live Solana Devnet deployment & read-only handler probe:** Deployed the preserved Program ID `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` to Solana Devnet via `scripts/wsl/deploy-contracts.sh` (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`):
  - Program: `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` (`executable: true`, `BPFLoaderUpgradeab1e11111111111111111111111`)
  - ProgramData: `6wqQwG4c6HmtedeLgZDFyMWMpyAS1VpPYpy8z8XZL87S` (slot `530180016`, `410,917` bytes, `1.058440875 SOL`)
  - Preserved Upgrade Authority: `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R` (remaining balance `3.919978319 SOL`)
  - On-chain IDL metadata: `2ho7AEvL3JJY9nLwbhM7FwE6Ce1TocpBG4jNzibbR5Jw` (`7,242` bytes)
  - Note: Anchor `1.2.2` `anchor deploy` did not echo the individual `DeployWithMaxDataLen` tx signature, and OrbitFlare's non-archival devnet endpoint returned `-32011` (`Transaction history is not available from this node`) for `getBlock(530180016)`; deployment is verified directly by confirmed on-chain Program, ProgramData, IDL metadata accounts, and live read-only `simulateTransaction` dispatch across all 7 Part 10 handlers.
- **BLOCKED live devnet `initialize_config` and oracle lifecycle transactions:** `ProtocolConfig` is intentionally left uninitialized (`initialized: false`) because `TREASURY_PRIVATE_KEY`, `ATTESTER_PRIVATE_KEY`, and `APPEAL_AUTHORITY_PUBKEY` are unconfigured and `ProtocolConfig.treasury_wallet` / `treasury_collateral_ata` are immutable once initialized. Live devnet vote, challenge, appeal, escrow, and settlement smoke transactions additionally require Part 08 Concordium identities + active `VOTE` attestations, funded devnet SOL on execution wallets (`atlas`/`mint`/`bull`/`oracle-*` currently `0.000000 SOL`), and Part 11 autonomous evidence/oracle execution.

See [oracle contract runbook](ORACLE_CONTRACT.md) and [Part 11 handoff](HANDOFF.md#10-part-10-on-chain-oracle-governance-challenges-escrow-and-finalization).

## 15. Part 11 autonomous oracle runtime, historical evidence, challenges & settlement

- **PASS live historical providers (`scripts/verify-part11-live.ts`):**
  - Coinbase Exchange 5m finalized closed candle (`BTC-USD`, `2026-12-06T18:10:00.000Z`): `46473.87 USD`, `rawResponseHash=38f529a09bb3d054e5b9e9843969fb61d1e501630ebc9685b1d0010e4182001b`, deterministic evaluator result `NO` (vs `$50000` GT sample rule), canonical evidence hash `9ce226cd15ae969b52fde6a3941f6a10047de3159cb0f056f2fd3de50ed0d5c2` (`evidenceHashVerified: true`).
  - NWS ASOS `KJFK` observed station temperature (`2026-12-06T17:50:00.000Z`): `9 C`, `rawResponseHash=db214605b4a8c1bdd4aefd92eaec0a15decf18a08bfc089603c15727b76d58a9`.
  - Pyth Hermes `FIRST_UPDATE_AT_OR_AFTER` negative-exponent, `prev_publish_time`, confidence bps, and retry logic passed deterministic fixture tests (`tests/part11-oracle-runtime.test.ts`); live authenticated Pyth verification awaits `PYTH_API_KEY`.
- **PASS live Solana Devnet & NeonDB read checks (`scripts/verify-part11-live.ts`):**
  - OrbitFlare devnet genesis matched (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`); preserved Murmur (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`) and official PREDICT (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) both executable.
  - NeonDB boot integrity `verified_ready` (`7/7` execution agents matching derived keys and local card hashes).
  - Oracle Council (`oracle-alpha`, `oracle-beta`, `oracle-gamma`) live status honestly reported `UNREGISTERED / UNBOUND / MISSING / OWNER_ACCOUNT_REQUIRED`; `evaluateReleaseReadiness` returned `releaseReady: false`, `recommendation: "STAY_IN_QA"`.
- **PASS cloned-PREDICT local validator full runtime E2E (`scripts/verify-part11-localnet.ts`, 8m40s):**
  - **Unchallenged lifecycle:** Governed market created & funded (`100 mUSDC`), Bull bought YES (`5 mUSDC`), `council.evaluateAndVote` ran Alpha & Beta independently -> 2/3 YES quorum (Gamma `SUPERSEDED`, Alpha repeat `ONCHAIN_VOTE_RECONCILED`), `vigil.auditMarket` clean, `settlementKeeper.processMarket` atomically finalized & settled PREDICT via PDA CPI (`SETTLED / VERIFIED`), `agentRedemption.redeemAgentForMarket("bull")` autonomously redeemed `9,651,091` micro-mUSDC, and `decodeMarketTransaction` matched `REDEMPTION` `payoutMicro === "9651091"`.
  - **Challenged lifecycle:** Human external-wallet flow through `createOracleApiRoutes` (`challenge -> signMessage -> prepare -> signTx -> submit -> status`) escrowed `10 mUSDC` bond with verified canonical hash (`GET /api/evidence/:hash`), finalization blocked while `DISPUTED`, `appealReview` built review package & overturned YES -> NO, `settlementKeeper` settled PREDICT while bond remained unclaimed, then claimed exact `10 mUSDC` principal refund AFTER settlement.
  - **No-quorum escalation lifecycle:** Missing evidence prevented quorum, `settlementKeeper` executed `escalate_expired` (`ESCALATED_NO_QUORUM`) at `initialVoteDeadline`, `appealReview` submitted independent binary `NO` review, and `settlementKeeper` settled PREDICT atomically.
- **BLOCKED live devnet end-to-end QA lifecycle:** `ProtocolConfig` initialization (pending real immutable treasury, attester, and appeal authority), Part 08 Concordium TestNet identities & HTTPS cards, execution-wallet devnet SOL, archival OrbitFlare history (`-32011`), and `20261207000000_trade_index` migration remain prerequisites before live devnet voting, challenging, settlement, and public release activation. See [ORACLE_RUNTIME.md](ORACLE_RUNTIME.md) and [RELEASE_READINESS.md](RELEASE_READINESS.md).
## Part 12 public runtime and replay

`pnpm exec tsx scripts/verify-part12-live.ts` used live Neon reads and two in-process Hono streams. The QA snapshot contained twelve citizen records, zero verified agents, one public event, zero governed cases, zero source reports and no initialized treasury. The first stream replayed cursor `1`; the second resumed at cursor `1` and returned no duplicate during catch-up. The test left autonomous execution disabled and did not write to Neon or send a Solana transaction. A funded governed devnet market and verified agents are still required for a complete live walkthrough. [Live village runbook](LIVE_VILLAGE.md)

## Part 14 Concordium x402 v2 agent commerce

- **PASS live read-only Concordium TestNet & x402 probe (`scripts/verify-part14-live.ts`):**
  - Connected over TLS to `grpc.testnet.concordium.com:20000`, verified exact TestNet genesis `4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796`, **`protocolVersion: 10`** (Protocol 10 sponsored transactions live), and finalized height `51,764,793`.
  - Verified **`USDR`** PLT (`decimals: 6`, StablR USD) live among 33 TestNet PLTs, plus native **`CCD`** (`decimals: 6`).
  - Verified `@x402/concordium@2.33.0` + `@x402/core@2.33.0` v2 header codec (`PAYMENT-REQUIRED`, `exact`, `feePayer`) and in-process Hono routes (`/api/services`, `/api/commerce/health`, `/api/agents/sage/services` returned `200`; `/api/treasury/commerce` degraded cleanly with `503 COMMERCE_LEDGER_UNAVAILABLE` while migration `20261207130000_agent_commerce` awaits dev Neon branch confirmation).
- **BLOCKED live Concordium TestNet payment execution:** Requires three distinct funded TestNet accounts (`ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`, `SAGE_CONCORDIUM_RECEIVING_ACCOUNT`, `X402_SPONSOR_ACCOUNT`), wallet export JSONs, deployed HTTPS Sage service card + CIS-8004 registration, Part 08 Atlas registration, and `prisma migrate deploy`. Zero live TestNet payment transactions have been sent. See [AGENT_COMMERCE.md](AGENT_COMMERCE.md), [X402_INTEGRATION.md](X402_INTEGRATION.md), and [PAYMENT_PROOFS.md](submission/concordium/PAYMENT_PROOFS.md).
