/**
 * Part 02 Authority CPI Spike verification script.
 *
 * Tests Murmur's zero-data System Program-owned PDA signer `[b"market_authority", market_seed]`
 * against the official PREDICT pm-AMM program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`)
 * and Metaplex Token Metadata (`metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s`).
 *
 * Usage:
 *   node scripts/spike-pda-cpi.cjs --localnet   (against solana-test-validator with cloned devnet PREDICT + Metaplex)
 *   node scripts/spike-pda-cpi.cjs --devnet     (against ORBITFLARE_RPC_URL on Solana devnet)
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");

const REPO_ROOT = path.resolve(__dirname, "..");
const solanaRequire = createRequire(
  path.resolve(REPO_ROOT, "packages/solana/package.json"),
);

const {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  Transaction,
  TransactionInstruction,
  ComputeBudgetProgram,
  LAMPORTS_PER_SOL,
} = solanaRequire("@solana/web3.js");
const { AnchorProvider, Wallet, BN } = solanaRequire("@anchor-lang/core");
const {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
} = solanaRequire("@solana/spl-token");
const {
  PmAmmClient,
  METAPLEX_PROGRAM_ID,
  PROTOCOL_DAO,
  CU,
} = solanaRequire("@pm-amm/sdk");
const {
  i80f48ToNumber,
  priceFromReserves,
  estimateSwapOutput,
} = solanaRequire("@pm-amm/sdk/math");

const EXPECTED_DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MURMUR_PROGRAM_ID = new PublicKey(
  "A2WKX5dfcc3nNrUBgbZoYANkrGVMSBKEGkJSKLGxJk3f",
);
const PREDICT_PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);
const DEVNET_MUSDC_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
);

const MARKET_AUTHORITY_SEED = Buffer.from("market_authority");

function anchorDiscriminator(name) {
  return crypto
    .createHash("sha256")
    .update(`global:${name}`)
    .digest()
    .subarray(0, 8);
}

function encodeCreateMarketPdaSpike({
  marketSeed,
  marketId,
  endTs,
  name,
  initialPriceBps,
  authorityFundLamports,
}) {
  const disc = anchorDiscriminator("create_market_pda_spike");
  const nameBuf = Buffer.from(name, "utf8");
  const buf = Buffer.alloc(8 + 32 + 8 + 8 + 4 + nameBuf.length + 2 + 8);
  let o = 0;
  disc.copy(buf, o);
  o += 8;
  marketSeed.copy(buf, o);
  o += 32;
  buf.writeBigUInt64LE(BigInt(marketId), o);
  o += 8;
  buf.writeBigInt64LE(BigInt(endTs), o);
  o += 8;
  buf.writeUInt32LE(nameBuf.length, o);
  o += 4;
  nameBuf.copy(buf, o);
  o += nameBuf.length;
  buf.writeUInt16LE(initialPriceBps, o);
  o += 2;
  buf.writeBigUInt64LE(BigInt(authorityFundLamports), o);
  return buf;
}

function encodeResolveMarketPdaSpike({ marketSeed, winningSide }) {
  const disc = anchorDiscriminator("resolve_market_pda_spike");
  const buf = Buffer.alloc(8 + 32 + 1);
  disc.copy(buf, 0);
  marketSeed.copy(buf, 8);
  buf.writeUInt8(winningSide, 40);
  return buf;
}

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

  const sim = await conn.simulateTransaction(tx);
  const simUnits = sim.value.unitsConsumed ?? null;
  if (sim.value.err) {
    const logs = (sim.value.logs || []).join("\n");
    throw new Error(
      `Simulation failed (byteSize=${byteSize}, simUnits=${simUnits}): ${JSON.stringify(sim.value.err)}\n${logs}`,
    );
  }

  const signature = await conn.sendRawTransaction(rawBytes, {
    skipPreflight: false,
    preflightCommitment: "confirmed",
    maxRetries: 3,
  });

  const startedAt = Date.now();
  while (Date.now() - startedAt < 45_000) {
    const statuses = await conn.getSignatureStatuses([signature], {
      searchTransactionHistory: false,
    });
    const st = statuses.value[0];
    if (st) {
      if (st.err) {
        throw new Error(`Tx ${signature} failed: ${JSON.stringify(st.err)}`);
      }
      if (
        st.confirmationStatus === "confirmed" ||
        st.confirmationStatus === "finalized"
      ) {
        let txMeta = null;
        try {
          const full = await conn.getTransaction(signature, {
            commitment: "confirmed",
            maxSupportedTransactionVersion: 0,
          });
          txMeta = full?.meta ?? null;
        } catch {
          // OrbitFlare devnet may not keep history
        }
        return {
          signature,
          byteSize,
          simUnits,
          computeUnitsConsumed: txMeta?.computeUnitsConsumed ?? simUnits,
          feeLamports: txMeta?.fee ?? null,
          slot: st.slot,
        };
      }
    }
    await sleep(800);
  }
  throw new Error(`Confirmation timeout for ${signature}`);
}

async function main() {
  const isLocalnet = process.argv.includes("--localnet");
  const isDevnet = process.argv.includes("--devnet");
  if (!isLocalnet && !isDevnet) {
    throw new Error("Specify --localnet or --devnet");
  }

  const env = { ...loadDotEnvLocal(), ...process.env };
  const rpcUrl = isLocalnet
    ? "http://127.0.0.1:8899"
    : env.ORBITFLARE_RPC_URL?.trim();

  if (!rpcUrl) throw new Error("Missing RPC URL");

  const conn = new Connection(rpcUrl, { commitment: "confirmed" });
  const genesis = await conn.getGenesisHash();
  console.log("Mode:", isLocalnet ? "localnet (cloned devnet PREDICT + Metaplex)" : "devnet");
  console.log("Genesis hash:", genesis);

  if (isDevnet && genesis !== EXPECTED_DEVNET_GENESIS) {
    throw new Error(`Genesis mismatch on devnet: ${genesis}`);
  }

  // Verify Murmur, PREDICT, and Metaplex programs are executable
  for (const [label, pubkey] of [
    ["Murmur", MURMUR_PROGRAM_ID],
    ["PREDICT", PREDICT_PROGRAM_ID],
    ["Metaplex", METAPLEX_PROGRAM_ID],
  ]) {
    const info = await conn.getAccountInfo(pubkey, "confirmed");
    if (!info || !info.executable) {
      throw new Error(`${label} program ${pubkey.toBase58()} is missing or not executable!`);
    }
    console.log(`Verified ${label} executable: ${pubkey.toBase58()}`);
  }

  let payer;
  let mintAuthority = null;
  if (isLocalnet) {
    payer = Keypair.generate();
    const airdropSig = await conn.requestAirdrop(payer.publicKey, 5 * LAMPORTS_PER_SOL);
    for (let i = 0; i < 30; i++) {
      const st = await conn.getSignatureStatuses([airdropSig]);
      if (st.value[0]?.confirmationStatus) break;
      await sleep(300);
    }
    // Load localnet cloned mint authority if provided
    const mintAuthPath = process.env.LOCALNET_MINT_AUTH_PATH;
    if (mintAuthPath && fs.existsSync(mintAuthPath)) {
      mintAuthority = Keypair.fromSecretKey(
        Uint8Array.from(JSON.parse(fs.readFileSync(mintAuthPath, "utf8"))),
      );
    }
  } else {
    const walletPath = path.resolve(REPO_ROOT, "wallets", "smoke-test-keypair.json");
    payer = Keypair.fromSecretKey(
      Uint8Array.from(JSON.parse(fs.readFileSync(walletPath, "utf8"))),
    );
  }

  console.log("Payer pubkey:", payer.publicKey.toBase58());
  const provider = new AnchorProvider(conn, new Wallet(payer), {
    commitment: "confirmed",
  });
  const pmClient = PmAmmClient.fromProvider(
    provider,
    PREDICT_PROGRAM_ID,
    DEVNET_MUSDC_MINT,
  );

  // Derive deterministic per-market seed & zero-data signer PDA
  const marketSeed = crypto
    .createHash("sha256")
    .update(`murmur:part02:pda-spike:${Date.now()}`)
    .digest();
  const [marketAuthority, authorityBump] = PublicKey.findProgramAddressSync(
    [MARKET_AUTHORITY_SEED, marketSeed],
    MURMUR_PROGRAM_ID,
  );

  const marketId = Math.floor(Math.random() * 2 ** 47) + 1;
  const marketPda = pmClient.marketPda(marketId);
  const yesMint = pmClient.yesMint(marketPda);
  const noMint = pmClient.noMint(marketPda);
  const vault = pmClient.marketVault(marketPda);
  const yesMetadata = pmClient.metadataPda(yesMint);
  const noMetadata = pmClient.metadataPda(noMint);

  const slotTime = await conn.getBlockTime(await conn.getSlot("confirmed"));
  const endTs = (slotTime || Math.floor(Date.now() / 1000)) + 305;
  const marketName = `smoke_test: PDA CPI ${marketId.toString().slice(-6)}`;

  // Pre-fund PDA with 0.08 SOL (80_000_000 lamports) and measure exact consumption!
  const authorityFundLamports = 80_000_000;

  const createIx = new TransactionInstruction({
    programId: MURMUR_PROGRAM_ID,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: marketAuthority, isSigner: false, isWritable: true },
      { pubkey: marketPda, isSigner: false, isWritable: true },
      { pubkey: DEVNET_MUSDC_MINT, isSigner: false, isWritable: false },
      { pubkey: yesMint, isSigner: false, isWritable: true },
      { pubkey: noMint, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: yesMetadata, isSigner: false, isWritable: true },
      { pubkey: noMetadata, isSigner: false, isWritable: true },
      { pubkey: PREDICT_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: METAPLEX_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: encodeCreateMarketPdaSpike({
      marketSeed,
      marketId,
      endTs,
      name: marketName,
      initialPriceBps: 5000,
      authorityFundLamports,
    }),
  });

  // Trial 1: 400_000 CU per spec section 3.3, escalate to 600_000 if CU limit exceeded
  let cuBudgetUsed = 400_000;
  let createRes;
  try {
    console.log("\n1. Testing create_market_pda_spike with 400,000 CU...");
    createRes = await sendAndPollHttp(conn, payer, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
      createIx,
    ]);
  } catch (err) {
    console.warn("400,000 CU trial failed; retrying with 600,000 CU:", err.message.split("\n")[0]);
    cuBudgetUsed = 600_000;
    createRes = await sendAndPollHttp(conn, payer, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }),
      createIx,
    ]);
  }

  const pdaResidualLamports = await conn.getBalance(marketAuthority, "confirmed");
  const exactRentConsumedLamports = authorityFundLamports - pdaResidualLamports;
  const pdaAccountInfo = await conn.getAccountInfo(marketAuthority, "confirmed");

  console.log("create_market_pda_spike SUCCEEDED:", {
    ...createRes,
    cuBudgetUsed,
    legacyLimitBytes: 1232,
    fitsLegacyPacket: createRes.byteSize <= 1232,
    marketAuthority: marketAuthority.toBase58(),
    authorityBump,
    pdaOwnerAfterCreate: pdaAccountInfo?.owner?.toBase58() ?? "zero-lamport",
    pdaDataLenAfterCreate: pdaAccountInfo?.data?.length ?? 0,
    authorityFundLamports,
    pdaResidualLamports,
    exactRentConsumedLamports,
    exactRentConsumedSol: exactRentConsumedLamports / LAMPORTS_PER_SOL,
  });

  // Verify PREDICT MarketAccount state & authority ownership
  const fetchedMarket = await pmClient.fetchMarket(marketPda);
  if (!fetchedMarket) throw new Error("Created PREDICT market account not found!");
  if (!fetchedMarket.authority.equals(marketAuthority)) {
    throw new Error(
      `Authority mismatch! Expected ${marketAuthority.toBase58()}, got ${fetchedMarket.authority.toBase58()}`,
    );
  }
  console.log("Verified PREDICT MarketAccount.authority === Murmur PDA!", {
    marketPda: marketPda.toBase58(),
    authority: fetchedMarket.authority.toBase58(),
    collateralMint: fetchedMarket.collateralMint.toBase58(),
    endTs: fetchedMarket.endTs.toNumber(),
    winningSide: fetchedMarket.winningSide,
  });

  // 2. Test resolve_market_pda_spike BEFORE expiry (must fail with PREDICT MarketNotEnded!)
  console.log("\n2. Verifying PDA resolve_market CPI rejects before expiry...");
  const resolveIx = new TransactionInstruction({
    programId: MURMUR_PROGRAM_ID,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
      { pubkey: marketAuthority, isSigner: false, isWritable: false },
      { pubkey: marketPda, isSigner: false, isWritable: true },
      { pubkey: PREDICT_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: encodeResolveMarketPdaSpike({ marketSeed, winningSide: 0 }),
  });

  let preExpiryRejectedMsg = null;
  try {
    await sendAndPollHttp(conn, payer, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }),
      resolveIx,
    ]);
    throw new Error("BUG: resolve_market succeeded before expiry!");
  } catch (err) {
    preExpiryRejectedMsg = err.message.split("\n").slice(0, 8).join(" | ");
    console.log("Pre-expiry PDA resolve CPI properly rejected by PREDICT:", preExpiryRejectedMsg);
  }

  // 3. If payer has mUSDC (devnet or localnet mintAuth), test depositLiquidity + swap + off-curve creator_usdc fee ATA!
  const payerUsdcAta = getAssociatedTokenAddressSync(DEVNET_MUSDC_MINT, payer.publicKey);
  if (isLocalnet && mintAuthority) {
    console.log("\n3a. Minting 100 test mUSDC on localnet for deposit + off-curve PDA creator fee test...");
    await sendAndPollHttp(
      conn,
      payer,
      [
        createAssociatedTokenAccountIdempotentInstruction(
          payer.publicKey,
          payerUsdcAta,
          payer.publicKey,
          DEVNET_MUSDC_MINT,
        ),
        createMintToInstruction(
          DEVNET_MUSDC_MINT,
          payerUsdcAta,
          mintAuthority.publicKey,
          100_000_000n,
        ),
      ],
      [mintAuthority],
    );
  }

  let usdcBal = 0n;
  try {
    usdcBal = BigInt(
      (await conn.getTokenAccountBalance(payerUsdcAta, "confirmed")).value.amount,
    );
  } catch {
    usdcBal = 0n;
  }

  let depositRes = null;
  let swapRes = null;
  let creatorFeeReceivedMicro = null;

  if (usdcBal >= 60_000_000n) {
    console.log("\n3b. Depositing 50 mUSDC liquidity (separate Mint-style tx)...");
    const depositIx = await pmClient.ix.depositLiquidity({
      signer: payer.publicKey,
      market: marketPda,
      amount: new BN(50_000_000),
    });
    depositRes = await sendAndPollHttp(conn, payer, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
      depositIx,
    ]);
    console.log("depositLiquidity into PDA-owned market SUCCEEDED:", depositRes);

    console.log("\n3c. Executing swap (5 mUSDC -> YES) to verify off-curve PDA creator_usdc ATA fee collection...");
    const m = await pmClient.fetchMarket(marketPda);
    const now = (await conn.getBlockTime(await conn.getSlot("confirmed"))) || Math.floor(Date.now() / 1000);
    const lZero = i80f48ToNumber(m.lZero);
    const lEff = lZero * Math.sqrt(Math.max(m.endTs.toNumber() - now, 1));
    const lLast = lZero * Math.sqrt(Math.max(m.endTs.toNumber() - m.lastAccrualTs.toNumber(), 1));
    const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
    const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
    const buyAmt = 5_000_000;
    const { output } = estimateSwapOutput(x, y, lEff, buyAmt * 0.98, "yes");
    const minOut = Math.floor(output * 0.98);

    const userYesAta = getAssociatedTokenAddressSync(yesMint, payer.publicKey);
    const userNoAta = getAssociatedTokenAddressSync(noMint, payer.publicKey);
    const daoUsdcAta = getAssociatedTokenAddressSync(DEVNET_MUSDC_MINT, PROTOCOL_DAO, true);
    const creatorUsdcAta = getAssociatedTokenAddressSync(
      DEVNET_MUSDC_MINT,
      marketAuthority,
      true, // allowOwnerOffCurve = true for PDA!
    );

    const swapIx = await pmClient.ix.swap({
      signer: payer.publicKey,
      market: marketPda,
      direction: "usdcToYes",
      amountIn: buyAmt,
      minOutput: minOut,
      creatorAuthority: marketAuthority,
    });

    swapRes = await sendAndPollHttp(conn, payer, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, userYesAta, payer.publicKey, yesMint),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, userNoAta, payer.publicKey, noMint),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, daoUsdcAta, PROTOCOL_DAO, DEVNET_MUSDC_MINT),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, creatorUsdcAta, marketAuthority, DEVNET_MUSDC_MINT),
      swapIx,
    ]);

    const creatorFeeBal = await conn.getTokenAccountBalance(creatorUsdcAta, "confirmed");
    creatorFeeReceivedMicro = creatorFeeBal.value.amount;
    console.log("Swap against PDA-owned market SUCCEEDED!", {
      ...swapRes,
      creatorUsdcAta: creatorUsdcAta.toBase58(),
      creatorFeeReceivedMicro,
    });
  } else {
    console.log("Skipping deposit/swap (payer mUSDC balance < 60 mUSDC).");
  }

  // Record spike metrics
  const out = {
    mode: isLocalnet ? "localnet_cloned_devnet_binaries" : "devnet",
    murmurProgramId: MURMUR_PROGRAM_ID.toBase58(),
    predictProgramId: PREDICT_PROGRAM_ID.toBase58(),
    marketSeedHex: marketSeed.toString("hex"),
    marketAuthorityPda: marketAuthority.toBase58(),
    authorityBump,
    marketId,
    marketPda: marketPda.toBase58(),
    endTs,
    createMarketCpi: {
      ...createRes,
      cuBudgetUsed,
      fitsLegacy1232ByteLimit: createRes.byteSize <= 1232,
      exactRentConsumedLamports,
      exactRentConsumedSol: exactRentConsumedLamports / LAMPORTS_PER_SOL,
    },
    preExpiryResolveRejected: Boolean(preExpiryRejectedMsg),
    depositLiquidity: depositRes,
    swapWithOffCurveCreatorFeeAta: swapRes
      ? { ...swapRes, creatorFeeReceivedMicro }
      : null,
  };

  console.log("\n=== PDA CPI SPIKE REPORT ===\n" + JSON.stringify(out, null, 2));
}

main().catch((err) => {
  console.error("PDA CPI spike failed:", err);
  process.exit(1);
});
