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
