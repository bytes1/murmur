import { hashCanonicalJson } from "@murmur/core";
import type { MurmurDatabase } from "@murmur/database";
import { buildFinalizeResolutionInstruction, MURMUR_PROGRAM_ID, PublicKey, SOLANA_DEVNET_GENESIS_HASH,
  type HttpSolanaRpcClient } from "@murmur/solana/client";
import { VersionedTransaction } from "@murmur/solana/server";
import { z } from "zod";
import { readOracleState } from "../api/oracle-state";

export const registry = "<12802,0>";
export const oracleAgents = ["oracle-alpha", "oracle-beta", "oracle-gamma"] as const;
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const tokenId = z.string().refine((id) => /^(0|[1-9]\d{0,19})$/.test(id) && BigInt(id) <= 0xffffffffffffffffn);
const solanaAddress = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const vote = z.object({
  agentId: z.enum(oracleAgents), wallet: solanaAddress, tokenId,
  outcome: z.enum(["YES", "NO", "ABSTAINED", "MISSED"]),
  evidenceHash: sha256.nullable(), submittedAt: z.string().datetime().nullable(),
  bindingObservedAt: z.string().datetime(), bindingBlockHash: sha256,
});
const reviews = ["NONE", "UPHELD_PROPOSAL", "OVERTURNED_TO_YES", "OVERTURNED_TO_NO", "TIMED_OUT", "NO_QUORUM_REVIEW"] as const;
export const receiptBundle = z.object({
  version: z.literal(1), stage: z.enum(["qa", "public"]),
  solanaGenesis: z.literal(SOLANA_DEVNET_GENESIS_HASH), solanaProgram: z.literal(MURMUR_PROGRAM_ID),
  marketRecord: solanaAddress, settlementSignature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  settlementSignatureHex: z.string().regex(/^[a-f0-9]{128}$/),
  settlementSlot: z.number().int().positive().safe(), settledAt: z.string().datetime(), rulesHash: sha256,
  proposedOutcome: z.enum(["YES", "NO", "UNKNOWN"]).nullable(), finalOutcome: z.enum(["YES", "NO"]),
  review: z.enum(reviews), reviewEvidenceHash: sha256.nullable(), registry: z.literal(registry),
  votes: z.tuple([vote, vote, vote]), votesHash: sha256,
});
export type ReceiptBundle = z.infer<typeof receiptBundle>;

export function encodeReceipt(bundle: ReceiptBundle, bundleHash: string) {
  const slot = Buffer.alloc(8);
  slot.writeBigUInt64LE(BigInt(bundle.settlementSlot));
  const votes = bundle.votes.map((vote) => {
    const bytes = Buffer.alloc(9);
    bytes.writeBigUInt64LE(BigInt(vote.tokenId));
    bytes[8] = ["MISSED", "YES", "NO", "ABSTAINED"].indexOf(vote.outcome);
    return bytes;
  });
  return Buffer.concat([new PublicKey(bundle.marketRecord).toBuffer(), Buffer.from(bundle.settlementSignatureHex, "hex"),
    slot, Buffer.from(bundle.rulesHash, "hex"), Buffer.from(bundle.votesHash, "hex"), Buffer.from(bundleHash, "hex"),
    Buffer.from([bundle.finalOutcome === "YES" ? 1 : 2, reviews.indexOf(bundle.review)]), ...votes]);
}

type Market = Parameters<typeof readOracleState>[1] & { chainAddress: string; marketSeedHex: string };

export function settlementInstructionMatches(tx: VersionedTransaction, market: Pick<Market, "chainAddress" | "marketSeedHex">,
  loaded?: { writable: string[]; readonly: string[] }) {
  const keys = [...tx.message.staticAccountKeys, ...[...loaded?.writable ?? [], ...loaded?.readonly ?? []].map((key) => new PublicKey(key))];
  return tx.message.compiledInstructions.some((ix) => {
    const caller = keys[ix.accountKeyIndexes[0]!];
    if (!caller || keys[ix.programIdIndex]?.toBase58() !== MURMUR_PROGRAM_ID) return false;
    const expected = buildFinalizeResolutionInstruction(caller, {
      marketSeed: Buffer.from(market.marketSeedHex, "hex"), upstreamMarket: new PublicKey(market.chainAddress),
    });
    return Buffer.from(ix.data).equals(expected.data) && ix.accountKeyIndexes.length === expected.keys.length &&
      ix.accountKeyIndexes.every((account, position) => keys[account]?.equals(expected.keys[position]!.pubkey));
  });
}

function signatureMatches(signature: string, bytes: Uint8Array) {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let value = 0n;
  for (const character of signature) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) return false;
    value = value * 58n + BigInt(digit);
  }
  const zeros = signature.match(/^1*/)?.[0].length ?? 0;
  const hex = value.toString(16);
  const encoded = value === 0n ? "" : hex.padStart(hex.length + hex.length % 2, "0");
  return bytes.length === 64 && Buffer.from(bytes).toString("hex") === "00".repeat(zeros) + encoded;
}

export async function prepareReceipt(db: MurmurDatabase, rpc: HttpSolanaRpcClient, market: Market, signature: string) {
  if (await rpc.getGenesisHash() !== SOLANA_DEVNET_GENESIS_HASH) throw new Error("RECEIPT_DEVNET_REQUIRED");
  const [snapshot, source] = await Promise.all([
    readOracleState(rpc, market, "finalized"),
    rpc.call<{ slot: number; transaction: [string, "base64"]; meta: { err: unknown; loadedAddresses?: { writable: string[]; readonly: string[] } } | null } | null>(
      "getTransaction", [signature, { commitment: "finalized", encoding: "base64", maxSupportedTransactionVersion: 0 }]),
  ]);
  if (!source?.meta || source.meta.err !== null || snapshot.onchainStatus !== "SETTLED" || snapshot.settlement !== "VERIFIED" ||
      !snapshot.settledAt || source.slot > snapshot.slot) throw new Error("RECEIPT_SETTLEMENT_UNVERIFIED");
  const transaction = VersionedTransaction.deserialize(Buffer.from(source.transaction[0], "base64"));
  const signatureBytes = transaction.signatures[0];
  if (!signatureBytes || !signatureMatches(signature, signatureBytes) ||
      !settlementInstructionMatches(transaction, market, source.meta.loadedAddresses)) throw new Error("RECEIPT_SETTLEMENT_INSTRUCTION_MISMATCH");
  const votes = await Promise.all(snapshot.council.map(async (wallet) => {
    const cast = snapshot.votes.find((item) => item.voter === wallet);
    const checkTime = new Date(cast?.submittedAt ?? snapshot.settledAt!);
    const binding = await db.prisma.trustVerification.findFirst({
      where: { solanaWallet: wallet, agentId: { in: [...oracleAgents] }, concordiumNetwork: "testnet",
        registryContract: registry, checkedAtUtc: { lte: checkTime } },
      orderBy: [{ checkedAtUtc: "desc" }, { id: "desc" }],
    });
    const details = z.object({ binding: z.literal("valid"), blockHash: sha256 }).safeParse(binding?.detailsJson);
    if (!binding?.verified || !binding.attestationExpiresAtUtc || binding.attestationExpiresAtUtc < checkTime || !details.success) {
      throw new Error("RECEIPT_HISTORICAL_BINDING_UNVERIFIED");
    }
    return vote.parse({ agentId: binding.agentId, wallet, tokenId: binding.tokenId,
      outcome: cast?.outcome === "UNKNOWN" ? "ABSTAINED" : cast?.outcome ?? "MISSED",
      evidenceHash: cast?.evidenceHash ?? null, submittedAt: cast?.submittedAt ?? null,
      bindingObservedAt: binding.checkedAtUtc.toISOString(), bindingBlockHash: details.data.blockHash });
  }));
  if (new Set(votes.map((vote) => vote.tokenId)).size !== 3) throw new Error("RECEIPT_COUNCIL_IDENTITY_COLLISION");
  return receiptBundle.parse({
    version: 1, stage: market.stage, solanaGenesis: SOLANA_DEVNET_GENESIS_HASH, solanaProgram: MURMUR_PROGRAM_ID,
    marketRecord: snapshot.marketRecord, settlementSignature: signature, settlementSignatureHex: Buffer.from(signatureBytes).toString("hex"),
    settlementSlot: source.slot, settledAt: snapshot.settledAt, rulesHash: snapshot.rulesHash, proposedOutcome: snapshot.proposedOutcome,
    finalOutcome: snapshot.finalOutcome, review: snapshot.challenge?.reviewOutcome ?? (snapshot.escalation?.reviewedAt ? "NO_QUORUM_REVIEW" : "NONE"),
    reviewEvidenceHash: snapshot.challenge?.reviewEvidenceHash ?? snapshot.escalation?.reviewEvidenceHash ?? null,
    registry, votes, votesHash: (await hashCanonicalJson(votes)).sha256,
  });
}
