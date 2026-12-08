import { AccountAddress, AccountTransactionType, BlockHash, CcdAmount, ContractAddress, Energy,
  ModuleReference, Parameter, ReceiveName, TransactionExpiry, TransactionHash, buildAccountSigner,
  getAccountTransactionHash, isSuccessTransaction, parseWallet, signTransaction, unwrap,
  type AccountTransaction } from "@concordium/web-sdk";
import { CONCORDIUM_TESTNET_CONFIG, createConcordiumTestnetGrpcClient } from "@murmur/concordium";
import type { ReputationLocation } from "./location";

const contractName = "murmur_reputation";

export function isConcordiumNotFound(error: unknown) {
  return !!error && typeof error === "object" && "code" in error &&
    (error.code === 5 || error.code === "NOT_FOUND");
}

export async function connectReputation(location: ReputationLocation) {
  const client = createConcordiumTestnetGrpcClient();
  const address = ContractAddress.create(BigInt(location.index), 0n);
  const consensus = await client.getConsensusStatus();
  if (BlockHash.toHexString(consensus.genesisBlock) !== CONCORDIUM_TESTNET_CONFIG.genesisHash) {
    throw new Error("REPUTATION_TESTNET_REQUIRED");
  }
  const finalizedBlock = consensus.lastFinalizedBlock;
  const contract = await client.getInstanceInfo(address, finalizedBlock);
  if (contract.version !== 1 || ModuleReference.toHexString(contract.sourceModule) !== location.moduleRef ||
      !contract.methods.some((name) => name.toString() === `${contractName}.anchor`)) throw new Error("REPUTATION_CONTRACT_MISMATCH");

  async function invoke(entry: "receipt" | "record", parameter: Buffer) {
    const result = await client.invokeContract({ contract: address, method: ReceiveName.fromString(`${contractName}.${entry}`),
      parameter: Parameter.fromHexString(parameter.toString("hex")) }, finalizedBlock);
    if (result.tag !== "success" || !result.returnValue) throw new Error("REPUTATION_VIEW_FAILED");
    const bytes = Buffer.from(result.returnValue.buffer);
    if (bytes.length === 1 && bytes[0] === 0) return null;
    if (bytes[0] !== 1) throw new Error("REPUTATION_VIEW_INVALID");
    return bytes.subarray(1);
  }

  return {
    async receipt(market: Buffer) { return invoke("receipt", market); },
    async record(tokenId: string) {
      const parameter = Buffer.alloc(8);
      parameter.writeBigUInt64LE(BigInt(tokenId));
      const bytes = await invoke("record", parameter);
      if (!bytes) return null;
      if (bytes.length !== 32) throw new Error("REPUTATION_RECORD_INVALID");
      return { agreed: String(bytes.readBigUInt64LE(0)), disagreed: String(bytes.readBigUInt64LE(8)),
        abstained: String(bytes.readBigUInt64LE(16)), missed: String(bytes.readBigUInt64LE(24)) };
    },
    async status(txHash: string, expiresAt: Date) {
      const status = await client.getBlockItemStatus(TransactionHash.fromHexString(txHash)).catch((error: unknown) => {
        if (isConcordiumNotFound(error)) return null;
        throw error;
      });
      if (status?.status === "finalized") {
        const outcome = unwrap(status.outcome.summary);
        if (!outcome) throw new Error("REPUTATION_TRANSACTION_UNVERIFIED");
        const block = await client.getBlockInfo(status.outcome.blockHash);
        return { state: isSuccessTransaction(outcome) ? "success" as const : "rejected" as const, at: block.blockSlotTime };
      }
      if (!status && (await client.getBlockInfo(finalizedBlock)).blockSlotTime.getTime() > expiresAt.getTime() + 30_000) {
        return { state: "expired" as const };
      }
      return { state: "pending" as const };
    },
    async submit(bytes: Buffer, sender: string, walletJson: string, persist: (hash: string, expiry: Date) => Promise<void>) {
      const wallet = parseWallet(walletJson);
      if (wallet.value.address !== sender) throw new Error("REPUTATION_SIGNER_MISMATCH");
      const account = AccountAddress.fromBase58(sender);
      const method = ReceiveName.fromString(`${contractName}.anchor`);
      const message = Parameter.fromHexString(bytes.toString("hex"));
      const maxEnergy = Energy.create(20_000n);
      const simulation = await client.invokeContract({ invoker: account, contract: address, method, parameter: message, energy: maxEnergy }, finalizedBlock);
      if (simulation.tag !== "success") throw new Error("REPUTATION_ANCHOR_REJECTED");
      const expiry = TransactionExpiry.futureMinutes(5);
      const tx: AccountTransaction = {
        type: AccountTransactionType.Update,
        header: { expiry, sender: account, nonce: (await client.getNextAccountNonce(account)).nonce },
        payload: { address, receiveName: method, message, maxContractExecutionEnergy: maxEnergy, amount: CcdAmount.zero() },
      };
      const signature = await signTransaction(tx, buildAccountSigner(wallet));
      const hash = getAccountTransactionHash(tx, signature).toLowerCase();
      await persist(hash, TransactionExpiry.toDate(expiry));
      if (TransactionHash.toHexString(await client.sendAccountTransaction(tx, signature)) !== hash) {
        throw new Error("REPUTATION_SUBMISSION_HASH_MISMATCH");
      }
    },
  };
}
