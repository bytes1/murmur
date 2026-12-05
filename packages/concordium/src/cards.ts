import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { AgentCardV1Schema, buildAgentCardPublicPath, hashAgentCardBytes } from "@murmur/core";
import { TrustFault } from "./registry";

const maxBytes = 64 * 1024;
export interface ExpectedCard {
  id: string;
  wallet: string;
  sha256: string;
  url: string;
  derivationIndex: number;
  derivationVersion: number;
  capabilityMask: number;
}

export function allowedCardUrl(origin: string, expected: Pick<ExpectedCard, "id" | "url">) {
  if (!/^[a-z][a-z0-9-]{1,31}$/.test(expected.id)) throw new TrustFault("CARD_INTEGRITY_INVALID");
  const host = URL.canParse(origin) ? new URL(origin) : null;
  if (!host || host.protocol !== "https:" || host.port || host.username || host.password ||
      host.pathname !== "/" || host.search || host.hash ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(host.hostname) ||
      /(?:\.local|\.localhost|\.internal|\.test|\.example|\.invalid)$/.test(host.hostname)) {
    throw new TrustFault("CARD_DEPLOY_PENDING");
  }
  const url = new URL(buildAgentCardPublicPath(expected.id), host);
  if (url.href !== expected.url) throw new TrustFault("CARD_URL_MISMATCH");
  return url;
}

function globalIpv4(ip: string) {
  const [a, b, c] = ip.split(".").map(Number);
  return a !== undefined && b !== undefined && c !== undefined && a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && (b === 0 || b === 168 ||
      (b === 88 && c === 99))) && !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

export async function readPublicCard(url: URL): Promise<Uint8Array> {
  const addresses = await lookup(url.hostname, { family: 4, all: true, verbatim: true });
  const [{ address } = { address: "" }] = addresses;
  if (!address || addresses.some((item) => !globalIpv4(item.address))) throw new TrustFault("CARD_HOST_NOT_PUBLIC");
  return new Promise((resolve, reject) => {
    // Preserve hostname TLS verification while pinning the public IP selected above.
    const request = get(url, { family: 4, agent: false, signal: AbortSignal.timeout(7000),
      lookup: (_host, _options, callback) => callback(null, address, 4),
      headers: { accept: "application/json", "accept-encoding": "identity" } }, (response) => {
      if (response.statusCode !== 200 || !response.headers["content-type"]?.toLowerCase().startsWith("application/json") ||
          Number(response.headers["content-length"] ?? 0) > maxBytes ||
          (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity")) {
        response.destroy();
        reject(new TrustFault("CARD_HTTP_INVALID"));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) { response.destroy(new TrustFault("CARD_TOO_LARGE")); return; }
        chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", reject);
    });
    request.on("error", reject);
  });
}

export async function verifyCardBytes(bytes: Uint8Array, expected: ExpectedCard, deployed: boolean) {
  if (bytes.byteLength > maxBytes || await hashAgentCardBytes(bytes) !== expected.sha256) throw new TrustFault("CARD_HASH_MISMATCH");
  let input: unknown;
  try { input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new TrustFault("CARD_SCHEMA_INVALID"); }
  const parsed = AgentCardV1Schema.safeParse(input);
  if (!parsed.success) throw new TrustFault("CARD_SCHEMA_INVALID");
  const card = parsed.data;
  if (card.agentId !== expected.id || card.url !== expected.url || card.solana.publicKey !== expected.wallet ||
      card.concordium.externalReference.identifier !== expected.wallet || card.solana.derivationIndex !== expected.derivationIndex ||
      card.solana.derivationVersion !== expected.derivationVersion || card.capabilities.capabilityMask !== expected.capabilityMask) {
    throw new TrustFault("CARD_IDENTITY_MISMATCH");
  }
  if (deployed && (!card.type || !card.image || !card.services?.length || !card.supportedInterfaces ||
      !card.defaultInputModes || !card.defaultOutputModes || !card.active ||
      card.x402Support !== false || !card.registrations)) throw new TrustFault("CARD_OFFICIAL_SCHEMA_REQUIRED");
  return card;
}

export async function verifyDeployedCard(origin: string, expected: ExpectedCard, read = readPublicCard) {
  const url = allowedCardUrl(origin, expected);
  return verifyCardBytes(await read(url), expected, true);
}
