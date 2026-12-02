import { z } from "zod";

/**
 * Raw micro-units for token/collateral accounting (mUSDC uses 6 decimals).
 * Internally always bigint; serialize as decimal strings across JSON boundaries.
 */
export type MicroAmount = bigint;

export const COLLATERAL_DECIMALS = 6;
export const MICRO_UNIT_SCALE = 1_000_000n;

export const DecimalStringSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/, "Expected unsigned base-10 integer string");

export type DecimalString = z.infer<typeof DecimalStringSchema>;

export function microToDecimalString(amount: MicroAmount): DecimalString {
  if (amount < 0n) {
    throw new RangeError(`MicroAmount cannot be negative: ${amount.toString()}`);
  }
  return amount.toString(10);
}

export function decimalStringToMicro(value: string): MicroAmount {
  const parsed = DecimalStringSchema.parse(value);
  return BigInt(parsed);
}

export function formatMicroUsdc(
  amount: MicroAmount,
  fractionDigits = 2,
): string {
  if (amount < 0n) {
    throw new RangeError(`MicroAmount cannot be negative: ${amount.toString()}`);
  }
  const whole = amount / MICRO_UNIT_SCALE;
  const remainder = amount % MICRO_UNIT_SCALE;
  const padded = remainder.toString(10).padStart(COLLATERAL_DECIMALS, "0");
  const clampedDigits = Math.max(0, Math.min(COLLATERAL_DECIMALS, fractionDigits));
  if (clampedDigits === 0) {
    return whole.toString(10);
  }
  return `${whole.toString(10)}.${padded.slice(0, clampedDigits)}`;
}

/**
 * Pure string-to-BigInt conversion from human-readable decimal token amount to
 * integer base units (default 6 decimals for mUSDC).
 * Never uses floating-point arithmetic (`Number` / `parseFloat`).
 */
export function parseHumanAmountToMicro(
  humanAmount: string,
  decimals = COLLATERAL_DECIMALS,
): MicroAmount {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError(`Unsupported token decimals: ${String(decimals)}`);
  }
  const trimmed = humanAmount.trim();
  if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(trimmed)) {
    throw new RangeError(
      `Invalid unsigned decimal token amount "${humanAmount}". Scientific notation, signs, and non-numeric values are rejected.`,
    );
  }

  const [wholeStr = "0", fracStr = ""] = trimmed.split(".");
  if (fracStr.length > decimals) {
    throw new RangeError(
      `Amount "${humanAmount}" has ${fracStr.length} decimal places, exceeding token precision (${decimals}).`,
    );
  }

  const scale = 10n ** BigInt(decimals);
  const paddedFrac = fracStr.padEnd(decimals, "0");
  const wholeMicro = BigInt(wholeStr) * scale;
  const fracMicro = paddedFrac.length > 0 ? BigInt(paddedFrac) : 0n;
  return wholeMicro + fracMicro;
}

/**
 * Exact BigInt conversion from integer base units to a canonical human-readable
 * decimal string (trimmed or fixed decimals). Never uses floating-point arithmetic.
 */
export function formatMicroToHuman(
  amount: MicroAmount,
  decimals = COLLATERAL_DECIMALS,
  opts: { trimTrailingZeros?: boolean } = {},
): string {
  if (amount < 0n) {
    throw new RangeError(`MicroAmount cannot be negative: ${amount.toString()}`);
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError(`Unsupported token decimals: ${String(decimals)}`);
  }
  if (decimals === 0) {
    return amount.toString(10);
  }
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const remainder = amount % scale;
  const fracPadded = remainder.toString(10).padStart(decimals, "0");
  if (opts.trimTrailingZeros) {
    const trimmedFrac = fracPadded.replace(/0+$/, "");
    return trimmedFrac.length > 0 ? `${whole.toString(10)}.${trimmedFrac}` : whole.toString(10);
  }
  return `${whole.toString(10)}.${fracPadded}`;
}

export const BPS_DENOMINATOR = 10_000n;

/**
 * Exact BigInt floor calculation for slippage-protected minimum output.
 */
export function applySlippageBps(
  expectedOutMicro: MicroAmount,
  maxSlippageBps: number,
): MicroAmount {
  if (expectedOutMicro < 0n) {
    throw new RangeError("expectedOutMicro cannot be negative");
  }
  if (
    !Number.isInteger(maxSlippageBps) ||
    maxSlippageBps < 0 ||
    maxSlippageBps > 5_000
  ) {
    throw new RangeError(
      `maxSlippageBps must be an integer between 0 and 5000 (got ${String(maxSlippageBps)})`,
    );
  }
  return (
    (expectedOutMicro * (BPS_DENOMINATOR - BigInt(maxSlippageBps))) /
    BPS_DENOMINATOR
  );
}

/**
 * Exact BigInt swap fee calculation matching PREDICT pm-AMM (200 bps = 2%, split 50% DAO / 50% creator).
 */
export function calculateSwapFeeMicro(
  grossUsdcMicro: MicroAmount,
  feeBps = 200,
): {
  readonly grossMicro: MicroAmount;
  readonly totalFeeMicro: MicroAmount;
  readonly daoFeeMicro: MicroAmount;
  readonly creatorFeeMicro: MicroAmount;
  readonly netMicro: MicroAmount;
} {
  if (grossUsdcMicro < 0n) {
    throw new RangeError("grossUsdcMicro cannot be negative");
  }
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 1_000) {
    throw new RangeError(`feeBps out of safe bounds: ${String(feeBps)}`);
  }
  const totalFeeMicro = (grossUsdcMicro * BigInt(feeBps)) / BPS_DENOMINATOR;
  const daoFeeMicro = totalFeeMicro / 2n;
  const creatorFeeMicro = totalFeeMicro - daoFeeMicro;
  const netMicro = grossUsdcMicro - totalFeeMicro;
  return {
    grossMicro: grossUsdcMicro,
    totalFeeMicro,
    daoFeeMicro,
    creatorFeeMicro,
    netMicro,
  };
}
