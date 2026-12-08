import { readFileSync } from "node:fs";
import { AccountAddress, AccountTransactionType, BlockHash, CcdAmount, ContractName, Energy, ModuleReference,
  Parameter, TransactionExpiry, TransactionHash, TransactionKindString, buildAccountSigner, calculateModuleReference,
  getAccountTransactionHash, isSuccessTransaction, parseWallet, signTransaction, unwrap, versionedModuleSourceFromBuffer,
  type AccountTransaction } from "@concordium/web-sdk";
import { CONCORDIUM_TESTNET_CONFIG, createConcordiumTestnetGrpcClient } from "@murmur/concordium";
import { connectReputation, isConcordiumNotFound } from "../src/reputation/concordium";

async function main() {
  const [wasmPath, walletPath, account, attestor = account, commit] = process.argv.slice(2);
  if (!wasmPath || !walletPath || !account || !attestor || (commit && commit !== "--commit")) {
    throw new Error("REPUTATION_DEPLOY_ARGUMENTS_REQUIRED");
  }
  const sender = AccountAddress.fromBase58(account);
  const attestorAddress = AccountAddress.fromBase58(attestor);
  const wallet = parseWallet(readFileSync(walletPath, "utf8"));
  if (wallet.value.address !== account) throw new Error("REPUTATION_DEPLOY_WALLET_MISMATCH");
  const file = Uint8Array.from(readFileSync(wasmPath));
  const source = versionedModuleSourceFromBuffer(file.buffer);
  if (source.version !== 1 || source.source.length > 100_000) throw new Error("REPUTATION_DEPLOY_MODULE_INVALID");
  const moduleRef = calculateModuleReference(source);
  const moduleHex = ModuleReference.toHexString(moduleRef);
  const client = createConcordiumTestnetGrpcClient();
  const status = await client.getConsensusStatus();
  if (BlockHash.toHexString(status.genesisBlock) !== CONCORDIUM_TESTNET_CONFIG.genesisHash) throw new Error("REPUTATION_DEPLOY_TESTNET_REQUIRED");
  const accountInfo = await client.getAccountInfo(sender, status.lastFinalizedBlock);
  console.log(JSON.stringify({ network: "testnet", moduleRef: moduleHex, owner: account, attestor,
    balanceMicroCcd: String(CcdAmount.toMicroCcd(accountInfo.accountAmount)) }));
  if (commit !== "--commit") return;

  async function submit(type: AccountTransaction["type"], payload: AccountTransaction["payload"]) {
    const tx: AccountTransaction = { type, payload,
      header: { sender, expiry: TransactionExpiry.futureMinutes(5), nonce: (await client.getNextAccountNonce(sender)).nonce } };
    const signature = await signTransaction(tx, buildAccountSigner(wallet));
    const expected = getAccountTransactionHash(tx, signature);
    console.log(JSON.stringify({ transactionType: type, submitting: expected }));
    const txHash = await client.sendAccountTransaction(tx, signature);
    if (TransactionHash.toHexString(txHash) !== expected) throw new Error("REPUTATION_DEPLOY_HASH_MISMATCH");
    const finalized = await client.waitForTransactionFinalization(txHash, 90_000);
    const summary = unwrap(finalized.summary);
    if (!summary || !isSuccessTransaction(summary)) throw new Error("REPUTATION_DEPLOY_TRANSACTION_REJECTED");
    return { hash: expected, summary };
  }

  const existing = await client.getModuleSource(moduleRef, status.lastFinalizedBlock).catch((error: unknown) => {
    if (isConcordiumNotFound(error)) return null;
    throw error;
  });
  if (!existing) {
    const deploy = await submit(AccountTransactionType.DeployModule, { source: source.source, version: 1 });
    console.log(JSON.stringify({ moduleDeployment: deploy.hash, moduleRef: moduleHex }));
  }
  const init = await submit(AccountTransactionType.InitContract, {
    amount: CcdAmount.zero(), moduleRef, initName: ContractName.fromString("murmur_reputation"),
    param: Parameter.fromHexString(Buffer.from(AccountAddress.toBuffer(attestorAddress)).toString("hex")),
    maxContractExecutionEnergy: Energy.create(10_000n),
  });
  if (init.summary.transactionType !== TransactionKindString.InitContract) throw new Error("REPUTATION_DEPLOY_INIT_EVENT_MISSING");
  const { index, subindex } = init.summary.contractInitialized.address;
  console.log(JSON.stringify({ initialization: init.hash, contractIndex: String(index), contractSubindex: String(subindex), moduleRef: moduleHex }));
  if (subindex !== 0n) throw new Error("REPUTATION_DEPLOY_UNEXPECTED_SUBINDEX");
  const contract = await connectReputation({ index: String(index), moduleRef: moduleHex });
  if (await contract.record("0") !== null) throw new Error("REPUTATION_DEPLOY_EXPECTED_EMPTY_CONTRACT");
}

void main().catch((error: unknown) => {
  const message = error instanceof Error && /^REPUTATION_[A-Z_]+$/.test(error.message) ? error.message : "REPUTATION_DEPLOY_UNAVAILABLE";
  const code = error && typeof error === "object" && "code" in error && /^[A-Z_0-9]+$/.test(String(error.code)) ? String(error.code) : undefined;
  console.error(JSON.stringify({ error: message, code }));
  process.exitCode = 1;
});
