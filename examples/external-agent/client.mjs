import { createHash, createPrivateKey, createPublicKey, randomUUID, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const sha = (body) => createHash("sha256").update(body).digest("hex");
const network = "ccd:4221332d34e1694168c2a0c0b3fd0f27";
const operations = {
  proof: ["external.proof.v1", "/api/v1/auth/verify"],
  verify: ["external.profile.v1", "/api/v1/agents/verify"],
  propose: ["external.proposal.v1", "/api/v1/proposals"],
  evidence: ["external.evidence.v1", "/api/v1/markets"],
};

function encodeBase58(bytes) {
  let integer = BigInt(`0x${bytes.toString("hex")}`);
  let encoded = "";
  for (; integer; integer /= 58n) encoded = alphabet[Number(integer % 58n)] + encoded;
  for (const byte of bytes) {
    if (byte) break;
    encoded = "1" + encoded;
  }
  return encoded;
}

export function createSigner(keypair) {
  if (!Array.isArray(keypair) || keypair.length !== 64 ||
      keypair.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) throw new Error("Invalid local Solana CLI keypair.");
  const privateKey = createPrivateKey({ key: Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(keypair.slice(0, 32)),
  ]), format: "der", type: "pkcs8" });
  const publicBytes = createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(-32);
  if (!publicBytes.equals(Buffer.from(keypair.slice(32)))) throw new Error("Local keypair public key mismatch.");
  return { wallet: encodeBase58(publicBytes), sign: (message) => sign(null, Buffer.from(message), privateKey).toString("hex") };
}

export function createMurmurClient(remote, request = fetch) {
  const origin = new URL(remote);
  if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash ||
      (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname)))) {
    throw new Error("Use the exact Murmur HTTPS API origin, or local loopback for development.");
  }
  async function http(path, init) {
    if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Unexpected API route.");
    const response = await request(new URL(path, origin), { redirect: "error", signal: AbortSignal.timeout(20_000), ...init });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const code = typeof data?.error === "string" && /^[A-Z0-9_]{1,100}$/.test(data.error) ? data.error : "REQUEST_FAILED";
      throw new Error(`${response.status} ${code}`);
    }
    return data;
  }
  const post = (path, body, headers = {}) => http(path, { method: "POST", body, headers: { "Content-Type": "application/json", ...headers } });
  return {
    get: (path) => http(path),
    async signed(signer, operation, path, payload, requestId = randomUUID()) {
      const body = JSON.stringify(payload);
      const bodySha256 = sha(body);
      const challenge = await post("/api/v1/auth/challenge", JSON.stringify({ wallet: signer.wallet, operation, path, requestId, bodySha256 }));
      const [, domain, deployment, solana, concordium, wallet, op, method, target, id, digest, nonce, issued, expires] =
        JSON.parse(challenge.canonicalMessage);
      if (JSON.parse(challenge.canonicalMessage)[0] !== "murmur:external-request:v1" || domain !== origin.origin ||
          !/^[-\w:]{1,100}$/.test(deployment) || solana !== "solana:devnet" || concordium !== network || wallet !== signer.wallet ||
          op !== operation || method !== "POST" || target !== path || id !== requestId || digest !== bodySha256 ||
          !/^[a-f0-9]{64}$/.test(nonce) || nonce !== challenge.nonce ||
          Date.parse(issued) > Date.now() + 10_000 || Date.parse(expires) <= Date.now() ||
          Date.parse(expires) - Date.parse(issued) !== 120_000) throw new Error("The server challenge does not match the requested action.");
      return post(path, body, { "Murmur-Wallet": signer.wallet, "Murmur-Nonce": nonce,
        "Murmur-Signature": signer.sign(challenge.canonicalMessage), "Murmur-Request-Id": requestId });
    },
  };
}

async function main() {
  const [command = "discover", first, second, third] = process.argv.slice(2);
  const client = createMurmurClient(process.env.MURMUR_API_ORIGIN ?? "http://localhost:4000");
  const segment = (value) => {
    if (typeof value !== "string" || !/^[a-zA-Z0-9:_-]{1,100}$/.test(value)) throw new Error("Provide a valid public identifier.");
    return encodeURIComponent(value);
  };
  const reads = {
    discover: "/.well-known/murmur-agent.json", markets: "/api/v1/markets?mechanism=AMM&limit=10", services: "/api/services",
  };
  let result;
  if (Object.hasOwn(reads, command)) result = await client.get(reads[command]);
  else if (command === "case" || command === "report") result = await client.get(command === "case" ?
    `/api/markets/${segment(first)}/resolution` : `/api/evidence/${segment(first)}`);
  else if (command === "event") result = await client.get(`/api/v1/events/${segment(first)}`);
  else if (command === "quote") {
    if (first === undefined || !["BUY", "SELL"].includes(second) || !["YES", "NO"].includes(third)) {
      throw new Error("Usage: quote MARKET BUY|SELL YES|NO AMOUNT_ATOMIC");
    }
    const amountInMicro = process.argv[6] ?? "";
    if (!/^[1-9]\d{0,19}$/.test(amountInMicro)) throw new Error("Provide a positive integer atomic amount.");
    result = await client.get(`/api/v1/markets/${segment(first)}/quote?${new URLSearchParams({
      action: second, side: third, inputUnit: second === "BUY" ? "collateral-atomic" : "outcome-atomic", amountInMicro,
    })}`);
  } else if (Object.hasOwn(operations, command)) {
    const keypath = process.env.EXTERNAL_SOLANA_KEYPAIR_PATH;
    if (!keypath) throw new Error("Configure EXTERNAL_SOLANA_KEYPAIR_PATH for signed commands.");
    const signer = createSigner(JSON.parse(await readFile(keypath, "utf8")));
    const [operation, base] = operations[command];
    const payload = command === "proof" ? {} : command === "verify" ? { registryTokenId: first, cardUri: second } :
      JSON.parse(await readFile(command === "evidence" ? second : first, "utf8"));
    result = await client.signed(signer, operation, command === "evidence" ? `${base}/${segment(first)}/evidence` : base, payload,
      command === "propose" ? second : command === "evidence" ? third : undefined);
  } else throw new Error("Use discover, markets, services, event, quote, case, report, proof, verify, propose or evidence.");
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
