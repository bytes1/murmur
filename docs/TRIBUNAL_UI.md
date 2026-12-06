# Oracle Tribunal interface

The Tribunal is available at `/oracle`. It lists published governed markets in the selected runtime stage. The list is paginated and filters the cases loaded on the current page. The overview also shows the existing oracle health and release readiness. A case carries a chain-derived state or an explicit unavailable state.

Open `/oracle/<id>` to see the original title, rule text and hash, the assigned council wallets, YES and NO tally, abstentions and individual vote evidence. A council seat with no recorded vote is shown separately from UNKNOWN. The timeline links stage-scoped runtime and confirmed chain records. Explorer links point to Solana devnet.

An evidence link opens `/oracle/evidence/<hash>`. The browser verifies the exact UTF-8 canonical bytes against the committed SHA-256. This verifies document integrity. The page also shows the source provider, timestamp and normalized value when available. The runtime restricts evidence to published, stage-matched markets.

The case reuses the Part 11 external-wallet flows for challenges, appeal, bond recovery and winning redemption. The challenge panel shows the current committed principal, connected mUSDC balance, an explanation field and an optional public HTTPS source reference. Challenge and appeal countdowns use a confirmed Solana Clock sample and elapsed browser time. The runtime and contract enforce the actual deadlines. Review controls require the connected wallet to match the committed appeal authority. The panel preserves the bond beneficiary, amount and claimed state after settlement and offers redemption only after upstream verification and a positive wallet claim estimate. A critical upstream mismatch is displayed separately.

Production Chrome fixtures exercised table loading, council tally, absent votes, committed bond, browser hash verification and mobile width. The configured QA runtime reported zero governed markets, so the live transaction walkthrough still requires a funded governed case and the release prerequisites. [Release readiness](RELEASE_READINESS.md)
