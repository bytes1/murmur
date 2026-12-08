import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { AccountAddress } from "@concordium/web-sdk";
import { CONCORDIUM_TESTNET_CONFIG as testnet } from "./index";

export class TrustFault extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "TrustFault";
  }
}

export interface ConcordiumRuntimeConfig {
  readonly owner: string | null;
  readonly walletExportPath: string | null;
  readonly walletExportJson: string | null;
  readonly grpcEndpoint: string;
  readonly mcpUrl: string;
}

export function readConcordiumConfig(
  env: Record<string, string | undefined>,
): ConcordiumRuntimeConfig {
  const network = env.CONCORDIUM_NETWORK?.trim() || "testnet";
  const grpcEndpoint =
    env.CONCORDIUM_GRPC_ENDPOINT?.trim() || testnet.grpcEndpoint;
  const agentRegistry =
    env.CONCORDIUM_AGENT_REGISTRY?.trim() ||
    testnet.cis8004Contract.formatted;
  const cis8Registry =
    env.CONCORDIUM_CIS8_REGISTRY?.trim() || testnet.cis8Contract.formatted;
  const mcpUrl = env.CONCORDIUM_MCP_URL?.trim() || testnet.mcpUrl;

  if (
    network !== "testnet" ||
    grpcEndpoint !== testnet.grpcEndpoint ||
    agentRegistry !== testnet.cis8004Contract.formatted ||
    cis8Registry !== testnet.cis8Contract.formatted ||
    mcpUrl !== testnet.mcpUrl
  ) {
    throw new TrustFault("CONCORDIUM_TESTNET_REQUIRED");
  }

  const owner = env.CONCORDIUM_OWNER_ACCOUNT?.trim() || null;
  if (owner) readOwner(owner);

  return {
    owner,
    walletExportPath: env.CONCORDIUM_OWNER_WALLET_FILE?.trim() || null,
    walletExportJson: env.CONCORDIUM_OWNER_WALLET_JSON?.trim() || null,
    grpcEndpoint,
    mcpUrl,
  };
}

export function readOwner(owner: string) {
  try {
    const account = AccountAddress.fromBase58(owner);
    if (AccountAddress.toBase58(account) === owner) return account;
  } catch {
    /* surface a stable error code */
  }
  throw new TrustFault("INVALID_CONCORDIUM_ACCOUNT");
}

export type ExternalKey = ReturnType<typeof solanaExternalKey>;
export function solanaExternalKey(bytes: Uint8Array) {
  if (bytes.byteLength !== 32) throw new TrustFault("INVALID_SOLANA_KEY");
  return {
    namespace: testnet.solanaBinding.namespace,
    key_type: testnet.solanaBinding.externalKeyType,
    public_key_hex: Buffer.from(bytes).toString("hex"),
  };
}

const address = ({ index, subindex }: { index: number; subindex: number }) => ({
  index,
  subindex,
});
const sameAddress = (
  input: unknown,
  expected: { index: number; subindex: number },
) => {
  const row = object(input);
  return row.index === expected.index && row.subindex === expected.subindex;
};
const digest = /^[0-9a-f]{64}$/;
const token = /^(?:0|[1-9]\d{0,19})$/;
const base58 = /^[1-9A-HJ-NP-Za-km-z]{10,70}$/;

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function externalReference(key: ExternalKey) {
  return {
    kind: "Cis8" as const,
    contract_address: address(testnet.cis8Contract),
    key,
  };
}

export interface RegistryAgent {
  tokenId: string;
  tokenAddress: string;
  owner: string;
  status: "Active" | "Revoked";
  uri: string | null;
  cardHash: string | null;
  registeredAt: string;
}

export function parseRegistryAgent(input: unknown): RegistryAgent | null {
  if (input === null) return null;
  const {
    network,
    token_id,
    token_address,
    owner_account,
    status,
    agent_uri,
    metadata_hash_hex,
    registered_at,
  } = object(input);
  if (
    network !== "testnet" ||
    typeof token_id !== "string" ||
    !token.test(token_id) ||
    BigInt(token_id) > 2n ** 64n - 1n ||
    typeof token_address !== "string" ||
    !base58.test(token_address) ||
    typeof owner_account !== "string" ||
    (status !== "Active" && status !== "Revoked") ||
    (agent_uri !== null && typeof agent_uri !== "string") ||
    (metadata_hash_hex !== null &&
      (typeof metadata_hash_hex !== "string" ||
        !digest.test(metadata_hash_hex))) ||
    typeof registered_at !== "string" ||
    !Number.isFinite(Date.parse(registered_at))
  ) {
    throw new TrustFault("INVALID_REGISTRY_RESPONSE");
  }
  readOwner(owner_account);
  return {
    tokenId: token_id,
    tokenAddress: token_address,
    owner: owner_account,
    status,
    uri: agent_uri,
    cardHash: metadata_hash_hex,
    registeredAt: new Date(registered_at).toISOString(),
  };
}

function prefixed(bytes: Uint8Array) {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.byteLength);
  return [length, Buffer.from(bytes)];
}

function keyParameter(key: ExternalKey) {
  if (key.namespace !== testnet.solanaBinding.namespace || key.key_type !== testnet.solanaBinding.externalKeyType ||
      !digest.test(key.public_key_hex)) throw new TrustFault("INVALID_SOLANA_KEY");
  return [...prefixed(Buffer.from(key.namespace)), ...prefixed(Buffer.from(key.key_type)),
    ...prefixed(Buffer.from(key.public_key_hex, "hex"))];
}

/** Check the hosted builder's CIS-8 preimage independently before using a Solana signer. */
export function expectedBindingBytes(owner: string, key: ExternalKey) {
  const contract = Buffer.alloc(16);
  contract.writeBigUInt64LE(BigInt(testnet.cis8Contract.index));
  contract.writeBigUInt64LE(BigInt(testnet.cis8Contract.subindex), 8);
  return Buffer.concat([
    Buffer.from("CIS-8/v1/canonical"),
    AccountAddress.toBuffer(readOwner(owner)),
    contract,
    Buffer.from(testnet.genesisHash, "hex"),
    ...prefixed(Buffer.from(key.namespace)),
    ...prefixed(Buffer.from(testnet.solanaBinding.namespace)),
    ...prefixed(Buffer.from(key.key_type)),
    ...prefixed(Buffer.from(key.public_key_hex, "hex")),
    ...prefixed(Buffer.from(testnet.solanaBinding.proofScheme)),
  ]);
}

const ED25519_PKCS8_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * Deterministically signs CIS-8 canonical bytes with an agent's derived Ed25519 key
 * and self-verifies the signature against `expectedPublicKey` before returning hex.
 * Never logs or exposes private key material.
 */
export function signCis8CanonicalBytes(input: {
  readonly secretKey: Uint8Array;
  readonly expectedPublicKey: Uint8Array;
  readonly canonicalBytes: Uint8Array;
}): string {
  if (input.expectedPublicKey.byteLength !== 32) {
    throw new TrustFault("INVALID_SOLANA_KEY");
  }
  const seed32 =
    input.secretKey.byteLength === 64
      ? input.secretKey.subarray(0, 32)
      : input.secretKey.byteLength === 32
        ? input.secretKey
        : null;
  if (!seed32) {
    throw new TrustFault("INVALID_SOLANA_SIGNER");
  }
  if (input.secretKey.byteLength === 64) {
    const embeddedPub = input.secretKey.subarray(32, 64);
    if (!Buffer.from(embeddedPub).equals(Buffer.from(input.expectedPublicKey))) {
      throw new TrustFault("SIGNER_PUBLIC_KEY_MISMATCH");
    }
  }
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(seed32)]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey({
    key: Buffer.concat([
      ED25519_SPKI_PREFIX,
      Buffer.from(input.expectedPublicKey),
    ]),
    format: "der",
    type: "spki",
  });
  const signature = sign(null, Buffer.from(input.canonicalBytes), privateKey);
  if (
    signature.byteLength !== 64 ||
    !verify(null, Buffer.from(input.canonicalBytes), publicKey, signature)
  ) {
    throw new TrustFault("CIS8_SIGNATURE_SELF_CHECK_FAILED");
  }
  return signature.toString("hex");
}

export function verifyEd25519MessageSignature(input: {
  readonly publicKeyBytes: Uint8Array;
  readonly messageBytes: Uint8Array;
  readonly signatureBytes: Uint8Array;
}): boolean {
  if (
    input.publicKeyBytes.byteLength !== 32 ||
    input.signatureBytes.byteLength !== 64
  ) {
    return false;
  }
  try {
    const publicKey = createPublicKey({
      key: Buffer.concat([
        ED25519_SPKI_PREFIX,
        Buffer.from(input.publicKeyBytes),
      ]),
      format: "der",
      type: "spki",
    });
    return verify(
      null,
      Buffer.from(input.messageBytes),
      publicKey,
      Buffer.from(input.signatureBytes),
    );
  } catch {
    return false;
  }
}

export interface PreparedConcordiumContractUpdate {
  readonly network: "testnet";
  readonly contract: { readonly index: number; readonly subindex: number };
  readonly receiveName: string;
  readonly entrypoint: string;
  readonly sender: string;
  readonly parameterHex: string;
  readonly suggestedEnergy: number;
}

type ToolName =
  | "contract_info"
  | "network_status"
  | "agent_of"
  | "agents_by_owner"
  | "owner_of_key"
  | "agent_by_external_reference"
  | "verify_agent_card"
  | "build_cis8_canonical_bytes"
  | "build_cis8_register"
  | "build_register"
  | "build_set_agent_uri"
  | "build_set_external_reference"
  | "build_revoke";

export type McpRequest = (body: string) => Promise<unknown>;

async function httpMcp(body: string): Promise<unknown> {
  const response = await fetch(testnet.mcpUrl, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body,
  });
  if (!response.ok || !response.body) {
    throw new TrustFault("REGISTRY_UNAVAILABLE");
  }
  const reader = response.body.getReader();
  const pieces: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 256 * 1024) {
        throw new TrustFault("REGISTRY_RESPONSE_TOO_LARGE");
      }
      pieces.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const raw = Buffer.concat(pieces).toString("utf8");
  const data = response.headers
    .get("content-type")
    ?.includes("text/event-stream")
    ? raw
        .split(/\r?\n/)
        .find((line) => line.startsWith("data:"))
        ?.slice(5)
    : raw;
  return JSON.parse(data ?? "");
}

export class ConcordiumRegistry {
  private testnetCache: { expiresAt: number; value: { blockHash: string; blockHeight: number } } | null = null;
  private testnetInFlight: Promise<{ blockHash: string; blockHeight: number }> | null = null;

  constructor(private readonly request: McpRequest = httpMcp) {}

  private async call(name: ToolName, args: Record<string, unknown> = {}) {
    const isLive = this.request === httpMcp;
    const maxAttempts = isLive ? 3 : 1;
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const envelope = object(
          await this.request(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name, arguments: { ...args, network: "testnet" } },
            }),
          ),
        );
        const result = object(envelope.result);
        const content =
          Array.isArray(result.content) && result.content.length === 1
            ? object(result.content[0])
            : {};
        if (
          envelope.id !== 1 ||
          envelope.jsonrpc !== "2.0" ||
          envelope.error ||
          result.isError !== false ||
          content.type !== "text" ||
          typeof content.text !== "string"
        ) {
          throw new TrustFault("REGISTRY_REQUEST_FAILED");
        }
        return JSON.parse(content.text) as unknown;
      } catch (error) {
        const fault = error instanceof TrustFault ? error : new TrustFault("REGISTRY_UNAVAILABLE");
        lastError = fault;
        const retriable =
          fault.code === "REGISTRY_REQUEST_FAILED" || fault.code === "REGISTRY_UNAVAILABLE";
        if (!retriable || attempt >= maxAttempts - 1) throw fault;
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
    throw lastError instanceof TrustFault ? lastError : new TrustFault("REGISTRY_UNAVAILABLE");
  }

  async assertTestnet() {
    const isLive = this.request === httpMcp;
    if (isLive && this.testnetCache && this.testnetCache.expiresAt > Date.now()) {
      return this.testnetCache.value;
    }
    if (isLive && this.testnetInFlight) {
      return this.testnetInFlight;
    }
    const probe = (async () => {
      const [info, network] = await Promise.all([
        this.call("contract_info").then(object),
        this.call("network_status").then(object),
      ]);
      if (
        info.network !== "testnet" ||
        network.network !== "testnet" ||
        network.node_url !== testnet.nodeUrl ||
        !sameAddress(info.cis8004_contract, testnet.cis8004Contract) ||
        !sameAddress(info.cis8_contract, testnet.cis8Contract) ||
        info.cis8004_module_ref !== testnet.cis8004Contract.moduleRef ||
        info.cis8_module_ref !== testnet.cis8Contract.moduleRef ||
        typeof network.latest_block_hash !== "string" ||
        !digest.test(network.latest_block_hash) ||
        !Number.isSafeInteger(network.latest_block_height)
      ) {
        throw new TrustFault("REGISTRY_DEPLOYMENT_MISMATCH");
      }
      const value = {
        blockHash: network.latest_block_hash,
        blockHeight: network.latest_block_height as number,
      };
      if (isLive) {
        this.testnetCache = { expiresAt: Date.now() + 15_000, value };
      }
      return value;
    })();
    if (!isLive) return probe;
    this.testnetInFlight = probe;
    try {
      return await probe;
    } finally {
      this.testnetInFlight = null;
    }
  }

  async lookup(key: ExternalKey, existingToken?: string | null) {
    const finalized = await this.assertTestnet();
    const [linked, binding, registered] = await Promise.all([
      this.call("agent_by_external_reference", {
        external_reference: externalReference(key),
      }).then(parseRegistryAgent),
      this.call("owner_of_key", { external_key: key }),
      existingToken
        ? this.call("agent_of", { token_id: existingToken }).then(
            parseRegistryAgent,
          )
        : Promise.resolve(null),
    ]);
    const row = object(binding);
    const bindingOwner =
      binding === null || typeof binding === "string"
        ? binding
        : (row.owner ?? row.owner_account ?? null);
    if (
      (typeof binding === "object" &&
        binding !== null &&
        (row.network !== "testnet" ||
          (row.status !== undefined && row.status !== "Active") ||
          (row.owner !== undefined && row.owner_account !== undefined && row.owner !== row.owner_account))) ||
      (bindingOwner !== null && typeof bindingOwner !== "string")
    ) {
      throw new TrustFault("INVALID_BINDING_RESPONSE");
    }
    if (bindingOwner) readOwner(bindingOwner);
    if (existingToken && registered?.tokenId !== existingToken) {
      throw new TrustFault("REGISTRY_TOKEN_MISSING");
    }
    return {
      ...finalized,
      linked,
      registered: registered ?? linked,
      bindingOwner,
    };
  }

  async getAgentByToken(tokenId: string): Promise<RegistryAgent | null> {
    if (!token.test(tokenId) || BigInt(tokenId) > 2n ** 64n - 1n) throw new TrustFault("INVALID_REGISTRY_TOKEN");
    await this.assertTestnet();
    const agent = parseRegistryAgent(await this.call("agent_of", { token_id: tokenId }));
    if (agent && agent.tokenId !== tokenId) throw new TrustFault("REGISTRY_TOKEN_MISMATCH");
    return agent;
  }

  async listAgentsByOwner(owner: string, limit = 100): Promise<RegistryAgent[]> {
    readOwner(owner);
    await this.assertTestnet();
    const raw = await this.call("agents_by_owner", {
      owner_account: owner,
      limit,
    });
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(object(raw).agents)
        ? (object(raw).agents as unknown[])
        : [];
    return list
      .map((item) => parseRegistryAgent(item))
      .filter((item): item is RegistryAgent => item !== null);
  }

  async bindingBytes(owner: string, key: ExternalKey) {
    await this.assertTestnet();
    const row = object(
      await this.call("build_cis8_canonical_bytes", {
        concordium_account: owner,
        external_namespace: key.namespace,
        external_key_namespace: key.namespace,
        external_key_type: key.key_type,
        external_public_key_hex: key.public_key_hex,
        proof_scheme: testnet.solanaBinding.proofScheme,
      }),
    );
    const expected = expectedBindingBytes(owner, key);
    if (
      row.network !== "testnet" ||
      row.genesis_hash !== testnet.genesisHash ||
      !sameAddress(row.contract_address, testnet.cis8Contract) ||
      row.bytes_hex !== expected.toString("hex")
    ) {
      throw new TrustFault("CIS8_PROOF_BYTES_MISMATCH");
    }
    return expected;
  }

  async prepareBinding(owner: string, key: ExternalKey, signatureHex: string) {
    if (!/^[0-9a-f]{128}$/.test(signatureHex)) {
      throw new TrustFault("INVALID_CIS8_SIGNATURE");
    }
    return this.prepare(
      "build_cis8_register",
      testnet.cis8Contract,
      "CIS-8.registerExternalKey",
      "registerExternalKey",
      owner,
      {
        external_key: key,
        proof: {
          scheme: testnet.solanaBinding.proofScheme,
          signature_hex: signatureHex,
        },
        metadata: null,
      },
      Buffer.concat([...keyParameter(key), ...prefixed(Buffer.from(testnet.solanaBinding.proofScheme)),
        ...prefixed(Buffer.from(signatureHex, "hex")), Buffer.alloc(4)]),
    );
  }

  async prepareRegistration(
    owner: string,
    key: ExternalKey,
    card: { url: string; sha256: string },
  ) {
    if (!digest.test(card.sha256)) {
      throw new TrustFault("CARD_HASH_MISMATCH");
    }
    // The deployed CIS-8004 testnet module encodes its optional CIS-8 reference
    // to <12801,0> with this fixed prefix before the external-key fields.
    const cis8ReferencePrefix = Buffer.from("010132" + "00".repeat(15), "hex");
    return this.prepare(
      "build_register",
      testnet.cis8004Contract,
      "CIS-8004.register",
      "register",
      owner,
      {
        agent_uri: card.url,
        metadata_hash_hex: card.sha256,
        external_reference: externalReference(key),
        initial_metadata: null,
      },
      Buffer.concat([Buffer.from([1]), ...prefixed(Buffer.from(card.url)), Buffer.from([1]), Buffer.from(card.sha256, "hex"),
        cis8ReferencePrefix, ...keyParameter(key), Buffer.alloc(4)]),
    );
  }

  async prepareSetExternalReference(
    owner: string,
    tokenId: string,
    key: ExternalKey,
  ) {
    return this.prepare(
      "build_set_external_reference",
      testnet.cis8004Contract,
      "CIS-8004.setExternalReference",
      "setExternalReference",
      owner,
      {
        token_id: tokenId,
        external_reference: externalReference(key),
      },
    );
  }

  async prepareRevocation(owner: string, tokenId: string, reason?: string) {
    return this.prepare(
      "build_revoke",
      testnet.cis8004Contract,
      "CIS-8004.revoke",
      "revoke",
      owner,
      { token_id: tokenId, reason: reason ?? null },
    );
  }

  private async prepare(
    name: ToolName,
    contract: typeof testnet.cis8004Contract | typeof testnet.cis8Contract,
    expectedReceiveName: string,
    entrypoint: string,
    owner: string,
    args: Record<string, unknown>,
    expectedParameter?: Buffer,
  ): Promise<PreparedConcordiumContractUpdate> {
    readOwner(owner);
    await this.assertTestnet();
    const row = object(await this.call(name, { ...args, sender: owner }));
    const parameterHex =
      typeof row.parameter_hex === "string"
        ? row.parameter_hex
        : typeof row.hex === "string"
          ? row.hex
          : null;
    const receiveName =
      typeof row.receive_name === "string"
        ? row.receive_name
        : expectedReceiveName;
    const suggestedEnergy =
      typeof row.suggested_energy === "number" &&
      Number.isSafeInteger(row.suggested_energy) &&
      row.suggested_energy > 0
        ? row.suggested_energy
        : 30_000;

    if (
      !parameterHex ||
      !/^(?:[a-f0-9]{2}){1,4096}$/i.test(parameterHex) ||
      (row.network !== undefined && row.network !== "testnet") ||
      (row.contract_address !== undefined &&
        !sameAddress(row.contract_address, contract)) ||
      receiveName !== expectedReceiveName ||
      (expectedParameter && parameterHex.toLowerCase() !== expectedParameter.toString("hex"))
    ) {
      throw new TrustFault("INVALID_REGISTRY_BUILDER");
    }
    return {
      network: "testnet",
      contract: address(contract),
      receiveName,
      entrypoint,
      sender: owner,
      parameterHex: parameterHex.toLowerCase(),
      suggestedEnergy,
    };
  }
}
