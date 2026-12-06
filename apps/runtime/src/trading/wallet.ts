import { derivePredictAta, PREDICT_DEVNET_CONFIG as predict, PublicKey, type HttpSolanaRpcClient } from "@murmur/solana/client";
import { z } from "zod";
import { TradeBlocked } from "./risk";

const uint = z.string().regex(/^\d{1,20}$/).refine((amount) => BigInt(amount) <= 0xffff_ffff_ffff_ffffn);
const tokenAccounts = z.object({ value: z.array(z.object({ pubkey: z.string(), account: z.object({
  owner: z.literal(predict.tokenProgramId),
  data: z.object({ parsed: z.object({ info: z.object({ owner: z.string(), mint: z.string(),
    tokenAmount: z.object({ amount: uint, decimals: z.number().int().min(0).max(255) }) }) }) }),
}) })).max(1000) });

export async function readTradingWallet(rpc: HttpSolanaRpcClient, wallet: string) {
  const [response, sol] = await Promise.all([
    rpc.call<unknown>("getTokenAccountsByOwner", [wallet, { programId: predict.tokenProgramId },
      { encoding: "jsonParsed", commitment: "confirmed" }]).then((r) => tokenAccounts.parse(r)),
    rpc.getBalance(wallet),
  ]);
  if (!Number.isSafeInteger(sol) || sol < 0) throw new TradeBlocked("SOL_BALANCE_UNAVAILABLE");
  const owner = new PublicKey(wallet);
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
