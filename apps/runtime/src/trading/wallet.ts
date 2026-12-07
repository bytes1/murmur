import {
  decodeBase64ToBytes,
  decodeSplTokenAccountAmount,
  derivePredictAta,
  PREDICT_DEVNET_CONFIG as predict,
  PublicKey,
  type HttpSolanaRpcClient,
} from "@murmur/solana/client";
import { z } from "zod";
import { TradeBlocked } from "./risk";

const uint = z.string().regex(/^\d{1,20}$/).refine((amount) => BigInt(amount) <= 0xffff_ffff_ffff_ffffn);
const tokenAccounts = z.object({ value: z.array(z.object({ pubkey: z.string(), account: z.object({
  owner: z.literal(predict.tokenProgramId),
  data: z.object({ parsed: z.object({ info: z.object({ owner: z.string(), mint: z.string(),
    tokenAmount: z.object({ amount: uint, decimals: z.number().int().min(0).max(255) }) }) }) }),
}) })).max(1000) });

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

export async function readTradingWallet(
  rpc: HttpSolanaRpcClient,
  wallet: string,
  knownMints?: readonly string[],
) {
  const owner = new PublicKey(wallet);

  if (knownMints) {
    const uniqueMints = [...new Set([predict.collateralMint, ...knownMints])];
    const entries = uniqueMints.map((mint) => {
      const mintKey = new PublicKey(mint);
      return {
        mint,
        mintBytes: mintKey.toBytes(),
        ata: derivePredictAta(mintKey, owner, false).toBase58(),
      };
    });
    const ownerBytes = owner.toBytes();
    const solPromise = rpc.getBalance(wallet);
    const holdings = new Map<string, bigint>();

    for (let offset = 0; offset < entries.length; offset += 100) {
      const chunk = entries.slice(offset, offset + 100);
      const batch = await rpc.getMultipleAccountsBase64(
        chunk.map((item) => item.ata),
        "confirmed",
      );
      for (let i = 0; i < chunk.length; i += 1) {
        const account = batch.value[i];
        const entry = chunk[i]!;
        if (!account) continue;
        if (account.owner !== predict.tokenProgramId) continue;
        const raw = decodeBase64ToBytes(account.data[0]);
        if (raw.length < 165) continue;
        if (!bytesEqual(raw.subarray(0, 32), entry.mintBytes)) continue;
        if (!bytesEqual(raw.subarray(32, 64), ownerBytes)) {
          throw new TradeBlocked("TOKEN_ACCOUNT_OWNER_MISMATCH");
        }
        const amount = decodeSplTokenAccountAmount(raw);
        if (amount > 0n) holdings.set(entry.mint, amount);
      }
    }

    const sol = await solPromise;
    if (!Number.isSafeInteger(sol) || sol < 0) throw new TradeBlocked("SOL_BALANCE_UNAVAILABLE");
    return { sol: BigInt(sol), collateral: holdings.get(predict.collateralMint) ?? 0n, holdings };
  }

  const [response, sol] = await Promise.all([
    rpc.call<unknown>("getTokenAccountsByOwner", [wallet, { programId: predict.tokenProgramId },
      { encoding: "jsonParsed", commitment: "confirmed" }]).then((r) => tokenAccounts.parse(r)),
    rpc.getBalance(wallet),
  ]);
  if (!Number.isSafeInteger(sol) || sol < 0) throw new TradeBlocked("SOL_BALANCE_UNAVAILABLE");
  const holdings = new Map<string, bigint>();
  for (const account of response.value) {
    const info = account.account.data.parsed.info;
    if (info.owner !== wallet) throw new TradeBlocked("TOKEN_ACCOUNT_OWNER_MISMATCH");
    if (info.tokenAmount.decimals !== 6) continue;
    const ata = derivePredictAta(new PublicKey(info.mint), owner, false).toBase58();
    if (account.pubkey === ata && BigInt(info.tokenAmount.amount) > 0n) holdings.set(info.mint, BigInt(info.tokenAmount.amount));
  }
  return { sol: BigInt(sol), collateral: holdings.get(predict.collateralMint) ?? 0n, holdings };
}
