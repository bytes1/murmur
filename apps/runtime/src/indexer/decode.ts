import { z } from "zod";
import { derivePredictAta, MURMUR_DISCRIMINATORS, MURMUR_PROGRAM_ID, PREDICT_DEVNET_CONFIG as predict,
  PREDICT_DISCRIMINATORS as ix, PublicKey } from "@murmur/solana/client";

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function decode58(value: string) {
  if (value.length > 1800) throw new Error("INSTRUCTION_DATA_TOO_LARGE");
  let n = 0n;
  for (const c of value) {
    const digit = alphabet.indexOf(c);
    if (digit < 0) throw new Error("INVALID_INSTRUCTION_ENCODING");
    n = n * 58n + BigInt(digit);
  }
  let hex = n ? n.toString(16) : "";
  if (hex.length % 2) hex = "0" + hex;
  return Buffer.concat([Buffer.alloc(value.match(/^1*/)?.[0].length ?? 0), Buffer.from(hex, "hex")]);
}

const index = z.number().int().min(0).max(255);
const instruction = z.object({ accounts: z.array(index).max(255), programIdIndex: index,
  data: z.string().max(1800), stackHeight: z.number().int().min(1).max(64).nullish() });
type Instruction = z.infer<typeof instruction>;
const tokenBalance = z.object({ accountIndex: index, mint: z.string(), owner: z.string().optional(),
  uiTokenAmount: z.object({ amount: z.string().regex(/^\d{1,20}$/), decimals: z.number().int() }) });
const rpcTransaction = z.object({
  slot: z.number().int().safe().nonnegative(), blockTime: z.number().safe().int().positive().nullable().optional(),
  transaction: z.object({ signatures: z.array(z.string()), message: z.object({
    accountKeys: z.array(z.string()).max(256), instructions: z.array(instruction),
    addressTableLookups: z.array(z.unknown()).optional(),
  }) }),
  meta: z.object({ err: z.unknown(), loadedAddresses: z.object({ writable: z.array(z.string()), readonly: z.array(z.string()) }).nullish(),
    innerInstructions: z.array(z.object({ index, instructions: z.array(instruction) })).nullish(),
    preTokenBalances: z.array(tokenBalance).nullish(), postTokenBalances: z.array(tokenBalance).nullish(),
  }).nullable(),
});

export type IndexedMarket = { id: string; chainAddress: string; marketRecordPda: string | null; authorityAddress: string;
  collateralMint: string; yesMint: string; noMint: string; vaultAddress: string };
export type DecodedFill = { direction: "BUY_YES" | "BUY_NO" | "SELL_YES" | "SELL_NO";
  amountInMicro: string; amountOutMicro: string; feeMicro: string };
export type IndexedEvent = { instructionIndex: number; innerInstructionIndex: number; kind: string;
  wallet: string | null; payload: Record<string, string>; fill?: DecodedFill };
const matches = (bytes: Buffer, expected: Uint8Array) => bytes.subarray(0, 8).equals(expected);

function tokenEffects(children: Instruction[], keys: string[]) {
  const transfers: { source: string; destination: string; amount: bigint }[] = [];
  const balances = new Map<string, bigint>();
  function change(key: string | undefined, change: bigint) {
    if (key) balances.set(key, (balances.get(key) ?? 0n) + change);
  }
  for (const call of children) {
    if (keys[call.programIdIndex] !== predict.tokenProgramId) continue;
    const data = decode58(call.data);
    const op = data[0];
    if (data.length < 9 || ![3, 7, 8, 12, 14, 15].includes(op ?? -1)) continue;
    const amount = data.readBigUInt64LE(1);
    const [a, b, c] = call.accounts.map((key) => keys[key]);
    if (op === 3 || op === 12) {
      const destination = op === 3 ? b : c;
      if (!a || !destination) throw new Error("TOKEN_CPI_ACCOUNTS_MISSING");
      if (a === destination) continue;
      transfers.push({ source: a, destination, amount });
      change(a, -amount);
      change(destination, amount);
    } else if (op === 7 || op === 14) change(b, amount);
    else change(a, -amount);
  }
  return { transfers, balances };
}

function fillFromSwap(data: Buffer, accounts: string[], market: IndexedMarket, children: Instruction[], keys: string[]): DecodedFill {
  const direction = (["BUY_YES", "BUY_NO", "SELL_YES", "SELL_NO"] as const)[data[8] ?? -1];
  if (!direction || data.length !== 25 || !children.length || accounts.length !== 12) throw new Error("SWAP_EVIDENCE_UNSUPPORTED");
  const [wallet, marketKey, mint, yes, no, vault, collateralAta, yesAta, noAta, dao, creator, tokenProgram] = accounts;
  if (!wallet || !collateralAta || !yesAta || !noAta || !dao || !creator) throw new Error("SWAP_ACCOUNTS_MISSING");
  const owner = new PublicKey(wallet);
  const ata = (mint: string, wallet: PublicKey, allowOffCurve: boolean) => derivePredictAta(new PublicKey(mint), wallet, allowOffCurve).toBase58();
  const expectedCreator = wallet === market.authorityAddress ? predict.programId
    : ata(predict.collateralMint, new PublicKey(market.authorityAddress), true);
  if (marketKey !== market.chainAddress || mint !== market.collateralMint || mint !== predict.collateralMint || yes !== market.yesMint ||
      no !== market.noMint || vault !== market.vaultAddress || tokenProgram !== predict.tokenProgramId ||
      collateralAta !== ata(mint, owner, true) || yesAta !== ata(yes, owner, true) || noAta !== ata(no, owner, true) ||
      dao !== ata(mint, new PublicKey(predict.protocolDao), true) || (creator !== expectedCreator && creator !== predict.programId)) {
    throw new Error("SWAP_ACCOUNTS_MISMATCH");
  }
  const { transfers, balances } = tokenEffects(children, keys);
  const isBuy = direction.startsWith("BUY");
  const sum = (test: (item: typeof transfers[number]) => boolean) =>
    transfers.filter(test).reduce((total, item) => total + item.amount, 0n);
  const fee = sum((t) => (t.source === (isBuy ? collateralAta : vault)) &&
    (t.destination === dao || (creator !== predict.programId && t.destination === creator)));
  const collateral = isBuy ? sum((t) => t.source === collateralAta && t.destination === vault) + fee
    : sum((t) => t.source === vault && t.destination === collateralAta);
  const change = balances.get(direction.endsWith("YES") ? yesAta : noAta) ?? 0n;
  const shares = isBuy ? change : -change;
  const input = isBuy ? collateral : shares;
  const output = isBuy ? shares : collateral;
  if (shares <= 0n || collateral <= 0n || input !== data.readBigUInt64LE(9) || output < data.readBigUInt64LE(17)) {
    throw new Error("SWAP_TRANSFER_AMOUNTS_MISMATCH");
  }
  return { direction, amountInMicro: input.toString(), amountOutMicro: output.toString(), feeMicro: fee.toString() };
}

export function decodeMarketTransaction(raw: unknown, signature: string, market: IndexedMarket) {
  const tx = rpcTransaction.parse(raw);
  if (tx.transaction.signatures[0] !== signature) throw new Error("TRANSACTION_SIGNATURE_MISMATCH");
  if (!tx.meta || tx.meta.err === undefined) throw new Error("TRANSACTION_METADATA_UNAVAILABLE");
  const result = { slot: BigInt(tx.slot), at: tx.blockTime ? new Date(tx.blockTime * 1000) : null, events: [] as IndexedEvent[] };
  if (tx.meta.err !== null) return result;
  const message = tx.transaction.message;
  if (message.addressTableLookups?.length && !tx.meta.loadedAddresses) throw new Error("LOOKUP_ADDRESSES_MISSING");
  const keys = [...message.accountKeys, ...(tx.meta.loadedAddresses?.writable ?? []), ...(tx.meta.loadedAddresses?.readonly ?? [])];
  const childrenByOuter = new Map(tx.meta.innerInstructions?.map(({ index, instructions }) => [index, instructions]));
  function read(call: Instruction, outer: number, inner: number, children: Instruction[]) {
    const program = keys[call.programIdIndex];
    if (program !== predict.programId && program !== MURMUR_PROGRAM_ID) return;
    const accounts = call.accounts.map((position) => keys[position] ?? "");
    if (!accounts.includes(market.chainAddress) && (!market.marketRecordPda || !accounts.includes(market.marketRecordPda))) return;
    const data = decode58(call.data);
    const event = { instructionIndex: outer, innerInstructionIndex: inner, wallet: accounts[0] ?? null, payload: {} };
    if (program === MURMUR_PROGRAM_ID) {
      if (matches(data, MURMUR_DISCRIMINATORS.ixCreateMarket) && market.marketRecordPda && accounts.includes(market.marketRecordPda)) {
        result.events.push({ ...event, kind: "MARKET_REGISTERED" });
      }
      return;
    }
    if (matches(data, ix.ixSwap)) {
      try {
        if (!result.at) throw new Error("BLOCK_TIME_MISSING");
        if (inner >= 0 && call.stackHeight == null) throw new Error("CPI_STACK_HEIGHT_MISSING");
        result.events.push({ ...event, kind: "SWAP", fill: fillFromSwap(data, accounts, market, children, keys) });
      } catch (error) {
        result.events.push({ ...event, kind: "UNSUPPORTED_SWAP", payload: { reason: error instanceof Error ? error.message : "SWAP_UNAVAILABLE" } });
      }
      return;
    }
    const lifecycle = [
      [ix.ixInitializeMarket, "MARKET_CREATED"], [ix.ixResolveMarket, "MARKET_RESOLVED"],
      [ix.ixDepositLiquidity, "LIQUIDITY_DEPOSIT"], [ix.ixWithdrawLiquidity, "LIQUIDITY_WITHDRAWAL"],
      [ix.ixClaimWinnings, "REDEMPTION"], [ix.ixRedeemPair, "REDEEM_PAIR"],
    ] as const;
    const kind = lifecycle.find(([discriminator]) => matches(data, discriminator))?.[1];
    if (kind) result.events.push({ ...event, kind });
    else result.events.push({ ...event, kind: "UNSUPPORTED_INSTRUCTION" });
  }
  message.instructions.forEach((call, outer) => {
    const children = childrenByOuter.get(outer) ?? [];
    read(call, outer, -1, children);
    children.forEach((child, inner) => {
      const depth = child.stackHeight;
      let end = inner + 1;
      while (depth != null && end < children.length && (children[end]?.stackHeight ?? 0) > depth) end++;
      read(child, outer, inner, children.slice(inner + 1, end));
    });
  });
  return result;
}
