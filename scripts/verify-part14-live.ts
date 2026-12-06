/**
 * Part 14 Read-Only Live Verification Probe (Concordium TestNet x402 + PLT + Runtime Read APIs).
 *
 * Never fabricates transactions or mutates NeonDB / blockchain state.
 * Usage (Windows CMD):
 *   pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/verify-part14-live.ts
 */

import { resolve } from "node:path";
import { AccountAddress, BlockHash, Token, TokenId } from "@concordium/web-sdk";
import {
  CCD_ASSET_IDENTIFIER,
  CCD_DECIMALS,
  CONCORDIUM_TESTNET_CAIP2,
  USDR_TOKEN_ID,
} from "@x402/concordium";
import { ExactConcordiumScheme as ServerScheme } from "@x402/concordium/exact/server";
import {
  decodePaymentRequiredHeader,
  encodePaymentRequiredHeader,
} from "@x402/core/http";
import { CONCORDIUM_TESTNET_CONFIG, createConcordiumTestnetGrpcClient } from "@murmur/concordium";
import { createMurmurDatabase } from "@murmur/database";
import { loadLocalEnvFallback, parseRuntimeConfig } from "../apps/runtime/src/config";
import { createCommerceChain } from "../apps/runtime/src/commerce/concordium";
import { CommerceError, parseCommerceConfig, SAGE_SERVICE } from "../apps/runtime/src/commerce/config";
import { createCommerceReadApi } from "../apps/runtime/src/commerce/read-api";

const REPO_ROOT = resolve(__dirname, "..");

async function main() {
  const env = loadLocalEnvFallback(REPO_ROOT);
  const runtimeConfig = parseRuntimeConfig(env);
  const grpc = createConcordiumTestnetGrpcClient();

  // 1. Live Concordium TestNet consensus & Protocol 10 sponsored transaction check
  const consensus = await grpc.getConsensusStatus();
  const genesisHex = BlockHash.toHexString(consensus.genesisBlock);
  const protocolVersion = Number(consensus.protocolVersion);
  const concordiumNetwork = {
    endpoint: CONCORDIUM_TESTNET_CONFIG.grpcEndpoint,
    caip2: CONCORDIUM_TESTNET_CAIP2,
    genesisHex,
    genesisMatchesTestnet: genesisHex === CONCORDIUM_TESTNET_CONFIG.genesisHash,
    protocolVersion,
    sponsoredTransactionsSupported: protocolVersion >= 10,
    lastFinalizedHeight: consensus.lastFinalizedBlockHeight.toString(),
  };

  // 2. Live Concordium TestNet PLT inventory & USDR / CCD verification
  const pltIds: string[] = [];
  for await (const id of grpc.getTokenList()) {
    pltIds.push(id.value);
  }
  const usdrPresent = pltIds.includes(USDR_TOKEN_ID);
  const usdrToken = usdrPresent ? await Token.fromId(grpc, TokenId.fromString(USDR_TOKEN_ID)) : null;

  // 3. Official @x402/concordium v2 server requirement round-trip verification (read-only)
  const serverScheme = new ServerScheme();
  const samplePayTo = AccountAddress.fromBuffer(Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toString();
  const sampleSponsor = AccountAddress.fromBuffer(Uint8Array.from({ length: 32 }, (_, i) => i + 51)).toString();
  const sampleAsset = usdrPresent ? USDR_TOKEN_ID : CCD_ASSET_IDENTIFIER;
  const parsedPrice = await serverScheme.parsePrice({ amount: "10000", asset: sampleAsset }, CONCORDIUM_TESTNET_CAIP2);
  const sampleReq = await serverScheme.enhancePaymentRequirements(
    {
      scheme: "exact",
      network: CONCORDIUM_TESTNET_CAIP2,
      asset: parsedPrice.asset,
      amount: parsedPrice.amount,
      payTo: samplePayTo,
      maxTimeoutSeconds: 90,
      extra: { probe: "read-only" },
    },
    { x402Version: 2, scheme: "exact", network: CONCORDIUM_TESTNET_CAIP2, extra: { feePayer: sampleSponsor } },
    [],
  );
  const encoded402 = encodePaymentRequiredHeader({
    x402Version: 2,
    accepts: [sampleReq],
    resource: { url: new URL(SAGE_SERVICE.endpoint, runtimeConfig.appOrigin).href, description: SAGE_SERVICE.name, mimeType: "application/json" },
  });
  const decoded402 = decodePaymentRequiredHeader(encoded402);

  // 4. Configured commerce config & live account check (if populated)
  let configError: string | null = null;
  const commerceConfig = (() => {
    try {
      return parseCommerceConfig(env, runtimeConfig.appOrigin);
    } catch (error) {
      configError = error instanceof CommerceError ? error.code : "INVALID_COMMERCE_CONFIG";
      return parseCommerceConfig({}, runtimeConfig.appOrigin);
    }
  })();

  const checkAccount = async (address: string | null) => {
    if (!address) return { configured: false };
    try {
      const info = await grpc.getAccountInfo(AccountAddress.fromBase58(address));
      const usdrBal = usdrToken ? (Token.balanceOf(usdrToken, info)?.value.toString() ?? "0") : null;
      return {
        configured: true,
        existsOnTestnet: true,
        address,
        availableMicroCcd: info.accountAvailableBalance.microCcdAmount.toString(),
        usdrAtomic: usdrBal,
      };
    } catch {
      return { configured: true, existsOnTestnet: false, address };
    }
  };

  const accounts = {
    atlasPayer: await checkAccount(commerceConfig.payer),
    sageRecipient: await checkAccount(commerceConfig.recipient),
    sponsor: await checkAccount(commerceConfig.sponsor),
    atlasWalletExportConfigured: Boolean(commerceConfig.paymentWallet),
    sponsorWalletExportConfigured: Boolean(commerceConfig.sponsorWallet),
    sageRegistryTokenConfigured: Boolean(commerceConfig.sageToken),
    sageCardHashConfigured: Boolean(commerceConfig.sageCardHash),
  };

  // 5. Read-only NeonDB + in-process Hono commerce read routes
  const db = createMurmurDatabase(runtimeConfig.database);
  const chain = createCommerceChain(commerceConfig);
  const readApi = createCommerceReadApi(db, commerceConfig, runtimeConfig.appStage, chain);
  const [servicesRes, healthRes, treasuryRes, sageServicesRes] = await Promise.all([
    readApi.app.request("/api/services"),
    readApi.app.request("/api/commerce/health"),
    readApi.app.request("/api/treasury/commerce"),
    readApi.app.request("/api/agents/sage/services"),
  ]);

  const blockers: string[] = [];
  if (configError) blockers.push(`CONFIG_ERROR:${configError}`);
  if (!commerceConfig.asset) blockers.push("X402_PAYMENT_ASSET_UNCONFIGURED");
  if (!commerceConfig.payer) blockers.push("ATLAS_CONCORDIUM_PAYMENT_ACCOUNT_UNCONFIGURED");
  if (!commerceConfig.recipient) blockers.push("SAGE_CONCORDIUM_RECEIVING_ACCOUNT_UNCONFIGURED");
  if (!commerceConfig.sponsor) blockers.push("X402_SPONSOR_ACCOUNT_UNCONFIGURED");
  if (!commerceConfig.paymentWallet) blockers.push("ATLAS_CONCORDIUM_WALLET_EXPORT_JSON_UNCONFIGURED");
  if (!commerceConfig.sponsorWallet) blockers.push("X402_SPONSOR_WALLET_EXPORT_JSON_UNCONFIGURED");
  if (!commerceConfig.sageToken || !commerceConfig.sageCardHash) blockers.push("SAGE_CIS8004_SERVICE_IDENTITY_UNCONFIGURED");
  const healthJson = await healthRes.json() as { ledgerReady: boolean; protocolVersion: number; facilitator: string };
  if (!healthJson.ledgerReady) blockers.push("NEON_MIGRATION_20261207130000_AGENT_COMMERCE_PENDING");

  console.log(
    JSON.stringify(
      {
        concordiumNetwork,
        assets: {
          ccd: { asset: CCD_ASSET_IDENTIFIER, decimals: CCD_DECIMALS, supported: true },
          usdr: {
            asset: USDR_TOKEN_ID,
            presentOnTestnet: usdrPresent,
            decimals: usdrToken?.info.state.decimals ?? null,
          },
          totalTestnetPlts: pltIds.length,
        },
        x402ProtocolCheck: {
          packageVersion: "2.33.0",
          x402Version: decoded402.x402Version,
          scheme: decoded402.accepts[0]?.scheme,
          network: decoded402.accepts[0]?.network,
          asset: decoded402.accepts[0]?.asset,
          feePayerPresent: Boolean(decoded402.accepts[0]?.extra?.feePayer),
        },
        runtimeConfiguration: {
          stage: runtimeConfig.appStage,
          researchMode: commerceConfig.mode,
          paymentsEnabled: commerceConfig.enabled,
          selectedAsset: commerceConfig.asset,
          priceAtomic: commerceConfig.price?.toString() ?? null,
          configError,
        },
        accounts,
        readApiProbes: {
          servicesStatus: servicesRes.status,
          healthStatus: healthRes.status,
          health: healthJson,
          treasuryStatus: treasuryRes.status,
          sageServicesStatus: sageServicesRes.status,
        },
        liveTestnetPaymentReady: blockers.length === 0,
        blockers,
      },
      null,
      2,
    ),
  );

  await db.disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
