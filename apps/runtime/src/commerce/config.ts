import { AccountAddress } from "@concordium/web-sdk";
import { CCD_ASSET_IDENTIFIER, CCD_DECIMALS, CONCORDIUM_TESTNET_CAIP2, USDR_TOKEN_ID } from "@x402/concordium";
import { CONCORDIUM_TESTNET_CONFIG } from "@murmur/concordium";
import { parseBooleanSwitch } from "@murmur/core";

export const SAGE_SERVICE = Object.freeze({
  id: "sage-research", version: "1", name: "Sage Research Intelligence", providerAgentId: "sage", buyerAgentId: "atlas",
  endpoint: "/api/services/sage/research", method: "POST", inputSchemaVersion: "1", outputSchemaVersion: "1",
  description: "Research on a discovered future event, with source observations and a suitability assessment.",
  network: CONCORDIUM_TESTNET_CONFIG.caip2, scheme: "exact", requiresVerifiedConsumer: true,
} as const);

export class CommerceError extends Error {
  constructor(readonly code: string) { super(code); }
}

function atomic(value: string | undefined, name: string) {
  if (!value) return null;
  if (!/^[1-9]\d{0,14}$/.test(value)) throw new CommerceError(`INVALID_${name}`);
  return BigInt(value);
}

function address(value: string | undefined, name: string) {
  if (!value) return null;
  try { return AccountAddress.fromBase58(value).toString(); }
  catch { throw new CommerceError(`INVALID_${name}`); }
}

export function parseCommerceConfig(env: Record<string, string | undefined>, deploymentOrigin: string) {
  const mode = env.AGENT_RESEARCH_MODE?.trim() || "internal";
  const enabled = parseBooleanSwitch(env.ENABLE_AGENT_SERVICE_PAYMENTS, false);
  if (mode !== "internal" && mode !== "paid") throw new CommerceError("INVALID_AGENT_RESEARCH_MODE");
  const cardOrigin = new URL(deploymentOrigin).origin;
  const origin = new URL(env.X402_RESOURCE_ORIGIN || cardOrigin).origin;
  const asset = env.X402_PAYMENT_ASSET?.trim() || null;
  if (asset && asset !== CCD_ASSET_IDENTIFIER && asset !== USDR_TOKEN_ID) throw new CommerceError("UNSUPPORTED_COMMERCE_ASSET");
  const values = {
    mode, enabled, origin, cardOrigin, resourceUrl: new URL(SAGE_SERVICE.endpoint, origin).href, asset,
    payer: address(env.ATLAS_CONCORDIUM_PAYMENT_ACCOUNT, "ATLAS_CONCORDIUM_PAYMENT_ACCOUNT"),
    recipient: address(env.SAGE_CONCORDIUM_RECEIVING_ACCOUNT, "SAGE_CONCORDIUM_RECEIVING_ACCOUNT"),
    sponsor: address(env.X402_SPONSOR_ACCOUNT, "X402_SPONSOR_ACCOUNT"),
    paymentWallet: env.ATLAS_CONCORDIUM_WALLET_EXPORT_JSON?.trim() || null,
    sponsorWallet: env.X402_SPONSOR_WALLET_EXPORT_JSON?.trim() || null,
    sageToken: env.SAGE_CONCORDIUM_REGISTRY_TOKEN_ID?.trim() || null,
    sageCardHash: env.SAGE_COMMERCE_CARD_SHA256?.trim() || null,
    price: atomic(env.SAGE_RESEARCH_SERVICE_PRICE_ATOMIC, "SAGE_RESEARCH_SERVICE_PRICE_ATOMIC"),
    perPayment: atomic(env.MAX_AGENT_SERVICE_PAYMENT_ATOMIC, "MAX_AGENT_SERVICE_PAYMENT_ATOMIC"),
    daily: atomic(env.MAX_AGENT_DAILY_SERVICE_SPEND_ATOMIC, "MAX_AGENT_DAILY_SERVICE_SPEND_ATOMIC"),
    sponsorMaxFee: atomic(env.MAX_COMMERCE_SPONSOR_FEE_MICROCCD, "MAX_COMMERCE_SPONSOR_FEE_MICROCCD"),
    sponsorDailyFee: atomic(env.MAX_DAILY_COMMERCE_SPONSOR_FEE_MICROCCD, "MAX_DAILY_COMMERCE_SPONSOR_FEE_MICROCCD"),
    timeoutSeconds: 90,
  } as const;
  if (CONCORDIUM_TESTNET_CAIP2 !== SAGE_SERVICE.network ||
      env.CONCORDIUM_NETWORK && env.CONCORDIUM_NETWORK !== "testnet" ||
      env.X402_PAYMENT_NETWORK && env.X402_PAYMENT_NETWORK !== SAGE_SERVICE.network) {
    throw new CommerceError("CONCORDIUM_TESTNET_REQUIRED");
  }
  if (env.X402_FACILITATOR_URL?.trim()) throw new CommerceError("COMMERCE_REQUIRES_LOCAL_FACILITATOR");
  if (values.sageToken && (!/^(0|[1-9]\d{0,19})$/.test(values.sageToken) || BigInt(values.sageToken) >= 2n ** 64n) ||
      values.sageCardHash && !/^[0-9a-f]{64}$/.test(values.sageCardHash)) throw new CommerceError("INVALID_SAGE_IDENTITY_CONFIGURATION");
  const accounts = [values.payer, values.recipient, values.sponsor].filter(Boolean);
  if (new Set(accounts).size !== accounts.length) throw new CommerceError("COMMERCE_ACCOUNTS_MUST_BE_DISTINCT");
  if (values.price && values.perPayment && values.daily && (values.price > values.perPayment || values.perPayment > values.daily) ||
      values.sponsorMaxFee && values.sponsorDailyFee && values.sponsorMaxFee > values.sponsorDailyFee) {
    throw new CommerceError("INVALID_COMMERCE_BUDGET");
  }
  return values;
}

export type CommerceConfig = ReturnType<typeof parseCommerceConfig>;

export function purchaseConfig(config: CommerceConfig) {
  const { payer, recipient, sponsor, price, asset, daily, perPayment, sponsorMaxFee, sponsorDailyFee } = config;
  if (!payer || !recipient || !sponsor || !price || !asset || !daily || !perPayment || !sponsorMaxFee || !sponsorDailyFee) {
    throw new CommerceError("COMMERCE_CONFIGURATION_REQUIRED");
  }
  return { payer, recipient, sponsor, price, asset, daily, perPayment, sponsorMaxFee, sponsorDailyFee };
}

export function assetDecimals(asset: string, onChain: () => Promise<number>) {
  return asset === CCD_ASSET_IDENTIFIER ? Promise.resolve(CCD_DECIMALS) : onChain();
}
