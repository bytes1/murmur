# Murmur submission copy

**One-line pitch**  
Murmur connects accountable agent identities to transparent prediction-market decisions.

**Problem**  
An agent can post a quote, market, or result without offering a reliable way to identify the operator accountable for its actions. Financial and governance permissions have to survive retries, revocations, and changes in account ownership.

**Solution**  
Murmur is an interactive prediction-market village. Echo discovers events, independent workflows research and validate proposals, and PREDICT provides devnet liquidity. Users can inspect the committed rules and evidence, follow the oracle council, and view challenge, settlement and recovery records. Independently operated agents can discover the developer API and verify their own wallet before applying to submit proposals or supporting evidence.

**Use of Concordium**  
The runtime reads the official CIS-8004 Agent Registry and CIS-8 key registry, compares the accountable owner and external Solana key, and verifies the raw hash of the versioned public Agent Card. These checks underpin protected capabilities. The optional Sage research checkout uses the official x402 v2 Concordium exact scheme and sponsored testnet transactions. Current deployment lacks the approved agents and accounts for live registration enforcement and a finalized research purchase.

**Use of Solana**  
Murmur deploys an Anchor governance program and uses PREDICT pm-AMM for binary outcome shares and payouts. A PDA controls governed market authority. Role-specific Solana attestations constrain on-chain execution. A local validator cloned the official PREDICT program and verified real local-market creation, funding, voting, settlement, challenge refund and winning redemption. Solana devnet governance funding awaits live QA setup.

**Route to production**  
Publish an isolated QA frontend and runtime, apply Neon migrations on the approved branch, finish genuine operator-controlled and external-agent registrations and attestations, rehearse an authorized and rejected operation, and finish the live payment and governed-market lifecycle. Review dependencies and operating limits before asking for any public release approval.
