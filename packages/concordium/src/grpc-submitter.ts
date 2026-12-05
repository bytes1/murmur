import { readFileSync } from "node:fs";
import {
  AccountTransactionType,
  BlockHash,
  CcdAmount,
  ContractAddress,
  Energy,
  Parameter,
  ReceiveName,
  TransactionExpiry,
  TransactionHash,
  buildAccountSigner,
  getAccountTransactionHash,
  isRejectTransaction,
  isSuccessTransaction,
  parseWallet,
  signTransaction,
  unwrap,
  type AccountTransaction,
  type AccountTransactionHeader,
  type UpdateContractInput,
} from "@concordium/web-sdk";
import {
  ConcordiumGRPCNodeClient,
  credentials,
} from "@concordium/web-sdk/nodejs";
import { CONCORDIUM_TESTNET_CONFIG as testnet } from "./index";
import {
  TrustFault,
  readOwner,
  type ConcordiumRuntimeConfig,
  type PreparedConcordiumContractUpdate,
} from "./registry";

function parseHostPort(endpoint: string): { host: string; port: number } {
  const clean = endpoint.replace(/^https?:\/\//i, "").trim();
  const idx = clean.lastIndexOf(":");
  if (idx <= 0) {
    throw new TrustFault("CONCORDIUM_TESTNET_REQUIRED");
  }
  const host = clean.slice(0, idx);
  const port = Number(clean.slice(idx + 1));
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new TrustFault("CONCORDIUM_TESTNET_REQUIRED");
  }
  return { host, port };
}

export function createConcordiumTestnetGrpcClient(
  grpcEndpoint: string = testnet.grpcEndpoint,
): ConcordiumGRPCNodeClient {
  if (grpcEndpoint !== testnet.grpcEndpoint) {
    throw new TrustFault("CONCORDIUM_TESTNET_REQUIRED");
  }
  const { host, port } = parseHostPort(grpcEndpoint);
  return new ConcordiumGRPCNodeClient(host, port, credentials.createSsl(), {
    timeout: 12_000,
  });
}

export interface ConcordiumGrpcConsensusCheck {
  readonly genesisHash: string;
  readonly bestBlockHeight: bigint;
  readonly lastFinalizedBlockHash: string;
  readonly lastFinalizedBlockHeight: bigint;
}

export async function verifyConcordiumGrpcTestnet(
  grpcEndpoint: string = testnet.grpcEndpoint,
): Promise<ConcordiumGrpcConsensusCheck> {
  const client = createConcordiumTestnetGrpcClient(grpcEndpoint);
  const status = await client.getConsensusStatus();
  const genesisHash = BlockHash.toHexString(status.genesisBlock).toLowerCase();
  if (genesisHash !== testnet.genesisHash) {
    throw new TrustFault("CONCORDIUM_TESTNET_REQUIRED");
  }
  return {
    genesisHash,
    bestBlockHeight: status.bestBlockHeight,
    lastFinalizedBlockHash: BlockHash.toHexString(
      status.lastFinalizedBlock,
    ).toLowerCase(),
    lastFinalizedBlockHeight: status.lastFinalizedBlockHeight,
  };
}

export function loadConcordiumWalletExport(
  config: Pick<
    ConcordiumRuntimeConfig,
    "walletExportJson" | "walletExportPath"
  >,
): string | null {
  if (config.walletExportJson) {
    return config.walletExportJson;
  }
  if (config.walletExportPath) {
    return readFileSync(config.walletExportPath, "utf8");
  }
  return null;
}

export interface FinalizedConcordiumSubmission {
  readonly txHash: string;
  readonly blockHash: string;
  readonly sender: string;
  readonly contract: { readonly index: number; readonly subindex: number };
  readonly receiveName: string;
}

export async function reconcileConcordiumUpdate(txHash: string, grpcEndpoint: string = testnet.grpcEndpoint) {
  if (!/^[0-9a-f]{64}$/.test(txHash)) throw new TrustFault("INVALID_CONCORDIUM_TX_HASH");
  await verifyConcordiumGrpcTestnet(grpcEndpoint);
  const client = createConcordiumTestnetGrpcClient(grpcEndpoint);
  try {
    const state = await client.getBlockItemStatus(TransactionHash.fromHexString(txHash));
    if (state.status !== "finalized") return "unknown";
    const summary = unwrap(state.outcome.summary);
    if (!summary) return "unknown";
    return isSuccessTransaction(summary) ? "confirmed" : isRejectTransaction(summary) ? "failed" : "unknown";
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 5) return "unknown";
    throw error;
  }
}

/**
 * Signs, submits, and awaits finalization of a prepared Concordium TestNet contract update
 * using a Concordium Browser/Desktop wallet JSON export.
 * Never logs or persists private keys.
 */
export async function submitPreparedConcordiumUpdate(
  prepared: PreparedConcordiumContractUpdate,
  walletExportRawJson: string,
  options: {
    readonly grpcEndpoint?: string;
    readonly finalizationTimeoutMs?: number;
    readonly beforeSubmit: (txHash: string) => Promise<void>;
  },
): Promise<FinalizedConcordiumSubmission> {
  if (prepared.network !== "testnet" || prepared.contract.subindex !== 0 ||
      !((prepared.contract.index === testnet.cis8Contract.index && prepared.receiveName === "CIS-8.registerExternalKey") ||
        (prepared.contract.index === testnet.cis8004Contract.index && prepared.receiveName === "CIS-8004.register")) ||
      prepared.suggestedEnergy < 1 || prepared.suggestedEnergy > 100_000 || !options.beforeSubmit) {
    throw new TrustFault("CONCORDIUM_TESTNET_REQUIRED");
  }
  const senderAccount = readOwner(prepared.sender);
  const walletExport = parseWallet(walletExportRawJson);
  if (walletExport.value.address !== prepared.sender) {
    throw new TrustFault("CONCORDIUM_SIGNER_ACCOUNT_MISMATCH");
  }

  const signer = buildAccountSigner(walletExport);
  const client = createConcordiumTestnetGrpcClient(
    options.grpcEndpoint ?? testnet.grpcEndpoint,
  );

  const consensus = await client.getConsensusStatus();
  const genesisHash = BlockHash.toHexString(
    consensus.genesisBlock,
  ).toLowerCase();
  if (genesisHash !== testnet.genesisHash) {
    throw new TrustFault("CONCORDIUM_TESTNET_REQUIRED");
  }

  const nextNonce = await client.getNextAccountNonce(senderAccount);
  const header: AccountTransactionHeader = {
    expiry: TransactionExpiry.futureMinutes(10),
    nonce: nextNonce.nonce,
    sender: senderAccount,
  };

  const payload: UpdateContractInput = {
    amount: CcdAmount.zero(),
    address: ContractAddress.create(
      prepared.contract.index,
      prepared.contract.subindex,
    ),
    receiveName: ReceiveName.fromString(prepared.receiveName),
    message: Parameter.fromHexString(prepared.parameterHex),
    maxContractExecutionEnergy: Energy.create(prepared.suggestedEnergy),
  };

  const tx: AccountTransaction = {
    header,
    type: AccountTransactionType.Update,
    payload,
  };

  const signature = await signTransaction(tx, signer);
  const expectedHash = getAccountTransactionHash(tx, signature).toLowerCase();
  await options.beforeSubmit(expectedHash);
  const submittedHash = await client.sendAccountTransaction(tx, signature);
  if (TransactionHash.toHexString(submittedHash).toLowerCase() !== expectedHash) throw new TrustFault("CONCORDIUM_TX_HASH_MISMATCH");
  const finalized = await client.waitForTransactionFinalization(
    submittedHash,
    options.finalizationTimeoutMs ?? 90_000,
  );

  const txHashHex = TransactionHash.toHexString(submittedHash).toLowerCase();
  const blockHashHex = BlockHash.toHexString(finalized.blockHash).toLowerCase();
  const summary = unwrap(finalized.summary);

  if (!summary || isRejectTransaction(summary) || !isSuccessTransaction(summary)) {
    throw new TrustFault("CONCORDIUM_TX_REJECTED");
  }

  return {
    txHash: txHashHex,
    blockHash: blockHashHex,
    sender: prepared.sender,
    contract: prepared.contract,
    receiveName: prepared.receiveName,
  };
}

export interface ManualConcordiumApprovalBundle {
  readonly agentId: string;
  readonly solanaPublicKey: string;
  readonly cardUrl: string;
  readonly cardSha256: string;
  readonly ownerAccount: string;
  readonly network: "testnet";
  readonly steps: ReadonlyArray<{
    readonly step: "cis8_bind_external_key" | "cis8004_register_agent";
    readonly contractIndex: number;
    readonly contractSubindex: number;
    readonly receiveName: string;
    readonly entrypoint: string;
    readonly parameterHex: string;
    readonly suggestedEnergy: number;
    readonly cliCommandExample: string;
  }>;
}

export function buildManualConcordiumApprovalBundle(input: {
  readonly agentId: string;
  readonly solanaPublicKey: string;
  readonly cardUrl: string;
  readonly cardSha256: string;
  readonly ownerAccount: string;
  readonly bindingUpdate: PreparedConcordiumContractUpdate | null;
  readonly registerUpdate: PreparedConcordiumContractUpdate | null;
}): ManualConcordiumApprovalBundle {
  const steps: Array<ManualConcordiumApprovalBundle["steps"][number]> = [];
  if (input.bindingUpdate) {
    steps.push({
      step: "cis8_bind_external_key",
      contractIndex: input.bindingUpdate.contract.index,
      contractSubindex: input.bindingUpdate.contract.subindex,
      receiveName: input.bindingUpdate.receiveName,
      entrypoint: input.bindingUpdate.entrypoint,
      parameterHex: input.bindingUpdate.parameterHex,
      suggestedEnergy: input.bindingUpdate.suggestedEnergy,
      cliCommandExample: `concordium-client contract update ${input.bindingUpdate.contract.index} --subindex ${input.bindingUpdate.contract.subindex} --entrypoint ${input.bindingUpdate.entrypoint} --parameter-binary <cis8-${input.agentId}.bin> --sender ${input.ownerAccount} --energy ${input.bindingUpdate.suggestedEnergy} --grpc-ip grpc.testnet.concordium.com --grpc-port 20000 --secure`,
    });
  }
  if (input.registerUpdate) {
    steps.push({
      step: "cis8004_register_agent",
      contractIndex: input.registerUpdate.contract.index,
      contractSubindex: input.registerUpdate.contract.subindex,
      receiveName: input.registerUpdate.receiveName,
      entrypoint: input.registerUpdate.entrypoint,
      parameterHex: input.registerUpdate.parameterHex,
      suggestedEnergy: input.registerUpdate.suggestedEnergy,
      cliCommandExample: `concordium-client contract update ${input.registerUpdate.contract.index} --subindex ${input.registerUpdate.contract.subindex} --entrypoint ${input.registerUpdate.entrypoint} --parameter-binary <cis8004-${input.agentId}.bin> --sender ${input.ownerAccount} --energy ${input.registerUpdate.suggestedEnergy} --grpc-ip grpc.testnet.concordium.com --grpc-port 20000 --secure`,
    });
  }
  return {
    agentId: input.agentId,
    solanaPublicKey: input.solanaPublicKey,
    cardUrl: input.cardUrl,
    cardSha256: input.cardSha256,
    ownerAccount: input.ownerAccount,
    network: "testnet",
    steps,
  };
}
