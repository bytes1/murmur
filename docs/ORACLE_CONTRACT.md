# Murmur oracle governance contract

Murmur keeps its original Program ID `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` and the Part 04 PDA authority strategy. The program commits governance policy and evidence hashes and resolves the official PREDICT devnet AMM through its per-market signer. An approved settlement records the governance and verified upstream result atomically. An evidence commitment proves which bytes were committed. Source authenticity and event interpretation require separate evidence verification. [PREDICT SDK reference](https://predict-pm-amm.dev/llms.txt)

## Frozen accounts and policy

| Account | Bytes | PDA seeds |
|---|---:|---|
| `ProtocolConfig` | 388 | `protocol_config` |
| `AgentAttestation` | 199 | `agent_attestation`, wallet |
| `MarketRecord` | 510 | `market_record`, market seed |
| `OracleVote` | 147 | `oracle_vote`, market record, voter |
| `ChallengeRecord` | 246 | `challenge_record`, market record |
| SPL bond vault | 165 | `bond_vault`, market record |
| Vault authority | zero-data system PDA | `bond_vault_authority`, market record |
| PREDICT market authority | zero-data system PDA | `market_authority`, market seed |

The original IDL and serialized Part 04 records are in `contracts/solana/tests/fixtures/`. Rust compares the exact fixture bytes. TypeScript compares generated IDL field and enum definitions. The layouts and discriminants are unchanged. A no-quorum escalation uses the existing `MarketRecord._reserved` bytes with tag `1` at index 0, the evidence commitment at `1..33`, and the little-endian review timestamp at `33..41`. Zero reserved bytes are valid for existing v1 accounts. A no-quorum settlement requires the defined tag and the recorded review. No record reallocation is required.

`initialize_config` requires the current authority of the canonical upgradeable loader ProgramData. The first initializer becomes the protocol administrator. `update_config` can change prospective rules, reviewer, attester or the creation pause. The initialized treasury wallet and canonical mUSDC ATA are immutable, including for Part 04 market records. `create_market` also requires three active matching VOTE attestations and commits the distinct council, independent reviewer, quorum of two, exact rule hash, timestamps, window durations and mUSDC bond. New bonds use the existing runtime range of 1 to 1,000,000,000 micro-mUSDC, with a default of 10,000,000. The creator and payer may differ. With separate signers the managed runtime shortens the upstream UTF-8 display name to fit its legacy packet. The canonical question and rules remain intact.

## Instructions and boundaries

| Instruction | Authoritative behavior |
|---|---|
| `submit_oracle_vote` | A council signer supplies its current VOTE attestation and exact committed rules hash, with a nonzero evidence hash. The vote PDA is immutable. Voting starts at the observation timestamp, after trading expiry, and ends before the initial vote deadline. UNKNOWN is an abstention. The second matching YES or NO vote opens the challenge window once. |
| `challenge_resolution` | Any signer can challenge before the challenge deadline. One challenge per market. The challenger pays rent and escrows the exact committed principal from the canonical mUSDC ATA. The instruction initializes or validates the canonical vault, including a SOL-prefunded PDA, and stores the appeal deadline with the dispute. |
| `resolve_challenge` | The snapshotted non-council reviewer signs a binary result and evidence hash. The outcome equal to the recorded proposal upholds it. The other binary result overturns it. A present reviewer attestation must be active with REVIEW. A reviewer with an empty canonical attestation PDA is the explicitly configured human authority. A late review preserves the timeout refund. No-quorum review requires an explicit escalation first. |
| `escalate_expired` | Anyone may process a due appeal timeout or voting deadline without quorum. The instruction never supplies an outcome. At the exact appeal deadline the timeout applies. Settlement waits for recorded authorized review. |
| `finalize_resolution` | Anyone can finalize an uncontested quorum proposal at or after its challenge deadline, or an authorized recorded review. The caller cannot pass an outcome. The program verifies the upstream account and calls `resolve_market` through the existing PDA. It sends YES as `0` and NO as `1`, then verifies stored winning side `1` or `2`. Failure anywhere leaves both programs unchanged. For this PDA mode the transaction commits `SETTLED` directly. |
| `claim_challenge_bond` | Anyone may trigger the fixed payment. A timely upheld proposal pays treasury. An overturned proposal or appeal timeout pays the challenger. A late review cannot change that beneficiary. The caller may fund recreation of a missing beneficiary ATA. One claim transfers only the recorded principal, including after settlement. The challenge and vault remain on-chain. |

The canonical vault uses classic SPL Token and the six-decimal PREDICT devnet mint. Vault authority can only sign the validated escrow withdrawal. A failed transfer rolls back initialization and state updates. Unsolicited deposits cannot raise the payable principal. Existing market actions ignore the creation pause. Managed buy and sell paths block the assigned council and reviewer wallets. Direct interactions with PREDICT and undisclosed wallet ownership evade app-level conflict checks. The deployment trusts the current upgrade authority, the configured attester that verifies Concordium off-chain, and an independently configured reviewer. A quorum of wallet signatures by itself does not demonstrate independent ownership.

## Integration handoff

1. Read the immutable rules and original provider selection using the market proposal. `verifyGovernedMarket` matches the canonical rules hash, PDA, stage, upstream authority and timestamps before use.
2. Read `/api/markets/<id>/oracle` in the matching runtime stage. It batches Solana account reads at confirmed commitment and derives status from the Clock sysvar. It exposes council, votes, challenge, disposition and settlement verified against the upstream account.
3. For a verified assigned role, Part 11 should independently obtain evidence, persist bytes and hashes, apply the immutable source selection and threshold rules, then check Keeper VOTE and build `buildSubmitOracleVoteInstruction`. Keep a durable idempotency key for each market/voter and reconcile the original signature and canonical vote PDA. Use the browser-safe builders for unsigned challenges and bond recovery. Sign user transactions through the existing external wallet and keep managed signing material server-side.
4. Persist the vote, challenge, review, escalation, settlement and withdrawal signatures after confirmation. The indexer scans the market record PDA and the upstream PREDICT address separately. It writes finalized instruction receipts and stage-scoped SSE activity. Use the corresponding program events or verified resulting accounts to distinguish the exact disposition and the proposal created by a vote. Database caches never establish voting rights, escrow entitlement or settlement.

## Measured compute budgets and legacy packet sizes

Measured on the isolated cloned-devnet PREDICT + Metaplex local validator (`scripts/verify-part10-localnet.ts`, Anchor `1.2.2`, Agave `4.1.2`):

| Instruction | Accounts | Serialized wire bytes | Measured CU | Notes |
|---|---:|---:|---:|---|
| `initialize_config` | 5 | 559 | 14,764 | Verifies upgradeable loader `ProgramData` authority |
| `update_config` | 3 | 397 | 6,854 | Locks `treasury_wallet` and `treasury_collateral_ata` immutable |
| `upsert_agent_attestation` | 5 | 395 | 8,797–17,156 | Init / monotonic revision update |
| `create_market` (single signer) | 22 | 1,097–1,106 | 168,584–195,672 | Includes 3 council `VOTE` attestations + PREDICT CPI + zero bond vault |
| `create_market` (split payer/creator, 58B max name) | 22 | 1,226 | — | Verified in Vitest strictly below 1,232-byte legacy packet cap |
| `submit_oracle_vote` | 6 | 375 | 14,781–19,281 | 1st vote, abstention, or 2nd matching vote opening challenge window |
| `challenge_resolution` | 10 | 474 | 34,768–42,268 | Includes lazy vault init (incl. SOL-prefunded PDA) + mUSDC escrow transfer |
| `resolve_challenge` | 5 | 310 | 10,360–28,132 | Uphold, overturn, late review, or no-quorum escalation review |
| `escalate_expired` | 4 | 244 | 8,274–21,462 | Permissionless appeal timeout or no-quorum deadline escalation |
| `finalize_resolution` | 7 | 343 | 22,910–40,074 | Permissionless atomic PDA CPI into PREDICT `resolve_market` + readback check |
| `claim_challenge_bond` | 13 | 541 | 36,260–54,249 | Exact-principal payout; higher CU when creating missing beneficiary ATA |
| PREDICT `claim_winnings` (post-settlement) | 14 | 617 | 38,975 | Verified real YES payout (`9,651,755` micro-mUSDC from `5,000,000` bet) |

## Verification and deployment

From Windows, run the contract build script in WSL (`EXPECTED_MURMUR_PROGRAM_ID=A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f /mnt/e/frontend/murmur/scripts/wsl/build-contracts.sh`) and run `cargo test --offline -p murmur --lib -- --nocapture` inside `~/murmur-build/solana`. For isolated integration, run `scripts/wsl/start-localnet-validator.sh` in WSL. It uses a fresh ledger, local fixture collateral, and cloned official PREDICT and Metaplex binaries. In Windows CMD run `pnpm exec tsx scripts/verify-part10-localnet.ts`. The harness signs only against loopback and checks the local mint authority before sending fixture transactions. It waits on the validator Clock instead of modifying devnet time.

Live Solana Devnet deployment was executed via `scripts/wsl/deploy-contracts.sh` against OrbitFlare devnet (`EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`), preserving Program ID `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` (`410,872` bytes):

- **Program account:** `A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f` (`executable: true`, owner `BPFLoaderUpgradeab1e11111111111111111111111`)
- **ProgramData account:** `6wqQwG4c6HmtedeLgZDFyMWMpyAS1VpPYpy8z8XZL87S` (deployed slot `530180016`, `410,917` bytes, rent `1.058440875 SOL`)
- **Preserved Upgrade Authority:** `Fg7MtK8b17uJNRHKqpQP3A5R6MUVGKZDahhm2xZTV97R` (unchanged, upgradeable, remaining balance `3.919978319 SOL`)
- **On-chain Anchor IDL metadata:** `2ho7AEvL3JJY9nLwbhM7FwE6Ce1TocpBG4jNzibbR5Jw` (`7,242` bytes)
- **Live handler dispatch verification:** Read-only `simulateTransaction` on OrbitFlare devnet confirmed live dispatch into `InitializeConfig`, `SubmitOracleVote`, `ChallengeResolution`, `ResolveChallenge`, `EscalateExpired`, `FinalizeResolution`, and `ClaimChallengeBond`.
- **`ProtocolConfig` status:** Intentionally **uninitialized** (`initialized: false`) because `TREASURY_PRIVATE_KEY`, `ATTESTER_PRIVATE_KEY`, and `APPEAL_AUTHORITY_PUBKEY` are not yet configured and `ProtocolConfig.treasury_wallet` / `treasury_collateral_ata` are immutable once initialized (`initialize_config` enforces `ProgramData.upgrade_authority == admin`, preventing third-party front-running).

Before initializing `ProtocolConfig` and running live devnet QA lifecycle tests, confirm the real fixed treasury wallet, dedicated attester wallet, independent appeal authority, public HTTPS Agent Cards, Concordium CIS-8004/CIS-8 bindings, and devnet SOL balances on the execution agents. Keep `NEXT_PUBLIC_APP_STAGE=qa` and `ENABLE_AUTONOMOUS_EXECUTION=false` until the Part 11 lifecycle gates in [RELEASE_READINESS.md](RELEASE_READINESS.md) pass. See [ORACLE_RUNTIME.md](ORACLE_RUNTIME.md) for the autonomous oracle council, Vigil auditing, settlement keeper, and redemption runtime.
