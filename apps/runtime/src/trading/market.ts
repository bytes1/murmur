import { hashCanonicalJson, type CanonicalJsonValue } from "@murmur/core";
import { decodeBase64ToBytes, decodeMarketRecordAccount, deriveMarketAuthorityPda, deriveMarketRecordPda,
  MURMUR_AUTHORITY_MODE, MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG, type HttpSolanaRpcClient } from "@murmur/solana/client";

export async function verifyGovernedMarket(rpc: HttpSolanaRpcClient, market: {
  stage: string; chainAddress: string; upstreamMarketId: string; marketRecordPda: string | null; authorityMode: string; authorityAddress: string;
  marketSeedHex: string; rulesHash: string; collateralMint: string; tradingEndAtUtc: Date; observationAtUtc: Date;
  proposal: { canonicalRulesText: string; resolutionRulesJson: unknown; selectedMechanism: string };
}, commitment: "confirmed" | "finalized" = "confirmed") {
  if (!/^[a-f0-9]{64}$/.test(market.marketSeedHex) || !/^[a-f0-9]{64}$/.test(market.rulesHash) ||
      market.authorityMode !== "PDA" || market.collateralMint !== PREDICT_DEVNET_CONFIG.collateralMint ||
      market.proposal.selectedMechanism !== "AMM") throw new Error("MARKET_INELIGIBLE");
  const seed = Buffer.from(market.marketSeedHex, "hex");
  const [address, bump] = deriveMarketRecordPda(seed);
  const [authority, authorityBump] = deriveMarketAuthorityPda(seed);
  if (market.marketRecordPda !== address.toBase58() || market.authorityAddress !== authority.toBase58()) throw new Error("MARKET_PDA_MISMATCH");
  const [{ value }, rules] = await Promise.all([rpc.getAccountInfoBase64(address.toBase58(), commitment),
    hashCanonicalJson(market.proposal.resolutionRulesJson as CanonicalJsonValue)]);
  if (value?.owner !== MURMUR_PROGRAM_ID || rules.sha256 !== market.rulesHash || rules.canonical !== market.proposal.canonicalRulesText) {
    throw new Error("MARKET_REGISTRATION_OR_RULES_UNVERIFIED");
  }
  const record = decodeMarketRecordAccount(decodeBase64ToBytes(value.data[0]));
  if (record.version !== 1 || record.bump !== bump || record.authorityBump !== authorityBump ||
      record.authorityMode !== MURMUR_AUTHORITY_MODE.PDA || !record.authorityPubkey.equals(authority) ||
      !Buffer.from(record.marketSeed).equals(seed) || record.upstreamMarket.toBase58() !== market.chainAddress ||
      record.upstreamMarketId.toString() !== market.upstreamMarketId || record.collateralMint.toBase58() !== market.collateralMint ||
      Buffer.from(record.rulesHash).toString("hex") !== market.rulesHash || record.isQaMarket !== (market.stage === "qa") ||
      record.endTs * 1000n !== BigInt(market.tradingEndAtUtc.getTime()) ||
      record.observationTs * 1000n !== BigInt(market.observationAtUtc.getTime())) throw new Error("MARKET_REGISTRATION_MISMATCH");
  return record;
}
