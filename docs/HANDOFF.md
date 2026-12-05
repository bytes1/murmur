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
