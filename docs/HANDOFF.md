# Murmur Technical Handoff

Persistent operational memory across all implementation parts. Read completely before starting any part and update at the end of every part. **Never include credentials, API keys, seeds, or private keys here.**

---

## 1. Confirmed Architecture & Decisions

| Area | Frozen Choice | Notes |
|---|---|---|
| Package Manager & Node | `pnpm@10.27.0`, Node `>=22.0.0` (verified on Windows Node `v25.2.1`) | Windows runs Node/pnpm/Next/Git; WSL runs Rust/Cargo/Solana/Anchor |
| Web Stack | `next@16.5.0`, `react@19.3.1`, `tailwindcss@4.3.3`, `shadcn@4.24.1` (`@base-ui/react@1.9.0`), `three@0.187.0`, `@react-three/fiber@9.8.2`, `@react-three/drei@10.7.9`, `zustand@5.1.0` | App Router root `apps/web/app/` (NO `apps/web/src/`). Zero React 19 / R3F / Drei peer issues. |
| Browser/Server Boundary | `@murmur/solana` exposes ONLY `./client` and `./server` (no root barrel) | Enforced by ESLint `no-restricted-imports`, `tests/import-boundary.test.ts`, and `scripts/check-client-bundle.mjs`. `apps/web/next.config.ts` transpiles `@murmur/{core,market-engine,solana,oracle}`. |
| Database (Updated Part 03) | **NeonDB exclusively** (Prisma `7.10.1` + `@prisma/adapter-pg@7.10.1` + `pg@8.23.1` + `pg-boss@12.41.0`) | **NO** local PostgreSQL, Docker Postgres, or Railway Postgres. `DATABASE_URL` (Neon `-pooler`) for app queries; `DATABASE_URL_UNPOOLED` (Neon direct) for Prisma migrations, `pg-boss` (`pgboss` schema), and session-state operations. Separate Neon branch for dev/tests. |
| Runtime | Single Node.js process (`apps/runtime`, Hono `4.13.23` + `@hono/node-server@2.1.11` + `pg-boss@12.41.0`) deployed on Railway from **repository root** | Binds `0.0.0.0:$PORT`; durable `ActivityEvent` outbox + SSE replay (`Last-Event-ID` / `?cursor=`); `ENABLE_AUTONOMOUS_EXECUTION=false` until Parts 10–11 gates pass. |
| Solana RPC | Private OrbitFlare Devnet (`https://devnet.rpc.orbitflare.com` + `wss://devnet.rpc.orbitflare.com`) | Independently verified devnet genesis: `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. Do NOT use `sg.rpc.orbitflare.com` (regional mainnet). |
| Market Engine | Official PREDICT pm-AMM (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) + classic SPL Token mUSDC (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`, 6 decimals) | `@pm-amm/sdk@0.2.0`, `@solana/web3.js@1.98.4` (verified single instance), `@anchor-lang/core@1.0.3`, `@solana/spl-token@0.4.15`. |
| Market Authority Mode | **`PDA` (Frozen Part 02)** | Per-market zero-data System Program-owned signer PDA `[b"market_authority", market_seed]` on preserved Murmur Program ID `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`. Fits legacy tx (`735 bytes <= 1232`); no v0/ALT needed. |
| Concordium Trust | Concordium TestNet (`grpc.testnet.concordium.com:20000`, MCP `https://agent-registry-mcp.concordium.com/mcp`) | Verified live: CIS-8004 `<12802,0>`, CIS-8 `<12801,0>`, Solana binding `external_key_type="ed25519"`, `proof_scheme="solana-ed25519"`. |
| Historical Evidence | Primary crypto: **Coinbase 5m historical candle close** (`200 OK`, no key) + **Kraken 5m OHLC** secondary; weather: **Open-Meteo UTC hourly** (`200 OK`) | Pyth Hermes (`https://pyth.dourolabs.app/hermes`) confirmed `401 unauthorized` without `PYTH_API_KEY`. |
| Agent HD Derivation | SLIP-0010 Ed25519 (`ed25519-hd-key@2.0.0`), path `m/44'/501'/{index}'/0'`, version `1`, 64-byte base64 `AGENT_MASTER_SEED` | Immutable indices: Atlas=0, Mint=1, Bull=2, Bear=3, Oracle Alpha=4, Oracle Beta=5, Oracle Gamma=6. Never derive treasury/admin/attester/settlement/appeal from `AGENT_MASTER_SEED`. |

---

## 2. Failed Commands, Root Causes & Exact Working Alternatives

| Area | What Failed & Error | Root Cause | Exact Working Alternative |
|---|---|---|---|
| Windows PowerShell `pnpm` | `pnpm : File C:\nvm4w\nodejs\pnpm.ps1 cannot be loaded` (`PSSecurityException`) | PowerShell execution policy blocks `.ps1` shim | Call `pnpm.cmd` directly (e.g. `pnpm.cmd test`, `pnpm.cmd typecheck`). |
| Windows PowerShell chaining | `&&` and `||` parser errors | Windows PowerShell 5.1 does not support bash `&&`/`||` | Use `;` and check `$LASTEXITCODE` / `$?`, or run separate commands. |
| `create-next-app` | `The application path is not writable` | Parent `apps/` directory did not exist yet | Create `apps/` first, then run `pnpm.cmd create next-app@latest apps/web ...`. Also remove auto-generated `apps/web/pnpm-workspace.yaml` and `apps/web/AGENTS.md`. |
| Next.js 16 + `next/font/google` | `Failed to fetch Geist from Google Fonts` in offline/sandbox builds | Build-time Google Fonts network request | Use deterministic CSS system/sans/mono font stacks in `apps/web/app/globals.css`. |
| Next.js 16 Turbopack in sandbox | `connect EACCES 127.0.0.1:<port>` cached across retries | Sandbox blocks Turbopack loopback TCP child-process IPC; `.next` caches the failure | Clear `apps/web/.next` before running `pnpm.cmd --filter @murmur/web build` outside sandbox when loopback IPC is blocked. |
| TypeScript `BigInt` in `apps/web` | `TS2737: BigInt literals are not available when targeting lower than ES2020` | `create-next-app` defaulted `apps/web/tsconfig.json` to `"target": "ES2017"` and cached `tsconfig.tsbuildinfo` | Set `"target": "ES2022"` in `apps/web/tsconfig.json`. |
| `prisma@latest` on npm | `prisma@8.0.0-rc.40` resolved as `latest` with engine mismatch against `@prisma/client@7.10.1` | Prisma 8 RC tag on npm `latest` | Pin exact matched stable **`prisma@7.10.1`**, **`@prisma/client@7.10.1`**, **`@prisma/adapter-pg@7.10.1`**. |
| Prisma 7 engines & pnpm 10 | `prisma validate` failed with `ENOTFOUND binaries.prisma.sh` inside sandbox | pnpm 10 blocked `@prisma/engines` postinstall script by default | Add `"@prisma/engines"` and `"prisma"` to `onlyBuiltDependencies` in `pnpm-workspace.yaml` and run `db:validate` once with network access to cache the schema engine binary. Subsequent `db:generate` / `migrate diff` run offline. |
| `pg-boss@12.41.0` `singletonKey` dedupe | Sending duplicate job with same `singletonKey` returned a new job ID instead of `null` | `pg-boss` v12 default queue policy is `"standard"`, which does NOT enforce unique `singletonKey` deduplication | Create queues with `policy: "exclusive"` (`createQueue(name, { policy: "exclusive", ... })`). `MurmurDurableScheduler.start()` also upgrades any empty non-exclusive core `murmur.*` queues automatically. Note: `work()` handlers in v12 receive `Job<T>[]` arrays and `PgBoss` is a named export (`import { PgBoss } from "pg-boss"`). |
| `apps/runtime` esbuild + pnpm strict `node_modules` | Running compiled `node apps/runtime/dist/server.mjs` threw `ERR_MODULE_NOT_FOUND: Cannot find package '@prisma/adapter-pg'` | Externalizing transitive dependencies that live in `packages/database/node_modules` fails under pnpm strict module isolation | In `apps/runtime/build.mjs`, externalize ONLY direct `apps/runtime` dependencies (`pg`, `pg-boss`, `hono`, `@hono/node-server`, `zod`, plus optional native WS/bigint addons) and bundle pure-JS `@prisma/client`, `@prisma/adapter-pg`, `@solana/web3.js`, and `ed25519-hd-key` into `dist/server.mjs`. |
| `pg@8.23.1` Neon TLS notice | Deprecation warning: `'require'` treated as alias for `'verify-full'`; `pg@9.0.0` will adopt libpq semantics | `pg-connection-string` upcoming v3 change | Neon connections work today with `sslmode=require&channel_binding=require`; prefer `sslmode=verify-full` for forward compatibility with `pg@9.0.0`. |
| `@react-three/fiber` event typing | Implicit `any` on `onClick` handler in `apps/web/features/village/VillageScene3D.tsx` | Strict TypeScript after installing full workspace types | Explicitly import `type { ThreeEvent } from "@react-three/fiber"` and type `event: ThreeEvent<MouseEvent>`. |
| Node ESM + `@pm-amm/sdk` | Importing `@pm-amm/sdk` in raw Node ESM fails on named `BN` import from `@anchor-lang/core` | `@anchor-lang/core` is CommonJS | Use `.cjs` scripts with `createRequire(path.resolve("packages/solana/package.json"))` or bundle/transpile in Next.js/TSX. |
| OrbitFlare API key format | 32-char dashboard token returned `403 {"code":-32402,"message":"invalid API key"}`; `sg.rpc.orbitflare.com` is mainnet | OrbitFlare expects the **License Key** (`ORBIT-XXXXXX-NNNNNN-NNNNNN`) as `?api_key=` on `devnet.rpc.orbitflare.com` | Use `https://devnet.rpc.orbitflare.com?api_key=<LICENSE_KEY>` and always assert `getGenesisHash === EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. |
| OrbitFlare `getSignatureStatuses` | `-32011: Transaction history is not available from this node` | Passing `{ searchTransactionHistory: true }` on OrbitFlare devnet nodes | Always pass `{ searchTransactionHistory: false }` and catch `-32011` gracefully on `getTransaction`. |
| PREDICT `deposit_liquidity` CU | `exceeded CUs meter at BPF instruction` at `400,000 CU` | Paradigm Gaussian math (`phiInv`) consumes **`428,074 CU`** | Always set `ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 })` (`CU.HEAVY`) for `deposit_liquidity` and `swap`. (`create_market_pda` needs `122,515 CU` -> `400,000 CU` is plenty.) |
| Devnet `requestAirdrop` | Public RPC returned `410 Gone: The RPC faucet is closed on this cluster`; OrbitFlare returned `Invalid request`; PREDICT faucet returned `sol: 0, solSkipped: "reserve"` | Devnet SOL RPC airdrops are disabled | Request free devnet SOL via https://faucet.solana.com or user devnet wallet transfer. |
| WSL non-interactive shell PATH | `solana-keygen: command not found` under `wsl.exe bash -c` | Non-interactive bash skips `~/.bashrc` PATH exports | Explicitly set `export PATH="${HOME}/.local/share/solana/install/active_release/bin:${HOME}/.cargo/bin:${PATH}"` in every `scripts/wsl/*.sh`. |
| PowerShell `$()` inside `wsl.exe bash -lc "..."` | PowerShell expanded `$(...)` before passing to WSL | Double quotes in PowerShell interpolate `$(...)` | Wrap bash strings in single quotes `'...'` or put logic in LF-checked `scripts/wsl/*.sh` scripts. |
| Anchor 1.2.2 `CpiContext::new` | `E0308: expected Pubkey, found AccountInfo` | Anchor `1.2.2` changed `CpiContext::new` first arg to `Pubkey` | Pass `ctx.accounts.system_program.key()` instead of `.to_account_info()`. |

---

## 3. Verified Toolchain, Bootstrapped Agent Public Keys & WSL Key Preservation

- **WSL Native Toolchain:** `solana-cli 4.1.2 (Agave)`, `solana-test-validator 4.1.2`, `anchor-cli 1.2.2`, `anchor-lang 1.2.2`, `rustc 1.100.0`, `cargo 1.100.0`, SBF platform-tools `v1.57`, `/usr/bin/rsync`.
- **Preserved Murmur Program ID:** `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`
  - Active WSL build keypair: `~/murmur-build/solana/target/deploy/murmur-keypair.json` (`chmod 600`)
  - Backup outside rsync tree: `~/.murmur-keys/murmur-keypair.json` (`chmod 600`)
  - WSL Devnet deployer pubkey (`~/.config/solana/id.json`): `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R`
- **Confirmed Part 03 Package Versions:** `prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg@8.23.1`, `pg-boss@12.41.0`, `hono@4.13.23`, `@hono/node-server@2.1.11`, `ed25519-hd-key@2.0.0`, `esbuild@0.28.2`, `tsx@4.23.15`, `eslint@9.39.0`.
- **Verified Working Part 03 Commands (Windows CMD / PowerShell via `pnpm.cmd`):**
  - Generate Prisma client: `pnpm.cmd db:generate`
  - Apply Prisma migrations to Neon direct URL: `pnpm.cmd db:migrate:deploy`
  - Check migration status: `pnpm.cmd db:migrate:status`
  - Idempotent agent bootstrap + mUSDC funding: `pnpm.cmd agents:bootstrap --fund`
  - Live NeonDB + pg-boss + Hono + SSE + mismatch-lock verification: `pnpm.cmd exec tsx scripts/verify-part03-neon.ts`
  - Build & run compiled runtime bundle: `pnpm.cmd --filter @murmur/runtime build` then `node apps/runtime/dist/server.mjs`
- **Bootstrapped Execution Agents (Public Keys & Static v1 Card SHA-256 — Devnet Seed Stored Only in `.env.local`):**

| Agent ID | Path | Public Key | v1 Card SHA-256 (current `localhost:3000` origin) | Devnet mUSDC Balance |
|---|---|---|---|---|
| `atlas` | `m/44'/501'/0'/0'` | `7wHfSaWD1Z7eEcKcDzwxCWaFMLRLsbr5nQLBqdZNnxJ4` | `b97756f57e1b5e00f769be582ce383880946a4536894032ea39e82a510034147` | `1,000 mUSDC` (`0 SOL`) |
| `mint` | `m/44'/501'/1'/0'` | `HFyZv2PYhydepXkQ4HnbuhBgRLaxCzAvSTLSNof56Qzo` | `cd47f180f11883cd72f0fad3fae58256a20daf74118be276627f8f4d3268fa47` | `1,000 mUSDC` (`0 SOL`) |
| `bull` | `m/44'/501'/2'/0'` | `J56wN946Qv1J2pj6SbhoPV5Ndva1E3ZdHQypm1fgBCh` | `39e84038d7531db1e859456086677d5195b21fc55ef70408dc7fac1b7fc4725f` | `1,000 mUSDC` (`0 SOL`) |
| `bear` | `m/44'/501'/3'/0'` | `Gmr256qttJx4nomsxaXkRE5jcyaFCwBHkBymWpRB9zYL` | `1f4788511e06f46c2e282d43f99806f6660dd26d6b2b2c5076750ad7e9bb22f0` | `1,000 mUSDC` (`0 SOL`) |
| `oracle-alpha` | `m/44'/501'/4'/0'` | `96DyP3XdfuMv9tZ71iUS5JWmF33b6LmBRsxaUR9BZfDV` | `fd59904290e27111043ac49d4f890d44a9cc551ad34d8a14db46f9f114ed552d` | `1,000 mUSDC` (`0 SOL`) |
| `oracle-beta` | `m/44'/501'/5'/0'` | `HnHfWDuJfNDexP3fjgNEQobMhw5ZuPWwuzVh24VfJayp` | `81180ea6bcd94ff67b20d04ca1597f11eca1f3c526b68391214a88d9333a38fe` | `1,000 mUSDC` (`0 SOL`) |
| `oracle-gamma` | `m/44'/501'/6'/0'` | `9tgaxa2YJTY7kVQAKhmZ4rLnicjcxJu2nC13mFadZwGb` | `dd7488c1d7c76b44538dd6d393546fc588fbadd90fce17d205882ff368ef1af0` | `1,000 mUSDC` (`0 SOL`) |

- **LF Line Ending Rule:** All `scripts/wsl/*.sh` must be LF-only (`node scripts/check-lf.mjs` verifies zero `0x0d` bytes).

---

## 4. Pending Tasks, Target Parts & Unresolved Blockers

| Item | Status | Target Part | Required Manual Action |
|---|---|---|---|
| NeonDB branch hygiene & credential rotation | **Dev verified live; branch separation & rotation recommended** | Part 03 / Pre-submission | Current `.env.local` connects live to NeonDB (`public` 18 tables + `pgboss` 13 tables isolated). Ensure a dedicated Neon branch is used for production vs dev/tests, and rotate any credentials pasted in chat before submission. |
| Vercel deployment & public HTTPS Agent Cards | **Blocked (no Vercel project linked)** | Parts 01 / 03 / 08 | Link `apps/web` to Vercel, set `NEXT_PUBLIC_APP_URL` to the public Vercel HTTPS URL, regenerate/version the static Agent Cards if moving off `http://localhost:3000` (before any Concordium registration), re-deploy, and run `pnpm.cmd agents:bootstrap --verify-remote`. |
| Railway runtime deployment | **Config ready (`railway.json`, `Dockerfile.runtime`); cloud project not yet linked** | Part 03 / 04 | Link Railway service to **repository root**; copy exact `AGENT_MASTER_SEED`, `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `ORBITFLARE_RPC_URL`, `ORBITFLARE_WS_URL`, `PG_BOSS_SCHEMA=pgboss`, `NEXT_PUBLIC_APP_STAGE=qa`, `ENABLE_AUTONOMOUS_EXECUTION=false`, `CORS_ALLOWED_ORIGINS` into Railway Secrets. Never regenerate `AGENT_MASTER_SEED` on Railway. |
| Devnet SOL for smoke test, Part 04 program deploy & 7 agent wallets | **Blocked on faucet.solana.com** | Parts 02 / 04 / 07 | Fund ~0.2 devnet SOL to `Cpx9aQEn5YgYM6dyUvSs2sS6gWKZJEKdwrwqQa5b2NpY`, ~2 devnet SOL to WSL deployer `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R`, and small devnet SOL (~0.2–0.5 SOL each, especially `atlas` & `mint`) to the 7 execution agent wallets before on-chain agent transactions begin. |
| Concordium testnet owner account & live CIS-8004/CIS-8 registrations | **Pending HTTPS Vercel cards + owner wallet** | Part 08 | Deploy final HTTPS Agent Cards first, then register 7 agents under user's verified Concordium testnet account. |
| Dual-submission eligibility & exact hackathon cutoffs | **Unconfirmed** | Part 13 / 15 | User to confirm Solana (Dec 8, 2026 4:00 PM ET) & Concordium (Dec 9, 2026 23:59 UTC) portals and organizer permission. |
