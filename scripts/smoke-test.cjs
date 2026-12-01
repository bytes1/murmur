/**
 * Part 02 PREDICT pm-AMM devnet smoke test (CommonJS for @anchor-lang/core CJS interop).
 *
 * - Strictly requires ORBITFLARE_RPC_URL from `.env.local` / environment.
 * - Asserts Solana devnet genesis hash (EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG).
 * - Uses an isolated throwaway keypair in gitignored `wallets/smoke-test-keypair.json`.
 * - Labels created market `smoke_test:` (excluded from public Murmur UI/metrics).
 * - Uses HTTP-only polling confirmation (never relies on confirmTransaction WS hangs).
 * - Executes: faucet -> initializeMarket -> depositLiquidity -> buy YES -> sell YES,
 *   and optionally resolves & claims after expiry (`--settle <marketPda>`).
 */

const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const solanaRequire = createRequire(
  path.resolve(__dirname, "../packages/solana/package.json"),
);
const {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  ComputeBudgetProgram,
  LAMPORTS_PER_SOL,
} = solanaRequire("@solana/web3.js");
const { AnchorProvider, Wallet, BN } = solanaRequire("@anchor-lang/core");
const {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
} = solanaRequire("@solana/spl-token");
const { PmAmmClient, PROTOCOL_DAO, CU } = solanaRequire("@pm-amm/sdk");
const {
  i80f48ToNumber,
  priceFromReserves,
  estimateSwapOutput,
} = solanaRequire("@pm-amm/sdk/math");

const EXPECTED_DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const PREDICT_PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);
const DEVNET_MUSDC_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
);
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const REPO_ROOT = path.resolve(__dirname, "..");
const WALLET_PATH = path.resolve(
  REPO_ROOT,
  "wallets",
  "smoke-test-keypair.json",
);
const RESULTS_PATH = path.resolve(
  REPO_ROOT,
  "wallets",
  "smoke-test-last-run.json",
);

function loadDotEnvLocal() {
  const envPath = path.resolve(REPO_ROOT, ".env.local");
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

function redactUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.search) u.search = "?redacted=true";
    return u.toString();
  } catch {
    return "[invalid-url]";
  }
}

function loadOrCreateSmokeWallet() {
  fs.mkdirSync(path.dirname(WALLET_PATH), { recursive: true });
  if (fs.existsSync(WALLET_PATH)) {
    const secret = JSON.parse(fs.readFileSync(WALLET_PATH, "utf8"));
    return Keypair.fromSecretKey(Uint8Array.from(secret));
  }
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_PATH, JSON.stringify(Array.from(kp.secretKey)), {
    mode: 0o600,
  });
  return kp;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * HTTP-only confirmation polling per spec section 3.2:
 * captures blockhash + lastValidBlockHeight, sends raw signed bytes,
 * polls getSignatureStatuses + getBlockHeight with bounded timeout.
 */
async function sendAndPollHttp(conn, payer, instructions, extraSigners = []) {
  const latest = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({
    feePayer: payer.publicKey,
    blockhash: latest.blockhash,
    lastValidBlockHeight: latest.lastValidBlockHeight,
  });
  for (const ix of instructions) tx.add(ix);
  tx.sign(payer, ...extraSigners);

  const rawBytes = tx.serialize();
  const byteSize = rawBytes.length;

  const signature = await conn.sendRawTransaction(rawBytes, {
    skipPreflight: false,
    preflightCommitment: "confirmed",
    maxRetries: 3,
  });

  const startedAt = Date.now();
  const timeoutMs = 45_000;

  while (Date.now() - startedAt < timeoutMs) {
    const statuses = await conn.getSignatureStatuses([signature], {
      searchTransactionHistory: false,
    });
    const status = statuses.value[0];
    if (status) {
      if (status.err) {
        throw new Error(
          `Transaction ${signature} failed on-chain: ${JSON.stringify(status.err)}`,
        );
      }
      if (
        status.confirmationStatus === "confirmed" ||
        status.confirmationStatus === "finalized"
      ) {
        let txDetails = null;
        try {
          txDetails = await conn.getTransaction(signature, {
            commitment: "confirmed",
            maxSupportedTransactionVersion: 0,
          });
        } catch {
          // OrbitFlare devnet nodes may not retain full tx history (-32011)
        }
        return {
          signature,
          byteSize,
          slot: status.slot,
          computeUnitsConsumed: txDetails?.meta?.computeUnitsConsumed ?? null,
          feeLamports: txDetails?.meta?.fee ?? null,
          explorerUrl: `https://explorer.solana.com/tx/${signature}?cluster=devnet`,
        };
      }
    }

    const currentHeight = await conn.getBlockHeight("confirmed");
    if (currentHeight > latest.lastValidBlockHeight) {
      const finalCheck = await conn.getSignatureStatuses([signature], {
        searchTransactionHistory: false,
      });
      const finalStatus = finalCheck.value[0];
      if (finalStatus && !finalStatus.err) {
        return {
          signature,
          byteSize,
          slot: finalStatus.slot,
          computeUnitsConsumed: null,
          feeLamports: null,
          explorerUrl: `https://explorer.solana.com/tx/${signature}?cluster=devnet`,
        };
      }
      throw new Error(
        `Blockheight expired while confirming ${signature} (unknown outcome — reconcile before retry)`,
      );
    }

    await sleep(1500);
  }

  throw new Error(
    `Confirmation timeout for ${signature} (unknown outcome — reconcile before retry)`,
  );
}

async function getUsdcMicroBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(DEVNET_MUSDC_MINT, owner);
  try {
    const bal = await conn.getTokenAccountBalance(ata, "confirmed");
    return BigInt(bal.value.amount);
  } catch {
    return 0n;
  }
}

async function ensureSmokeFunding(conn, kp) {
  let sol = await conn.getBalance(kp.publicKey, "confirmed");
  let musdc = await getUsdcMicroBalance(conn, kp.publicKey);
  console.log(
    `Initial balances: ${(sol / LAMPORTS_PER_SOL).toFixed(4)} SOL, ${Number(musdc) / 1e6} mUSDC`,
  );

  if (musdc < 60_000_000n || sol < 0.08 * LAMPORTS_PER_SOL) {
    console.log("Requesting devnet funding from official PREDICT faucet...");
    const res = await fetch(FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: kp.publicKey.toBase58() }),
    });
    const text = await res.text();
    let body = {};
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
    if (res.status === 429) {
      const retryAfter = res.headers.get("retry-after") || "unknown";
      console.warn(`Faucet rate-limited (429, Retry-After=${retryAfter}):`, body);
    } else if (!res.ok) {
      throw new Error(`Faucet failed (${res.status}): ${text}`);
    } else {
      console.log("Faucet response:", body);
      if (body.signature) {
        // Poll faucet tx over HTTP-only path (searchTransactionHistory: false for OrbitFlare)
        for (let i = 0; i < 20; i++) {
          const st = await conn.getSignatureStatuses([body.signature], {
            searchTransactionHistory: false,
          });
          if (
            st.value[0]?.confirmationStatus === "confirmed" ||
            st.value[0]?.confirmationStatus === "finalized"
          ) {
            break;
          }
          await sleep(1500);
        }
      }
      await sleep(2000);
    }
  }

  sol = await conn.getBalance(kp.publicKey, "confirmed");
  if (sol < 0.08 * LAMPORTS_PER_SOL) {
    console.log("Attempting single devnet SOL airdrop (1 SOL)...");
    try {
      const airdropSig = await conn.requestAirdrop(kp.publicKey, 1 * LAMPORTS_PER_SOL);
      for (let i = 0; i < 20; i++) {
        const st = await conn.getSignatureStatuses([airdropSig], {
          searchTransactionHistory: false,
        });
        if (
          st.value[0]?.confirmationStatus === "confirmed" ||
          st.value[0]?.confirmationStatus === "finalized"
        ) {
          console.log("Airdrop confirmed:", airdropSig);
          break;
        }
        await sleep(1500);
      }
    } catch (e) {
      console.warn("OrbitFlare airdrop attempt failed:", e.message);
      // One bounded fallback attempt against official devnet faucet RPC (no loop)
      try {
        const devnetFaucetConn = new Connection("https://api.devnet.solana.com", "confirmed");
        const airdropSig = await devnetFaucetConn.requestAirdrop(kp.publicKey, 1 * LAMPORTS_PER_SOL);
        for (let i = 0; i < 20; i++) {
          const st = await conn.getSignatureStatuses([airdropSig], {
            searchTransactionHistory: false,
          });
          if (
            st.value[0]?.confirmationStatus === "confirmed" ||
            st.value[0]?.confirmationStatus === "finalized"
          ) {
            console.log("Devnet SOL airdrop confirmed:", airdropSig);
            break;
          }
          await sleep(1500);
        }
      } catch (e2) {
        console.warn("Public devnet airdrop also unavailable:", e2.message);
      }
    }
  }

  sol = await conn.getBalance(kp.publicKey, "confirmed");
  musdc = await getUsdcMicroBalance(conn, kp.publicKey);
  console.log(
    `Post-funding balances: ${(sol / LAMPORTS_PER_SOL).toFixed(4)} SOL, ${Number(musdc) / 1e6} mUSDC`,
  );

  if (sol < 0.06 * LAMPORTS_PER_SOL) {
    throw new Error(
      `Insufficient devnet SOL (${sol / LAMPORTS_PER_SOL} SOL). Fund ${kp.publicKey.toBase58()} on devnet.`,
    );
  }
  if (musdc < 60_000_000n) {
    throw new Error(
      `Insufficient devnet mUSDC (${Number(musdc) / 1e6} mUSDC).`,
    );
  }
  return { sol, musdc };
}

function getRescaledMarketState(m) {
  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast =
    lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff), endTs };
}

async function runSettleMode(conn, client, kp, marketPdaStr) {
  const market = new PublicKey(marketPdaStr);
  const m = await client.fetchMarket(market);
  if (!m) throw new Error(`Market not found: ${marketPdaStr}`);

  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  console.log(`Market ${marketPdaStr} endTs=${endTs}, now=${now}, resolved=${m.resolved}`);
  if (now < endTs) {
    const waitSecs = endTs - now + 3;
    console.log(`Waiting ${waitSecs}s for market expiry...`);
    await sleep(waitSecs * 1000);
  }

  let resolveRes = null;
  if (!m.resolved) {
    const resolveIx = await client.ix.resolveMarket({
      signer: kp.publicKey,
      market,
      side: "yes",
    });
    resolveRes = await sendAndPollHttp(conn, kp, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }),
      resolveIx,
    ]);
    console.log("resolveMarket:", resolveRes);
  }

  const mAfter = await client.fetchMarket(market);
  console.log("Post-resolve state:", {
    resolved: mAfter.resolved,
    winningSide: mAfter.winningSide,
  });

  const yesMint = client.yesMint(market);
  const noMint = client.noMint(market);
  const claimIx = await client.ix.claimWinnings({
    signer: kp.publicKey,
    market,
  });
  const claimRes = await sendAndPollHttp(conn, kp, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    createAssociatedTokenAccountIdempotentInstruction(
      kp.publicKey,
      getAssociatedTokenAddressSync(yesMint, kp.publicKey),
      kp.publicKey,
      yesMint,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      kp.publicKey,
      getAssociatedTokenAddressSync(noMint, kp.publicKey),
      kp.publicKey,
      noMint,
    ),
    claimIx,
  ]);
  console.log("claimWinnings:", claimRes);

  const summary = {
    mode: "settle_and_claim",
    marketPda: marketPdaStr,
    winningSide: mAfter.winningSide,
    resolve: resolveRes,
    claim: claimRes,
  };
  console.log("\n=== SETTLE SUMMARY ===\n" + JSON.stringify(summary, null, 2));
}

async function main() {
  const env = { ...loadDotEnvLocal(), ...process.env };
  const rpcUrl = env.ORBITFLARE_RPC_URL?.trim();
  const expectedGenesis =
    env.SOLANA_DEVNET_GENESIS_HASH?.trim() || EXPECTED_DEVNET_GENESIS;

  if (!rpcUrl) {
    throw new Error("ORBITFLARE_RPC_URL is required in .env.local or environment.");
  }

  console.log("RPC URL:", redactUrl(rpcUrl));
  const conn = new Connection(rpcUrl, { commitment: "confirmed" });

  // Strict cluster safety assertion before any signing
  const genesis = await conn.getGenesisHash();
  if (genesis !== expectedGenesis) {
    throw new Error(
      `Cluster genesis mismatch! Observed=${genesis} Expected=${expectedGenesis}. Aborting.`,
    );
  }
  console.log("Verified Solana Devnet genesis hash:", genesis);

  const kp = loadOrCreateSmokeWallet();
  console.log("Isolated smoke_test wallet:", kp.publicKey.toBase58());

  const provider = new AnchorProvider(conn, new Wallet(kp), {
    commitment: "confirmed",
  });
  const client = PmAmmClient.fromProvider(
    provider,
    PREDICT_PROGRAM_ID,
    DEVNET_MUSDC_MINT,
  );

  const settleFlagIdx = process.argv.indexOf("--settle");
  if (settleFlagIdx !== -1 && process.argv[settleFlagIdx + 1]) {
    await runSettleMode(conn, client, kp, process.argv[settleFlagIdx + 1]);
    return;
  }

  await ensureSmokeFunding(conn, kp);

  // 1. Initialize isolated smoke_test market (300s min duration so it can also be settled in Part 02)
  const marketId = Math.floor(Math.random() * 2 ** 47) + 1;
  const marketPda = client.marketPda(marketId);
  const endTs = Math.floor(Date.now() / 1000) + 305;
  const marketName = `smoke_test: Murmur Part02 ${new Date().toISOString().slice(11, 19)}`;

  console.log("\n1. Sending initializeMarket...");
  const solBeforeCreate = await conn.getBalance(kp.publicKey, "confirmed");
  const initIx = await client.ix.initializeMarket({
    authority: kp.publicKey,
    marketId,
    endTs,
    name: marketName,
    initialPriceBps: 5000,
  });
  const initRes = await sendAndPollHttp(conn, kp, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
    initIx,
  ]);
  const solAfterCreate = await conn.getBalance(kp.publicKey, "confirmed");
  const rentAndFeeLamports = solBeforeCreate - solAfterCreate;
  console.log("initializeMarket confirmed:", {
    ...initRes,
    marketId,
    marketPda: marketPda.toBase58(),
    totalSolSpent: rentAndFeeLamports / LAMPORTS_PER_SOL,
  });

  // 2. Deposit 50 mUSDC liquidity (50_000_000 raw micro-units to ix.depositLiquidity)
  console.log("\n2. Sending depositLiquidity (50 mUSDC = 50_000_000 micro)...");
  const depositIx = await client.ix.depositLiquidity({
    signer: kp.publicKey,
    market: marketPda,
    amount: new BN(50_000_000),
  });
  const depositRes = await sendAndPollHttp(conn, kp, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    depositIx,
  ]);
  console.log("depositLiquidity confirmed:", depositRes);

  // Inspect market state after deposit
  let m = await client.fetchMarket(marketPda);
  const stateBeforeBuy = getRescaledMarketState(m);
  console.log("Market state after deposit:", {
    yesPricePct: (stateBeforeBuy.price * 100).toFixed(2) + "%",
    endTs: stateBeforeBuy.endTs,
    winningSide: m.winningSide,
  });

  // 3. Buy YES with 5 mUSDC (5_000_000 raw) using fee-adjusted quote + 1% slippage
  console.log("\n3. Buying YES with 5 mUSDC (5_000_000 micro)...");
  const yesMint = client.yesMint(marketPda);
  const noMint = client.noMint(marketPda);
  const userYesAta = getAssociatedTokenAddressSync(yesMint, kp.publicKey);
  const userNoAta = getAssociatedTokenAddressSync(noMint, kp.publicKey);
  const daoUsdcAta = getAssociatedTokenAddressSync(
    DEVNET_MUSDC_MINT,
    PROTOCOL_DAO,
    true,
  );

  const buyAmountMicro = 5_000_000;
  const buyQuote = estimateSwapOutput(
    stateBeforeBuy.x,
    stateBeforeBuy.y,
    stateBeforeBuy.lEff,
    buyAmountMicro * 0.98,
    "yes",
  );
  const buyMinOut = Math.floor(buyQuote.output * 0.98);
  const buyIx = await client.ix.swap({
    signer: kp.publicKey,
    market: marketPda,
    direction: "usdcToYes",
    amountIn: buyAmountMicro,
    minOutput: buyMinOut,
    creatorAuthority: kp.publicKey,
  });

  const buyRes = await sendAndPollHttp(conn, kp, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    createAssociatedTokenAccountIdempotentInstruction(
      kp.publicKey,
      userYesAta,
      kp.publicKey,
      yesMint,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      kp.publicKey,
      userNoAta,
      kp.publicKey,
      noMint,
    ),
    createAssociatedTokenAccountIdempotentInstruction(
      kp.publicKey,
      daoUsdcAta,
      PROTOCOL_DAO,
      DEVNET_MUSDC_MINT,
    ),
    buyIx,
  ]);
  const yesBalAfterBuy = BigInt(
    (await conn.getTokenAccountBalance(userYesAta, "confirmed")).value.amount,
  );
  console.log("buy YES confirmed:", {
    ...buyRes,
    expectedOutMicro: Math.floor(buyQuote.output),
    minOutMicro: buyMinOut,
    actualYesMicro: yesBalAfterBuy.toString(),
  });

  // 4. Sell half of YES back to mUSDC (`yesToUsdc`)
  console.log("\n4. Selling ~40% of YES shares back to mUSDC...");
  m = await client.fetchMarket(marketPda);
  const stateBeforeSell = getRescaledMarketState(m);
  const sellAmountMicro = Number((yesBalAfterBuy * 40n) / 100n);
  // Conservative slippage floor (quote via current price * 0.90)
  const sellMinOut = Math.max(
    1,
    Math.floor(sellAmountMicro * stateBeforeSell.price * 0.85),
  );
  const sellIx = await client.ix.swap({
    signer: kp.publicKey,
    market: marketPda,
    direction: "yesToUsdc",
    amountIn: sellAmountMicro,
    minOutput: sellMinOut,
    creatorAuthority: kp.publicKey,
  });
  const usdcBeforeSell = await getUsdcMicroBalance(conn, kp.publicKey);
  const sellRes = await sendAndPollHttp(conn, kp, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    sellIx,
  ]);
  const usdcAfterSell = await getUsdcMicroBalance(conn, kp.publicKey);
  const yesBalAfterSell = BigInt(
    (await conn.getTokenAccountBalance(userYesAta, "confirmed")).value.amount,
  );

  console.log("sell YES confirmed:", {
    ...sellRes,
    soldYesMicro: sellAmountMicro,
    receivedUsdcMicro: (usdcAfterSell - usdcBeforeSell).toString(),
    remainingYesMicro: yesBalAfterSell.toString(),
  });

  const record = {
    label: "smoke_test",
    cluster: "devnet",
    genesisHash: genesis,
    wallet: kp.publicKey.toBase58(),
    marketId,
    marketPda: marketPda.toBase58(),
    marketName,
    endTs,
    rentAndFeeLamportsForCreate: rentAndFeeLamports,
    txs: {
      initializeMarket: initRes,
      depositLiquidity: depositRes,
      buyYes: buyRes,
      sellYes: sellRes,
    },
    remainingYesMicro: yesBalAfterSell.toString(),
    timestampUtc: new Date().toISOString(),
  };
  fs.writeFileSync(RESULTS_PATH, JSON.stringify(record, null, 2));
  console.log("\n=== SMOKE TEST COMPLETE ===");
  console.log(JSON.stringify(record, null, 2));
}

main().catch((err) => {
  console.error("Smoke test failed:", err);
  process.exit(1);
});
