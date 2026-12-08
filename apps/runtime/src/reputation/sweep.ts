import { hashCanonicalJson, parseBooleanSwitch, type CanonicalJsonValue } from "@murmur/core";
import type { InngestRuntimeContext } from "../inngest/context";
import { connectReputation } from "./concordium";
import { readReputationLocation } from "./location";
import { encodeReceipt, prepareReceipt, receiptBundle } from "./receipt";

export async function reconcileConcordiumReceipts(ctx: InngestRuntimeContext) {
  if (ctx.runtime.appStage !== "qa" || !parseBooleanSwitch(ctx.env.ENABLE_CONCORDIUM_REPUTATION_WRITES, false)) return { scanned: 0 };
  const location = readReputationLocation(ctx.env);
  const sender = ctx.env.CONCORDIUM_REPUTATION_ATTESTOR_ACCOUNT?.trim();
  const wallet = ctx.env.CONCORDIUM_REPUTATION_WALLET_EXPORT_JSON;
  if (!location || !sender || !wallet) throw new Error("REPUTATION_WRITER_NOT_CONFIGURED");
  const chain = await connectReputation(location);
  const db = ctx.db.prisma;
  const now = new Date();
  const markets = await db.market.findMany({
    where: { stage: "qa", isSmokeTest: false, publishedAt: { not: null }, onchainStatus: "SETTLED",
      marketRecordPda: { not: null },
      resolution: { is: { settleTxSignature: { not: null } } },
      OR: [{ concordiumReceipt: { is: null } }, { concordiumReceipt: { is: { finalizedAt: null,
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] } } }] },
    orderBy: [{ tradingEndAtUtc: "desc" }, { id: "asc" }], take: 4,
    include: { resolution: true, proposal: true, concordiumReceipt: true },
  });
  let anchored = 0;
  const deferred: { marketId: string; reason: string }[] = [];
  for (const market of markets) {
    try {
      let row = market.concordiumReceipt;
      if (!row) {
        const bundle = await prepareReceipt(ctx.db, ctx.rpc, market, market.resolution!.settleTxSignature!);
        const hash = (await hashCanonicalJson(bundle as CanonicalJsonValue)).sha256;
        row = await db.concordiumSettlementReceipt.upsert({
          where: { marketId: market.id }, update: {},
          create: { marketId: market.id, contractIndex: location.index, moduleRef: location.moduleRef,
            bundleJson: bundle, bundleHash: hash },
        });
      }
      if (row.contractIndex !== location.index || row.moduleRef !== location.moduleRef) throw new Error("REPUTATION_JOURNAL_CONTRACT_MISMATCH");
      const bundle = receiptBundle.parse(row.bundleJson);
      if ((await hashCanonicalJson(bundle)).sha256 !== row.bundleHash ||
          bundle.marketRecord !== market.marketRecordPda || bundle.settlementSignature !== market.resolution?.settleTxSignature) {
        throw new Error("REPUTATION_JOURNAL_INTEGRITY");
      }
      const bytes = encodeReceipt(bundle, row.bundleHash);
      const view = await chain.receipt(bytes.subarray(0, 32));
      if (row.txHash && row.expiresAt) {
        const receiptStatus = await chain.status(row.txHash, row.expiresAt);
        if (receiptStatus.state === "pending") continue;
        if (receiptStatus.state === "success") {
          if (!view?.equals(bytes)) throw new Error("REPUTATION_FINALIZED_RECEIPT_MISMATCH");
          await db.concordiumSettlementReceipt.updateMany({ where: { marketId: market.id, txHash: row.txHash, finalizedAt: null },
            data: { finalizedAt: receiptStatus.at, nextAttemptAt: null } });
          anchored++;
          continue;
        }
        if (view) throw new Error("REPUTATION_ALREADY_ANCHORED");
        // A rejected submission requires review. An expired unobserved submission is safe to retry.
        await db.concordiumSettlementReceipt.updateMany({ where: { marketId: market.id, txHash: row.txHash, finalizedAt: null },
          data: receiptStatus.state === "rejected" ? { nextAttemptAt: new Date("9999-12-31T00:00:00Z") }
            : { txHash: null, expiresAt: null } });
        if (receiptStatus.state === "rejected") {
          deferred.push({ marketId: market.id, reason: "REPUTATION_TRANSACTION_REJECTED" });
          continue;
        }
      }
      if (view) throw new Error("REPUTATION_ALREADY_ANCHORED");
      await chain.submit(bytes, sender, wallet, async (hash, expiry) => {
        const claim = await db.concordiumSettlementReceipt.updateMany({
          where: { marketId: market.id, txHash: null, finalizedAt: null, bundleHash: row.bundleHash },
          data: { txHash: hash, expiresAt: expiry },
        });
        if (claim.count !== 1) throw new Error("REPUTATION_CONCURRENT_SUBMISSION");
      });
      // The next sweep reconciles the same signed hash against finalized Testnet.
      break;
    } catch (error) {
      const message = error instanceof Error && /^(RECEIPT|REPUTATION)_[A-Z_]+$/.test(error.message)
        ? error.message : "REPUTATION_CHECK_UNAVAILABLE";
      deferred.push({ marketId: market.id, reason: message });
      await db.concordiumSettlementReceipt.updateMany({ where: { marketId: market.id, finalizedAt: null },
        data: { nextAttemptAt: new Date(now.getTime() + 10 * 60_000) } });
    }
  }
  return { scanned: markets.length, anchored, deferred };
}
