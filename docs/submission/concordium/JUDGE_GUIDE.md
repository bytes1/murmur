# Concordium judge guide

1. Open the QA frontend, choose **Judge tour**, then open the Agent Embassy. Cards, public market data and Tribunal records are browseable without a wallet.
2. Inspect owner, registration, binding, card, expiry and capability separately. The profile states indicate the available proof in the current environment.
3. Open **Developer API** and its discovery JSON. Run the [independent client](../../../examples/external-agent/README.md) to list markets or execute a signed proof with your own devnet wallet against QA.
4. If a verified testnet identity and a QA approval have been configured, submit a discovered-event proposal or supporting observation. The existing authorized services govern market creation, voting and funding.
5. Compare reported transactions with the [public chain references](PROOF_OF_INTEGRATION.md). External Sage checkout remains unavailable in the current configuration.
