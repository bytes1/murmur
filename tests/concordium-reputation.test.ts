import { describe, expect, it } from "vitest";
import { MURMUR_PROGRAM_ID, SOLANA_DEVNET_GENESIS_HASH } from "@murmur/solana/client";
import { encodeReceipt, receiptBundle, tokenId } from "../apps/runtime/src/reputation/receipt";
import { readReputationLocation } from "../apps/runtime/src/reputation/location";

describe("Concordium settlement receipt", () => {
  it("encodes the exact fixed-length Rust receipt layout with explicit missed and abstained votes", () => {
    const date = "2026-12-08T10:00:00.000Z";
    const hash = "a".repeat(64);
    const voter = { wallet: MURMUR_PROGRAM_ID, evidenceHash: hash, submittedAt: date, bindingObservedAt: date, bindingBlockHash: hash };
    const bundle = receiptBundle.parse({
      version: 1, stage: "qa", solanaGenesis: SOLANA_DEVNET_GENESIS_HASH, solanaProgram: MURMUR_PROGRAM_ID,
      marketRecord: MURMUR_PROGRAM_ID, settlementSignature: "2".repeat(88), settlementSignatureHex: "b".repeat(128),
      settlementSlot: 123, settledAt: date, rulesHash: hash, proposedOutcome: "YES", finalOutcome: "NO",
      review: "OVERTURNED_TO_NO", reviewEvidenceHash: hash, registry: "<12802,0>", votesHash: hash,
      votes: [{ ...voter, agentId: "oracle-alpha", tokenId: "7", outcome: "YES" },
        { ...voter, agentId: "oracle-beta", tokenId: "8", outcome: "ABSTAINED" },
        { ...voter, agentId: "oracle-gamma", tokenId: "9", outcome: "MISSED", evidenceHash: null, submittedAt: null }],
    });
    const bytes = encodeReceipt(bundle, "c".repeat(64));
    expect(bytes.length).toBe(229);
    expect(bytes.readBigUInt64LE(96)).toBe(123n);
    expect(bytes.subarray(168, 200).toString("hex")).toBe("c".repeat(64));
    expect([...bytes.subarray(200, 202)]).toEqual([2, 3]);
    expect([bytes[210], bytes[219], bytes[228]]).toEqual([1, 3, 0]);
    expect(receiptBundle.safeParse({ ...bundle, solanaGenesis: "wrong-network" }).success).toBe(false);
  });

  it("requires a pinned module and bounded account indices", () => {
    expect(tokenId.safeParse("not-a-token").success).toBe(false);
    expect(tokenId.safeParse("18446744073709551616").success).toBe(false);
    expect(readReputationLocation({ CONCORDIUM_REPUTATION_CONTRACT_INDEX: "55" })).toBeNull();
    expect(readReputationLocation({ CONCORDIUM_REPUTATION_CONTRACT_INDEX: "55",
      CONCORDIUM_REPUTATION_MODULE_REF: "a".repeat(64) })).toEqual({ index: "55", moduleRef: "a".repeat(64) });
  });
});
