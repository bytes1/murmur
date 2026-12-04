import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  capitalPhi,
  estimateSwapOutput,
  i80f48ToNumber,
  phi,
  priceFromReserves,
} from "@pm-amm/sdk/math";
import {
  applySlippageBps,
  calculateSwapFeeMicro,
  type MicroAmount,
} from "@murmur/core";
import { PREDICT_DEVNET_CONFIG } from "./constants";

export type PredictSide = "yes" | "no";
export type PredictSwapDirection =
  | "usdcToYes"
  | "usdcToNo"
  | "yesToUsdc"
  | "noToUsdc"
  | "yesToNo"
  | "noToYes";

/**
 * Verified instruction & account discriminators from installed `@pm-amm/sdk@0.2.0` (`src/idl/pm_amm.json`).
 */
export const PREDICT_DISCRIMINATORS = Object.freeze({
  ixInitializeMarket: Uint8Array.from([35, 35, 189, 193, 155, 48, 170, 203]),
  ixDepositLiquidity: Uint8Array.from([245, 99, 59, 25, 151, 71, 233, 249]),
  ixSwap: Uint8Array.from([248, 198, 158, 145, 225, 117, 135, 200]),
  ixWithdrawLiquidity: Uint8Array.from([149, 158, 33, 185, 47, 243, 253, 31]),
  ixClaimWinnings: Uint8Array.from([161, 215, 24, 59, 14, 236, 242, 221]),
  ixRedeemPair: Uint8Array.from([157, 102, 125, 192, 31, 48, 165, 114]),
  ixResolveMarket: Uint8Array.from([155, 23, 80, 173, 46, 74, 23, 239]),
  accountMarket: Uint8Array.from([219, 190, 213, 55, 0, 227, 198, 154]),
  accountLpPosition: Uint8Array.from([105, 241, 37, 200, 224, 2, 252, 90]),
});

const SWAP_DIRECTION_INDEX: Record<PredictSwapDirection, number> = {
  usdcToYes: 0,
  usdcToNo: 1,
  yesToUsdc: 2,
  noToUsdc: 3,
  yesToNo: 4,
  noToYes: 5,
};

const SIDE_INDEX: Record<PredictSide, number> = {
  yes: 0,
  no: 1,
};

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

function encodeU64LE(value: bigint): Uint8Array {
  if (value < 0n || value > 0xffff_ffff_ffff_ffffn) {
    throw new RangeError(`u64 out of range: ${value.toString()}`);
  }
  const bytes = new Uint8Array(8);
  let v = value;
  for (let i = 0; i < 8; i++) {
    bytes[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return bytes;
}

function encodeU128LE(value: bigint): Uint8Array {
  if (value < 0n || value >= 1n << 128n) {
    throw new RangeError(`u128 out of range: ${value.toString()}`);
  }
  const bytes = new Uint8Array(16);
  let v = value;
  for (let i = 0; i < 16; i++) {
    bytes[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return bytes;
}

function readU64LE(bytes: Uint8Array, offset: number): bigint {
  let out = 0n;
  for (let i = 7; i >= 0; i--) {
    out = (out << 8n) | BigInt(bytes[offset + i]!);
  }
  return out;
}

function readI64LE(bytes: Uint8Array, offset: number): bigint {
  const unsigned = readU64LE(bytes, offset);
  return unsigned >= 1n << 63n ? unsigned - (1n << 64n) : unsigned;
}

function readU128LE(bytes: Uint8Array, offset: number): bigint {
  let out = 0n;
  for (let i = 15; i >= 0; i--) {
    out = (out << 8n) | BigInt(bytes[offset + i]!);
  }
  return out;
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

type IxData = NonNullable<
  ConstructorParameters<typeof TransactionInstruction>[0]["data"]
>;

function concatBytes(...chunks: Uint8Array[]): IxData {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  const maybeBuffer = (
    globalThis as unknown as { Buffer?: { from(u: Uint8Array): unknown } }
  ).Buffer;
  return (maybeBuffer ? maybeBuffer.from(out) : out) as IxData;
}

function assertDiscriminator(
  raw: Uint8Array,
  expected: Uint8Array,
  label: string,
): void {
  if (raw.length < 8) {
    throw new Error(`${label} account data too short (${raw.length} bytes)`);
  }
  for (let i = 0; i < 8; i++) {
    if (raw[i] !== expected[i]) {
      throw new Error(`${label} discriminator mismatch`);
    }
  }
}

export function encodeBase58(bytes: Uint8Array): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) leadingZeros++;
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) + BigInt(byte);
  let result = "";
  while (value > 0n) {
    result = alphabet[Number(value % 58n)]! + result;
    value /= 58n;
  }
  return "1".repeat(leadingZeros) + result;
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function derivePredictMarketPda(
  marketId: bigint | number,
  programId: PublicKey = new PublicKey(PREDICT_DEVNET_CONFIG.programId),
): PublicKey {
  const idBig = typeof marketId === "bigint" ? marketId : BigInt(marketId);
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode("market"), encodeU64LE(idBig)],
    programId,
  )[0];
}

export function derivePredictYesMintPda(
  market: PublicKey,
  programId: PublicKey = new PublicKey(PREDICT_DEVNET_CONFIG.programId),
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode("yes_mint"), market.toBytes()],
    programId,
  )[0];
}

export function derivePredictNoMintPda(
  market: PublicKey,
  programId: PublicKey = new PublicKey(PREDICT_DEVNET_CONFIG.programId),
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode("no_mint"), market.toBytes()],
    programId,
  )[0];
}

export function derivePredictMarketVaultPda(
  market: PublicKey,
  programId: PublicKey = new PublicKey(PREDICT_DEVNET_CONFIG.programId),
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode("vault"), market.toBytes()],
    programId,
  )[0];
}

export function derivePredictLpPositionPda(
  market: PublicKey,
  owner: PublicKey,
  programId: PublicKey = new PublicKey(PREDICT_DEVNET_CONFIG.programId),
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [TEXT_ENCODER.encode("lp"), market.toBytes(), owner.toBytes()],
    programId,
  )[0];
}

export function deriveMetaplexMetadataPda(
  mint: PublicKey,
  metaplexProgramId: PublicKey = new PublicKey(
    PREDICT_DEVNET_CONFIG.metaplexMetadataProgramId,
  ),
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [
      TEXT_ENCODER.encode("metadata"),
      metaplexProgramId.toBytes(),
      mint.toBytes(),
    ],
    metaplexProgramId,
  )[0];
}

export function derivePredictAta(
  mint: PublicKey,
  owner: PublicKey,
  allowOwnerOffCurve = false,
): PublicKey {
  return getAssociatedTokenAddressSync(
    mint,
    owner,
    allowOwnerOffCurve,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
}

export interface DecodedPredictMarket {
  readonly authority: PublicKey;
  readonly marketId: bigint;
  readonly collateralMint: PublicKey;
  readonly yesMint: PublicKey;
  readonly noMint: PublicKey;
  readonly vault: PublicKey;
  readonly startTs: bigint;
  readonly endTs: bigint;
  readonly lZeroQ48: bigint;
  readonly reserveYesQ48: bigint;
  readonly reserveNoQ48: bigint;
  readonly lastAccrualTs: bigint;
  readonly cumYesPerShareQ48: bigint;
  readonly cumNoPerShareQ48: bigint;
  readonly totalYesDistributed: bigint;
  readonly totalNoDistributed: bigint;
  readonly totalLpSharesQ48: bigint;
  readonly resolved: boolean;
  readonly winningSide: number;
  readonly bump: number;
  readonly name: string;
  readonly initialPriceBps: number;
  readonly group: PublicKey;
  readonly unclaimedExcessYes: bigint;
  readonly unclaimedExcessNo: bigint;
}

export interface DecodedPredictLpPosition {
  readonly owner: PublicKey;
  readonly market: PublicKey;
  readonly sharesQ48: bigint;
  readonly collateralDepositedMicro: bigint;
  readonly yesPerShareCheckpointQ48: bigint;
  readonly noPerShareCheckpointQ48: bigint;
  readonly bump: number;
  readonly excessYesMicro: bigint;
  readonly excessNoMicro: bigint;
}

/**
 * Exact Borsh decoder matching `@pm-amm/sdk@0.2.0` `Market` account (443 bytes on devnet).
 */
export function decodePredictMarketAccount(raw: Uint8Array): DecodedPredictMarket {
  assertDiscriminator(raw, PREDICT_DISCRIMINATORS.accountMarket, "PredictMarket");
  if (raw.length < 429) {
    throw new Error(
      `PredictMarket account too short (${raw.length} bytes, expected >= 429)`,
    );
  }
  let o = 8;
  const pubkey = () => {
    const k = new PublicKey(raw.slice(o, o + 32));
    o += 32;
    return k;
  };
  const u64 = () => {
    const v = readU64LE(raw, o);
    o += 8;
    return v;
  };
  const i64 = () => {
    const v = readI64LE(raw, o);
    o += 8;
    return v;
  };
  const u128 = () => {
    const v = readU128LE(raw, o);
    o += 16;
    return v;
  };

  const authority = pubkey();
  const marketId = u64();
  const collateralMint = pubkey();
  const yesMint = pubkey();
  const noMint = pubkey();
  const vault = pubkey();
  const startTs = i64();
  const endTs = i64();
  const lZeroQ48 = u128();
  const reserveYesQ48 = u128();
  const reserveNoQ48 = u128();
  const lastAccrualTs = i64();
  const cumYesPerShareQ48 = u128();
  const cumNoPerShareQ48 = u128();
  const totalYesDistributed = u64();
  const totalNoDistributed = u64();
  const totalLpSharesQ48 = u128();
  const resolved = raw[o++]! !== 0;
  const winningSide = raw[o++]!;
  const bump = raw[o++]!;

  const nameRaw = raw.slice(o, o + 64);
  o += 64;
  let endIdx = nameRaw.indexOf(0);
  if (endIdx < 0) endIdx = nameRaw.length;
  const name = TEXT_DECODER.decode(nameRaw.slice(0, endIdx));

  const initialPriceBps = readU16LE(raw, o);
  o += 2;
  const group = pubkey();
  const unclaimedExcessYes = u64();
  const unclaimedExcessNo = u64();

  return {
    authority,
    marketId,
    collateralMint,
    yesMint,
    noMint,
    vault,
    startTs,
    endTs,
    lZeroQ48,
    reserveYesQ48,
    reserveNoQ48,
    lastAccrualTs,
    cumYesPerShareQ48,
    cumNoPerShareQ48,
    totalYesDistributed,
    totalNoDistributed,
    totalLpSharesQ48,
    resolved,
    winningSide,
    bump,
    name,
    initialPriceBps,
    group,
    unclaimedExcessYes,
    unclaimedExcessNo,
  };
}

/**
 * Exact Borsh decoder matching `@pm-amm/sdk@0.2.0` `LpPosition` account.
 */
export function decodePredictLpPositionAccount(
  raw: Uint8Array,
): DecodedPredictLpPosition {
  assertDiscriminator(
    raw,
    PREDICT_DISCRIMINATORS.accountLpPosition,
    "PredictLpPosition",
  );
  if (raw.length < 145) {
    throw new Error(
      `PredictLpPosition account too short (${raw.length} bytes, expected >= 145)`,
    );
  }
  let o = 8;
  const owner = new PublicKey(raw.slice(o, o + 32));
  o += 32;
  const market = new PublicKey(raw.slice(o, o + 32));
  o += 32;
  const sharesQ48 = readU128LE(raw, o);
  o += 16;
  const collateralDepositedMicro = readU64LE(raw, o);
  o += 8;
  const yesPerShareCheckpointQ48 = readU128LE(raw, o);
  o += 16;
  const noPerShareCheckpointQ48 = readU128LE(raw, o);
  o += 16;
  const bump = raw[o++]!;
  const excessYesMicro = readU64LE(raw, o);
  o += 8;
  const excessNoMicro = readU64LE(raw, o);

  return {
    owner,
    market,
    sharesQ48,
    collateralDepositedMicro,
    yesPerShareCheckpointQ48,
    noPerShareCheckpointQ48,
    bump,
    excessYesMicro,
    excessNoMicro,
  };
}

/**
 * Extracts SPL Token account `amount: u64` from raw 165-byte SPL Token account data.
 */
export function decodeSplTokenAccountAmount(raw: Uint8Array): bigint {
  if (raw.length < 72) {
    throw new Error(`SPL Token account data too short (${raw.length} bytes)`);
  }
  return readU64LE(raw, 64);
}

/**
 * Computes effective liquidity `L_eff = L_0 * sqrt(T - t)` and current implied YES/NO prices
 * in basis points from a decoded PREDICT `Market` account at `nowUnix`.
 *
 * Verified against Paradigm dynamic pm-AMM formula: `P = Phi((y - x) / L_eff)`.
 */
export function computePredictMarketPricing(
  market: DecodedPredictMarket,
  nowUnix: number = Math.floor(Date.now() / 1_000),
): {
  readonly reserveYesMicroFloat: number;
  readonly reserveNoMicroFloat: number;
  readonly lZeroFloat: number;
  readonly lEffFloat: number;
  readonly remainingSecs: number;
  readonly yesPriceBps: number;
  readonly noPriceBps: number;
} {
  const remainingSecs = Math.max(0, Number(market.endTs) - nowUnix);
  const lastRemainingSecs = Math.max(
    1,
    Number(market.endTs) - Number(market.lastAccrualTs),
  );
  const rawReserveYes = i80f48ToNumber(market.reserveYesQ48);
  const rawReserveNo = i80f48ToNumber(market.reserveNoQ48);
  const lZeroFloat = i80f48ToNumber(market.lZeroQ48);
  const lEffFloat =
    remainingSecs > 0 && lZeroFloat > 0
      ? lZeroFloat * Math.sqrt(remainingSecs)
      : 0;
  const lLastFloat =
    lZeroFloat > 0 ? lZeroFloat * Math.sqrt(lastRemainingSecs) : 0;

  // Dynamic pm-AMM dC_t time-decay accrual: project reserves from `lastAccrualTs`
  // forward to `nowUnix` by scaling down by `lEff / lLast` before quoting or pricing.
  const accrualRatio =
    lEffFloat > 0 && lLastFloat > 0 ? Math.min(1, lEffFloat / lLastFloat) : 1;
  const reserveYesMicroFloat = rawReserveYes * accrualRatio;
  const reserveNoMicroFloat = rawReserveNo * accrualRatio;

  let yesPriceProb: number;
  if (market.resolved) {
    yesPriceProb =
      market.winningSide === PREDICT_DEVNET_CONFIG.winningSide.YES
        ? 1
        : market.winningSide === PREDICT_DEVNET_CONFIG.winningSide.NO
          ? 0
          : 0.5;
  } else if (lEffFloat > 0) {
    yesPriceProb = priceFromReserves(
      reserveYesMicroFloat,
      reserveNoMicroFloat,
      lEffFloat,
    );
  } else if (market.initialPriceBps >= 100 && market.initialPriceBps <= 9900) {
    yesPriceProb = market.initialPriceBps / 10_000;
  } else {
    yesPriceProb = 0.5;
  }

  const clampedProb = Math.max(0, Math.min(1, yesPriceProb));
  const yesPriceBps = Math.round(clampedProb * 10_000);
  const noPriceBps = 10_000 - yesPriceBps;

  return {
    reserveYesMicroFloat,
    reserveNoMicroFloat,
    lZeroFloat,
    lEffFloat,
    remainingSecs,
    yesPriceBps,
    noPriceBps,
  };
}

export interface PredictSwapQuoteResult {
  readonly direction: PredictSwapDirection;
  readonly amountInMicro: MicroAmount;
  readonly expectedOutMicro: MicroAmount;
  readonly minOutMicro: MicroAmount;
  readonly feeMicro: MicroAmount;
  readonly daoFeeMicro: MicroAmount;
  readonly creatorFeeMicro: MicroAmount;
  readonly priceBeforeBps: number;
  readonly priceAfterBps: number;
  readonly priceImpactBps: number;
  readonly quotedAtUnix: number;
}

/**
 * Fee-aware, time-aware Paradigm pm-AMM quote helper for BUY (`usdcToYes`/`usdcToNo`)
 * and SELL (`yesToUsdc`/`noToUsdc`) swaps.
 *
 * Fee semantics verified against `@pm-amm/sdk@0.2.0` (`llms.txt`):
 * - 200 bps (2%) fee on the USDC leg (50% DAO, 50% market creator).
 * - On BUY: 2% fee deducted from input USDC before curve execution.
 * - On SELL: 2% fee deducted from gross USDC curve output.
 * - Slippage protection `minOutMicro` is computed with exact BigInt floor math.
 */
export function quotePredictSwap(params: {
  readonly market: DecodedPredictMarket;
  readonly side: "YES" | "NO";
  readonly action: "BUY" | "SELL";
  readonly amountInMicro: MicroAmount;
  readonly maxSlippageBps: number;
  readonly nowUnix?: number;
}): PredictSwapQuoteResult {
  if (params.amountInMicro <= 0n) {
    throw new RangeError("amountInMicro must be strictly positive");
  }
  const nowUnix = params.nowUnix ?? Math.floor(Date.now() / 1_000);
  if (params.market.resolved) {
    throw new Error("Cannot quote swap on an already resolved market");
  }
  const pricing = computePredictMarketPricing(params.market, nowUnix);
  if (pricing.remainingSecs <= 0) {
    throw new Error("Cannot quote swap after market trading end timestamp");
  }
  if (pricing.lEffFloat <= 0) {
    throw new Error("Market has zero active liquidity (L_eff <= 0)");
  }

  const direction: PredictSwapDirection =
    params.action === "BUY"
      ? params.side === "YES"
        ? "usdcToYes"
        : "usdcToNo"
      : params.side === "YES"
        ? "yesToUsdc"
        : "noToUsdc";

  const priceBefore = pricing.yesPriceBps / 10_000;

  if (params.action === "BUY") {
    // 2% fee deducted off USDC input before curve execution
    const fee = calculateSwapFeeMicro(
      params.amountInMicro,
      PREDICT_DEVNET_CONFIG.swapFeeBps,
    );
    const sim = estimateSwapOutput(
      pricing.reserveYesMicroFloat,
      pricing.reserveNoMicroFloat,
      pricing.lEffFloat,
      Number(fee.netMicro),
      params.side === "YES" ? "yes" : "no",
    );
    const expectedOutMicro = BigInt(Math.max(0, Math.floor(sim.output)));
    const minOutMicro = applySlippageBps(expectedOutMicro, params.maxSlippageBps);
    const priceAfterBps = Math.round(Math.max(0, Math.min(1, sim.priceAfter)) * 10_000);
    const priceImpactBps = Math.round(
      Math.abs(sim.priceAfter - priceBefore) * 10_000,
    );

    return {
      direction,
      amountInMicro: params.amountInMicro,
      expectedOutMicro,
      minOutMicro,
      feeMicro: fee.totalFeeMicro,
      daoFeeMicro: fee.daoFeeMicro,
      creatorFeeMicro: fee.creatorFeeMicro,
      priceBeforeBps: pricing.yesPriceBps,
      priceAfterBps,
      priceImpactBps,
      quotedAtUnix: nowUnix,
    };
  }

  // SELL: user deposits `amountInMicro` outcome tokens into the pool;
  // pool burns `grossUsdc` pairs (1 YES + 1 NO -> 1 USDC) along invariant y(u) - x(u) = L_eff * u.
  const x = pricing.reserveYesMicroFloat;
  const y = pricing.reserveNoMicroFloat;
  const lEff = pricing.lEffFloat;
  const deltaIn = Number(params.amountInMicro);

  let uNew: number;
  let grossUsdcFloat: number;
  if (params.side === "YES") {
    // x_new = x + deltaIn - grossUsdc, y_new = y - grossUsdc => y_new - x_new = (y - x) - deltaIn
    uNew = (y - x - deltaIn) / lEff;
    const yNew = lEff * (uNew * capitalPhi(uNew) + phi(uNew));
    grossUsdcFloat = Math.max(0, y - yNew);
  } else {
    // x_new = x - grossUsdc, y_new = y + deltaIn - grossUsdc => y_new - x_new = (y - x) + deltaIn
    uNew = (y - x + deltaIn) / lEff;
    const xNew = lEff * (uNew * capitalPhi(uNew) + phi(uNew) - uNew);
    grossUsdcFloat = Math.max(0, x - xNew);
  }

  const grossUsdcMicro = BigInt(Math.max(0, Math.floor(grossUsdcFloat)));
  const fee = calculateSwapFeeMicro(
    grossUsdcMicro,
    PREDICT_DEVNET_CONFIG.swapFeeBps,
  );
  const expectedOutMicro = fee.netMicro;
  const minOutMicro = applySlippageBps(expectedOutMicro, params.maxSlippageBps);
  const priceAfter = capitalPhi(uNew);
  const priceAfterBps = Math.round(Math.max(0, Math.min(1, priceAfter)) * 10_000);
  const priceImpactBps = Math.round(Math.abs(priceAfter - priceBefore) * 10_000);

  return {
    direction,
    amountInMicro: params.amountInMicro,
    expectedOutMicro,
    minOutMicro,
    feeMicro: fee.totalFeeMicro,
    daoFeeMicro: fee.daoFeeMicro,
    creatorFeeMicro: fee.creatorFeeMicro,
    priceBeforeBps: pricing.yesPriceBps,
    priceAfterBps,
    priceImpactBps,
    quotedAtUnix: nowUnix,
  };
}

export function buildPredictDepositLiquidityInstructions(params: {
  readonly signer: PublicKey;
  readonly market: PublicKey;
  readonly amountMicro: MicroAmount;
  readonly collateralMint?: PublicKey;
  readonly programId?: PublicKey;
}): TransactionInstruction[] {
  if (params.amountMicro <= 0n) {
    throw new RangeError("amountMicro must be strictly positive");
  }
  const programId =
    params.programId ?? new PublicKey(PREDICT_DEVNET_CONFIG.programId);
  const collateralMint =
    params.collateralMint ?? new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
  const vault = derivePredictMarketVaultPda(params.market, programId);
  const userCollateral = derivePredictAta(collateralMint, params.signer, false);
  const lpPosition = derivePredictLpPositionPda(
    params.market,
    params.signer,
    programId,
  );

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: PREDICT_DEVNET_CONFIG.cuLimits.depositLiquidity,
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userCollateral,
      params.signer,
      collateralMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.signer, isSigner: true, isWritable: true },
        { pubkey: params.market, isSigner: false, isWritable: true },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: userCollateral, isSigner: false, isWritable: true },
        { pubkey: lpPosition, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: concatBytes(
        PREDICT_DISCRIMINATORS.ixDepositLiquidity,
        encodeU64LE(params.amountMicro),
      ),
    }),
  ];

  return ixs;
}

export function buildPredictSwapInstructions(params: {
  readonly signer: PublicKey;
  readonly market: PublicKey;
  readonly creatorAuthority: PublicKey;
  readonly direction: PredictSwapDirection;
  readonly amountInMicro: MicroAmount;
  readonly minOutputMicro: MicroAmount;
  readonly collateralMint?: PublicKey;
  readonly programId?: PublicKey;
}): TransactionInstruction[] {
  if (params.amountInMicro <= 0n) {
    throw new RangeError("amountInMicro must be strictly positive");
  }
  if (params.minOutputMicro < 0n) {
    throw new RangeError("minOutputMicro cannot be negative");
  }
  const programId =
    params.programId ?? new PublicKey(PREDICT_DEVNET_CONFIG.programId);
  const collateralMint =
    params.collateralMint ?? new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
  const protocolDao = new PublicKey(PREDICT_DEVNET_CONFIG.protocolDao);

  const yesMint = derivePredictYesMintPda(params.market, programId);
  const noMint = derivePredictNoMintPda(params.market, programId);
  const vault = derivePredictMarketVaultPda(params.market, programId);

  const userCollateral = derivePredictAta(collateralMint, params.signer, false);
  const userYes = derivePredictAta(yesMint, params.signer, false);
  const userNo = derivePredictAta(noMint, params.signer, false);
  const daoUsdc = derivePredictAta(collateralMint, protocolDao, true);

  const isCreatorSelf = params.creatorAuthority.equals(params.signer);
  const creatorUsdc = isCreatorSelf
    ? null
    : derivePredictAta(collateralMint, params.creatorAuthority, true);

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: PREDICT_DEVNET_CONFIG.cuLimits.swap,
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userCollateral,
      params.signer,
      collateralMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userYes,
      params.signer,
      yesMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userNo,
      params.signer,
      noMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      daoUsdc,
      protocolDao,
      collateralMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
  ];

  if (creatorUsdc) {
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(
        params.signer,
        creatorUsdc,
        params.creatorAuthority,
        collateralMint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
    );
  }

  ixs.push(
    new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.signer, isSigner: true, isWritable: true },
        { pubkey: params.market, isSigner: false, isWritable: true },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: yesMint, isSigner: false, isWritable: true },
        { pubkey: noMint, isSigner: false, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: userCollateral, isSigner: false, isWritable: true },
        { pubkey: userYes, isSigner: false, isWritable: true },
        { pubkey: userNo, isSigner: false, isWritable: true },
        { pubkey: daoUsdc, isSigner: false, isWritable: true },
        // Anchor optional account convention: pass programId (non-writable) when None
        creatorUsdc
          ? { pubkey: creatorUsdc, isSigner: false, isWritable: true }
          : { pubkey: programId, isSigner: false, isWritable: false },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: concatBytes(
        PREDICT_DISCRIMINATORS.ixSwap,
        Uint8Array.from([SWAP_DIRECTION_INDEX[params.direction]]),
        encodeU64LE(params.amountInMicro),
        encodeU64LE(params.minOutputMicro),
      ),
    }),
  );

  return ixs;
}

export function buildPredictWithdrawLiquidityInstructions(params: {
  readonly signer: PublicKey;
  readonly market: PublicKey;
  readonly sharesToBurnQ48: bigint;
  readonly collateralMint?: PublicKey;
  readonly programId?: PublicKey;
}): TransactionInstruction[] {
  if (params.sharesToBurnQ48 <= 0n) {
    throw new RangeError("sharesToBurnQ48 must be strictly positive");
  }
  const programId =
    params.programId ?? new PublicKey(PREDICT_DEVNET_CONFIG.programId);
  const collateralMint =
    params.collateralMint ?? new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
  const yesMint = derivePredictYesMintPda(params.market, programId);
  const noMint = derivePredictNoMintPda(params.market, programId);
  const lpPosition = derivePredictLpPositionPda(
    params.market,
    params.signer,
    programId,
  );
  const userYes = derivePredictAta(yesMint, params.signer, false);
  const userNo = derivePredictAta(noMint, params.signer, false);

  return [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: PREDICT_DEVNET_CONFIG.cuLimits.depositLiquidity,
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userYes,
      params.signer,
      yesMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userNo,
      params.signer,
      noMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.signer, isSigner: true, isWritable: true },
        { pubkey: params.market, isSigner: false, isWritable: true },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: yesMint, isSigner: false, isWritable: true },
        { pubkey: noMint, isSigner: false, isWritable: true },
        { pubkey: lpPosition, isSigner: false, isWritable: true },
        { pubkey: userYes, isSigner: false, isWritable: true },
        { pubkey: userNo, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: concatBytes(
        PREDICT_DISCRIMINATORS.ixWithdrawLiquidity,
        encodeU128LE(params.sharesToBurnQ48),
      ),
    }),
  ];
}

export function buildPredictClaimWinningsInstructions(params: {
  readonly signer: PublicKey;
  readonly market: PublicKey;
  readonly collateralMint?: PublicKey;
  readonly programId?: PublicKey;
}): TransactionInstruction[] {
  const programId =
    params.programId ?? new PublicKey(PREDICT_DEVNET_CONFIG.programId);
  const collateralMint =
    params.collateralMint ?? new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
  const yesMint = derivePredictYesMintPda(params.market, programId);
  const noMint = derivePredictNoMintPda(params.market, programId);
  const vault = derivePredictMarketVaultPda(params.market, programId);
  const userYes = derivePredictAta(yesMint, params.signer, false);
  const userNo = derivePredictAta(noMint, params.signer, false);
  const userCollateral = derivePredictAta(collateralMint, params.signer, false);

  return [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: PREDICT_DEVNET_CONFIG.cuLimits.claimWinnings,
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userYes,
      params.signer,
      yesMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userNo,
      params.signer,
      noMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userCollateral,
      params.signer,
      collateralMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.signer, isSigner: true, isWritable: true },
        { pubkey: params.market, isSigner: false, isWritable: true },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: yesMint, isSigner: false, isWritable: true },
        { pubkey: noMint, isSigner: false, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: userYes, isSigner: false, isWritable: true },
        { pubkey: userNo, isSigner: false, isWritable: true },
        { pubkey: userCollateral, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      // Per @pm-amm/sdk@0.2.0, `amount` is ignored on-chain (claims full winning balance); pass 1n.
      data: concatBytes(PREDICT_DISCRIMINATORS.ixClaimWinnings, encodeU64LE(1n)),
    }),
  ];
}

export function buildPredictRedeemPairInstructions(params: {
  readonly signer: PublicKey;
  readonly market: PublicKey;
  readonly amountMicro: MicroAmount;
  readonly collateralMint?: PublicKey;
  readonly programId?: PublicKey;
}): TransactionInstruction[] {
  if (params.amountMicro <= 0n) {
    throw new RangeError("amountMicro must be strictly positive");
  }
  const programId =
    params.programId ?? new PublicKey(PREDICT_DEVNET_CONFIG.programId);
  const collateralMint =
    params.collateralMint ?? new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint);
  const yesMint = derivePredictYesMintPda(params.market, programId);
  const noMint = derivePredictNoMintPda(params.market, programId);
  const vault = derivePredictMarketVaultPda(params.market, programId);
  const userYes = derivePredictAta(yesMint, params.signer, false);
  const userNo = derivePredictAta(noMint, params.signer, false);
  const userCollateral = derivePredictAta(collateralMint, params.signer, false);

  return [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: PREDICT_DEVNET_CONFIG.cuLimits.createMarketPda,
    }),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userYes,
      params.signer,
      yesMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userNo,
      params.signer,
      noMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      params.signer,
      userCollateral,
      params.signer,
      collateralMint,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
    ),
    new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.signer, isSigner: true, isWritable: true },
        { pubkey: params.market, isSigner: false, isWritable: true },
        { pubkey: collateralMint, isSigner: false, isWritable: false },
        { pubkey: yesMint, isSigner: false, isWritable: true },
        { pubkey: noMint, isSigner: false, isWritable: true },
        { pubkey: vault, isSigner: false, isWritable: true },
        { pubkey: userYes, isSigner: false, isWritable: true },
        { pubkey: userNo, isSigner: false, isWritable: true },
        { pubkey: userCollateral, isSigner: false, isWritable: true },
        { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      ],
      data: concatBytes(
        PREDICT_DISCRIMINATORS.ixRedeemPair,
        encodeU64LE(params.amountMicro),
      ),
    }),
  ];
}

/**
 * Direct PREDICT `resolve_market` instruction builder (for non-PDA / fallback or
 * local diagnostic reference). Under Murmur's frozen `PDA` authority mode, governed
 * resolution executes via the Murmur Anchor program's Part 10 `finalize_resolution` CPI.
 */
export function buildPredictDirectResolveMarketInstructions(params: {
  readonly authoritySigner: PublicKey;
  readonly market: PublicKey;
  readonly winningSide: PredictSide;
  readonly programId?: PublicKey;
}): TransactionInstruction[] {
  const programId =
    params.programId ?? new PublicKey(PREDICT_DEVNET_CONFIG.programId);

  return [
    ComputeBudgetProgram.setComputeUnitLimit({
      units: PREDICT_DEVNET_CONFIG.cuLimits.resolveMarketPda,
    }),
    new TransactionInstruction({
      programId,
      keys: [
        { pubkey: params.authoritySigner, isSigner: true, isWritable: false },
        { pubkey: params.market, isSigner: false, isWritable: true },
      ],
      data: concatBytes(
        PREDICT_DISCRIMINATORS.ixResolveMarket,
        Uint8Array.from([SIDE_INDEX[params.winningSide]]),
      ),
    }),
  ];
}
