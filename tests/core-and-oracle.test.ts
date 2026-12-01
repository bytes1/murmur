import { describe, expect, it } from "vitest";
import {
  canonicalizeJson,
  decimalStringToMicro,
  EXECUTION_AGENTS,
  formatMicroUsdc,
  hashCanonicalJson,
  microToDecimalString,
  parsePublicEnv,
} from "@murmur/core";
import {
  MarketEngineRegistry,
  UnsupportedMechanismError,
} from "@murmur/market-engine";
import {
  evaluateNumericThreshold,
  compareFixedPointDecimals,
} from "@murmur/oracle";
import {
  PREDICT_DEVNET_CONFIG,
  PUBLIC_RPC_METHOD_ALLOWLIST,
} from "@murmur/solana/client";
import {
  assertDevnetGenesisHash,
  listExecutionAgentDerivationPaths,
  redactRpcUrl,
} from "@murmur/solana/server";

describe("@murmur/core, @murmur/market-engine, @murmur/oracle, @murmur/solana", () => {
  it("converts MicroAmount cleanly and rejects negative values", () => {
    expect(microToDecimalString(50_000_000n)).toBe("50000000");
    expect(decimalStringToMicro("50000000")).toBe(50_000_000n);
    expect(formatMicroUsdc(50_250_000n, 2)).toBe("50.25");
    expect(formatMicroUsdc(5_000_000n, 6)).toBe("5.000000");
    expect(() => microToDecimalString(-1n)).toThrow();
    expect(() => decimalStringToMicro("50.5")).toThrow();
  });

  it("canonicalizes JSON deterministically independent of key order", async () => {
    const a = await hashCanonicalJson({ b: "2", a: "1", nested: { z: true, y: null } });
    const b = await hashCanonicalJson({ nested: { y: null, z: true }, a: "1", b: "2" });
    expect(canonicalizeJson({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    expect(a.canonical).toBe(b.canonical);
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("evaluates fixed-point decimal thresholds without float precision loss", () => {
    expect(compareFixedPointDecimals("100000.000001", "100000.000000")).toBe(1);
    expect(compareFixedPointDecimals("0.30", "0.3")).toBe(0);
    expect(evaluateNumericThreshold("95000.00", "GTE", "95000")).toBe("YES");
    expect(evaluateNumericThreshold("95000.00", "GT", "95000")).toBe("NO");
    expect(evaluateNumericThreshold("-5.25", "LT", "-5.2")).toBe("YES");
  });

  it("rejects disabled ORDERBOOK and HYBRID mechanisms cleanly", () => {
    const registry = new MarketEngineRegistry();
    expect(() => registry.get("ORDERBOOK")).toThrow(UnsupportedMechanismError);
    expect(() => registry.get("HYBRID")).toThrow(UnsupportedMechanismError);
    expect(registry.listCapabilities().find((c) => c.mechanism === "AMM")?.enabled).toBe(true);
    expect(
      registry.listCapabilities().find((c) => c.mechanism === "ORDERBOOK")?.enabled,
    ).toBe(false);
  });

  it("enforces Solana client/server helpers and immutable agent HD indices 0..6", () => {
    expect(PREDICT_DEVNET_CONFIG.collateralDecimals).toBe(6);
    expect(PUBLIC_RPC_METHOD_ALLOWLIST).toContain("getSignatureStatuses");
    expect(PUBLIC_RPC_METHOD_ALLOWLIST).not.toContain("requestAirdrop");

    const paths = listExecutionAgentDerivationPaths();
    expect(paths).toHaveLength(EXECUTION_AGENTS.length);
    expect(paths.map((p) => `${p.agentId}:${p.path}`)).toEqual([
      "atlas:m/44'/501'/0'/0'",
      "mint:m/44'/501'/1'/0'",
      "bull:m/44'/501'/2'/0'",
      "bear:m/44'/501'/3'/0'",
      "oracle-alpha:m/44'/501'/4'/0'",
      "oracle-beta:m/44'/501'/5'/0'",
      "oracle-gamma:m/44'/501'/6'/0'",
    ]);

    expect(
      redactRpcUrl("https://devnet.rpc.orbitflare.com?api_key=TEST_PLACEHOLDER_KEY"),
    ).toBe("https://devnet.rpc.orbitflare.com/?redacted=true");

    expect(() =>
      assertDevnetGenesisHash(
        "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
        "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      ),
    ).toThrow(/Solana cluster mismatch/);
  });

  it("validates public web env with safe devnet/qa defaults", () => {
    const parsed = parsePublicEnv({});
    expect(parsed.appStage).toBe("qa");
    expect(parsed.pmAmmProgramId).toBe(PREDICT_DEVNET_CONFIG.programId);
    expect(parsed.collateralMint).toBe(PREDICT_DEVNET_CONFIG.collateralMint);
    expect(parsed.murmurProgramId).toBeNull();
  });
});
