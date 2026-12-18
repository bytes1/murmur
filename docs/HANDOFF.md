# Murmur Technical Handoff

Persistent operational memory across all implementation parts. Read completely before starting any part and update at the end of every part. **Never include credentials, API keys, seeds, or private keys here.**

---

## 1. Confirmed Architecture & Decisions

| Area | Frozen Choice | Notes |
|---|---|---|
| Package Manager & Node | `pnpm@10.27.0`, Node `>=22.0.0` (verified on Windows Node `v25.2.1`) | Windows runs Node/pnpm/Next/Git; WSL runs Rust/Cargo/Solana/Anchor |
| Web Stack | `next@16.5.0`, `react@19.3.1`, `tailwindcss@4.3.3`, `shadcn@4.24.1` (`@base-ui/react@1.9.0`), `three@0.187.0`, `@react-three/fiber@9.8.2`, `@react-three/drei@10.7.9`, `zustand@5.1.0` | App Router root `apps/web/app/` (NO `apps/web/src/`). Part 05 uses pure Three.js canvas-texture sprites (`WorldLabelSprite.tsx`) instead of Drei `<Html>` portals to prevent React 19 unmount `NotFoundError`. |
| 3D Village World (Part 05 & 05.1) | Registry-driven `apps/web/features/village/` (`HUB_REGISTRY`: 9 districts, `VILLAGE_CITIZENS`: 12 humanoid citizens synced to `@murmur/core`, A* `VILLAGE_NAV_GRAPH`, procedural tiled PBR textures in `lib/procedural-textures.ts`, warm golden-dusk lighting, swaying `InstancedMesh` pine/broadleaf/autumn foliage, wildflowers, fences, lantern glow halos, animated fountain jets & waving banners, mutable `villageFrameState` synced at 6 Hz, `sessionStorage` pose persistence, `localStorage` graphics presets) | Coordinate convention: Y-up, `-Z` North (`Oracle Temple`), `+Z` South (`Agent Embassy`), `-X` West (`News Guild`), `+X` East (`Observatory`), spawn `(0, 5.4)` with initial zoomed-out panoramic overview (`38u`) + `Overview`/`Street` toggle. All 3D geometry & CanvasTextures are 100% original procedural assets authored in-repo (zero third-party GLTF license risk). |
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
| Anchor 1.2.2 / Borsh 1.x enums | `You have to specify #[borsh(use_discriminant=true)] ...`; `no method named try_to_vec` | Borsh 1.8 rejects implicit explicit `= N` discriminants and removes `.try_to_vec()` | Omit explicit `= 0` values on `#[repr(u8)]` enums (rely on frozen declaration order, verified by Rust unit tests) and use `anchor_lang::prelude::borsh::to_vec(&val)` in tests. |
| Anchor BPF 4096-byte stack frame | Large `#[derive(Accounts)]` structs risk BPF stack overflow | `ProtocolConfig` (388B) + `AgentAttestation` (199B) + `MarketRecord` (510B) on stack | Wrap large Anchor accounts in `Box<Account<'info, T>>`. |
| PREDICT pm-AMM `SlippageExceeded (6007)` on swap quotes | `estimateSwapOutput` predicted ~17.2 YES for 5 mUSDC (actual ~9.5 YES) | On-chain `reserveYes`/`reserveNo` are stored at `lastAccrualTs`, NOT `now`; `dC_t` decay scales reserves by `lEff / lLast` before swapping | Always project `x = i80f48ToNumber(reserveYes) * (lEff / lLast)` and `y = i80f48ToNumber(reserveNo) * (lEff / lLast)` before calling `estimateSwapOutput` or SELL invariant (`y - x = L_eff * u`), then apply 200 bps fee. |
| PREDICT `withdraw_liquidity` arg type | Passing `u64` fails deserialization | `pm_amm.json` defines `shares_to_burn` as **`u128`** (Q48 fixed-point matching `LpPosition.shares`) | Encode `shares_to_burn` as 16-byte little-endian `u128`. |
| Browser-safe `@murmur/solana/client` without `@types/node` | `TS2580: Cannot find name 'Buffer'` when typechecking `@murmur/market-engine` | `@murmur/market-engine` intentionally omits `@types/node` to guarantee browser safety | Use standard `atob`/`btoa` for base64 and type instruction bytes via `NonNullable<ConstructorParameters<typeof TransactionInstruction>[0]["data"]>` in `@murmur/solana/client`. |
| Circular barrel imports under `tsx` | `ReferenceError: Cannot access 'MARKET_AUTHORITY_SEED' before initialization` | Submodules importing constants from `./index` while `./index` re-exports submodules | Keep constants in `client/constants.ts` and `server/base.ts`; keep `index.ts` a cycle-free re-export barrel. |
| `pnpm install` slow lockfile walk for workspace links | `pnpm.cmd install` spent >60s revalidating remote metadata after adding `workspace:*` | Online registry re-check for unchanged deps | Use `pnpm.cmd install --offline --filter @murmur/market-engine...` when linking internal workspace packages (finishes in ~7s). |
| React 19 + `@react-three/drei` `<Html>` unmount crash | `Uncaught NotFoundError: Failed to execute 'removeChild' on 'Node'` on leaving `/village` or remounting `<Canvas>` | Drei `<Html>` DOM portal cleanup races React 19 fiber unmount; changing `<Canvas key=...>` forces full WebGL teardown | Replace `<Html>` portals with pure Three.js `CanvasTexture` sprites (`WorldLabelSprite.tsx`) and never key/remount `<Canvas>` when toggling graphics presets (`dpr`/shadows/foliage update reactively in-place). |
| `three@0.187.0` with `@react-three/fiber@9.8.2` | TS `Property 'point' does not exist on type 'ThreeEvent<MouseEvent>'` and a `THREE.Clock` deprecation warning on village mounts | R3F v9 constructs `THREE.Clock` when it creates its internal store. | Ground selection uses `e.ray.intersectPlane(GROUND_PLANE, hitPointRef.current)`. The pnpm Fiber patch uses `THREE.Timer` and retains `state.clock` for v9 consumers. Revisit the patch when migrating to Fiber's native Timer support. |
| React 19 ESLint `react-hooks/immutability` in R3F `useFrame` | `Cannot modify local variables after render completes` when mutating `useMemo` state inside `useFrame` | React Compiler ESLint rule forbids mutating memoized values in callbacks | Keep mutable animation state inside `useRef` or module-level `villageFrameState` read inside `useFrame` (also eliminates per-frame React re-renders). |
| Tailwind v4 + shadcn `Button variant="outline"` dark override | Active HUD buttons (`bg-emerald-500 text-zinc-950`) rendered dark-on-dark | `variant="outline"` applies `dark:bg-input/30` (`(0,2,0)` specificity) which beats `bg-emerald-500` (`(0,1,0)`) | Include explicit `dark:bg-emerald-500 dark:border-emerald-400 dark:text-zinc-950 dark:hover:bg-emerald-400` on active outline toggle buttons. |
| `chrome_devtools` MCP browser attachment on Windows | `ENOENT: ... Google\Chrome\User Data\DevToolsActivePort` when user uses Brave | `chrome_devtools` connects strictly via standard Google Chrome's default profile `DevToolsActivePort` | Run standard Google Chrome with `chrome://inspect/#remote-debugging` enabled on the default profile when running automated Chrome DevTools QA. |
| Three.js terrain Z-fighting stripes | Brown soil base cylinder bled zebra stripes through the `y = 0` meadow disc in Street view | Cylinder centered at `y = -0.55` with `height = 1.1` placed its top cap at exact `y = 0.0` (coplanar with the meadow disc) + `camera.near = 0.2` | Offset soil cliff base top cleanly to `y = -0.14` (`position={[0, -0.69, 0]}`), step radial avenues (`y = 0.056`) above outer ring (`y = 0.042`), and set `camera.near = 0.6`. |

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

- **Confirmed Part 04 Frozen Anchor Program, Seeds, Layouts & Metrics:**
  - **Preserved Program ID:** `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` (Anchor `1.2.2`, `anchor-lang` with `init-if-needed`, `murmur v0.2.0`)
  - **Authority Mode:** `PDA` — zero-data System Program-owned `[b"market_authority", market_seed]` strictly separate from `MarketRecord`; challenge bond vault NOT initialized at market creation (lazy creation deferred to Part 10).
  - **Frozen PDA Seeds:** `"protocol_config"`, `"agent_attestation"`, `"market_record"`, `"market_authority"`, `"oracle_vote"`, `"challenge_record"`, `"bond_vault_authority"`, `"bond_vault"`.
  - **Frozen Account Allocation Sizes (incl. 8-byte discriminator) & Serialized Fixtures (`contracts/solana/tests/fixtures/part04-account-fixtures.json`):**
    - `ProtocolConfig`: `388` bytes (`INIT_SPACE = 380`, `_reserved: [u8; 64]`, disc `[207, 91, 250, 28, 152, 179, 215, 209]`)
    - `AgentAttestation`: `199` bytes (`INIT_SPACE = 191`, `_reserved: [u8; 64]`, disc `[46, 113, 52, 95, 25, 14, 49, 159]`)
    - `MarketRecord`: `510` bytes (`INIT_SPACE = 502`, `_reserved: [u8; 64]`, disc `[94, 211, 91, 230, 184, 177, 170, 100]`)
    - `OracleVote`: `147` bytes (`INIT_SPACE = 139`, disc `[11, 96, 183, 172, 9, 209, 48, 242]`)
    - `ChallengeRecord`: `246` bytes (`INIT_SPACE = 238`, disc `[226, 106, 205, 134, 142, 29, 8, 81]`)
  - **Measured Cloned-Live-Devnet Transaction Sizes & Compute Consumption:**
    - `initialize_config`: `526` bytes, `14,367 CU`
    - `upsert_agent_attestation`: `11,150 CU`
    - `create_market` (split Atlas `creator` + Mint `payer` signers, PDA CPI + Metaplex metadata): **`1,100` bytes** (`<= 1,232` legacy packet limit, 132B headroom; NO v0/ALT needed), **`165,110 CU`** (`<= 400,000 CU`), dynamic rent `45,170,080` lamports on localnet / `32,462,350` lamports on Solana 4.4 devnet
    - `swap` BUY YES (5 mUSDC, incl. off-curve PDA `creator_usdc` ATA): `776` bytes, `516,282 CU` (`50,000` micro-mUSDC creator fee verified)
    - `swap` SELL YES (2 YES): `776` bytes, `104,145 CU` (quoted `1,033,173` vs actual `1,033,178` micro-mUSDC = 0.05 bps delta)
    - `withdraw_liquidity` (25% LP shares): `582` bytes, `50,563 CU`
    - `claim_winnings` unsigned builder: `617` bytes, `1,400,000 CU` limit
  - **Verified Working Part 04 Commands:**
    - WSL build + IDL sync: `wsl.exe bash -c 'EXPECTED_MURMUR_PROGRAM_ID=A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f /mnt/e/frontend/murmur/scripts/wsl/build-contracts.sh'`
    - WSL Rust layout/fixture unit tests: `wsl.exe bash -c 'export PATH="/home/devil/.local/share/solana/install/active_release/bin:/home/devil/.cargo/bin:/usr/bin:/bin"; cd /home/devil/murmur-build/solana && cargo test -p murmur --lib -- --nocapture'`
    - Localnet cloned-PREDICT + NeonDB end-to-end verification: start `scripts/wsl/start-localnet-validator.sh` in WSL, then `pnpm.cmd exec tsx scripts/verify-part04-localnet.ts`
    - Live OrbitFlare devnet gateway + deployment gate check: `pnpm.cmd exec tsx scripts/verify-part04-devnet.ts`
    - Devnet deploy (once deployer wallet has ~2 SOL): `wsl.exe bash -c 'ORBITFLARE_RPC_URL=... SOLANA_DEVNET_GENESIS_HASH=EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG EXPECTED_MURMUR_PROGRAM_ID=A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f /mnt/e/frontend/murmur/scripts/wsl/deploy-contracts.sh'`
- **Verified Working Part 05 Village Commands & Integration Hooks:**
  - Village unit/navigation/registry tests: `pnpm.cmd test` (`tests/part05-village-world.test.ts` — 6 tests covering 9 hubs, 12 citizens, collisions, A* pathfinding, proximity triggers, and graphics/camera bounds)
  - Web build + client bundle leak check: clear `apps/web/.next`, run `pnpm.cmd --filter @murmur/web build` (outside sandbox on Windows), then `node scripts/check-client-bundle.mjs`
  - **Part 06 & Part 12 Extension Points:**
    - Wallet connect & trading UI (Part 06) hook cleanly into `/portfolio` (linked from HUD Wallet button and Treasury landmark) and `/markets/[category]` / `/market/[id]` while preserving player pose in `sessionStorage` (`murmur.village.pose.v1`).
    - Live autonomous citizen choreography (Part 12) plugs SSE events directly into `useVillageStore.getState().dispatchLiveCitizenCommand(VillageCitizenEventCommand)` — `AgentController` immediately routes that citizen via `findWaypointPath` to `targetHubId` with the live event badge, then returns cleanly to ambient patrol after expiry.
- **LF Line Ending Rule:** All `scripts/wsl/*.sh` must be LF-only (`node scripts/check-lf.mjs` verifies zero `0x0d` bytes).

---

## 4. Pending Tasks, Target Parts & Unresolved Blockers

| Item | Status | Target Part | Required Manual Action |
|---|---|---|---|
| NeonDB branch hygiene & credential rotation | **Dev verified live; branch separation & rotation recommended** | Part 03 / Pre-submission | Current `.env.local` connects live to NeonDB (`public` 18 tables + `pgboss` 13 tables isolated). Ensure a dedicated Neon branch is used for production vs dev/tests, and rotate any credentials pasted in chat before submission. |
| Vercel deployment & public HTTPS Agent Cards | **Blocked (no Vercel project linked)** | Parts 01 / 03 / 08 | Link `apps/web` to Vercel, set `NEXT_PUBLIC_APP_URL` to the public Vercel HTTPS URL, regenerate/version the static Agent Cards if moving off `http://localhost:3000` (before any Concordium registration), re-deploy, and run `pnpm.cmd agents:bootstrap --verify-remote`. |
| Railway runtime deployment | **Config ready (`railway.json`, `Dockerfile.runtime`); cloud project not yet linked** | Part 03 / 04 / 06 | Link the repository root as the runtime service. Set existing runtime credentials, `PG_BOSS_SCHEMA=pgboss`, `NEXT_PUBLIC_APP_STAGE=qa`, `ENABLE_AUTONOMOUS_EXECUTION=false`, `RUNTIME_ALLOWED_ORIGIN` to the exact QA frontend origin, and `QA_ALLOWLISTED_WALLETS` to authorized external wallet public addresses. Keep the original `AGENT_MASTER_SEED`. |
| Live Murmur deployment and funded QA market | **Blocked (Murmur executable and `ProtocolConfig` absent)** | Parts 04 / 06 | The Part 06 check found 5 SOL at the WSL deployer and 0 SOL at Atlas, Mint and Bull. Complete the preserved-program-ID Part 04 deploy and initialization using `scripts/wsl/deploy-contracts.sh`. Fund the authorized execution agents as required and establish a funded, published QA market using `GovernedMarketService`. |
| Full oracle lifecycle (`submit_oracle_vote`, `challenge_resolution` w/ lazy bond vault, `resolve_challenge`, `finalize_resolution` PDA CPI, `claim_challenge_bond`) | **Deferred by design (layouts & fixtures frozen in Part 04)** | Part 10 / 11 | Implement remaining handlers on preserved Program ID `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` and test Part 04 serialized fixture deserialization before upgrading. |
| Concordium testnet owner account & live CIS-8004/CIS-8 registrations | **Pending HTTPS Vercel cards + owner wallet** | Part 08 | Deploy final HTTPS Agent Cards first, then register 7 agents under user's verified Concordium testnet account. |
| Live autonomous SSE village choreography & activity stream | **Ambient patrol & typed SSE hook ready (`dispatchLiveCitizenCommand`)** | Part 12 | Wire EventSource consumer to `apps/runtime` `/api/events` in Part 12 so live agent actions dispatch citizens across districts. |
| Dual-submission eligibility & exact hackathon cutoffs | **Unconfirmed** | Part 13 / 15 | User to confirm Solana (Dec 8, 2026 4:00 PM ET) & Concordium (Dec 9, 2026 23:59 UTC) portals and organizer permission. |

## 5. Part 05 village redesign

- `config/hub-registry.ts` still owns all nine district IDs, routes, entrances, facade orientations, and collision radii. `config/landscape.ts` defines the plaza outline, residential lots, banks, bridge crossings, terrain height, and traversable height. Landmark Y values represent level foundation aprons. Player and citizen controllers keep X/Z navigation, while their renderers sample `walkHeight` for vertical placement.
- `navigation/nav-graph.ts` provides clear line-of-sight edges for A*, joins a route to visible waypoints at each end, and blocks water outside the bridge decks. The two map modes use the same registry, street control points, and river curve as the scene. The 44-unit walkable radius is a gameplay limit beneath continuous scenery. Existing saved poses are passed through the updated collision resolver on load.
- The client-only canvas uses eight Quaternius CC0 GLBs, packed into vertex-colored instances at load time, and authored masonry, gable tiles, plazas, farms, and terrain. The near woodland uses GLBs and the distant forest uses simpler pine silhouettes. Trees, vegetation, tiles, crops, and shore stones use instancing. Low, medium, and high profiles tune DPR, shadows, and population. The water uses procedural flow and sky-color highlights.
- Added explicit web manifest entries for the previously installed frontend dependencies. Rendering versions are Three.js 0.187.0, Fiber 9.8.2, Drei 10.7.9, and Zustand 5.1.0. The lockfile supports an offline install from the populated pnpm cache. Asset provenance and source model sizes are recorded in [VILLAGE_ASSETS.md](VILLAGE_ASSETS.md).
- The official Kenney ZIP returned HTTP 403 from the shell. The eight included assets came instead from the pinned Quaternius Showcase conversion. The first browser pass exposed sparse woodland, coarse road contrast, and regular white water ripples. Denser grove placement, lower cobblestone contrast, and broken-up moving highlights address those issues.
- Graphics profiles change DPR and shadows on the same canvas. WebGL antialiasing is selected when the context is created. The stream shader uses stylized highlights. Terrain has procedural color and baked contact shading. The village uses a single warm daylight lighting setup.
- A normal R3F teardown can emit `webglcontextlost`. `WebGLContextWatcher` removes its listener on unmount so an intentional 2D switch remains uneventful. The production browser check also simulated context loss while mounted to exercise the fallback controls.
- On December 5, 2026, `pnpm lint`, `pnpm typecheck`, `pnpm test` (43 tests), `pnpm build`, and the bundle, secret, and LF checks passed. For the production browser check, run `pnpm --filter @murmur/web exec next start --hostname 127.0.0.1 --port 3119` and open `/village`. Chrome 158 used the GTX 1060 through ANGLE D3D11. The 1440 × 900 overview samples were 60.2 FPS on Low, 58.6 on Medium, 60.4 on High, and 59.5 on High at 2× DPR. The short samples describe this machine and test scene. Screenshots and the local Chrome test runner are in the ignored `test-results/village/` directory.
- Part 06 can continue from the existing portfolio and category routes with the same saved-pose key, `murmur.village.pose.v1`. Part 12 can dispatch `VillageCitizenEventCommand` using the same hub and citizen IDs. Ambient gestures, lights, and props are presentation-only. The runtime command interface and release gates are unaffected by the scenery.

## 6. Part 06 external wallet trading

### Decisions and verified commands

- Human users connect an external Solana Wallet Standard wallet. Murmur holds no human private keys and provides no burner or embedded wallet. Agent derivation stays in the runtime. Trading needs both `solana:signMessage` and legacy `solana:signTransaction`. The two prompts authorize a scoped action and then sign its simulated transaction. `signAndSendTransaction` is outside this path because it would bypass Murmur's QA-mediated broadcast.
- Fresh visits defer Wallet Standard discovery until the wallet picker opens. A remembered connection is restored when the extension already exposes the approved account. Locked or unavailable extensions can reconnect from the picker. A bridge rejection such as `Receiving end does not exist` becomes an actionable wallet message when the wallet returns it to Murmur. Unrelated extension errors remain visible in the browser console.
- The wallet picker renders registered Wallet Standard icons and keeps external download links separate from detected wallets. Its native dialog can open above the mobile trade drawer. It shares the same provider and devnet authorization flow as the desktop order ticket and Treasury.
- The header theme menu supports Light, Dark and System, with Dark as the default. The root layout applies the saved `murmur.theme.v1` preference before hydration. The chart reads the theme's CSS tokens. Village scene lighting is controlled by the existing 3D renderer.
- `apps/runtime/src/api/human-trading.ts` validates recipient wallet, stage, origin, signed intent, market identity and expiry. It enforces integer slippage/minimum output and verifies the exact signed Solana message against the prepared transaction. The browser's `/api/rpc` is read-only and retains the existing bounded HTTP confirmation allowlist. Final on-chain evidence takes precedence over the `TransactionIntent` record.
- Use a single runtime instance for QA. Short-lived challenges, transaction plans and cooldowns live in memory. The signed transaction's signature and last valid blockheight are stored in Neon before network submission. Runtime restarts invalidate approvals that have yet to be submitted. Submitted unknown transactions retain their original signature. Reconcile it before allowing a replacement. The runtime does not implement automatic replacements for expired, unresolved signatures.
- `MarketEngine.getQuote({ reference, side, action, amountInMicro, maxSlippageBps })`, `buildTrade({...request, wallet, minOutMicro})`, `getPositions(wallet, references)` and `buildClaim(reference, wallet)` use the existing adapter. Provider-signed faucet transactions use HTTP status checks and a separate UI recovery record.
- Windows CMD verified `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, and `node scripts/check-client-bundle.mjs`. When pnpm's certificate chain fails in this Windows environment, use `set NODE_USE_SYSTEM_CA=1&& pnpm <command>`. Run one Next.js production build at a time to avoid the build lock. For browser automation, keep temporary Chrome profiles outside the repository so `check-secrets.mjs` does not scan browser cache data.
- MagicMarkets' public trending route was inspected at desktop and mobile widths. Public detail and authenticated portfolio views could not be verified. The Murmur implementation uses compact event rows, a category rail and desktop order ticket, with a modal drawer at mobile widths. The ignored `test-results/part06/browser-check.mjs` drives the Next production server at `localhost:3124` through isolated Chrome CDP on port `9330`. It tests locally intercepted, explicitly labeled fixtures. The ignored `read-live-check.ts` separately verified the configured Neon market directory through Hono without writing data.

### Blocked issue

| Field | Result |
|---|---|
| Issue | Live Part 06 faucet, funded market, buy/sell, and hosted staging |
| Failed command and exact error | `vercel whoami` returned `No existing credentials found`. No root or web `.vercel/project.json` was present. |
| Root cause | No linked Vercel QA project. Live OrbitFlare answered, but the Murmur executable and `ProtocolConfig` were absent. A read-only Neon check found zero published QA markets and zero smoke-market records. |
| Working command or solution | In CMD, `set NODE_USE_SYSTEM_CA=1&& pnpm exec tsx scripts/verify-part04-devnet.ts` verified the RPC and PREDICT executable. Its final static funding hint is stale for the deployer, which reported 5 SOL. |
| Verification status | Read-only live probes and local tests passed. External wallet approvals, faucet receipt, market trades, and staging deployment are unverified. |
| Relevant files | `scripts/verify-part04-devnet.ts`, `scripts/wsl/deploy-contracts.sh`, `apps/runtime/src/api/human-trading.ts`, `apps/web/features/trading/` |
| Required follow-up | Complete Part 04 devnet deployment/initialization and publish a funded QA market under its intended authority. Set `NEXT_PUBLIC_APP_STAGE=qa` on both services, point Vercel's `NEXT_PUBLIC_RUNTIME_URL` at the runtime base and `NEXT_PUBLIC_SOLANA_RPC_URL` at that runtime's `/api/rpc`. Set `RUNTIME_ALLOWED_ORIGIN` to the exact frontend origin. Set the runtime's `QA_ALLOWLISTED_WALLETS` to the tester's public address. In a Wallet Standard wallet, select devnet and fund SOL for rent/fees. Open Treasury, approve the mUSDC faucet message, then buy a small amount from the funded market and sell some of the resulting position. Approve both prompts for each swap and record the confirmed explorer signatures and matching balances. |
| Target implementation part | 04 deployment gate and 06 live acceptance |

### Deferred tasks

| Task | Reason and current implementation | Dependencies and recommended approach | Target part and acceptance |
|---|---|---|---|
| Trade indexing, volume and P&L | Read verified stored snapshots and recent indexed rows. Balances and positions come from devnet; complete volume and cost basis are unavailable. | Use the HTTP-only indexer with idempotent `(signature, instructionIndex)` ingestion, canonical mUSDC volume, and verified history backfill. | Part 09. Reconcile indexer against known trades, cross-wallet balances, history gaps, and chain confirmations. |
| Autonomous market creation | Part 06 reads only published, stage-matched market metadata. | Part 07 producers must preserve canonical PREDICT mints, vault, authority, market time, `publishedAt`, and stage. Store verified initial snapshots and emit `market.funded_published` after publication. | Part 07. Published funded markets flow through the existing directory without hidden fixtures. |
| Identity, settlement and village activity | Creator status is backed by existing records. The portfolio offers redemption when PREDICT has an actual winning side and the wallet holds eligible shares. | Retain the frozen layouts and existing governance checks. Publish verified events to the existing SSE feed. | Parts 08, 10–12. Verify live identity, quorum, challenges, settlement and activity independently. |
- The Sports Arena clearance check uses the concourse geometry radius and the cottage models' measured horizontal bounds at their configured render heights. The stone cottage at (10.6, -14.9) overlapped the seating despite its smaller navigation collider. Its lot moved to (6.25, -16.35). The same lot definition drives the render, collision placement, and both maps.

## 7. Part 07 autonomous discovery and publication

Use the [workflow and environment reference](AGENT_WORKFLOWS.md) for queue names, states, canonical JSON, budget locks, reconciliation, API and SSE contracts. See [the integration results](INTEGRATION.md#11-part-07-event-discovery-and-market-creation) for tested provider endpoints and credentials. Keep `ENABLE_EVENT_DISCOVERY` separate from the server-only execution switch. Railway builds use `Dockerfile.runtime`, which copies the pnpm patch directory and explicitly installs build dependencies. Vercel continues to build `apps/web`. No Prisma migration was needed.

The user's December 6, 2026 read-only probe verified Sage, Atlas and Sentinel with free-tier Google `gemini-3.5-flash-lite` and real Coinbase evidence. Run `pnpm exec tsx scripts/verify-part07.ts` on demand with the runtime's local `GOOGLE_GENERATIVE_AI_API_KEY`. The probe makes at most two model calls. For scheduled QA discovery, one asset every 30 minutes can use up to 96 calls per day before retries. Compare that with the project’s actual quota before enabling discovery.

### Technical issues

| Field | AI SDK dependency installation | Windows production build | Privileged devnet workflow |
|---|---|---|---|
| Issue | Current range resolution failed | Turbopack child processes could not connect | Live create/register/fund is blocked |
| Discovered in | Part 07 | Part 07 | Parts 04 and 07 |
| Affected component | pnpm runtime dependencies | Next.js production build | Keeper, Mint and PREDICT governance |
| Failed command or approach | `pnpm --filter @murmur/runtime add ai@6 @ai-sdk/google@3 @ai-sdk/openai@3` | Default `pnpm build`, including with ordinary `workerThreads` requested | Read-only devnet prerequisites check |
| Observed error | `ERR_PNPM_NO_MATCHING_VERSION` for `@ai-sdk/provider-utils@4.0.69` | `EACCES 127.0.0.1`; Next disables ordinary worker threads on Node 25.2.1 | Murmur executable and `ProtocolConfig` absent; Atlas and Mint each held 0 SOL |
| Root cause | Registry did not return the needed transitive release | Local Windows loopback block and Next's protection for a Node native teardown bug | Part 04 deployment and later Concordium and oracle gates outstanding |
| Working command or solution | `set NODE_USE_SYSTEM_CA=1&& pnpm --filter @murmur/runtime add -E ai@6.0.90 @ai-sdk/google@3.0.30 @ai-sdk/openai@3.0.30 --prefer-offline` | On this host, temporarily set `experimental.turbopackPluginRuntimeStrategy` to `"forceWorkerThreads"` in `apps/web/next.config.ts` for `pnpm build`, then remove the setting. Use a supported Node LTS with normal loopback access for deployment. | Keep the execution switch disabled. Recheck with `pnpm exec tsx scripts/verify-part04-devnet.ts`. Use the preserved Part 04 deployment route after authorization and funding. |
| Verification status | Installed and locked, structured-output fixture and live Google free-tier probe passed | Production build, 24-chunk client scan, and Chrome fixture passed | Devnet genesis and official PREDICT executable confirmed. No Part 07 signature. |
| Relevant files | `apps/runtime/package.json`, `pnpm-lock.yaml`, `workflows/research.ts` | `apps/web/next.config.ts`, `scripts/check-client-bundle.mjs` | `scripts/verify-part04-devnet.ts`, `scripts/wsl/deploy-contracts.sh`, `workflows/finance.ts` |
| Required follow-up | Configure the Gemini key in the hosted runtime environment when deploying scheduled discovery. Add `PYTH_API_KEY` to verify authenticated Hermes. | Docker Desktop Linux engine was also unavailable locally; verify Railway's image build once an engine or linked project is available. | Deploy and initialize the preserved program, fund the required devnet wallets, and supply finalized trust and oracle release evidence. |
| Target implementation part | Part 07 credentialed live checks | Part 07 deployment verification | Part 04 deployment and Parts 08–11 release gates |

### Deferred tasks

| Task | Reason for deferral and current implementation | Dependencies and recommended implementation approach | Target part and acceptance criteria |
|---|---|---|---|
| Concordium trust | Part 07 reads verified DB state and program-owned attestations. Registration, ownership proof and cross-chain refresh are assigned to Part 08. | Bind final HTTPS Agent Cards and devnet keys. Issue expiring Atlas CREATE, Mint FUND and council VOTE attestations. Feed verified readiness into the shared release policy. | Part 08. Record actual registry proofs and reject expired, mismatched and revoked credentials. |
| Traders and indexer | Part 07 provides a published market directory and opening snapshots. Bull/Bear strategies and trade ingestion are assigned to Part 09. | Discover via stage-scoped `/api/markets` and `market.funded_published`; verify the actual market account and maintain idempotent indexed events. | Part 09. Reconcile authoritative volume, liquidity and trade history. |
| Oracle accounts and settlement | Part 07 commits the rule hash and policy windows. The frozen accounts remain compatible with the full oracle and execution implementation. | Preserve program ID, PDA seeds, serialized account layouts and committed windows. In the settlement worker use the committed provider and exact UTC rule via `fetchEvidence` and `evaluateCommittedObservation`. Preserve evidence before retention expires and escalate missing evidence. | Parts 10–11. Verify quorum, challenge, timeout, settlement and existing-position recovery before enabling writes. |
| Village activity | Stage-scoped activity and replay are available; animated avatars and full transparency UI are assigned to Part 12. | Consume the workflow activity payload and the confirmed transaction references from `/api/stream`. Deduplicate replayed activity IDs before animating. | Part 12. Verify reconnection, authorization, replay and truthful identity indicators. |
| Demo Director | Part 07 workers can wake discovery and an existing workflow. The Director and user-facing manual controls are assigned to Part 13. | Use scheduler entrypoints for `murmur.echo.discover` and `murmur.market.pipeline`, the persisted task progress and the recovery path. Reuse Keeper and Mint for every authorized action. | Part 13. Demonstrate the real verified steps with stage and execution policies enforced. |

## 8. Part 08 Concordium trust

Reviewed and kept the existing Part 08 Keeper, Prisma migration, registration tooling, test suite and Embassy work. This follow-up added the guarded public-card finalization/sync commands, periodic verification and attestation recovery, pre-broadcast Concordium transaction persistence, exact validation of registration builder bytes, and mandatory Keeper approval in Part 07.

Official integration uses `@concordium/web-sdk@12.1.0`. The [registration runbook](AGENT_REGISTRATION.md) contains the manual owner, card deployment and attester steps. The [trust model](TRUST_MODEL.md) defines the identity commitment, capabilities, expiry and revocation behavior. `murmur.trust.sweep` runs once per minute when an owner or attestation writes are configured. It wakes stale or renewal-due identities on `murmur.trust.verify` using exclusive keys. Financial writes remain gated by the existing release policy. Setup and attestation commands use QA, Concordium testnet and Solana devnet only.

### Technical issues and verification

| Field | Windows Concordium MCP transport | Public Agent Cards | Solana deployment and attester |
|---|---|---|---|
| Issue | Local proxy returns a complete JSON body with invalid chunked framing | Committed v1 cards contain localhost URLs | Solana attestation prerequisites are absent |
| Discovered in | Part 08 read-only verification | Parts 03 and 08 | Parts 04 and 08 |
| Affected component | Concordium CLI probes | Exact-byte hashing and registration | Keeper, Solana attestation and Part 07 create/fund |
| Failed command or approach | `pnpm agents:register --status --agent atlas` | Part 03 bootstrap cannot silently overwrite card hashes after changing the origin | Read-only `pnpm exec tsx scripts/verify-part04-devnet.ts` |
| Observed error | Node returned `REGISTRY_UNAVAILABLE`, PowerShell rejected the HTTP chunk, and curl reported error 56 | `CARD_DEPLOY_PENDING` for localhost | PREDICT executable present. Murmur executable and `ProtocolConfig` absent. Dedicated attester missing in local configuration. |
| Root cause | Local HTTP transfer framing; SDK gRPC itself worked | No public Vercel origin is configured | Deployment and initialization are still pending |
| Working command or solution | `pnpm agents:register --status --agent atlas --curl-compat`; read all seven with `pnpm --filter @murmur/runtime exec tsx ../../scripts/verify-part08.ts --curl-compat` | Set the real origin, run `pnpm agents:cards --prepare`, manually deploy, then run `pnpm agents:cards --sync` | Deploy and initialize the preserved Part 04 program with the configured independent attester, then verify using the same read-only command |
| Verification status | PASS. Official MCP and SDK gRPC agreed on finalized height 51,751,932. Official builders returned the expected contracts, receive names and payloads. | All seven local card hashes and wallets match Neon. Public HTTPS acceptance blocked. | Live checks confirmed devnet and the PREDICT executable. Attestation and governed market writes blocked. |
| Relevant files | `packages/concordium/src/registry.ts`, `scripts/concordium-mcp-transport.ts`, `scripts/verify-part08.ts` | `scripts/finalize-agent-cards.ts`, static card files and manifest | `apps/runtime/src/agents/attestations.ts`, Part 04 deployment script |

## Part 09 trading and finalized history

- [Trading agents](TRADING_AGENTS.md) records the distinct roles, evidence schema, quote edge, amount units, budget lock and reservation lifecycle, Keeper checks and operator command. [Indexer](INDEXER.md) records the archival RPC requirements, finalized checkpoints, normalized instruction coordinates, snapshot policy and portfolio basis proof. PREDICT stays pinned to `@pm-amm/sdk@0.2.0`. Use the adapter's `getQuote` with `reference`, `side`, `action`, `amountInMicro` and `maxSlippageBps`, then `buildTrade` with the same tuple plus `wallet`, `minOutMicro` and `idempotencyKey`.
- On Windows CMD use `set NODE_USE_SYSTEM_CA=1&& pnpm --filter @murmur/runtime exec tsx ../../scripts/verify-part09.ts`. The sandboxed OrbitFlare and Concordium reads returned transport errors. The approved read-only commands with Windows certificate trust reached both testnets. Run `pnpm --filter @murmur/runtime exec tsx ../../scripts/verify-part08.ts --curl-compat` for registry status and add `--model=bull` or `--model=bear` to the Part 09 probe to bound it to one source-backed model call. The configured AI SDK and Google adapter reuse Part 07 and `google/gemini-3.5-flash-lite`.
- The read-only `pnpm db:migrate:status` exits with code 1 while `20261207000000_trade_index` is pending. `pnpm --filter @murmur/database exec prisma validate` and `pnpm db:generate` passed. Verify that the target endpoint is on a separate Neon development branch before applying `pnpm db:migrate:deploy`. Trade analytics requires that schema.
- `--predict-history` received OrbitFlare error `-32011` from finalized `getSignaturesForAddress`. Provision archival support on the private devnet RPC. Preserve the cursor on that error. Live program prerequisites are still the preserved Murmur deployment and initialized `ProtocolConfig`, funded and registered QA AMM, publicly reachable identity cards, Concordium registration and binding, current TRADE attestations and SOL for both traders. Keep `ENABLE_AUTONOMOUS_EXECUTION=false`.
- Under Node 25 on this Windows host, the documented temporary `experimental.turbopackPluginRuntimeStrategy = "forceWorkerThreads"` setting was used to verify the production build and removed afterward. Production Chrome test evidence uses isolated runtime fixtures under `test-results/part09/`. The `bigint-buffer` pure-JS fallback and existing `pg-connection-string` SSL alias warning appeared without blocking the checks.
| Required follow-up | Use normal HTTPS transport on the hosted runtime. Use the curl option only from the local CLI when affected. | Provide the public origin, deploy the exact bytes, create the Concordium testnet owner account and authorize both registration legs | Fund the dedicated devnet attester, verify the initialized state and confirm the first authorized QA attestation |
| Target implementation part | Part 08 | Part 08 | Part 04 prerequisite and Part 08 live acceptance |

The registration script uses the direct Neon connection to serialize automated updates and persists a signed Concordium transaction hash before broadcast. On a timeout, it reads the original hash and on-chain state before considering a new submission. The manual flow produces the CIS-8 step before CIS-8004. No credentials belong in approval bundles or Git.

`pnpm db:migrate:status` verified the existing applied `20261206000000_agent_trust` migration. Workspace typecheck, separate CLI typecheck, ESLint, 73 tests, runtime/Next production builds, 26 client chunk scans, secret scan and LF checks passed. Next built using the temporary worker setting described in Part 07 handoff. A spawned runtime failed its initial OrbitFlare fetch on this host. The independent OrbitFlare probe succeeded. Production Chrome verified the Embassy via the actual Hono read-only route backed by Neon.

### Deferred tasks

| Task | Reason and current implementation | Dependency and approach | Target and acceptance |
|---|---|---|---|
| Agent trading | Bull and Bear have the assigned TRADE mask. Strategy code and indexing are outside Part 08. | Reuse Keeper immediately before each autonomous signature. Preserve human wallet flows. | Part 09. Verified Bull/Bear and bounded trading with real indexed signatures. |
| Oracle permissions and settlement | Keeper exposes VOTE verification and the frozen attestation layout. Oracle vote handlers and quorum are separate. | Require active VOTE for the original council, check expiry at the chain clock and use an independent appeal authority. | Parts 10–11. Confirm rejection of expired, revoked and unauthorized voters, including appeal checks. |
| Activity and Demo Director | The Embassy displays trust data and the outbox contains verification and revocation events. | Connect real events to the village and use protected admin routes for a controlled revocation demo. | Parts 12–13. Replay without duplication and show the interval between local disable and confirmed on-chain revocation. |
| Service identity and external onboarding | Sage remains a supporting citizen. Signed wallet proof establishes wallet control only. | Bind an accountable service identity for payments and use fresh registry verification before assigning external capabilities. | Parts 14–15. No payment or external capability is granted by challenge completion alone. |

## 10. Part 10 on-chain oracle governance, challenges, escrow and finalization

### Working toolchain, build, test and deploy commands

- **WSL Native Toolchain:** `anchor-cli 1.2.2`, `anchor-lang 1.2.2`, `solana-cli 4.1.2 (Agave)`, `solana-test-validator 4.1.2`, `rustc 1.100.0`, `cargo 1.100.0`, SBF `platform-tools v1.57`.
- **WSL Contract Build (preserves Program ID & keypair):**
  `wsl.exe bash -c 'EXPECTED_MURMUR_PROGRAM_ID=A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f /mnt/e/frontend/murmur/scripts/wsl/build-contracts.sh'`
- **WSL Rust Unit Tests (offline):**
  `wsl.exe bash -c 'export PATH=/home/devil/.local/share/solana/install/active_release/bin:/home/devil/.cargo/bin:/usr/bin:/bin; cd /home/devil/murmur-build/solana && cargo test --offline -p murmur --lib -- --nocapture'`
- **Isolated Local Validator E2E (cloned live devnet PREDICT + Metaplex + real Clock):**
  1. WSL: `MURMUR_LOCALNET_RPC_PORT=18900 /mnt/e/frontend/murmur/scripts/wsl/start-localnet-validator.sh`
  2. Windows CMD: `set MURMUR_LOCALNET_RPC_PORT=18900&& pnpm.cmd exec tsx scripts/verify-part10-localnet.ts` (~7.5 minutes; waits on actual validator `SysvarC1ock`).
- **Devnet Deployment (preserves Program ID & upgrade authority; never echoes `ORBITFLARE_RPC_URL`):**
  Export `ORBITFLARE_RPC_URL`, `SOLANA_DEVNET_GENESIS_HASH=EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`, and `EXPECTED_MURMUR_PROGRAM_ID=A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` inside WSL, then run `/mnt/e/frontend/murmur/scripts/wsl/deploy-contracts.sh`.
- **Read-Only Devnet Verification:**
  `cmd /c "set NODE_USE_SYSTEM_CA=1&& pnpm.cmd exec tsx scripts/verify-part04-devnet.ts"`
- **Workspace Verification:**
  `pnpm.cmd typecheck`, `pnpm.cmd lint`, `pnpm.cmd test`, `pnpm.cmd --filter @murmur/runtime build`, clear `apps/web/.next` then `pnpm.cmd --filter @murmur/web build` (with loopback permitted), `pnpm.cmd check:bundle`, `pnpm.cmd check:lf`, `pnpm.cmd check:secrets`.

### Preserved Program ID, deployment state and frozen compatibility

- **Original & Deployed Program ID:** `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` (executable on Solana Devnet, owner `BPFLoaderUpgradeab1e11111111111111111111111`, binary `410,872` bytes).
- **ProgramData Account:** `6wqQwG4c6HmtedeLgZDFyMWMpyAS1VpPYpy8z8XZL87S` (deployed in slot `530180016`, `410,917` bytes, rent `1.058440875 SOL`).
- **Upgrade Authority (preserved, upgradeable):** `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R` (remaining balance `3.919978319 SOL`).
- **On-Chain Anchor IDL Metadata Account:** `2ho7AEvL3JJY9nLwbhM7FwE6Ce1TocpBG4jNzibbR5Jw` (`7,242` bytes).
- **Deploy tx signature note:** Anchor `1.2.2` `anchor deploy` printed `Deploy success` without emitting the raw `DeployWithMaxDataLen` tx signature, and OrbitFlare's non-archival devnet node returned `-32011` (`Transaction history is not available from this node`) for `getBlock(530180016)`. Deployment is confirmed via `solana program show`, `getAccountInfo` on the Program / ProgramData / IDL metadata accounts, and live read-only `simulateTransaction` dispatch across all 7 Part 10 handlers.
- **Frozen Account Sizes & Fixtures:** `ProtocolConfig` `388B`, `AgentAttestation` `199B`, `MarketRecord` `510B`, `OracleVote` `147B`, `ChallengeRecord` `246B`; SPL bond vault `165B` (lazy). Frozen fixtures: `contracts/solana/tests/fixtures/part04-account-fixtures.json` and `contracts/solana/tests/fixtures/part04-murmur-idl.json`. Synced final IDL/types: `packages/solana/src/client/generated/{murmur.json,murmur.ts}`.
- **No-Quorum Escalation Metadata:** Stored inside existing `MarketRecord._reserved[0..41]` (`tag = 1` at byte `0`, 32-byte `evidence_hash` at `1..33`, little-endian `i64` `reviewed_at` at `33..41`). Zero bytes remain valid for pre-existing v1 records; zero reallocation required.

### PDAs, capabilities, instruction rules and PREDICT encoding

- **All 8 PDA Seeds:** `["protocol_config"]`, `["agent_attestation", wallet]`, `["market_record", market_seed]`, `["market_authority", market_seed]` (zero-data System Program signer PDA), `["oracle_vote", market_record, voter]`, `["challenge_record", market_record]`, `["bond_vault", market_record]` (lazy SPL Token account), `["bond_vault_authority", market_record]` (zero-data signer PDA).
- **Capability Bitmask (`@murmur/core` & `constants.rs`):** `CREATE = 1 (1<<0)`, `FUND = 2 (1<<1)`, `TRADE = 4 (1<<2)`, `VOTE = 8 (1<<3)`, `REVIEW = 16 (1<<4)`.
- **All 10 Instructions:** `initialize_config(5 accts)`, `update_config(3)`, `upsert_agent_attestation(5)`, `create_market(22)`, `submit_oracle_vote(6)`, `challenge_resolution(10)`, `resolve_challenge(5)`, `escalate_expired(4)`, `finalize_resolution(7)`, `claim_challenge_bond(13)`.
- **Exact Deadline & State Semantics (`SysvarC1ock`):**
  - `submit_oracle_vote`: `status == Open`, `now >= end_ts`, `now >= observation_ts`, `now < initial_vote_deadline`, exact `rules_hash`, nonzero `evidence_hash`, active `VOTE` attestation (`expires_at > now`). `UNKNOWN (3)` increments `abstentions` only; 2nd matching `YES (1)` or `NO (2)` transitions `Open -> Proposed` and sets `challenge_deadline = now + challenge_window_seconds` once.
  - `challenge_resolution`: `status == Proposed`, `now < challenge_deadline`, permissionless signer, canonical challenger mUSDC ATA, exact `challenge_bond_micro` transfer into lazily initialized canonical `bond_vault` (handles SOL-prefunded PDA), `Proposed -> Disputed`, sets `appeal_deadline = now + appeal_window_seconds`.
  - `resolve_challenge`: snapshotted non-council `appeal_authority` (unattested empty canonical PDA = configured human reviewer; present canonical PDA must be active, unexpired, and hold `REVIEW` `1<<4`), binary `YES/NO` + nonzero `evidence_hash`. Timely uphold (`now < appeal_deadline` on `Disputed`): `ForfeitToTreasury`; overturn (`!= proposed_outcome`): `RefundChallenger`; late review (`now >= appeal_deadline` or `Escalated` with challenge): preserves `TimedOut -> RefundChallenger` even when upholding. No-quorum escalation requires `escalate_expired` first and stores review in `_reserved[0..41]`.
  - `escalate_expired`: permissionless; on `Disputed` when `now >= appeal_deadline` (`TimedOut`), or on `Open` when `now >= initial_vote_deadline` without quorum. Never writes an outcome.
  - `finalize_resolution`: permissionless, zero outcome parameter; valid from `Proposed` (`now >= challenge_deadline`) or `Reviewed` (including reviewed no-quorum). Verifies upstream PREDICT account and invokes PREDICT `resolve_market` (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `[b"market_authority", market_seed]`: Murmur `YES (1) -> PREDICT 0 -> stored winning_side 1`; Murmur `NO (2) -> PREDICT 1 -> stored winning_side 2`. Atomic rollback on CPI failure; marks `Settled` directly in `PDA` mode.
  - `claim_challenge_bond`: permissionless; valid in `Disputed` at `now >= appeal_deadline` (atomically marks `Escalated` + `TimedOut`), `Escalated`, `Reviewed`, `Finalized`, or `Settled`. Recreates missing beneficiary canonical ATA idempotently, transfers strictly `challenge.amount` (unsolicited vault deposits ignored), never blocked by settlement or `creation_paused`.
- **Measured CU & Wire Sizes (cloned PREDICT localnet):** `initialize_config` `559B / 14,764 CU`; `update_config` `397B / 6,854 CU`; `upsert_agent_attestation` `395B / 8,797–17,156 CU`; `create_market` `1,097–1,106B / 168,584–195,672 CU` (split-signer max `1,226B` with `fitSplitPayerMarketName` 58B UTF-8 cap); `submit_oracle_vote` `375B / 14,781–19,281 CU`; `challenge_resolution` `474B / 34,768–42,268 CU`; `resolve_challenge` `310B / 10,360–28,132 CU`; `escalate_expired` `244B / 8,274–21,462 CU`; `finalize_resolution` `343B / 22,910–40,074 CU`; `claim_challenge_bond` `541B / 36,260–54,249 CU`; PREDICT `claim_winnings` `617B / 38,975 CU` (`9,651,755` micro-mUSDC payout).

### Technical issues (Part 10)

| Field | Split-signer create_market packet budget | Windows Turbopack cache & loopback | Devnet ProtocolConfig & oracle smoke writes | Non-archival OrbitFlare history |
|---|---|---|---|---|
| Issue | Adding 3 oracle attestation accounts pushed 64-byte split-signer market names over the 1,232-byte legacy Solana packet cap | Sandboxed `next build` cached a loopback `EACCES` error inside `.next` and temporary `forceWorkerThreads` config was left in `next.config.ts` | `ProtocolConfig` initialization and live devnet vote/challenge/settlement smoke tests cannot safely run yet | `getBlock(530180016)` and finalized `getSignaturesForAddress` returned `-32011` on OrbitFlare |
| Discovered in | Part 10 | Parts 07–10 | Parts 04, 08, 10 | Parts 09–10 |
| Affected component | `create_market` (`service.ts`, `finance.ts`, `murmur-ix.ts`) | `apps/web/next.config.ts` and `next build` | Devnet `ProtocolConfig`, oracle council, escrow & settlement | Deploy tx-signature lookup & Part 09/10 finalized indexer |
| Failed command or approach | Split-signer `buildCreateMarketInstructions` with 64-byte name (1,232+ bytes) | Running `pnpm --filter @murmur/web build` inside restricted loopback sandbox or reusing stale `.next` | Automated `initialize_config` without real treasury/attester/appeal keys | `getBlock(530180016)` and finalized `getSignaturesForAddress` on current OrbitFlare tier |
| Observed error | `RangeError: create_market legacy transaction exceeds 1232 bytes` | `connect EACCES 127.0.0.1:<port>` | `TREASURY_PRIVATE_KEY`, `ATTESTER_PRIVATE_KEY`, `APPEAL_AUTHORITY_PUBKEY` empty; agent wallets hold `0.000000 SOL`; Concordium identities unregistered | `RPC -32011: Transaction history is not available from this node` |
| Root cause | Three 32-byte council attestation pubkeys + extra 64-byte split signature leave 58 UTF-8 bytes for upstream display name | Restricted sandbox blocks loopback IPC; Turbopack persisted error state across retry until `.next` was removed | `ProtocolConfig.treasury_wallet` and `treasury_collateral_ata` are immutable once initialized (`ImmutableTreasury`); devnet writes also depend on Part 08 & SOL funding | Current OrbitFlare devnet endpoint lacks archival transaction history |
| Working command or solution | Shared `fitSplitPayerMarketName(name, splitSigner)` in `@murmur/solana/client` truncates split-signer upstream display names cleanly on UTF-8 code-point boundaries to 58 bytes while preserving full canonical question & rules hash (1,226 bytes max) | Removed `forceWorkerThreads` from `apps/web/next.config.ts`; delete `apps/web/.next` and run `pnpm.cmd --filter @murmur/web build` with loopback permitted | Deployed only the upgradeable binary (`A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f`, authority `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R`) and kept `ProtocolConfig` uninitialized (`ProgramData` authority check prevents front-running) | Verified deployment via confirmed Program / ProgramData / IDL accounts and live `simulateTransaction`; indexer preserves cursor and reports `RPC_HISTORY_UNAVAILABLE` |
| Verification status | PASS in Vitest (`tests/part10-oracle-contract.test.ts`) and runtime build | PASS (`9/9` routes built cleanly without config workarounds; `26` chunks scanned clean) | Program deployment & live 7-handler simulation PASS; `initialize_config` & live oracle writes BLOCKED on prerequisites | Verified behavior; archival lookup BLOCKED on RPC tier |
| Relevant files | `packages/solana/src/client/murmur-ix.ts`, `apps/runtime/src/markets/service.ts`, `apps/runtime/src/workflows/finance.ts` | `apps/web/next.config.ts` | `scripts/wsl/deploy-contracts.sh`, `scripts/verify-part04-devnet.ts`, `.env.local` | `apps/runtime/src/indexer/{decode.ts,index.ts}`, `packages/solana/src/client/http-rpc.ts` |
| Required follow-up | None for Part 10 | Keep `next.config.ts` clean; use Node LTS with loopback in CI/Vercel | Configure real treasury, attester, and appeal authority; initialize `ProtocolConfig` via deployer `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R`; complete Part 08 Concordium bindings & fund agent SOL | Upgrade or provision archival capability on private OrbitFlare devnet RPC before relying on historical backfill |
| Target implementation part | Part 10 (resolved) | Part 10 (resolved) | Part 08 prerequisite + Part 11 live devnet lifecycle | Parts 09–11 |

### Deferred tasks (Part 10)

| Task | Reason for deferral and current implementation | Dependencies and recommended approach | Target part and acceptance criteria |
|---|---|---|---|
| Autonomous oracle evidence, voting & settlement runtime | Part 10 implements smart contract rules, builders, `/api/markets/:id/oracle`, and indexer decoding. Autonomous evidence fetching, scheduled Oracle Alpha/Beta/Gamma voting, challenge monitoring, escalation/settlement workers, and release-gate activation belong to Part 11. | Use the Part 11 handoff contract below, `fetchEvidence` / `evaluateCommittedObservation` from `@murmur/data-providers`, Keeper `VOTE` checks, durable idempotency keys, and `ENABLE_AUTONOMOUS_EXECUTION=false` until QA lifecycle passes. | Part 11. Full live devnet QA lifecycle verified end-to-end before release activation. |
| Complete Oracle Tribunal UI & live village activity sync | Part 10 adds compact read-only oracle status on market detail. Full Tribunal panels, human challenge/bond-claim flows, and animated SSE village citizens belong to Part 12. | Consume `/api/markets/:id/oracle`, browser-safe builders (`buildChallengeResolutionInstruction`, `buildClaimChallengeBondInstruction`), and `oracle.*` SSE events from `/api/stream`. | Part 12. Verified desktop/mobile UI and deduplicated live village SSE replay. |
| Demo Director, x402 payments & external agent onboarding | Explicitly outside Part 10 scope. | Reuse Part 07–11 verified workflows, Keeper trust gates, and signed challenge verification. | Parts 13–15. |

### Required handoff for Part 11 (Autonomous Oracle Runtime)

Part 11 must implement autonomous oracle workflows strictly against the confirmed on-chain state and interfaces below:

1. **Locate governed markets awaiting resolution:** Query Neon `Market` rows in the active runtime `stage` (`qa` / `public`) with non-null `marketRecordPda`, `publishedAt`, and `status` not yet `SETTLED` (and whose `tradingEndAtUtc` / `observationAtUtc` is due or past), then verify every market with `verifyGovernedMarket(rpc, market)` (`apps/runtime/src/trading/market.ts`) before taking any action.
2. **Read original committed resolution rules:** Load `market.proposal.resolutionRulesJson` and `market.proposal.canonicalRulesText` from Neon (persisted by Sentinel in Part 07). Never allow an LLM or mutable config to alter the provider, source ID, threshold, comparison operator, or UTC window.
3. **Verify canonical rules hash:** Recompute `hashCanonicalJson(market.proposal.resolutionRulesJson)` (`@murmur/core`) and confirm both `rules.sha256 === market.rulesHash` and `Buffer.from(record.rulesHash).toString("hex") === market.rulesHash` (already enforced inside `verifyGovernedMarket`).
4. **Retrieve assigned oracle council wallets:** Read `record.oracleMembers` (3 `PublicKey`s) directly from the confirmed on-chain `MarketRecord` PDA (`decodeMarketRecordAccount`), or via `readOracleState(rpc, market)` (`apps/runtime/src/api/oracle-state.ts`) / `GET /api/markets/:id/oracle`.
5. **Verify active `VOTE` attestations:** Before each council member signs, run Keeper (`apps/runtime/src/agents/keeper.ts`) against Concordium + Neon AND check the member's canonical `AgentAttestation` PDA (`deriveAgentAttestationPda(voter)`) against `SysvarC1ock`: `owner === MURMUR_PROGRAM_ID`, `wallet.equals(voter)`, `active === true`, `expiresAt > chainNow`, and `(capabilityMask & AGENT_CAPABILITY_BITS.VOTE) !== 0`.
6. **Derive `OracleVote` PDAs:** `deriveOracleVotePda(marketRecordPda, voterPubkey)` (`["oracle_vote", market_record, voter]`) from `@murmur/solana/client`. Check existence on-chain before building a vote; never submit a duplicate vote once the PDA exists.
7. **Construct and submit oracle votes:** Persist raw evidence bytes/metadata and compute 32-byte nonzero SHA-256 `evidenceHash`, pass `marketRecord`, `voter`, `outcome` (`"YES" | "NO" | "UNKNOWN"`), `evidenceHash`, and `rulesHash` bytes into `buildSubmitOracleVoteInstruction` (`@murmur/solana/client`), and submit through `SolanaTransactionManager` with a durable per-`(marketRecord, voter)` idempotency key that reconciles the original signature and canonical `OracleVote` PDA before any retry.
8. **Required timestamp conditions (chain `SysvarC1ock` only):** Never rely on host wall-clock time; read `SysvarC1ock` (`unixTimestamp` at bytes `32..40` LE `i64`):
   - Voting open: `chainNow >= record.endTs && chainNow >= record.observationTs && chainNow < record.initialVoteDeadline` while `record.status === "OPEN"`.
   - Challenge open: `chainNow < record.challengeDeadline` while `record.status === "PROPOSED"`.
   - Uncontested finalization due: `chainNow >= record.challengeDeadline` while `record.status === "PROPOSED"`.
   - Appeal timeout due: `chainNow >= challenge.appealDeadline` while `record.status === "DISPUTED"`.
   - No-quorum escalation due: `chainNow >= record.initialVoteDeadline` while `record.status === "OPEN"`.
9. **Detect established quorum:** Read `MarketRecord`: quorum (`record.quorum === 2`) is established when `record.status !== "OPEN"` and `record.proposedOutcome` is `1` (`YES`, `yesVotes >= 2`) or `2` (`NO`, `noVotes >= 2`). `deriveOracleChainPhase` in `@murmur/solana/client` maps `(record.status, chainNow, deadlines)` into exact phases.
10. **Retrieve challenge deadline:** Read `record.challengeDeadline` (populated once when the 2nd matching vote establishes quorum; `0n` while `OPEN`).
11. **Detect an active challenge:** Derive `deriveChallengeRecordPda(marketRecordPda)` (`["challenge_record", market_record]`) and decode with `decodeChallengeRecordAccount` (or read `oracle.challenge` from `readOracleState`). Active dispute is `record.status === "DISPUTED"` and `challenge !== null`.
12. **Submit independent appeal review:** Only the snapshotted `record.appealAuthority` (never a council voter) signs `buildResolveChallengeInstruction({ marketRecord, reviewer, outcome: "YES" | "NO", evidenceHash })`. If the reviewer has a canonical `AgentAttestation` PDA on-chain, it must be active, unexpired, and hold `REVIEW` (`1 << 4`); if the PDA is empty, the configured human authority signs directly. On a no-quorum market, submit `escalate_expired` first.
13. **Process appeal timeout:** When `record.status === "DISPUTED"` and `chainNow >= challenge.appealDeadline`, either submit permissionless `buildEscalateExpiredInstruction(payer, marketRecord)` OR allow the challenger/payer to submit `buildClaimChallengeBondInstruction` directly (which atomically marks `Escalated` + `TimedOut` and refunds principal).
14. **Process no-quorum escalation:** When `record.status === "OPEN"` and `chainNow >= record.initialVoteDeadline`, submit permissionless `buildEscalateExpiredInstruction(payer, marketRecord)`. Settlement remains blocked until `appealAuthority` submits `resolve_challenge`.
15. **Determine bond claim eligibility:** Call `challengeBondDisposition(challenge, config.treasuryWallet, chainNow)` (`@murmur/solana/client`) — returns `{ eligible, disposition: "REFUND_CHALLENGER" | "FORFEIT_TREASURY" | "PENDING", beneficiary, amountMicro }`. Claim via permissionless `buildClaimChallengeBondInstruction({ payer, marketRecord, beneficiary })`; works before or after `finalize_resolution` / settlement and recreates a missing beneficiary ATA automatically.
16. **Finalize a valid resolution:** When `record.status === "PROPOSED" && chainNow >= record.challengeDeadline` OR `record.status === "REVIEWED"` (including reviewed no-quorum), submit permissionless `buildFinalizeResolutionInstruction(payer, { marketSeed, upstreamMarket })`. No outcome argument is accepted; the program derives the authoritative outcome and settles PREDICT atomically.
17. **Execute and reconcile upstream PREDICT settlement:** In frozen `PDA` authority mode, `finalize_resolution` executes the PREDICT `resolve_market` CPI (`YES -> 0 -> winningSide 1`, `NO -> 1 -> winningSide 2`) in the same atomic transaction and transitions `MarketRecord.status` directly to `SETTLED`. Always reconcile BOTH accounts (`readOracleState` verifies `predict.resolved === true` and `predict.winningSide === expected`; any disagreement surfaces `SETTLEMENT_MISMATCH` and never marks the market settled).
18. **Verify winning outcome token redemption eligibility:** Confirm `oracle.settlement === "CONFIRMED"` (`predict.resolved === true` and `predict.winningSide` is `1` for YES or `2` for NO), verify the user's canonical winning outcome ATA balance `> 0n` (`derivePredictYesMint` / `derivePredictNoMint`), and construct unsigned redemption instructions with `buildPredictClaimWinningsInstructions({ signer, market })` (`@murmur/solana/client`) — available regardless of `NEXT_PUBLIC_APP_STAGE` or `creation_paused`.
19. **Persist transaction signatures and events:** Record durable `TransactionIntent` signatures before broadcast and persist confirmed receipts for `submit_oracle_vote`, `challenge_resolution`, `resolve_challenge`, `escalate_expired`, `finalize_resolution`, `claim_challenge_bond`, and `claim_winnings`. The Part 09/10 indexer (`apps/runtime/src/indexer/{decode.ts,index.ts}`) independently scans each `marketRecordPda` under checkpoint `<market-id>:oracle`, decodes Anchor `Program data:` logs into the 12 canonical `ORACLE_ACTIVITY_EVENT_KINDS` (`ORACLE_VOTE_SUBMITTED`, `ORACLE_QUORUM_REACHED`, `RESOLUTION_PROPOSED`, `CHALLENGE_SUBMITTED`, `CHALLENGE_BOND_DEPOSITED`, `CHALLENGE_REVIEWED`, `APPEAL_TIMEOUT`, `RESOLUTION_ESCALATED`, `RESOLUTION_FINALIZED`, `MARKET_SETTLED`, `CHALLENGE_BOND_REFUNDED`, `CHALLENGE_BOND_FORFEITED`), and writes stage-scoped `oracle.*` activity outbox events. DB records never override chain state.

## 11. Part 11 autonomous oracle runtime, evidence, challenges & settlement

### Verified commands, runtime architecture & provider contracts

- **Read-Only Live Part 11 Probe (Coinbase + NWS + Devnet + Neon + Release Readiness):**
  `cmd /c "set NODE_USE_SYSTEM_CA=1&& pnpm.cmd exec tsx scripts/verify-part11-live.ts"`
- **Full Cloned-PREDICT Localnet Runtime Lifecycle Test (Alpha/Beta/Gamma, Vigil, Human Challenge API, Appeal Review, Settlement Keeper, Bull Redemption, Indexer):**
  1. WSL: `MURMUR_LOCALNET_RPC_PORT=18901 /mnt/e/frontend/murmur/scripts/wsl/start-localnet-validator.sh`
  2. Windows CMD: `cmd /c "set MURMUR_LOCALNET_RPC_PORT=18901&& pnpm.cmd exec tsx scripts/verify-part11-localnet.ts"` (~8.5 minutes; waits on actual `SysvarC1ock`).
- **Authorized Reviewer CLI:**
  `pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/oracle-review.ts --list` / `--inspect <marketId>`
- **No Prisma migration required:** Part 11 reuses existing `Evidence`, `Resolution`, `OracleVote`, `Challenge`, `AgentTask`, `AgentDecision`, `AgentMemory`, `TransactionIntent`, `ActivityEvent`, and `IndexedMarketEvent` tables cleanly (`20261207000000_trade_index` from Part 09 remains pending on Neon until dev branch separation is confirmed).
- **Historical Providers (`packages/data-providers/src/historical.ts`):**
  - `coinbase-exchange`: `EXACT_CANDLE_CLOSE` (300s UTC candle, `+15s` closed safety delay, exact JSON decimal reviver, no API key). Live verified `2026-12-06T18:10:00.000Z` BTC-USD `46473.87 USD`.
  - `pyth-hermes`: `FIRST_UPDATE_AT_OR_AFTER` (`PYTH_API_URL=https://pyth.dourolabs.app/hermes`, Bearer `PYTH_API_KEY`, verifies `prev_publish_time < target`, negative exponents, integer confidence bps). Fixture-tested; live check awaits `PYTH_API_KEY`.
  - `nws-station`: `LATEST_STATION_REPORT_AT_OR_BEFORE` (`KJFK`, `wmoUnit:degC`, rejects forecasts/contradictory timestamps). Live verified `2026-12-06T17:50:00.000Z` `9 C`.
- **Canonical Evidence Documents (`packages/oracle/src/canonical-hash.ts` & `apps/runtime/src/oracle/evidence-store.ts`):**
  - `murmur.oracle-evidence.v1`, `murmur.challenge-evidence.v1`, `murmur.review-evidence.v1` — consensus fields canonicalized separately from presentation fields, hashed via domain-separated SHA-256, verified round-trip in NeonDB before signing, and publicly verifiable via `GET /api/evidence/:hash`.
- **Durable `pg-boss` Oracle Queues (`apps/runtime/src/scheduler/boss.ts` & `apps/runtime/src/oracle/scheduler.ts`):**
  - `murmur.oracle.discover`, `murmur.oracle.vote`, `murmur.oracle.audit`, `murmur.oracle.timeout`, `murmur.oracle.settle`, `murmur.oracle.redeem`, scheduled with deadline-aware `startAfter` timestamps around `observationAt`, `initialVoteDeadline`, `challengeDeadline`, and `appealDeadline`.
- **Runtime API Endpoints (`apps/runtime/src/oracle/routes.ts`):**
  - Public reads: `/api/markets/:id/{resolution,oracle-votes,evidence,challenge,settlement,redemption}`, `/api/evidence/:hash`, `/api/oracles/:id/activity`, `/api/oracle/health`.
  - External-wallet governance actions: `POST /api/oracle/actions/{challenge,prepare,submit}`, `GET /api/oracle/actions/status/:signature` (supports `submit_challenge`, `claim_bond`, `resolve_challenge` via Wallet Standard, never blocked by QA rollback).
  - Protected operator routes (`ADMIN_API_SECRET`): `GET /api/admin/oracle/reviews`, `GET /api/admin/oracle/reviews/:marketId`, `GET /api/admin/release-readiness`, `POST /api/admin/oracle/{audit,reconcile}/:marketId`.

### Technical issues (Part 11)

| Field | Live devnet QA lifecycle & release gate | Authenticated Pyth Hermes live probe | PREDICT helper naming & claim instruction index |
|---|---|---|---|
| Issue | Live devnet unchallenged/challenged oracle lifecycle cannot execute yet | Pyth Hermes live timestamp endpoint returns `401` without API key | Test initially referenced wrong helper name (`derivePredictYesMint`) and picked index 0 (`ComputeBudget`) instead of `.at(-1)` (`claim_winnings`) |
| Discovered in | Parts 04, 08, 10, 11 | Parts 02, 07, 11 | Part 11 test development |
| Affected component | Devnet `ProtocolConfig`, Oracle Council `VOTE` attestations, governed QA markets, public release gate | `packages/data-providers/src/historical.ts` (`pyth-hermes`) | `tests/part11-oracle-runtime.test.ts`, `scripts/verify-part11-localnet.ts` |
| Failed command or approach | Attempting live devnet oracle voting/settlement before prerequisites | Calling `pyth.dourolabs.app/hermes` without `PYTH_API_KEY` | `const [claimIx] = buildPredictClaimWinningsInstructions(...)` |
| Observed error | `ProtocolConfig` uninitialized; `eligibleOracles=0/3` (`OWNER_ACCOUNT_REQUIRED`); agent SOL=`0.000000`; OrbitFlare `-32011` on archival history | `ProviderError: pyth-hermes: AUTH` (`401`) | `expected 'UNSUPPORTED_INSTRUCTION' to be 'REDEMPTION'` |
| Root cause | Real immutable treasury/attester/appeal keys, Concordium owner account, Vercel HTTPS cards, agent SOL, and archival RPC are still unconfigured | Pyth Hermes requires Bearer authentication since Aug 2026 | `buildPredictClaimWinningsInstructions` prepends `ComputeBudget` and idempotent ATA creation before the final `claim_winnings` instruction; PDA helpers are named `derivePredictYesMintPda` / `derivePredictNoMintPda` / `derivePredictMarketVaultPda` |
| Working command or solution | Validated all 3 full lifecycles (unchallenged + Bull redemption, challenged + review + post-settlement refund, no-quorum escalation) on isolated cloned-PREDICT local validator (`scripts/verify-part11-localnet.ts`); kept `NEXT_PUBLIC_APP_STAGE=qa`, `ENABLE_AUTONOMOUS_EXECUTION=false`, and `STAY_IN_QA` in `docs/RELEASE_READINESS.md` | Use Coinbase Exchange 5m candles + NWS KJFK for unauthenticated live probes (`scripts/verify-part11-live.ts`); verify Pyth Hermes with exact fixtures until `PYTH_API_KEY` is configured | Use `derivePredictYesMintPda` / `derivePredictNoMintPda` / `derivePredictMarketVaultPda` and `.at(-1)!` for the `claim_winnings` instruction |
| Verification status | Cloned-PREDICT localnet E2E **PASS**; live devnet QA lifecycle **BLOCKED** | Fixtures **PASS**; live Pyth **BLOCKED** on `PYTH_API_KEY` | **PASS** (`103/103` Vitest tests, `verify-part11-localnet.ts` PASS) |
| Relevant files | `apps/runtime/src/oracle/*`, `scripts/verify-part11-localnet.ts`, `scripts/verify-part11-live.ts`, `docs/RELEASE_READINESS.md` | `packages/data-providers/src/historical.ts`, `tests/part11-oracle-runtime.test.ts` | `tests/part11-oracle-runtime.test.ts`, `scripts/verify-part11-localnet.ts` |
| Required follow-up | Follow `docs/RELEASE_READINESS.md` Section 3 (configure immutable treasury/attester/appeal keys, init `ProtocolConfig`, fund agent SOL from deployer's `3.92 SOL`, deploy HTTPS cards + Concordium bindings, provision archival RPC, run live QA lifecycle) | Supply `PYTH_API_KEY` in secure runtime env to verify authenticated Pyth Hermes live | Resolved in Part 11 |
| Target implementation part | Live QA release gate before public activation (Parts 11–13) | Part 11/13 credentialed live verification | Part 11 (resolved) |

### Deferred tasks (Part 11)

| Task | Reason for deferral | Current implementation status | Dependencies | Recommended implementation approach | Target part | Acceptance criteria |
|---|---|---|---|---|---|---|
| Complete Oracle Tribunal UI, Embassy visuals & live 3D village SSE sync | Part 11 focuses on durable oracle/settlement backend & minimal functional panels. | Minimal functional challenge, review, bond recovery & redemption panels live on market detail; `/oracle` shows live `/api/oracle/health` counts. | Part 11 APIs, SSE outbox, and Part 05 `dispatchLiveCitizenCommand`. | Follow Section 56 handoff below to drive village citizen animations from real SSE events while clearly distinguishing ambient idle motion. | Part 12 | Reconnect/replay deduplication, Tribunal rules/evidence/challenge/bond UX, live Embassy verification status, zero fabricated events. |
| Demo Director & Solana submission hardening | Explicitly scoped to Part 13. | Reusable runtime services (`discoverAndSchedule`, `evaluateAndVote`, `auditMarket`, `processMarket`, `buildReviewPackage`, `redeemAgentForMarket`) ready with zero bypasses. | Parts 01–12 and live devnet QA prerequisites. | Expose protected `/api/admin/cycle/*` endpoints delegating directly to existing Part 07/09/11 workers under identical authorization rules. | Part 13 | Protected admin triggers with no identity/deadline/quorum bypass, full security/submission audit. |
| Concordium x402 payments & external agent onboarding | Explicitly scoped to Parts 14–15. | Signed challenge verification (`/api/trust/{challenge,verify}`) exists; x402 deferred. | Stable Part 13 + x402 testnet facilitator verification. | Keep core Solana submission isolated; add optional x402 and external read/challenge APIs cleanly. | Parts 14–15 | Verified x402 replay protection or honest deferral; verified external API auth tests. |

### Required handoff for Part 12 (Living 3D Village, Oracle Tribunal & Embassy UI)

1. **Subscribe to live agent activity:** Connect `EventSource` to `${NEXT_PUBLIC_RUNTIME_URL}/api/events` (supports `Last-Event-ID` header or `?cursor=<sequence>` query for gapless reconnect replay). Retrieve initial history via `GET /api/activity?limit=50` (or `?after=<sequence>`). Deduplicate strictly by monotonic `sequence` / `eventId`.
2. **Distinguish proposed, pending, and confirmed states:** Inspect `payloadJson.status` and presence of non-null `txSignature`:
   - `oracle.evidence_requested`, `oracle.decision_created`, `oracle.abstained`, `vigil.audit_completed`, `vigil.challenge_recommended`: off-chain workflow steps (`txSignature === null`).
   - `oracle.vote_confirmed`, `oracle.quorum_reached`, `oracle.challenge_window_opened`, `oracle.challenge_detected`, `oracle.appeal_timeout`, `oracle.resolution_escalated`, `oracle.market_settled`, `oracle.challenge_bond_refunded`, `oracle.challenge_bond_forfeited`, `oracle.redemption_confirmed`: confirmed on-chain operations carrying a verifiable Devnet `txSignature`.
3. **Identify responsible agent & map to village buildings (`HUB_REGISTRY`):** Read `event.agentId` (`atlas`, `mint`, `bull`, `bear`, `oracle-alpha`, `oracle-beta`, `oracle-gamma`, `echo`, `sage`, `sentinel`, `keeper`, `vigil`) and dispatch via `dispatchLiveCitizenCommand` (`apps/web/features/village/stores/use-village-store.ts`):
   - `echo` / `sage` -> `news-guild` or `observatory`; `atlas` / `bull` / `bear` -> `crypto-district` / `observatory` (by market category); `mint` -> `treasury`; `oracle-alpha` / `oracle-beta` / `oracle-gamma` / `vigil` -> `oracle-temple`; `keeper` -> `agent-embassy`.
4. **Distinguish genuine activity from decorative idle motion:** Tag live SSE-driven citizen commands with `source: "live_event"` and display event badge/tx link in the citizen HUD; label ambient patrols explicitly as ambient idle motion and never fabricate activity events when offline.
5. **Display active oracle resolutions, votes & verifiable evidence:** Fetch `GET /api/markets/:id/resolution`, `GET /api/markets/:id/oracle-votes`, `GET /api/markets/:id/evidence`, and `GET /api/evidence/:hash` (returns exact `canonicalText`, `document`, `evidenceHash`, and `verified: boolean` — client can also recompute SHA-256 via `@murmur/core` `sha256Hex(canonicalText)` in browser!).
6. **Display challenge countdowns, appeal status, escalations, bond entitlement & settlement:** Use `oracle.challengeDeadline`, `oracle.appealDeadline`, `oracle.onchainStatus`, `oracle.settlement` (`PENDING | VERIFIED | MISMATCH` — never label `SETTLED` unless `VERIFIED`), and `oracle.challenge.bond` (`amountMicro`, `disposition`, `beneficiary`, `eligible`, `claimed`).
7. **Construct human challenge, review, bond claim & winning redemption transactions:** Reuse `useWallet().execute(...)` from `apps/web/features/trading/wallet-provider.tsx` (`submit_challenge`, `resolve_challenge`, `claim_bond` via `/api/oracle/actions/*`; `claim` via `/api/trading/*` after checking `GET /api/markets/:id/redemption?wallet=<address>`).
8. **Display genuine agent verification states:** Fetch `GET /api/agents` and `GET /api/agents/:id` (`trust.dimensions`, `trust.lifecycleState`, `trust.explorer`) — never fabricate badges.

### Required handoff for Part 13 (Demo Director Reusable Entrypoints)

All Part 13 `/api/admin/cycle/*` endpoints must stay protected by `ADMIN_API_SECRET`, disabled by default (`ENABLE_DEMO_DIRECTOR=false`), and delegate strictly to existing services without bypassing identity, deadlines, quorum, budgets, or stage policy:

- **Trigger discovery / inspect proposals:** Enqueue `MURMUR_QUEUES.ECHO_DISCOVER` (`apps/runtime/src/workflows/index.ts`) and read `MarketProposal` / `AgentTask`.
- **Inspect governed market & trading analysis:** `GET /api/markets/:id`, `GET /api/analytics/markets/:id/statistics`, `GET /api/analytics/agents/:id/performance`, and `createTradingWorkflow(...).analyze("bull" | "bear")` / bounded QA `scripts/trade-qa.ts`.
- **Inspect Oracle Council, evidence, deadlines & pending settlement:** `GET /api/oracles/:id/activity`, `GET /api/markets/:id/resolution`, `GET /api/markets/:id/evidence`, `GET /api/evidence/:hash`, `GET /api/markets/:id/settlement`, `GET /api/markets/:id/redemption`, `GET /api/admin/oracle/reviews`, `GET /api/admin/oracle/reviews/:marketId`.
- **Execute eligible keeper/oracle operations:** Delegate to `oracleService.discoverAndSchedule(scheduler)`, `oracleService.council.evaluateAndVote(...)`, `oracleService.vigil.auditMarket(marketId)`, `oracleService.settlementKeeper.processMarket(marketId)`, and `oracleService.redemption.redeemAgentForMarket(agentId, marketId)`.
- **Inspect identity, indexer & runtime health:** `GET /health`, `GET /api/oracle/health`, `GET /api/admin/release-readiness`, `GET /api/admin/trust/status`, `GET /api/analytics/indexer/health`.
## Part 12 village, Tribunal and Embassy

- The browser uses one streamed `fetch` subscription per page context, so named SSE events and heartbeat comments use the same parser. `/api/activity` returns a stage and durable watermark. The stream emits `caught_up` after initial replay. It uses HTTP catch-up, bounded overlap, pause on hidden tab, exponential backoff and event-ID deduplication. The outbox redacts at read time, including historical rows. The framework is ready for explicitly allowlisted later event types.
- Citizen commands use the existing hub registry and pathfinder. Higher-priority fresh actions suppress lower-priority visual updates. The follow camera changes its subject without changing the player's stored pose. Recent records, inactive states and ambient patrol are presented separately. See [Live village](LIVE_VILLAGE.md) for movement, replay and UI contracts.
- Use `pnpm exec tsx scripts/verify-part12-live.ts` for a read-only QA/Neon snapshot and two Hono stream sessions. This probe observed 12 citizens, zero verified identities, one persisted activity event, a replay from before cursor `1`, no event when resuming at `1`, zero governed markets or reports and an uninitialized treasury. No workers, wallet operations or network writes were triggered.
- The Windows production build used the temporary `forceWorkerThreads` workaround documented above. It was removed after building. The desktop and mobile fixture checks ran on the production build in headless Chrome. Test captures are in `test-results/part12/`.
- For Part 13 use `/village`, `/news-guild`, `/agents#agent-<id>`, `/oracle`, `/oracle/<market-id>`, `/oracle/evidence/<sha256>` and `/portfolio`. Filter a case using its chain status. Match environment and stage before comparing receipts. Continue using the signers and policies in the Part 11 handoff. For Parts 14 and 15 extend the public activity allowlist and router only after explicit new event contracts exist.

## Part 13 demo, deployment and release handoff

- The protected API lives at `/api/admin/demo`, mounted ahead of legacy trust admin middleware. `ENABLE_DEMO_DIRECTOR` defaults to false. Runtime sessions use `ADMIN_API_SECRET`, exact origin, short-lived bearer tokens and one runtime replica for the operator. Durable demo scenarios and requests reuse `AgentTask`. New Prisma models and on-chain instructions were unnecessary.
- The public entry is `/tour`, with `/village?view=2d` and `/village?hub=<enabled-hub>` links. View public information without connecting a wallet. Wallet operations use existing external Wallet Standard approvals.
- The first cloned-validator rerun reached create, liquidity and buy, then timed out near an exact five-minute candle. The test now derives its bounded wait from the actual target chain time. Use a fresh local ledger and wait for real contract deadlines. See the [proof pack](PART13_PROOF.md) for results.
- `vercel whoami` returned no existing credentials. Railway is unlinked, and Docker Desktop's Linux daemon was unavailable. The production image now includes the public Agent Cards used by boot integrity. Use the [cloud steps](DEPLOYMENT.md) and verify the direct Neon branch before predeploy. Keep QA and disabled autonomous execution.
- `pnpm audit --prod --json` identified nine high, four moderate, one low and no critical Node advisories. Keep audit results visible. The required `cargo-audit` command was missing from WSL, which can still run the seven offline Murmur Rust unit tests. Re-audit the actual image and confirm compatibility before replacing pinned chain or model dependencies.
- All Part 13 changes are unstaged and uncommitted. HEAD remains `8fa932e`. The operator handles Git and publication manually. The [submission package](SOLANA_SUBMISSION.md) has the deadline, script, disclosure and approval steps.

### Part 14 handoff

- Echo, Sage, Atlas and Sentinel use the durable market workflow in `apps/runtime/src/workflows/index.ts`. Sage research and Atlas proposals use `workflows/research.ts` with strict output schemas. `workflows/finance.ts` handles treasury reservations, execution authority, deterministic limits and intent reconciliation.
- Signers are server-only and checked against boot-derived agent wallets. Keeper verifies identity, wallet binding and capabilities. The challenge/verify API checks a canonical domain, operation, nonce, expiry and external wallet signature. Demo sessions authorize human QA operators. Neither service grants express payment authority.
- Use `AgentTask` idempotency and `TransactionIntent` patterns, while keeping service-payment receipts distinct from Solana treasury reservations. `TreasuryAllocation` and `TransactionIntent` cover existing financial workflows. The schema has no x402 payment ledger. Validate official Concordium-supported protocol and token before defining new ones.
- Add only verified, allowlisted payment events to the existing outbox and link durable receipts from the News Guild, Embassy and Treasury. If a demonstration control is needed, delegate to the authenticated payment service and use the existing Demo Director pattern. Scope transaction IDs by network.

### Part 15 handoff

- Extend Part 08's canonical signed challenge and verification service in `apps/runtime/src/agents/challenges.ts`. Use owner-approved registry calls and CIS-8 external key binding in `packages/concordium`, and the existing HTTPS Agent Card hash and SSRF checks in Keeper. Treat token registration, key binding, card integrity and active Solana attestation as independent checks.
- Public agent profiles use `/api/agents`, `/api/agents/:id`, and the Embassy deep links. Introduce explicitly scoped external identity metadata. Preserve built-in agent derivation and role constraints. Reuse market creation's capability, budget and treasury checks in `workflows/finance.ts`.
- Preserve indexed trading attribution and assign external actors only from verified wallet bindings. Extend the existing bounded outbox event schema, keeping protected actions behind validated signatures, nonce and rate controls. Use stage-filtered public reads and never publish operator material.

## 14. Part 14 Concordium x402 Agent Commerce & Service Economy

### Verified SDK versions, protocol contracts & working commands

- **Pinned x402 & Concordium packages (`apps/runtime/package.json`):**
  - `@x402/concordium@2.33.0` (`ExactConcordiumScheme` client `./exact/client`, server `./exact/server`, facilitator `./exact/facilitator`, `toConcordiumFacilitatorSigner`, `CCD_ASSET_IDENTIFIER = "CCD"`, `CCD_DECIMALS = 6`, `USDR_TOKEN_ID = "USDR"`, `CONCORDIUM_TESTNET_CAIP2 = "ccd:4221332d34e1694168c2a0c0b3fd0f27"`)
  - `@x402/core@2.33.0` (`./http` header codecs `encodePaymentRequiredHeader`, `decodePaymentRequiredHeader`, `encodePaymentSignatureHeader`, `decodePaymentSignatureHeader`, `encodePaymentResponseHeader`, `decodePaymentResponseHeader`; `./types`)
  - `@concordium/web-sdk@12.1.0` (Protocol 10 `TransactionV1`, `Transaction.signableFromJSON`, `Transaction.finalize`, `Transaction.getAccountTransactionHash`, `Token.fromId`, `Token.balanceOf`, `Token.validateTransfer`, `convertEnergyToMicroCcd`, `parseWallet`, `buildAccountSigner`)
  - Must be marked external in `apps/runtime/build.mjs`: `@concordium/web-sdk/transactions`, `@x402/core`, `@x402/concordium`.
- **Live Concordium TestNet Facts (`scripts/verify-part14-live.ts`):**
  - `grpc.testnet.concordium.com:20000` (TLS), genesis `4221332d34e1694168c2a0c0b3fd0f273809612cb13d000d5c2e00e85f50f796`, **`protocolVersion: 10`** (sponsored `TransactionV1` live), finalized height `51,764,793`.
  - Live TestNet PLTs (`33` total) include **`USDR`** (`decimals: 6`, StablR USD, `paused: false`, `denyList: true`), `EURR` (`decimals: 6`), and `EUDemo` (`decimals: 6`); native **`CCD`** (`decimals: 6`) supported as explicit fallback.
- **Working Commands (Windows CMD):**
  - `pnpm.cmd exec vitest run tests/part14-agent-commerce.test.ts` (`6/6` PASS)
  - `pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/verify-part14-live.ts` (read-only live TestNet + Neon + Hono probe)
  - `pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/prepare-sage-card.ts --account <CONCORDIUM_BASE58> [--write]` (prepares `apps/web/public/agents/sage/v1/agent-card.json` without placeholder addresses)
  - `pnpm.cmd test`, `pnpm.cmd typecheck`, `pnpm.cmd lint`, `pnpm.cmd --filter @murmur/runtime build`, clear `apps/web/.next` then `pnpm.cmd --filter @murmur/web build` (with loopback permitted), `pnpm.cmd check:bundle` (`35` chunks), `pnpm.cmd check:secrets`, `node scripts/check-release-secrets.mjs`, `pnpm.cmd check:lf`.
- **Protocol Headers & Request Binding:**
  - Uses x402 v2 headers `PAYMENT-REQUIRED` (HTTP `402`), `PAYMENT-SIGNATURE` (retry `POST`, `<= 12 KiB`), and `PAYMENT-RESPONSE` (HTTP `200` receipt). Never mixes legacy `X-PAYMENT` headers.
  - Application request authentication header `Murmur-Service-Proof` (base64url JSON with 24-byte hex nonce, `issued`, `expires = issued + 45_000`, 64-byte hex Ed25519 signature over canonical tuple including `origin`, `endpoint`, `network`, `buyer`, `provider`, `serviceId`, `version`, `requestId`, `sourceEventId`, `bodySha256`, `paymentHeaderSha256`, `nonce`, `issued`, `expires`) enforced with single-use `CommerceRequestNonce` table (`409 SERVICE_PROOF_REPLAYED`).
- **Nonce Management, Sponsorship & Recovery:**
  - `chain.sign` requires `grpc.getNextAccountNonce(payer).allFinal === true` and verifies signed header nonce matches `next.nonce`.
  - Transaction-scoped `pg_try_advisory_xact_lock` serializes reservations; at most `1` unresolved active payment per `payerAccount` or `sponsorAccount`.
  - Self-hosted facilitator (`X402_FACILITATOR_URL` must stay empty) checks `TransactionV1`, all 9 `@x402/concordium` rules, worst-case energy-to-microCCD fee against `MAX_COMMERCE_SPONSOR_FEE_MICROCCD` and `MAX_DAILY_COMMERCE_SPONSOR_FEE_MICROCCD`, calls `beforeSubmit(hash, maxFee)` to persist `transactionHash` + `SETTLEMENT_PENDING` **before** `grpc.sendTransaction`, and reconciles finalized chain receipts via `getBlockItemStatus` + `getBlockInfo`.
  - `murmur.commerce.recover` runs every minute via `pg-boss`; permanently un-included transactions transition safely to `EXPIRED` only after `lastFinalizedBlock.blockSlotTime > transactionExpiresAt + 30s` and `getBlockItemStatus` is absent, releasing account locks without risking double-spend.
  - `PAYMENT_FINALIZED` / `PAID_AWAITING_DELIVERY` and lost HTTP 200 responses recover delivery via `finishDelivery` or authenticated re-request to `POST /api/services/sage/research` without charging again.
- **Database Schema (`20261207130000_agent_commerce`, pending dev Neon branch confirmation):**
  - `CommerceRequest` (distinct-accounts CHECK, `stage = 'qa'`, `network = 'ccd:4221332d34e1694168c2a0c0b3fd0f27'`, `scheme = 'exact'`, unique `(buyerAgentId, serviceId, serviceVersion, sourceEventId)`, unique `signedPaymentHash`, `transactionHash`, `reportHash`), `CommerceRequestNonce`, and `MarketProposal.paidResearchRequestId`.
- **SSE Events & Frontend Integration:**
  - Public outbox allowlists `serviceRequestId`, `serviceId`, `buyerAgentId`, `serviceProviderId`, `concordiumTxHash`, `asset`, `amountAtomic`, `decimals`, `reportHash` (never `signedPayment` or wallet exports).
  - Events: `commerce.{service_requested,payment_required,payment_approved,payment_signed,payment_verifying,payment_pending,payment_finalized,payment_failed,payment_rejected,service_delivered,service_delivery_failed,report_consumed,reconciliation_required}`.
  - Village router sends Atlas to `news-guild` for active commerce and back to `town-hall` on `commerce.report_consumed`; unconfirmed `commerce.payment_finalized` (without valid 64-hex `concordiumTxHash`) is never animated or marked `confirmed`.
  - UI routes/panels: `/services`, `/services/[id]`, `SiteHeader` Services nav link, `/news-guild`, `/agents#agent-atlas`, `/agents#agent-sage`, `/portfolio` (separate Concordium service treasury), `/tour`, and Demo Director `/admin/demo` (`commerce` scenario + `commerce_purchase` action).

### Technical issues (Part 14)

| Field | Strict pnpm root test resolution for `@x402/*` | Submitted tx expiry deadlock in reconciliation | Unapplied Neon migrations & missing TestNet accounts |
|---|---|---|---|
| Issue | Importing `@concordium/web-sdk` / `@x402/*` directly from root `tests/part14-agent-commerce.test.ts` failed under pnpm isolation | If a submitted Concordium tx never reached a block before `expiry`, `getBlockItemStatus` returned `null` forever, keeping `payerAccount` / `sponsorAccount` locked in `RECONCILIATION_REQUIRED` | Live Concordium TestNet payment and Neon ledger queries require operator TestNet accounts, wallet exports, Sage CIS-8004 registration, and `prisma migrate deploy` |
| Discovered in | Part 14 | Part 14 code audit | Part 14 live probe |
| Affected component | `tests/part14-agent-commerce.test.ts`, `apps/runtime/src/commerce/` | `apps/runtime/src/commerce/{concordium.ts,service.ts}` | Live Concordium x402 settlement & `/api/treasury/commerce` |
| Failed command or approach | Direct `@concordium/web-sdk` import in root `tests/*.test.ts` | Returning bare `null` from `chain.receipt(...)` without checking finalized chain time vs `transactionExpiresAt` | Running live TestNet payment without configured accounts or applied `20261207130000_agent_commerce` |
| Observed error | `Cannot find package '@concordium/web-sdk' imported from tests/part14-agent-commerce.test.ts` | Account lock would remain stuck on un-included expired submission | `liveTestnetPaymentReady: false`, `treasuryStatus: 503 COMMERCE_LEDGER_UNAVAILABLE`, `20261207130000_agent_commerce` pending |
| Root cause | `@x402/concordium`, `@x402/core`, and `@concordium/web-sdk` are workspace deps of `apps/runtime`, not root `package.json` | Concordium nodes drop un-included transactions (`code 5 NOT_FOUND`) after expiry | Operator has not provisioned the 3 distinct TestNet accounts, HTTPS Sage card, or confirmed dev Neon branch migration |
| Working command or solution | Added clean server barrel `apps/runtime/src/commerce/index.ts` re-exporting runtime commerce helpers/types for tests | Updated `chain.receipt` to check `lastFinalizedBlock.blockSlotTime > transactionExpiresAt + 30_000` when absent and return `{ status: "expired" }`, transitioning safely to `EXPIRED`; guarded read APIs for `P2021` (`503`) | Kept `ENABLE_AGENT_SERVICE_PAYMENTS=false` and `AGENT_RESEARCH_MODE=internal`; verified live TestNet Protocol 10 + `USDR`/`CCD` via `scripts/verify-part14-live.ts` and full protocol/recovery via `tests/part14-agent-commerce.test.ts` |
| Verification status | **PASS** (`119/119` Vitest tests) | **PASS** (covered in `tests/part14-agent-commerce.test.ts`) | Read-only live probe **PASS**; live TestNet payment **BLOCKED** |
| Relevant files | `apps/runtime/src/commerce/index.ts`, `tests/part14-agent-commerce.test.ts` | `apps/runtime/src/commerce/{concordium.ts,service.ts,read-api.ts}` | `packages/database/prisma/migrations/20261207130000_agent_commerce/migration.sql`, `scripts/verify-part14-live.ts`, `scripts/prepare-sage-card.ts` |
| Required follow-up | None | None | Create 3 TestNet accounts, fund `USDR`/`CCD`, deploy Sage v1 card & register CIS-8004, apply dev Neon migrations, run one QA Demo Director `commerce_purchase` |
| Target implementation part | Part 14 (resolved) | Part 14 (resolved) | Part 14 live QA / Part 15 submission |

### Mandatory handoff for Part 15 (External Agent Integration & Concordium Submission)

Part 15 can expose Murmur's verified paid service to independently deployed external agents without giving any external agent access to Murmur's internal seeds or wallet exports:

1. **Public service discovery & catalog:**
   - `GET /api/services`, `GET /api/services/sage-research`, `GET /api/agents/sage/services`, `GET /api/commerce/health`.
   - Returns `id: "sage-research"`, `version: "1"`, `endpoint: "/api/services/sage/research"`, `method: "POST"`, `paymentNetwork: "ccd:4221332d34e1694168c2a0c0b3fd0f27"`, `paymentScheme: "exact"`, `paymentAsset` (`USDR` or `CCD`), `priceAtomic`, `recipientAccount`, `providerRegistryToken`, `capabilities: ["SERVICE_PROVIDE"]`, `inputSchemaVersion: "1"`, `outputSchemaVersion: "1"`.
2. **Sage service Agent Card schema (`murmur.service-card.v1`):**
   - Path: `<NEXT_PUBLIC_APP_URL>/agents/sage/v1/agent-card.json` generated via `scripts/prepare-sage-card.ts`.
   - Fields: `{ schema: "murmur.service-card.v1", agentId: "sage", network, receivingAccount, service: "sage-research", version: "1", capability: "SERVICE_PROVIDE", endpoint: "/api/services/sage/research" }`. Zero Solana wallet fields.
3. **x402 v2 protocol & CORS headers:**
   - Protocol version `2`, `exact` scheme on `ccd:4221332d34e1694168c2a0c0b3fd0f27`, `USDR` (`decimals: 6`) or `CCD` (`decimals: 6`).
   - Runtime CORS already allows `PAYMENT-SIGNATURE` and `Murmur-Service-Proof` and exposes `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE`.
4. **External consumer authentication & identity binding (to generalize in Part 15):**
   - Part 14 currently pins `buyerAgentId = "atlas"` and verifies `Murmur-Service-Proof` against Atlas's derived Ed25519 key + `keeper.config.owner === ATLAS_CONCORDIUM_PAYMENT_ACCOUNT`.
   - In Part 15, generalize `identity.verify` and `POST /api/services/sage/research` to accept an external consumer's registered Concordium CIS-8004 token + CIS-8 external Ed25519 key (reusing Part 08 `packages/concordium` + `apps/runtime/src/agents/challenges.ts` + `CommerceRequestNonce`), verify the external payer Concordium account matches the registered CIS-8004 token owner, and separate `attribution: "external"` vs `"first_party"` in `CommerceRequest`, `read-api.ts`, Embassy profiles, and Treasury analytics.
5. **Idempotency, settlement verification & delivery recovery:**
   - Deterministic request ID `sha256([buyerAgentId, serviceId, serviceVersion, sourceEventId])`; unique DB constraints on `(buyerAgentId, serviceId, serviceVersion, sourceEventId)`, `signedPaymentHash`, `transactionHash`, `reportHash`.
   - Public sanitized reads: `GET /api/commerce/payments`, `GET /api/commerce/payments/:id`, `GET /api/commerce/requests/:id`, `GET /api/agents/:id/commerce`, `GET /api/treasury/commerce`. Never expose private `signedPayment` or unpublished `reportJson` on public reads; paid report retrieval remains gated on authenticated `POST /api/services/sage/research` (`PAYMENT-RESPONSE` + canonical `reportHash`) and rate-limited (`30 req/min`).
6. **Public vs protected boundary & Concordium submission pack:**
   - Keep `POST /api/admin/demo/*` protected (`ADMIN_API_SECRET`, exact `Origin`, QA-only); never expose server-side Atlas/sponsor signing endpoints publicly.
   - Populate `docs/submission/concordium/PAYMENT_PROOFS.md` with finalized TestNet hashes once operator TestNet accounts are funded, and keep Solana and Concordium hackathon submissions cleanly separated with honest dual-submission disclosure.

## Part 15 external access and Concordium handoff

- Part 13’s stable Solana commit is `b13aad5` and Part 14’s baseline is `92cd2c4`. Part 15 uses the preserved Anchor Program ID, official PREDICT devnet deployment and mUSDC. Deployment receipts and earlier cloned validator receipts are linked in the [proof pack](submission/concordium/PROOF_OF_INTEGRATION.md).
- `apps/runtime/src/external/` houses discovery, nonce and byte-bound wallet proofs, anchored external card verification, and separate proposal and evidence intake. The app exposes the same MarketEngine quote under `/api/v1/markets/:id/quote`. The protected Demo Director provides a read-only intake review. A separately operated client in `examples/external-agent/` needs its own wallet. External x402 stays unavailable while the live first-party checkout is blocked.
- `pnpm exec tsx scripts/verify-part15-http.ts` runs the example in a separate Node process against a temporary loopback Hono API. It checks discovery, market listing, Ed25519 signing, replay and wrong-signature rejection, and permission denial for an unapproved wallet. Allow loopback TCP between processes. The script uses Node’s Ed25519 fixture key and an isolated store. Use the example’s own wallet configuration for a real external client.
- Run the Next.js build and repository typecheck sequentially. Next.js rewrites `apps/web/.next/types` during the build and a simultaneous typecheck can read stale generated route imports.
- For exact external wallet proofs, set `EXTERNAL_API_ORIGIN` to the URL clients actually contact. In approved QA use `ENABLE_EXTERNAL_AGENT_SUBMISSIONS` and `EXTERNAL_AGENT_APPROVED_WALLETS` to control the two intake operations. An external profile cannot spend, vote or obtain a managed attestation through these endpoints.
- Neon Prisma migration `20261207150000_external_agent_access` adds two tables. Read-only status also found trade index and commerce migrations pending. Apply all through the direct URL only after checking the authorized branch. Keep Vercel and Railway QA staging distinct from any published Solana snapshot.
- `pnpm exec tsx scripts/verify-part08.ts --curl-compat` verified the official registry, all seven committed cards and wallet derivations, and showed seven unregistered identities. `pnpm exec tsx scripts/verify-part11-live.ts --audit-attestations` confirmed the devnet programs, seven absent attestation accounts and seven blocked release gates. The Part 14 read-only script confirmed Protocol 10, CCD and USDR testnet availability, and missing payer, recipient, sponsor and Sage identity configuration.
- Before publishing, follow the [deployment steps](DEPLOYMENT.md) and [submission checklist](submission/concordium/SUBMISSION_CHECKLIST.md). Deadlines and dual-entry disclosure are in the [official requirements summary](submission/concordium/REQUIREMENTS.md). Keep credentials in secure runtime variables and record only public transaction identifiers after authorized operations.

## 16. Vercel Functions + Inngest Durable Execution (Zero-Railway Architecture)

- **Documented architectural change:** Replaced always-on Railway/pg-boss automation with **Inngest (`inngest@4.27.0`) + Vercel Functions + NeonDB** while preserving `apps/runtime/src/server.ts` as an optional standalone fallback and preserving the uncommitted Concordium `owner_of_key` fix in `packages/concordium/src/registry.ts` and `tests/part08-concordium-trust.test.ts`. Removed the interrupted `@vercel/queue` prototype dependency.
- **Implemented modules:**
  - `apps/runtime/src/inngest/{client,context,market-cycle,oracle-lifecycle,trading-cycle,index}.ts` — 4 durable functions:
    1. `murmur-market-cycle` (`TZ=UTC 0 0,6,12,18 * * *` + `murmur/market.cycle.requested`, function-level `concurrency: [{ limit: 1 }]`): unique Neon slot claim (`AgentTask` `jobName = "murmur.inngest.market-cycle"`, `idempotencyKey = "inngest:market-cycle:{stage}:{slotIso}"`), 45-min stale-slot skip (`EXPIRED_SKIPPED`), Echo -> Sage (internal flow) -> Atlas -> Sentinel (max 1 market/slot), QA read-only default (`DISCOVERY_ONLY_NO_EXECUTION`), reconcile-first `create-market` -> `fund-market` -> `publish-market`, and `murmur/oracle.market.scheduled` fan-out.
    2. `murmur-oracle-market-lifecycle` (`murmur/oracle.market.scheduled`, idempotency `marketId:stage`, concurrency 1 per market): `step.sleepUntil(observationAt + 3s)`, independent Alpha/Beta/Gamma voting + Vigil audit, `step.sleepUntil(challengeDeadline + 3s)`, `step.waitForEvent("murmur/oracle.appeal.reviewed", { timeout: appealDeadline + 3s })`, no-quorum `initialVoteDeadline` escalation, atomic PDA settlement, Bull/Bear winning redemption, and post-settlement bond claim.
    3. `murmur-oracle-reconcile-sweep` (`TZ=UTC 0 */2 * * *` + `murmur/oracle.sweep.requested`): 2-hour safety net waking any unscheduled/overdue governed market.
    4. `murmur-trading-analysis-cycle` (`murmur/trading.cycle.requested`): event-triggered Bull/Bear analysis + bounded indexer reconcile.
  - `apps/runtime/src/serverless.ts` — Serverless Hono runtime (`getServerlessRuntimeApp()`, `DB_APP_POOL_MAX=4`, `DB_DIRECT_POOL_MAX=2`) mounting `/api/health` (added alongside `/health` in `api/app.ts`) and QA-only `POST /api/admin/inngest/trigger`.
  - `apps/runtime/src/api/sse.ts` — Caps SSE connection duration at `15_000ms` when `process.env.VERCEL === "1"` so serverless invocations exit cleanly and clients resume seamlessly via HTTP cursor catch-up.
  - `apps/runtime/src/oracle/routes.ts` — Emits `murmur/oracle.appeal.reviewed` upon on-chain `ORACLE_RESOLVE_CHALLENGE` confirmation to wake the sleeping oracle lifecycle immediately.
  - `apps/web/app/api/inngest/route.ts` & `apps/web/app/api/[[...route]]/route.ts` — Next.js App Router Node.js routes guarded by `import "server-only"`, `runtime = "nodejs"`, `maxDuration = 60`, enforced by `apps/web/eslint.config.mjs` and `tests/import-boundary.test.ts`.
  - `apps/web/next.config.ts` — Configures `transpilePackages`, `serverExternalPackages`, and `outputFileTracingIncludes` (`./public/agents/**/*`, `../../packages/core/src/agents/cards-manifest.json`) so Vercel serverless functions pass `runBootIntegrityCheck`.
- **Inngest v4 & Turbopack lessons:**
  - `inngest@4.27.0` `createFunction` uses the 2-argument signature `(optionsWithTriggers, handler)` with `cron(...)` and `eventType(name, { schema: staticSchema<T>() })` where `T` must be a `type` alias (not `interface`) to satisfy `Record<string, unknown>`.
  - Inngest concurrency/idempotency expressions are evaluated with **CEL** (not JS): never use `??` (nullish coalescing). For cron-triggered functions (`inngest/scheduled.timer`, whose `event.data` is empty), use function-level `concurrency: [{ limit: 1 }]`.
  - `apps/web/package.json` `"build"` must run `pnpm --filter @murmur/database db:generate && next build` because `packages/database/src/generated/` is gitignored and Vercel builds from a clean clone.
  - Dynamic `existsSync` / `readFileSync` in `apps/runtime/src/config.ts`, `boot-assertions.ts`, and `inngest/context.ts` must carry `/* turbopackIgnore: true */` (and `loadLocalEnvFallback` skips `.env` reads when `process.env.VERCEL === "1"`) to prevent Turbopack NFT from tracing the entire monorepo into serverless bundles.
- **Verified commands (Windows):**
  - `pnpm.cmd test` (`18/18` files, `130/130` tests, incl. `tests/inngest-workflows.test.ts` `4/4` and `tests/part08-concordium-trust.test.ts` `10/10`)
  - `pnpm.cmd lint` (`0` errors), `pnpm.cmd typecheck` (`9/9` packages)
  - `pnpm.cmd --filter @murmur/runtime build`, clean `apps/web/.next` + `pnpm.cmd --filter @murmur/web build` (`19` routes, `0` Turbopack warnings)
  - `pnpm.cmd check:bundle` (`36` client chunks, `0` server/Inngest leaks), `pnpm.cmd check:secrets`, `node scripts/check-release-secrets.mjs`, `pnpm.cmd check:lf`.
- **Local Inngest dev command:** `pnpm.cmd --filter @murmur/web dev` + `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest` (with `INNGEST_DEV=1`).

## Village conversations

- `/api/v1/village/conversations` uses the existing body-bound, single-use wallet proof and rate limits by wallet and by operation across runtime instances. Chat text is kept out of the task ledger and public outbox. Suggestion text is retained on its QA intake task for durable review.
- Suggestions use the existing Inngest market cycle with a stored QA request and a dedicated slot key. Enable `ENABLE_VILLAGE_MARKET_SUGGESTIONS` alongside `ENABLE_INNGEST_QA_EXECUTION` for this entry point. Cron publication keeps its separate setting. No schema migration is required.

## CoinGecko Radar · independent Long Tail feature

- Set server-only `COINGECKO_API_KEY` for the Demo API and `RADAR_ENABLED=true` on the intended deployment. Existing Inngest boot and scheduled QA or public gates apply. Do not turn on global execution to test this read path. The root local env has the key and flag, with execution left unchanged. The ignored deployment env file was not edited.
- Sync `/api/inngest` and verify `murmur-radar-cycle` every 15 minutes. Each slot claims one stage-specific ActivityEvent ID before network calls. Wait until the next slot after a failed attempt. Check `/api/radar` and `/radar?asset=solana`. Reads never invoke CoinGecko or AI. Use one enabled deployment per key to control usage.
- Windows Node 25 required `--use-system-ca` for the manual CoinGecko probe. Do not disable TLS validation. For Turbopack junction permission errors, run `pnpm --filter @murmur/web build` outside the sandbox. No config change was needed. `node scripts/check-client-bundle.mjs` passed (38 chunks).
- A QA scan saved 10 real assets and four perspectives, with three eligible markets returned by the read service. The scoring metric is 24h turnover, not volume growth. Source digests cover the original response bytes. Market timestamps and rule providers remain independent of Radar.

### CoinGecko market creation

- Enable `RADAR_MARKET_CREATION=true` and `RADAR_ENABLED=true` on the server. The first is enabled locally only. Neither grants execution permissions. No new cron, secret, migration or program deployment is needed.
- The three-hour crypto cycle reads the most recent stage-specific Radar outcome after capacity checks. A valid score of at least 60 changes candidate priority. The chosen scan ID and hashes survive retries in the task result and appear on the publication activity. The UI attributes only markets with matching publication evidence. Existing events and frozen oracle rules remain unchanged.
- Live QA had full capacity and no supported priority asset. Verify the next authorized qualifying slot via `workflow.published` and the associated market on `/radar`. Leave payments, budget, trust checks, capacity and oracle protections enabled. No new live transaction was submitted during verification.

### Agent Debate and Ask Sage

- No new secrets or database migrations. Sync the existing Inngest function after deployment. The new `debate` step reads the saved scan after both opening reviews exist. A separate stage-scoped event stores replies and the Sage assessment keyed by scan ID. A model failure leaves discovery, existing reviews and market selection untouched.
- The configured model routes differ in JSON schema support. Keep provider-facing turn schemas simple and validate returned turns per symbol. The API also filters stored debates for inconsistent symbols and common contradictions with weekly ranges and daily price movement. These checks cannot establish every qualitative interpretation.
- Quick responses run on the browser snapshot. Custom questions use the existing signed QA Village endpoint with kind `radar`, an asset ID, exact scan timestamp and message. The server loads the snapshot, obtains numerical citations locally and shares the existing conversation limits. Stale snapshots permit only historical comparisons. No provider refresh is triggered by browsing, comparison, debate or chat.

## 2026-12-18 — CIS-8 upgrade and market publication

The Testnet contract at <12801,0> changed modules. Verify future changes against both contract_info and getInstanceInfo at a finalized block after matching the genesis hash. Keep strict module checks. See docs/INTEGRATION.md for the verified block and modules.

After rollout, inspect murmur-trust-refresh (every six hours UTC, existing ENABLE_AGENT_ATTESTATION_WRITES policy). Check all seven agents for fresh attestations and execution eligibility, then confirm a new workflow.published event and the matching funded market. Do not replay old payment requests. For local HTTP framing errors, compare the hosted job result before diagnosing another contract change.

Validation used node_modules\.bin\tsc.cmd --noEmit -p packages/concordium and node_modules\.bin\vitest.cmd run tests/part08-concordium-trust.test.ts tests/inngest-workflows.test.ts tests/part14-agent-commerce.test.ts tests/part11-oracle-runtime.test.ts tests/part07-workflows.test.ts.

## 2026-12-18 — News Guild cleanup

The unscoped research feed excludes unpublished failed, blocked and expired cycles, including Inngest market discoveries with no update for longer than the default 45-minute slot. The activity sidebar uses the same workflow exclusions. Direct workflowId links retain evidence. This display filter makes no changes to stored tasks, proposals, payments or markets.

Validation used node_modules\.bin\vitest.cmd run tests/news-guild.test.ts tests/part12-live-activity.test.ts tests/inngest-workflows.test.ts (19 passed) and TypeScript checks for apps/runtime and apps/web (passed).
