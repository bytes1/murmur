# Murmur Integration Record

Status: Part 01 initialized. All live external integration gates remain **PENDING** until verified in Part 02+ (never mark unverified gates as passed).

## Verified workspace toolchain & resolved versions (Part 01)

- Package manager: `pnpm@10.27.0`
- Node engine: `>=22.0.0` (verified on Windows Node `v25.2.1`)
- Web framework: `next@16.5.0`, `react@19.3.1`, `react-dom@19.3.1`
- Styling & UI: `tailwindcss@4.3.3`, `@tailwindcss/turbopack@4.3.3`, `shadcn@4.24.1`, `@base-ui/react@1.9.0`, `lucide-react@1.87.0`
- 3D stack (verified zero React 19 peer issues): `three@0.187.0`, `@types/three@0.187.0`, `@react-three/fiber@9.8.2`, `@react-three/drei@10.7.9`, `zustand@5.1.0`
- Validation, linting & tests: `zod@3.25.76`, `typescript@5.9.3`, `eslint@9.39.0`, `eslint-config-next@16.5.0`, `vitest@3.2.4`

## Solana / PREDICT pm-AMM (Pending Part 02)

- Target cluster: Solana devnet only
- Published PREDICT Program ID: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (executable & devnet genesis verification pending Part 02)
- Published mUSDC Collateral Mint: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (decimals: `6`, verification pending Part 02)
- OrbitFlare private devnet RPC / genesis hash / quotas: **Pending Part 02**
- Authority mode (`PDA` vs `TRUSTED_SIGNER` fallback) & CPI compute/size measurement: **Pending Part 02** (90-minute timebox)

## Concordium Testnet (Pending Part 02 / Part 08)

- Target network: Concordium testnet (`CIS-8004` Agent Registry + `CIS-8` external key binding)
- Final static Agent Cards: **Omitted in Part 01** (generated only after one-time `AGENT_MASTER_SEED` derivation in Part 03; zero placeholder registrations)

## Evidence Providers (Pending Part 02)

- Pyth authenticated Hermes (`PYTH_API_URL=https://pyth.dourolabs.app/hermes`), Open-Meteo, or validated historical candle fallback: **Pending Part 02**

## Deployment & Verification Gates (Part 01)

- Browser/server import boundary & workspace build: **PASSED** (`@murmur/solana` `./client` + `./server` split, ESLint rules, Vitest boundary test, 16 production client JS chunks scanned with 0 server token leaks).
- Vercel initial shell deployment: **BLOCKED** (no Vercel project linked/configured in repo; awaits user Vercel setup/authorization).
- Live Chrome WebGL visual verification: **PENDING MANUAL / REMOTE-DEBUGGING CHECK** (Chrome DevTools remote debugging unavailable locally; Next.js SSR + production HTTP probe passed across all routes including `/village`).
- Railway runtime deployment: **Scheduled for Part 03**.
