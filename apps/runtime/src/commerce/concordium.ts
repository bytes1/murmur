import { createHash } from "node:crypto";
import {
  AccountAddress, BlockHash, CborAccountAddress, Token, TokenAmount, TokenId, TransactionEventTag, TransactionHash, TransactionSummaryType,
  buildAccountSigner, convertEnergyToMicroCcd, parseWallet, unwrap,
} from "@concordium/web-sdk";
import { Transaction } from "@concordium/web-sdk/transactions";
import { createConcordiumTestnetGrpcClient, CONCORDIUM_TESTNET_CONFIG } from "@murmur/concordium";
import { CCD_ASSET_IDENTIFIER, toConcordiumFacilitatorSigner } from "@x402/concordium";
import { ExactConcordiumScheme as ClientScheme } from "@x402/concordium/exact/client";
import { ExactConcordiumScheme as FacilitatorScheme } from "@x402/concordium/exact/facilitator";
import { ExactConcordiumScheme as ServerScheme } from "@x402/concordium/exact/server";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { assetDecimals, CommerceError, purchaseConfig, SAGE_SERVICE, type CommerceConfig } from "./config";

function walletSigner(exportJson: string | null, address: string) {
  try {
    if (!exportJson) throw new Error();
    const wallet = parseWallet(exportJson);
    if (wallet.value.address !== address) throw new Error();
    return buildAccountSigner(wallet);
  } catch {
    throw new CommerceError("CONCORDIUM_WALLET_EXPORT_REQUIRED_OR_MISMATCHED");
  }
}

async function paymentRpcRead<T>(read: () => Promise<T>, canRetry = true): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof CommerceError) throw error;
    if (canRetry && error instanceof Error && error.name === "RpcError" && "code" in error &&
        (error.code === "UNAVAILABLE" || error.code === "DEADLINE_EXCEEDED")) {
      return paymentRpcRead(read, false);
    }
    throw new CommerceError("CONCORDIUM_PAYMENT_RPC_UNAVAILABLE");
  }
}

export function createCommerceChain(config: CommerceConfig) {
  const grpc = createConcordiumTestnetGrpcClient();
  const assertTestnet = async () => {
    const status = await grpc.getConsensusStatus();
    if (BlockHash.toHexString(status.genesisBlock) !== CONCORDIUM_TESTNET_CONFIG.genesisHash ||
        status.protocolVersion < 10) throw new CommerceError("CONCORDIUM_SPONSORSHIP_NETWORK_REQUIRED");
    return status;
  };
  const account = (address: string) => grpc.getAccountInfo(AccountAddress.fromBase58(address));
  const balance = async (address: string, asset: string) => {
    const info = await account(address);
    if (asset === CCD_ASSET_IDENTIFIER) return info.accountAvailableBalance.microCcdAmount;
    const token = await Token.fromId(grpc, TokenId.fromString(asset));
    return Token.balanceOf(token, info)?.value ?? 0n;
  };
  const decimals = (asset: string) => assetDecimals(asset, async () =>
    (await Token.fromId(grpc, TokenId.fromString(asset))).info.state.decimals);

  async function checkParticipants() {
    const selected = purchaseConfig(config);
    await assertTestnet();
    const [payer, recipient, sponsor] = await Promise.all([
      account(selected.payer), account(selected.recipient), account(selected.sponsor),
    ]);
    let payerBalance = payer.accountAvailableBalance.microCcdAmount;
    let precision = 6;
    if (selected.asset !== CCD_ASSET_IDENTIFIER) {
      const token = await Token.fromId(grpc, TokenId.fromString(selected.asset));
      const id = token.info.id.value;
      if (id !== selected.asset) throw new CommerceError("COMMERCE_ASSET_MISMATCH");
      payerBalance = Token.balanceOf(token, payer)?.value ?? 0n;
      precision = token.info.state.decimals;
      await Token.validateTransfer(token, payer.accountAddress, {
        recipient: CborAccountAddress.fromAccountAddress(recipient.accountAddress), amount: TokenAmount.create(selected.price, precision),
      }).catch(() => { throw new CommerceError("COMMERCE_TOKEN_TRANSFER_INELIGIBLE"); });
    }
    if (payerBalance < selected.price) throw new CommerceError("INSUFFICIENT_SERVICE_BALANCE");
    if (sponsor.accountAvailableBalance.microCcdAmount < selected.sponsorMaxFee) {
      throw new CommerceError("INSUFFICIENT_SPONSOR_BALANCE");
    }
    return { precision, payerBalance };
  }

  async function sign(requirements: PaymentRequirements) {
    const selected = purchaseConfig(config);
    await assertTestnet();
    const next = await grpc.getNextAccountNonce(AccountAddress.fromBase58(selected.payer));
    if (!next.allFinal) throw new CommerceError("PAYER_NONCE_NOT_FINAL");
    const client = new ClientScheme({
      accountAddress: AccountAddress.fromBase58(selected.payer),
      signer: walletSigner(config.paymentWallet, selected.payer),
    }, { grpcUrl: CONCORDIUM_TESTNET_CONFIG.grpcEndpoint, useTls: true });
    const result = await client.createPaymentPayload(2, requirements);
    const tx = (result.payload as { signedTransaction?: { header?: { nonce?: number; expiry?: number } } }).signedTransaction;
    if (typeof tx?.header?.nonce !== "number" || !Number.isSafeInteger(tx.header.nonce) ||
        !Number.isSafeInteger(tx.header.expiry) || String(tx.header.nonce) !== next.nonce.toString()) {
      throw new CommerceError("PAYER_NONCE_CHANGED");
    }
    return { payload: result, nonce: String(tx.header.nonce), expiry: new Date(tx.header.expiry! * 1000) };
  }

  async function requirements(input: { amountAtomic: bigint; asset: string; recipientAccount: string; sponsorAccount: string;
    id: string; requestHash: string; quoteExpiresAt: Date | null }) {
    const server = new ServerScheme();
    const price = await server.parsePrice({ amount: input.amountAtomic.toString(), asset: input.asset }, SAGE_SERVICE.network);
    return server.enhancePaymentRequirements({
      scheme: SAGE_SERVICE.scheme, network: SAGE_SERVICE.network, asset: price.asset, amount: price.amount,
      payTo: input.recipientAccount, maxTimeoutSeconds: config.timeoutSeconds,
      extra: { requestId: input.id, requestHash: input.requestHash, expiresAt: input.quoteExpiresAt?.toISOString() },
    }, { x402Version: 2, scheme: SAGE_SERVICE.scheme, network: SAGE_SERVICE.network, extra: { feePayer: input.sponsorAccount } }, []);
  }

  async function settle(payload: PaymentPayload, accepted: PaymentRequirements,
    beforeSubmit: (hash: string, maxEstimatedFee: bigint) => Promise<void>) {
    const selected = purchaseConfig(config);
    const consensus = await paymentRpcRead(assertTestnet);
    const [host, port] = CONCORDIUM_TESTNET_CONFIG.grpcEndpoint.split(":") as [string, string];
    const sponsor = toConcordiumFacilitatorSigner(selected.sponsor, walletSigner(config.sponsorWallet, selected.sponsor),
      { host, port: Number(port), network: SAGE_SERVICE.network, useTls: true });
    const submit: typeof sponsor.submitTransaction = async (signed) => {
      const signedTx = Transaction.finalize(Transaction.signableFromJSON(signed));
      if (signedTx.version !== 1) throw new CommerceError("SPONSORED_TRANSACTION_REQUIRED");
      // The node hashes the submitted block item, including its kind byte.
      const hash = createHash("sha256").update(Transaction.serializeBlockItem(signedTx)).digest("hex");
      const parameters = await paymentRpcRead(() => grpc.getBlockChainParameters(consensus.lastFinalizedBlock));
      const fee = convertEnergyToMicroCcd(signedTx.header.energyAmount, parameters).microCcdAmount;
      if (fee > selected.sponsorMaxFee) throw new CommerceError("SPONSOR_FEE_CAP_EXCEEDED");
      if ((await paymentRpcRead(() => balance(selected.sponsor, CCD_ASSET_IDENTIFIER))) < fee) {
        throw new CommerceError("INSUFFICIENT_SPONSOR_BALANCE");
      }
      await beforeSubmit(hash, selected.sponsorMaxFee);
      const actual = await grpc.sendTransaction(signedTx);
      if (actual.toString() !== hash) throw new CommerceError("CONCORDIUM_TRANSACTION_HASH_MISMATCH");
      return hash;
    };
    let submissionError: CommerceError | undefined;
    const facilitator = new FacilitatorScheme({ signer: { ...sponsor, async submitTransaction(signed) {
      try {
        return await submit(signed);
      } catch (error) {
        // The facilitator converts thrown errors to a failure result. Retain only Murmur's own error codes.
        if (error instanceof CommerceError) submissionError = error;
        throw error;
      }
    } }, requireFinalization: true, finalizationTimeoutMs: 25_000, maxExpiryOffsetSeconds: config.timeoutSeconds });
    const verified = await facilitator.verify(payload, accepted);
    if (!verified.isValid || verified.payer !== selected.payer) throw new CommerceError("PAYMENT_VERIFICATION_FAILED");
    const result = await facilitator.settle(payload, accepted);
    if (!result.success && submissionError) throw submissionError;
    return result;
  }

  async function receipt(expected: { transactionHash: string; payerAccount: string; sponsorAccount: string;
    recipientAccount: string; asset: string; amountAtomic: bigint; transactionExpiresAt?: Date | null }) {
    const consensus = await assertTestnet();
    const result = await grpc.getBlockItemStatus(TransactionHash.fromHexString(expected.transactionHash)).catch((error: unknown) => {
      if (error && typeof error === "object" && "code" in error &&
          (error.code === 5 || error.code === "NOT_FOUND")) return null;
      throw error;
    });
    if (!result) {
      if (expected.transactionExpiresAt) {
        const finalizedBlock = await grpc.getBlockInfo(consensus.lastFinalizedBlock);
        if (finalizedBlock.blockSlotTime.getTime() > expected.transactionExpiresAt.getTime() + 30_000) {
          return { status: "expired" as const };
        }
      }
      return { status: "pending" as const };
    }
    if (result.status !== "finalized") return { status: "pending" as const };
    const item = unwrap(result.outcome.summary);
    if (!item || item.type !== TransactionSummaryType.AccountTransaction ||
        item.sender.toString() !== expected.payerAccount || item.sponsor?.sponsor.toString() !== expected.sponsorAccount ||
        item.hash.toString() !== expected.transactionHash) throw new CommerceError("CONCORDIUM_RECEIPT_MISMATCH");
    const sponsorFee = item.sponsor.cost.microCcdAmount;
    const block = await grpc.getBlockInfo(result.outcome.blockHash);
    if (item.transactionType === "failed") return { status: "finalized" as const, success: false, sponsorFee, finalizedAt: block.blockSlotTime };
    const matches = expected.asset === CCD_ASSET_IDENTIFIER
      ? item.transactionType === "transfer" && item.transfer.to.toString() === expected.recipientAccount &&
        item.transfer.amount.microCcdAmount === expected.amountAtomic
      : item.transactionType === "tokenUpdate" && item.events.length === 1 && item.events.some((event) =>
        event?.tag === TransactionEventTag.TokenTransfer && event.tokenId.value === expected.asset &&
        event.from?.address.toString() === expected.payerAccount && event.to?.address.toString() === expected.recipientAccount &&
        event.amount.value === expected.amountAtomic);
    if (!matches) throw new CommerceError("CONCORDIUM_RECEIPT_MISMATCH");
    return { status: "finalized" as const, success: true, sponsorFee, finalizedAt: block.blockSlotTime };
  }

  return { assertTestnet, account, balance, decimals, checkParticipants, sign, requirements, settle, receipt };
}

export type CommerceChain = Awaited<ReturnType<typeof createCommerceChain>>;
