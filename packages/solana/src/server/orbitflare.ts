import { Keypair } from "@solana/web3.js";
import {
  HttpSolanaRpcClient,
  SOLANA_DEVNET_GENESIS_HASH,
} from "../client/index";
import { assertDevnetGenesisHash, redactRpcUrl } from "./base";

export { Keypair };

export interface VerifiedOrbitFlareClient {
  readonly rpc: HttpSolanaRpcClient;
  readonly redactedEndpoint: string;
  readonly genesisHash: string;
}

/**
 * Creates a server-only HTTP JSON-RPC client bound directly to private OrbitFlare
 * and verifies that the cluster genesis hash matches Solana devnet before returning.
 */
export async function createVerifiedOrbitFlareRpcClient(params: {
  readonly rpcUrl: string;
  readonly expectedDevnetGenesisHash?: string;
  readonly fetchImpl?: typeof fetch;
  readonly requestTimeoutMs?: number;
}): Promise<VerifiedOrbitFlareClient> {
  const expectedGenesis =
    params.expectedDevnetGenesisHash?.trim() || SOLANA_DEVNET_GENESIS_HASH;
  const rpc = new HttpSolanaRpcClient({
    endpoint: params.rpcUrl,
    fetchImpl: params.fetchImpl,
    requestTimeoutMs: params.requestTimeoutMs ?? 12_000,
  });

  const observedGenesis = await rpc.getGenesisHash();
  assertDevnetGenesisHash(observedGenesis, expectedGenesis);

  return {
    rpc,
    redactedEndpoint: redactRpcUrl(params.rpcUrl),
    genesisHash: observedGenesis,
  };
}

/**
 * Parses a server-only Solana secret key from a JSON byte array (`[1,2,...,64]`) or base64 64-byte string.
 * Never logs or echoes raw secret bytes in errors.
 */
export function parseServerSecretKeypair(
  rawSecret: string | undefined,
  envVarName: string,
): Keypair {
  const trimmed = rawSecret?.trim();
  if (!trimmed) {
    throw new Error(`Missing required server secret key: ${envVarName}`);
  }

  let secretBytes: Uint8Array;
  if (trimmed.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(`${envVarName} is not valid JSON secret key array.`);
    }
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 64 ||
      !parsed.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 255)
    ) {
      throw new Error(`${envVarName} JSON array must contain 64 byte integers.`);
    }
    secretBytes = Uint8Array.from(parsed);
  } else {
    const buf = Buffer.from(trimmed, "base64");
    if (buf.length !== 64) {
      throw new Error(
        `${envVarName} must be either a 64-byte JSON array or 64-byte base64 secret key.`,
      );
    }
    secretBytes = Uint8Array.from(buf);
  }

  return Keypair.fromSecretKey(secretBytes);
}
