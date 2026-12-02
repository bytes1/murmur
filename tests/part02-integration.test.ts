import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_HTTP_CONFIRMATION_POLICY,
  FROZEN_MARKET_AUTHORITY_MODE,
  mapUpstreamWinningSide,
  MARKET_AUTHORITY_SEED,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
  SOLANA_DEVNET_GENESIS_HASH,
} from "@murmur/solana/client";
import { CONCORDIUM_TESTNET_CONFIG } from "@murmur/concordium";

const ROOT = resolve(__dirname, "..");

describe("Part 02 frozen authority, PREDICT devnet, and Concordium testnet verification", () => {
  it("freezes PDA authority mode, preserved Program ID, and measured CPI bounds", () => {
    expect(FROZEN_MARKET_AUTHORITY_MODE).toBe("PDA");
    expect(MURMUR_PROGRAM_ID).toBe("A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f");
    expect(MARKET_AUTHORITY_SEED).toBe("market_authority");
    expect(SOLANA_DEVNET_GENESIS_HASH).toBe(
      "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    );

    expect(PREDICT_DEVNET_CONFIG.measuredCpi.fitsLegacy1232BytePacket).toBe(true);
    expect(PREDICT_DEVNET_CONFIG.measuredCpi.createMarketPdaTxBytes).toBeLessThanOrEqual(
      1232,
    );
    expect(PREDICT_DEVNET_CONFIG.measuredCpi.createMarketPdaCuConsumed).toBeLessThan(
      PREDICT_DEVNET_CONFIG.cuLimits.createMarketPda,
    );
    expect(PREDICT_DEVNET_CONFIG.cuLimits.depositLiquidity).toBeGreaterThan(
      PREDICT_DEVNET_CONFIG.measuredCpi.depositLiquidityCuConsumed,
    );
    expect(PREDICT_DEVNET_CONFIG.measuredCpi.recommendedCreateMarketFundLamports).toBeGreaterThan(
      PREDICT_DEVNET_CONFIG.measuredCpi.createMarketPdaRentLamports,
    );
  });

  it("maps upstream PREDICT winningSide accurately and enforces OrbitFlare HTTP polling flags", () => {
    expect(mapUpstreamWinningSide(0)).toBe("UNRESOLVED");
    expect(mapUpstreamWinningSide(1)).toBe("YES");
    expect(mapUpstreamWinningSide(2)).toBe("NO");
    expect(() => mapUpstreamWinningSide(3)).toThrow(/Unexpected PREDICT winningSide/);
    expect(DEFAULT_HTTP_CONFIRMATION_POLICY.searchTransactionHistory).toBe(false);
  });

  it("matches generated Anchor IDL preserved Program ID and governed PDA market instructions", () => {
    const idlPath = resolve(
      ROOT,
      "packages/solana/src/client/generated/murmur.json",
    );
    expect(existsSync(idlPath)).toBe(true);
    const idl = JSON.parse(readFileSync(idlPath, "utf8")) as {
      address: string;
      instructions: Array<{ name: string }>;
    };
    expect(idl.address).toBe(MURMUR_PROGRAM_ID);
    const names = idl.instructions.map((ix) => ix.name);
    expect(names).toContain("initialize_config");
    expect(names).toContain("upsert_agent_attestation");
    expect(names).toContain("create_market");
  });

  it("records verified Concordium testnet CIS-8004, CIS-8, and solana-ed25519 binding config", () => {
    expect(CONCORDIUM_TESTNET_CONFIG.network).toBe("testnet");
    expect(CONCORDIUM_TESTNET_CONFIG.cis8004Contract.index).toBe(12802);
    expect(CONCORDIUM_TESTNET_CONFIG.cis8Contract.index).toBe(12801);
    expect(CONCORDIUM_TESTNET_CONFIG.solanaBinding.externalKeyType).toBe("ed25519");
    expect(CONCORDIUM_TESTNET_CONFIG.solanaBinding.proofScheme).toBe("solana-ed25519");
  });
});
