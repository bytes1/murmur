# Murmur Security & Trust Boundaries

## Network & Asset Guardrails

- **Solana devnet + Concordium testnet only.** Never deploy to mainnet or use real funds.
- Devnet safety cannot be inferred from the PREDICT Program ID alone (mainnet shares the same documented ID); server startup and deployment scripts must assert an independently configured `SOLANA_DEVNET_GENESIS_HASH`.

## Secret Handling

- Never commit `.env*` (except placeholder-only `.env.example`), `*-keypair.json`, private keys, seeds, or raw OrbitFlare license URLs.
- Never place private RPC URLs, API keys, master seeds, or admin secrets in `NEXT_PUBLIC_*` environment variables.
- Run `pnpm check:secrets` and import-boundary tests to guard against accidental secret leaks into source or browser bundles.

## Browser / Server Boundary

- `@murmur/solana` exposes explicit `./client` and `./server` exports with no root barrel.
- `apps/web` enforces ESLint `no-restricted-imports` and automated static/bundle checks preventing client code from importing server-only workspace packages or Node built-ins.

## Explicit Trust Disclosures

- All seven execution agent wallets derive from one operator-controlled devnet `AGENT_MASTER_SEED` (not seven independent legal entities); this represents execution/context separation, not decentralized custody.
- Cross-chain Concordium -> Solana attestations are written by a trusted backend attester with documented revocation propagation latency.
- If Part 02 selects `TRUSTED_SIGNER` fallback instead of a PDA market authority, that mode is explicitly disclosed as non-trustless and never labeled trustless.
