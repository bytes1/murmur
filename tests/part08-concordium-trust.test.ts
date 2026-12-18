import { createPrivateKey, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  AGENT_CAPABILITY_BITS,
  AGENT_REGISTRATION_PRIORITY,
  EXECUTION_AGENTS,
  SUPPORTING_CITIZENS,
  buildAgentCardUrl,
  buildAgentCardV1,
  deriveAgentBadgeStatus,
  hashAgentCardBytes,
  serializeAgentCardV1,
} from "@murmur/core";
import {
  CONCORDIUM_TESTNET_CONFIG,
  ConcordiumRegistry,
  TrustFault,
  allowedCardUrl,
  expectedBindingBytes,
  parseRegistryAgent,
  readConcordiumConfig,
  signCis8CanonicalBytes,
  solanaExternalKey,
  verifyCardBytes,
} from "@murmur/concordium";
import type { MurmurDatabase } from "@murmur/database";
import { createCoinbaseProvider } from "@murmur/data-providers";
import {
  HttpSolanaRpcClient,
  MURMUR_ACCOUNT_SIZES,
  MURMUR_AUTHORITY_MODE,
  MURMUR_DISCRIMINATORS,
  MURMUR_PROGRAM_ID,
  PREDICT_DEVNET_CONFIG,
  PublicKey,
  SOLANA_DEVNET_GENESIS_HASH,
  deriveAgentAttestationPda,
  derivePredictAta,
  deriveProtocolConfigPda,
  encodeBytesToBase64,
} from "@murmur/solana/client";
import {
  Keypair,
  deriveAllExecutionAgentPublicKeys,
  deriveSolanaKeypairFromMasterSeed,
  encodeBase58,
} from "@murmur/solana/server";
import {
  buildIdentityCommitment,
  createAttestations,
  matchesAttestation,
  ownerCommitment,
} from "../apps/runtime/src/agents/attestations";
import { verifyAgentBootIntegrity } from "../apps/runtime/src/agents/boot-assertions";
import { createVerificationChallengeService } from "../apps/runtime/src/agents/challenges";
import {
  buildTrustJobDedupeKey,
  computeTrustRetryDelayMs,
} from "../apps/runtime/src/agents/jobs";
import {
  buildPublicAgentTrustSummary,
  createKeeper,
  parseTrustConfig,
} from "../apps/runtime/src/agents/keeper";
import { createRuntimeApp } from "../apps/runtime/src/api/app";
import { parseRuntimeConfig } from "../apps/runtime/src/config";
import { MURMUR_QUEUES } from "../apps/runtime/src/scheduler/boss";
import { parseWorkflowConfig } from "../apps/runtime/src/workflows/config";
import { createMarketWorkflow, type FinancialWorkflow } from "../apps/runtime/src/workflows/index";

const TEST_SEED_BASE64 = Buffer.alloc(64, 0x42).toString("base64");
const TEST_CONCORDIUM_OWNER =
  "3whdieGHx43KKRwQYbC5pAUdmWZ61B7yreNRU9i36MtdCvajR8";
const OTHER_CONCORDIUM_OWNER =
  "3MCjrPVqmje2J3fapbExQcndShxD9Wept7JuHsggc4YhdLUBS3";
const DEPLOYED_ORIGIN = "https://murmur-qa.vercel.app";

const PKCS8_ED25519_PREFIX = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);

function signMessageWithKeypair(kp: Keypair, msg: string): string {
  const priv = createPrivateKey({
    key: Buffer.concat([
      PKCS8_ED25519_PREFIX,
      Buffer.from(kp.secretKey.subarray(0, 32)),
    ]),
    format: "der",
    type: "pkcs8",
  });
  return sign(null, Buffer.from(msg, "utf8"), priv).toString("base64");
}

function encodeSysvarClockBase64(unixTimestamp: number): string {
  const buf = Buffer.alloc(40);
  buf.writeBigInt64LE(BigInt(unixTimestamp), 32);
  return buf.toString("base64");
}

function encodeProtocolConfigBase64(input: {
  admin: PublicKey;
  attester: PublicKey;
  appealAuthority: PublicKey;
  treasuryWallet: PublicKey;
  bump: number;
}): string {
  const buf = Buffer.alloc(MURMUR_ACCOUNT_SIZES.protocolConfig);
  let o = 0;
  Buffer.from(MURMUR_DISCRIMINATORS.accountProtocolConfig).copy(buf, o);
  o += 8;
  buf[o++] = 1; // version
  for (const key of [
    input.admin,
    input.attester,
    input.appealAuthority,
    input.treasuryWallet,
    derivePredictAta(
      new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint),
      input.treasuryWallet,
    ),
    new PublicKey(PREDICT_DEVNET_CONFIG.programId),
    new PublicKey(PREDICT_DEVNET_CONFIG.collateralMint),
    new PublicKey(PREDICT_DEVNET_CONFIG.tokenProgramId),
  ]) {
    Buffer.from(key.toBytes()).copy(buf, o);
    o += 32;
  }
  buf[o++] = MURMUR_AUTHORITY_MODE.PDA;
  buf[o++] = 0; // creationPaused = false
  buf.writeBigInt64LE(60n, o);
  o += 8;
  buf.writeBigInt64LE(86_400n, o);
  o += 8;
  buf.writeBigInt64LE(300n, o);
  o += 8;
  buf.writeBigInt64LE(600n, o);
  o += 8;
  buf.writeBigInt64LE(600n, o);
  o += 8;
  buf.writeBigUInt64LE(10_000_000n, o);
  o += 8;
  buf.writeBigUInt64LE(100_000_000n, o);
  o += 8;
  buf[o++] = input.bump;
  return encodeBytesToBase64(buf);
}

function encodeAgentAttestationBase64(input: {
  wallet: PublicKey;
  identityHashHex: string;
  registryCommitmentHex: string;
  capabilityMask: number;
  expiresAt: bigint;
  active: boolean;
  revision: bigint;
  updatedAt: bigint;
  bump: number;
}): string {
  const buf = Buffer.alloc(MURMUR_ACCOUNT_SIZES.agentAttestation);
  let o = 0;
  Buffer.from(MURMUR_DISCRIMINATORS.accountAgentAttestation).copy(buf, o);
  o += 8;
  buf[o++] = 1; // version
  Buffer.from(input.wallet.toBytes()).copy(buf, o);
  o += 32;
  Buffer.from(input.identityHashHex, "hex").copy(buf, o);
  o += 32;
  Buffer.from(input.registryCommitmentHex, "hex").copy(buf, o);
  o += 32;
  buf.writeUInt32LE(input.capabilityMask, o);
  o += 4;
  buf.writeBigInt64LE(input.expiresAt, o);
  o += 8;
  buf[o++] = input.active ? 1 : 0;
  buf.writeBigUInt64LE(input.revision, o);
  o += 8;
  buf.writeBigInt64LE(input.updatedAt, o);
  o += 8;
  buf[o++] = input.bump;
  return encodeBytesToBase64(buf);
}

describe("Part 08 — Concordium TestNet config, MCP registry & CIS-8 external key binding", () => {
  it("enforces Concordium TestNet exclusively and rejects mainnet or mismatched contract addresses", () => {
    expect(readConcordiumConfig({ CONCORDIUM_OWNER_ACCOUNT: TEST_CONCORDIUM_OWNER }).owner).toBe(
      TEST_CONCORDIUM_OWNER,
    );
    expect(() => readConcordiumConfig({ CONCORDIUM_NETWORK: "mainnet" })).toThrow(
      "CONCORDIUM_TESTNET_REQUIRED",
    );
    expect(() =>
      readConcordiumConfig({ CONCORDIUM_AGENT_REGISTRY: "<10082,0>" }),
    ).toThrow("CONCORDIUM_TESTNET_REQUIRED");
    expect(() =>
      readConcordiumConfig({ CONCORDIUM_CIS8_REGISTRY: "<10081,0>" }),
    ).toThrow("CONCORDIUM_TESTNET_REQUIRED");
    expect(() =>
      readConcordiumConfig({ CONCORDIUM_OWNER_ACCOUNT: "not-a-valid-ccd-address" }),
    ).toThrow("INVALID_CONCORDIUM_ACCOUNT");
  });

  it("parses valid Active/Revoked CIS-8004 records and rejects malformed or non-testnet records", () => {
    const valid = parseRegistryAgent({
      network: "testnet",
      token_id: "1812",
      token_address: "JyP9UGKZM7LZoyrTWjeXz",
      owner_account: TEST_CONCORDIUM_OWNER,
      status: "Active",
      agent_uri: `${DEPLOYED_ORIGIN}/agents/atlas/v1/agent-card.json`,
      metadata_hash_hex: "a".repeat(64),
      registered_at: "2026-12-06T08:42:14.604+00:00",
    });
    expect(valid?.tokenId).toBe("1812");
    expect(valid?.status).toBe("Active");
    expect(parseRegistryAgent(null)).toBeNull();

    const revoked = parseRegistryAgent({
      network: "testnet",
      token_id: "1812",
      token_address: "JyP9UGKZM7LZoyrTWjeXz",
      owner_account: TEST_CONCORDIUM_OWNER,
      status: "Revoked",
      agent_uri: null,
      metadata_hash_hex: null,
      registered_at: "2026-12-06T08:42:14.604+00:00",
    });
    expect(revoked?.status).toBe("Revoked");

    expect(() =>
      parseRegistryAgent({
        network: "mainnet",
        token_id: "1",
        token_address: "JyP9UGKZM7LZoyrTWjeXz",
        owner_account: TEST_CONCORDIUM_OWNER,
        status: "Active",
        agent_uri: null,
        metadata_hash_hex: null,
        registered_at: "2026-12-06T08:42:14.604+00:00",
      }),
    ).toThrow("INVALID_REGISTRY_RESPONSE");
  });

  it("looks up native service registrations using their canonical token record", async () => {
    const request = vi.fn(async (body: string) => {
      expect(JSON.parse(body).params).toEqual({ name: "agent_of", arguments: { token_id: "2023", network: "testnet" } });
      return { jsonrpc: "2.0", id: 1, result: { isError: false, content: [{ type: "text",
        text: JSON.stringify({ network: "testnet", token_id: "2023", token_address: "JyP9YFGAtZaPtJzCG2279",
          owner_account: TEST_CONCORDIUM_OWNER, agent_uri: `${DEPLOYED_ORIGIN}/agents/sage/v1/agent-card.json`,
          status: "Active", metadata_hash_hex: "b".repeat(64), registered_at: "2026-12-08T10:25:45.033+00:00" }) }] } };
    });
    const registry = new ConcordiumRegistry(request);
    vi.spyOn(registry, "assertTestnet").mockResolvedValue({ blockHash: "a".repeat(64), blockHeight: 51833186 });
    await expect(registry.getAgentByToken("2023")).resolves.toMatchObject({
      tokenId: "2023", status: "Active", owner: TEST_CONCORDIUM_OWNER, cardHash: "b".repeat(64),
    });
    await expect(registry.getAgentByToken("18446744073709551616")).rejects.toThrow("INVALID_REGISTRY_TOKEN");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("accepts the finalized CIS-8 upgrade at 12801 and rejects the superseded module", async () => {
    let moduleRef = "4b9feb00e7080d358815f6f1316d515cdbdcb8b960926e0c87ca9ed1c286d9b9";
    const registry = new ConcordiumRegistry(async (body) => {
      const payload = JSON.parse(body).params.name === "contract_info"
        ? { network: "testnet", cis8_contract: { index: 12801, subindex: 0 }, cis8_module_ref: moduleRef,
            cis8004_contract: { index: 12802, subindex: 0 },
            cis8004_module_ref: CONCORDIUM_TESTNET_CONFIG.cis8004Contract.moduleRef }
        : { network: "testnet", node_url: CONCORDIUM_TESTNET_CONFIG.nodeUrl,
            latest_block_hash: "a".repeat(64), latest_block_height: 52272666 };
      return { jsonrpc: "2.0", id: 1, result: {
        content: [{ type: "text", text: JSON.stringify(payload) }], isError: false,
      } };
    });
    await expect(registry.assertTestnet()).resolves.toMatchObject({ blockHeight: 52272666 });
    moduleRef = "3236c12fade1b559935906df2e0e43a372234eac5d40599d6e6cb12cdd6b9afd";
    await expect(registry.assertTestnet()).rejects.toMatchObject({ code: "REGISTRY_DEPLOYMENT_MISMATCH" });
  });

  it("validates CIS-8 canonical bytes, Ed25519 key-binding proof, and MCP builder outputs", async () => {
    const atlasKey = deriveSolanaKeypairFromMasterSeed(TEST_SEED_BASE64, 0, 1);
    const extKey = solanaExternalKey(atlasKey.keypair.publicKey.toBytes());
    const expectedPreimage = expectedBindingBytes(TEST_CONCORDIUM_OWNER, extKey);
    const field = (bytes: Buffer) => {
      const size = Buffer.alloc(4);
      size.writeUInt32LE(bytes.length);
      return size.toString("hex") + bytes.toString("hex");
    };
    const external = field(Buffer.from(extKey.namespace)) + field(Buffer.from("ed25519")) +
      field(atlasKey.keypair.publicKey.toBuffer());
    const cardUrl = `${DEPLOYED_ORIGIN}/agents/atlas/v1/agent-card.json`;
    const registrationPayload = "01" + field(Buffer.from(cardUrl)) + "01" + "c".repeat(64) +
      "010132" + "00".repeat(15) + external + "00000000";
    let tamper = false;

    const mockMcp = async (rawBody: string) => {
      const req = JSON.parse(rawBody) as {
        params: { name: string; arguments: Record<string, unknown> };
      };
      const wrap = (payload: unknown) => ({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          isError: false,
        },
      });
      switch (req.params.name) {
        case "contract_info":
          return wrap({
            network: "testnet",
            cis8004_contract: { index: 12802, subindex: 0 },
            cis8_contract: { index: 12801, subindex: 0 },
            cis8004_module_ref: CONCORDIUM_TESTNET_CONFIG.cis8004Contract.moduleRef,
            cis8_module_ref: CONCORDIUM_TESTNET_CONFIG.cis8Contract.moduleRef,
          });
        case "network_status":
          return wrap({
            network: "testnet",
            node_url: CONCORDIUM_TESTNET_CONFIG.nodeUrl,
            latest_block_hash: "b".repeat(64),
            latest_block_height: 51_745_000,
          });
        case "agent_by_external_reference":
          return wrap(null);
        case "owner_of_key":
          return wrap({
            network: "testnet",
            owner: TEST_CONCORDIUM_OWNER,
            external_key: extKey,
            status: "Active",
          });
        case "build_cis8_canonical_bytes":
          return wrap({
            network: "testnet",
            genesis_hash: CONCORDIUM_TESTNET_CONFIG.genesisHash,
            contract_address: { index: 12801, subindex: 0 },
            bytes_hex: expectedPreimage.toString("hex"),
          });
        case "build_cis8_register":
          return wrap({
            network: "testnet",
            contract_address: { index: 12801, subindex: 0 },
            receive_name: "CIS-8.registerExternalKey",
            parameter_hex: external + field(Buffer.from("solana-ed25519")) +
              field(Buffer.from((req.params.arguments.proof as { signature_hex: string }).signature_hex, "hex")) + "00000000",
            suggested_energy: 30000,
          });
        case "build_register":
          return wrap({
            network: "testnet",
            contract_address: { index: 12802, subindex: 0 },
            receive_name: "CIS-8004.register",
            parameter_hex: tamper ? registrationPayload.slice(0, -2) + "01" : registrationPayload,
            suggested_energy: 30000,
          });
        default:
          throw new Error(`Unexpected tool ${req.params.name}`);
      }
    };

    const registry = new ConcordiumRegistry(mockMcp);
    await expect(registry.lookup(extKey)).resolves.toMatchObject({ bindingOwner: TEST_CONCORDIUM_OWNER });
    const canonical = await registry.bindingBytes(TEST_CONCORDIUM_OWNER, extKey);
    expect(canonical.equals(expectedPreimage)).toBe(true);

    const sigHex = signCis8CanonicalBytes({
      secretKey: atlasKey.keypair.secretKey,
      expectedPublicKey: atlasKey.keypair.publicKey.toBytes(),
      canonicalBytes: canonical,
    });
    expect(sigHex).toMatch(/^[0-9a-f]{128}$/);

    // Reject signing with a mismatched public key
    const wrongWallet = Keypair.generate();
    expect(() =>
      signCis8CanonicalBytes({
        secretKey: atlasKey.keypair.secretKey,
        expectedPublicKey: wrongWallet.publicKey.toBytes(),
        canonicalBytes: canonical,
      }),
    ).toThrow("SIGNER_PUBLIC_KEY_MISMATCH");

    const bindingTx = await registry.prepareBinding(
      TEST_CONCORDIUM_OWNER,
      extKey,
      sigHex,
    );
    expect(bindingTx.receiveName).toBe("CIS-8.registerExternalKey");
    expect(bindingTx.contract).toEqual({ index: 12801, subindex: 0 });
    expect(bindingTx.parameterHex).toContain(sigHex);

    const registerTx = await registry.prepareRegistration(
      TEST_CONCORDIUM_OWNER,
      extKey,
      {
        url: cardUrl,
        sha256: "c".repeat(64),
      },
    );
    expect(registerTx.receiveName).toBe("CIS-8004.register");
    expect(registerTx.contract).toEqual({ index: 12802, subindex: 0 });
    tamper = true;
    await expect(registry.prepareRegistration(TEST_CONCORDIUM_OWNER, extKey, { url: cardUrl, sha256: "c".repeat(64) }))
      .rejects.toThrow("INVALID_REGISTRY_BUILDER");
  });
});

describe("Part 08 — SSRF-safe exact-byte Agent Card verification", () => {
  it("blocks localhost, HTTP, credentials, query strings, and wrong paths before network I/O", () => {
    expect(() =>
      allowedCardUrl("http://localhost:3000", {
        id: "atlas",
        url: "http://localhost:3000/agents/atlas/v1/agent-card.json",
      }),
    ).toThrow("CARD_DEPLOY_PENDING");

    expect(() =>
      allowedCardUrl("https://127.0.0.1:8443", {
        id: "atlas",
        url: "https://127.0.0.1:8443/agents/atlas/v1/agent-card.json",
      }),
    ).toThrow("CARD_DEPLOY_PENDING");

    expect(() =>
      allowedCardUrl(DEPLOYED_ORIGIN, {
        id: "../atlas",
        url: `${DEPLOYED_ORIGIN}/agents/atlas/v1/agent-card.json`,
      }),
    ).toThrow("CARD_INTEGRITY_INVALID");

    expect(() =>
      allowedCardUrl(DEPLOYED_ORIGIN, {
        id: "atlas",
        url: `${DEPLOYED_ORIGIN}/agents/atlas/v1/agent-card.json?override=1`,
      }),
    ).toThrow("CARD_URL_MISMATCH");

    expect(() =>
      allowedCardUrl(DEPLOYED_ORIGIN, {
        id: "atlas",
        url: `${DEPLOYED_ORIGIN}/agents/mint/v1/agent-card.json`,
      }),
    ).toThrow("CARD_URL_MISMATCH");
  });

  it("verifies exact raw UTF-8 bytes before JSON parsing and rejects whitespace or wallet tampering", async () => {
    const atlasDef = EXECUTION_AGENTS.find((a) => a.id === "atlas")!;
    const derived = deriveSolanaKeypairFromMasterSeed(TEST_SEED_BASE64, 0, 1);
    const card = buildAgentCardV1({
      agent: atlasDef,
      solanaPublicKey: derived.publicKeyBase58,
      derivationVersion: 1,
      appOrigin: DEPLOYED_ORIGIN,
    });
    const rawText = serializeAgentCardV1(card);
    const sha256 = await hashAgentCardBytes(rawText);
    const url = buildAgentCardUrl(DEPLOYED_ORIGIN, "atlas");

    const verified = await verifyCardBytes(
      Buffer.from(rawText, "utf8"),
      {
        id: "atlas",
        url,
        sha256,
        wallet: derived.publicKeyBase58,
        derivationIndex: 0,
        derivationVersion: 1,
        capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
      },
      true,
    );
    expect(verified.agentId).toBe("atlas");

    // Trailing newline / whitespace tampering must fail exact-byte SHA-256 even though JSON is equivalent
    await expect(
      verifyCardBytes(
        Buffer.from(`${rawText}\n`, "utf8"),
        {
          id: "atlas",
          url,
          sha256,
          wallet: derived.publicKeyBase58,
          derivationIndex: 0,
          derivationVersion: 1,
          capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
        },
        true,
      ),
    ).rejects.toThrow("CARD_HASH_MISMATCH");

    // Mismatched expected Solana wallet must fail closed
    await expect(
      verifyCardBytes(
        Buffer.from(rawText, "utf8"),
        {
          id: "atlas",
          url,
          sha256,
          wallet: Keypair.generate().publicKey.toBase58(),
          derivationIndex: 0,
          derivationVersion: 1,
          capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
        },
        true,
      ),
    ).rejects.toThrow("CARD_IDENTITY_MISMATCH");
  });
});

describe("Part 08 — Solana AgentAttestation monotonic revisions, key separation & revocation", () => {
  it("enforces attester key separation, monotonic revision increments, renewal window, and deactivation", async () => {
    const admin = Keypair.generate();
    const attester = Keypair.generate();
    const appeal = Keypair.generate();
    const treasury = Keypair.generate();
    const atlas = deriveSolanaKeypairFromMasterSeed(TEST_SEED_BASE64, 0, 1);

    const [configPda, configBump] = deriveProtocolConfigPda();
    const [attestationPda, attBump] = deriveAgentAttestationPda(
      atlas.keypair.publicKey,
    );

    let chainUnix = 1_796_500_000;
    let storedAttestationBase64: string | null = null;
    const intents = new Map<string, Record<string, unknown>>();
    let sentTxCount = 0;

    const commitment = await buildIdentityCommitment({
      agentId: "atlas",
      tokenId: "1812",
      ownerHash: ownerCommitment(TEST_CONCORDIUM_OWNER),
      cardHash: "a".repeat(64),
      wallet: atlas.publicKeyBase58,
    });

    const mockRpc = new HttpSolanaRpcClient({
      endpoint: "https://devnet.rpc.example",
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          id: number;
          method: string;
          params: unknown[];
        };
        const reply = (result: unknown) =>
          Response.json({ jsonrpc: "2.0", id: body.id, result });

        switch (body.method) {
          case "getGenesisHash":
            return reply(SOLANA_DEVNET_GENESIS_HASH);
          case "getLatestBlockhash":
            return reply({
              context: { slot: 10 },
              value: {
                blockhash: Keypair.generate().publicKey.toBase58(),
                lastValidBlockHeight: 500,
              },
            });
          case "simulateTransaction":
            return reply({ context: { slot: 10 }, value: { err: null, logs: [] } });
          case "sendTransaction": {
            sentTxCount++;
            // Simulate Murmur program executing upsert_agent_attestation on-chain
            const isRevoke = sentTxCount === 2;
            const rev = BigInt(sentTxCount);
            storedAttestationBase64 = encodeAgentAttestationBase64({
              wallet: atlas.keypair.publicKey,
              identityHashHex: commitment.identityHash,
              registryCommitmentHex: commitment.registryCommitment,
              capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
              expiresAt: BigInt(isRevoke ? chainUnix : chainUnix + 1800),
              active: !isRevoke,
              revision: rev,
              updatedAt: BigInt(chainUnix),
              bump: attBump,
            });
            return reply(encodeBase58(Buffer.alloc(64, sentTxCount)));
          }
          case "getSignatureStatuses":
            return reply({
              context: { slot: 11 },
              value: [{ confirmationStatus: "confirmed", err: null }],
            });
          case "getAccountInfo": {
            const addr = String(body.params[0]);
            if (addr === "SysvarC1ock11111111111111111111111111111111") {
              return reply({
                context: { slot: 10 },
                value: {
                  owner: "Sysvar1111111111111111111111111111111111111",
                  executable: false,
                  lamports: 1,
                  data: [encodeSysvarClockBase64(chainUnix), "base64"],
                },
              });
            }
            if (addr === MURMUR_PROGRAM_ID) {
              return reply({
                context: { slot: 10 },
                value: {
                  owner: "BPFLoaderUpgradeab1e11111111111111111111111",
                  executable: true,
                  lamports: 1,
                  data: ["", "base64"],
                },
              });
            }
            if (addr === configPda.toBase58()) {
              return reply({
                context: { slot: 10 },
                value: {
                  owner: MURMUR_PROGRAM_ID,
                  executable: false,
                  lamports: 1,
                  data: [
                    encodeProtocolConfigBase64({
                      admin: admin.publicKey,
                      attester: attester.publicKey,
                      appealAuthority: appeal.publicKey,
                      treasuryWallet: treasury.publicKey,
                      bump: configBump,
                    }),
                    "base64",
                  ],
                },
              });
            }
            if (addr === attestationPda.toBase58()) {
              return reply({
                context: { slot: 10 },
                value: storedAttestationBase64
                  ? {
                      owner: MURMUR_PROGRAM_ID,
                      executable: false,
                      lamports: 1,
                      data: [storedAttestationBase64, "base64"],
                    }
                  : null,
              });
            }
            return reply({ context: { slot: 10 }, value: null });
          }
          default:
            throw new Error(`Unhandled RPC ${body.method}`);
        }
      },
    });

    const dbMock = {
      prisma: {
        transactionIntent: {
          findMany: async () => [],
          findUnique: async ({ where }: { where: { idempotencyKey: string } }) =>
            intents.get(where.idempotencyKey) ?? null,
          upsert: async ({
            where,
            create,
          }: {
            where: { idempotencyKey: string };
            create: Record<string, unknown>;
          }) => {
            const row = { ...create, status: "PREPARED" };
            intents.set(where.idempotencyKey, row);
            return row;
          },
          update: async ({
            where,
            data,
          }: {
            where: { idempotencyKey: string };
            data: Record<string, unknown>;
          }) => {
            const next = { ...(intents.get(where.idempotencyKey) ?? {}), ...data };
            intents.set(where.idempotencyKey, next);
            return next;
          },
        },
      },
    } as unknown as MurmurDatabase;

    // 1. Unauthorized attester key (e.g. overlapping with agent wallet or wrong key) MUST fail closed
    const badAttestations = createAttestations({
      db: dbMock,
      rpc: mockRpc,
      signer: Keypair.generate(),
      ttl: 1800,
      renewal: 600,
      forbiddenSigners: [atlas.publicKeyBase58],
    });
    await expect(
      badAttestations.update({
        agentId: "atlas",
        wallet: atlas.keypair.publicKey,
        capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
        commitment,
        active: true,
        checkAllowed: async () => true,
      }),
    ).rejects.toThrow("ATTESTER_KEY_NOT_AUTHORIZED");

    // 2. Authorized attester issues revision 1
    const goodAttestations = createAttestations({
      db: dbMock,
      rpc: mockRpc,
      signer: attester,
      ttl: 1800,
      renewal: 600,
      forbiddenSigners: [atlas.publicKeyBase58],
    });

    const first = await goodAttestations.update({
      agentId: "atlas",
      wallet: atlas.keypair.publicKey,
      capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
      commitment,
      active: true,
      checkAllowed: async () => true,
    });
    expect(first.state?.revision).toBe(1n);
    expect(first.state?.active).toBe(true);
    expect(sentTxCount).toBe(1);

    // 3. Calling update again while remaining lifetime > renewal (600s) MUST NOT send unnecessary Solana txs
    const noop = await goodAttestations.update({
      agentId: "atlas",
      wallet: atlas.keypair.publicKey,
      capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
      commitment,
      active: true,
      checkAllowed: async () => true,
    });
    expect(noop.signature).toBeNull();
    expect(sentTxCount).toBe(1);

    // 4. Expiry enforcement
    expect(
      matchesAttestation(
        first.state,
        atlas.publicKeyBase58,
        AGENT_CAPABILITY_BITS.CREATE,
        commitment,
        chainUnix + 1800,
      ),
    ).toBe(false);

    // 5. Revocation propagation increments revision to 2 and sets active = false
    chainUnix += 10;
    const revoked = await goodAttestations.update({
      agentId: "atlas",
      wallet: atlas.keypair.publicKey,
      capabilityMask: AGENT_CAPABILITY_BITS.CREATE,
      commitment: null,
      active: false,
      checkAllowed: async () => true,
    });
    expect(revoked.state?.revision).toBe(2n);
    expect(revoked.state?.active).toBe(false);
    expect(sentTxCount).toBe(2);
  });
});

describe("Part 08 — Least-privilege capability matrix, Keeper, revocation & Part 07 workflow gating", () => {
  it("keeps seven-hour verification freshness on the scheduled cadence and respects a short attestation profile", () => {
    expect(parseTrustConfig({})).toMatchObject({ maxAge: 25_200, ttl: 57_600, renewal: 28_800 });
    expect(parseTrustConfig({ AGENT_VERIFICATION_MAX_AGE_SECONDS: "900" }).maxAge).toBe(25_200);
    expect(parseTrustConfig({ AGENT_VERIFICATION_MAX_AGE_SECONDS: "900", AGENT_ATTESTATION_TTL_SECONDS: "1800" }).maxAge)
      .toBe(900);
  });

  it("enforces exact capability matrix across all 7 execution agents and denies supporting services", async () => {
    const derived = deriveAllExecutionAgentPublicKeys(TEST_SEED_BASE64, 1);
    const cardsById = new Map<string, string>();
    const dbRows = [];

    for (const d of derived) {
      const card = buildAgentCardV1({
        agent: d.agent,
        solanaPublicKey: d.publicKeyBase58,
        derivationVersion: 1,
        appOrigin: "http://localhost:3000",
      });
      const serialized = serializeAgentCardV1(card);
      const sha = await hashAgentCardBytes(serialized);
      cardsById.set(d.agentId, serialized);
      dbRows.push({
        id: d.agentId,
        name: d.agent.name,
        kind: "execution_agent",
        roleLabel: d.agent.roleLabel,
        capability: d.agent.capability,
        capabilityMask: d.agent.capabilityMask,
        derivationIndex: d.index,
        derivationVersion: 1,
        solanaPublicKey: d.publicKeyBase58,
        cardVersion: "v1",
        cardUrl: buildAgentCardUrl("http://localhost:3000", d.agentId),
        cardSha256: sha,
        concordiumStatus: "UNREGISTERED",
        concordiumRegistry: "<12802,0>",
        concordiumTokenId: null,
        concordiumVerifiedAt: null,
        active: true,
      });
    }

    const boot = await verifyAgentBootIntegrity({
      masterSeedBase64: TEST_SEED_BASE64,
      derivationVersion: 1,
      autonomousExecutionEnabled: false,
      allowPreBootstrapShell: false,
      dbAgents: dbRows,
      cardFilesByAgentId: cardsById,
      manifest: null,
    });
    expect(boot.mode).toBe("verified_ready");

    const activityEvents: Array<{ type: string; agentId?: string }> = [];
    const agentMap = new Map(dbRows.map((r) => [r.id, { ...r }]));

    const dbStub = {
      prisma: {
        agent: {
          findUnique: async ({ where }: { where: { id: string } }) =>
            agentMap.get(where.id) ?? null,
          findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
            const found = agentMap.get(where.id);
            if (!found) throw new Error("Not found");
            return found;
          },
          updateMany: async ({
            where,
            data,
          }: {
            where: { id: string };
            data: Record<string, unknown>;
          }) => {
            const existing = agentMap.get(where.id);
            if (!existing) return { count: 0 };
            agentMap.set(where.id, { ...existing, ...data } as typeof existing);
            return { count: 1 };
          },
          findMany: async () =>
            [...agentMap.values()].map((r) => ({ ...r, trustVerifications: [] })),
        },
        activityEvent: {
          create: async ({ data }: { data: { type: string; agentId?: string } }) => {
            activityEvents.push(data);
            return data;
          },
        },
        $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn(dbStub.prisma),
      },
      directPool: {
        connect: async () => ({
          query: async () => ({ rows: [{ locked: true }] }),
          release: () => undefined,
        }),
      },
    } as unknown as MurmurDatabase;

    const runtimeCfg = parseRuntimeConfig({
      APP_ENV: "devnet",
      SOLANA_NETWORK: "devnet",
      NEXT_PUBLIC_APP_STAGE: "qa",
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      ORBITFLARE_RPC_URL: "https://devnet.rpc.example",
      DATABASE_URL:
        "postgresql://u:p@ep-test-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require",
      DATABASE_URL_UNPOOLED:
        "postgresql://u:p@ep-test.us-east-2.aws.neon.tech/neondb?sslmode=require",
      AGENT_MASTER_SEED: TEST_SEED_BASE64,
    });

    const keeper = createKeeper({
      db: dbStub,
      runtime: runtimeCfg,
      boot,
      env: { CONCORDIUM_OWNER_ACCOUNT: OTHER_CONCORDIUM_OWNER },
    });

    // Atlas cannot TRADE, FUND, or VOTE
    await expect(keeper.verifyCapability("atlas", "TRADE")).rejects.toThrow(
      "AGENT_CAPABILITY_DENIED",
    );
    await expect(keeper.verifyCapability("mint", "CREATE")).rejects.toThrow(
      "AGENT_CAPABILITY_DENIED",
    );
    // Oracle agents cannot TRADE (conflict-of-interest rule)
    await expect(
      keeper.verifyCapability("oracle-alpha", "TRADE"),
    ).rejects.toThrow("AGENT_CAPABILITY_DENIED");
    // Supporting citizens cannot hold signing capabilities
    for (const svc of SUPPORTING_CITIZENS) {
      await expect(keeper.verifyCapability(svc.id, "CREATE")).rejects.toThrow(
        "EXECUTION_AGENT_REQUIRED",
      );
    }
    expect(
      activityEvents.some((e) => e.type === "AGENT_CAPABILITY_DENIED"),
    ).toBe(true);

    // Local operator disable sets OPERATOR_DISABLED and blocks capability immediately
    const disabledSummary = await keeper.disable("bull", "Risk policy review");
    expect(disabledSummary.lifecycleState).toBe("OPERATOR_DISABLED");
    expect(disabledSummary.badgeStatus).toBe("revoked");
    expect(disabledSummary.dimensions.revocationSource).toBe("LOCAL_OPERATOR");
    expect(disabledSummary.dimensions.executionEligible).toBe(false);
    await expect(keeper.verifyCapability("bull", "TRADE")).rejects.toThrow(
      "AGENT_CAPABILITY_DENIED",
    );
  });

  it("rejects stale blocked Part 07 proposals instead of resuming expired events when trust later clears", async () => {
    const baseNow = new Date("2026-12-01T09:02:00.000Z");
    const wfConfig = parseWorkflowConfig({ DISCOVERY_CRYPTO_ASSETS: "SOL/USD" });
    const coinbase = createCoinbaseProvider(["SOL/USD"], async (target) => {
      const url = new URL(String(target));
      const open = Date.parse(url.searchParams.get("start")!) / 1000;
      return new Response(`[[${open},1,2,1,150.25,1]]`);
    });
    const discovered = (await coinbase.discoverEvents(baseNow))[0]!;

    // Simulate a task that was BLOCKED at AWAITING_AUTHORIZATION due to AGENT_TRUST_MISSING_OR_STALE
    let clock = new Date(Date.parse(discovered.tradingEndAtUtc) + 5_000); // Past tradingEndAtUtc!
    let taskRow = {
      id: "blocked-task-1",
      jobName: MURMUR_QUEUES.MARKET_PIPELINE,
      agentId: "keeper",
      status: "BLOCKED",
      payloadJson: { stage: "qa", sourceEventId: "src-1" },
      resultJson: {
        proposalId: "prop-1",
        resume: "AWAITING_AUTHORIZATION",
      },
      scheduledFor: baseNow,
      startedAt: baseNow,
      updatedAt: baseNow,
      attempts: 0,
      lastError: "AGENT_TRUST_MISSING_OR_STALE",
    };
    let released = false;

    const prismaStub = {
      agentTask: {
        findUnique: async () => ({ ...taskRow }),
        updateMany: async ({ data }: { data: Partial<typeof taskRow> }) => {
          taskRow = { ...taskRow, ...data };
          return { count: 1 };
        },
        update: async ({ data }: { data: Partial<typeof taskRow> }) => {
          taskRow = { ...taskRow, ...data };
        },
      },
      sourceEvent: {
        findUniqueOrThrow: async () => ({
          rawPayloadJson: discovered,
          tradingEndAtUtc: new Date(discovered.tradingEndAtUtc),
        }),
      },
      marketProposal: {
        updateMany: async () => ({ count: 1 }),
      },
      agentDecision: {
        create: async () => ({}),
      },
      activityEvent: {
        upsert: async () => ({}),
      },
      $transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb(prismaStub),
    };

    const financeStub: FinancialWorkflow = {
      authorize: vi.fn(),
      reserve: vi.fn(),
      create: vi.fn(),
      fund: vi.fn(),
      publish: vi.fn(),
      reconcile: vi.fn(),
      releaseUnspent: async () => {
        released = true;
      },
    };

    const workflow = createMarketWorkflow({
      db: { prisma: prismaStub } as unknown as MurmurDatabase,
      config: wfConfig,
      stage: "qa",
      finance: financeStub,
      model: null,
      now: () => clock,
    });

    await workflow.run(taskRow.id);
    expect(taskRow.status).toBe("REJECTED");
    expect(taskRow.lastError).toBe("EVENT_TOO_LATE");
    expect(released).toBe(true);
    expect(financeStub.authorize).not.toHaveBeenCalled();
    expect(financeStub.create).not.toHaveBeenCalled();
  });
});

describe("Part 08 — External agent single-use signed challenges, Admin API & badge states", () => {
  it("verifies Ed25519 challenge signatures, rejects replays/expiry/wrong-wallet, and grants zero capabilities", async () => {
    const rows = new Map<
      string,
      {
        nonce: string;
        wallet: string;
        domain: string;
        operation: string;
        solanaNetwork: string;
        deploymentId: string;
        canonicalMessage: string;
        issuedAt: Date;
        expiresAt: Date;
        consumedAt: Date | null;
      }
    >();

    let currentNow = new Date("2026-12-06T10:00:00.000Z");
    const dbStub = {
      prisma: {
        agentVerificationChallenge: {
          create: async ({ data }: { data: (typeof rows extends Map<string, infer V> ? V : never) }) => {
            rows.set(data.nonce, { ...data, consumedAt: null });
            return data;
          },
          findUnique: async ({ where }: { where: { nonce: string } }) =>
            rows.get(where.nonce) ?? null,
          updateMany: async ({
            where,
            data,
          }: {
            where: { nonce: string; wallet: string; consumedAt: null; expiresAt: { gt: Date } };
            data: { consumedAt: Date };
          }) => {
            const existing = rows.get(where.nonce);
            if (
              !existing ||
              existing.wallet !== where.wallet ||
              existing.consumedAt !== null ||
              existing.expiresAt <= where.expiresAt.gt
            ) {
              return { count: 0 };
            }
            existing.consumedAt = data.consumedAt;
            return { count: 1 };
          },
        },
      },
    } as unknown as MurmurDatabase;

    const service = createVerificationChallengeService({
      db: dbStub,
      expectedOrigin: "https://murmur-qa.vercel.app",
      ttlSeconds: 300,
      now: () => currentNow,
    });

    const externalWallet = Keypair.generate();
    const challenge = await service.issueChallenge({
      wallet: externalWallet.publicKey.toBase58(),
    });
    expect(challenge.domain).toBe("murmur-qa.vercel.app");
    expect(challenge.solanaNetwork).toBe("devnet");

    // Wrong wallet signature fails
    const attacker = Keypair.generate();
    await expect(
      service.verifySignedChallenge({
        nonce: challenge.nonce,
        wallet: externalWallet.publicKey.toBase58(),
        signature: signMessageWithKeypair(attacker, challenge.canonicalMessage),
      }),
    ).rejects.toThrow("CHALLENGE_SIGNATURE_INVALID");

    // Wrong domain fails
    await expect(
      service.verifySignedChallenge({
        nonce: challenge.nonce,
        wallet: externalWallet.publicKey.toBase58(),
        signature: signMessageWithKeypair(
          externalWallet,
          challenge.canonicalMessage,
        ),
        domain: "evil.example.com",
      }),
    ).rejects.toThrow("CHALLENGE_DOMAIN_MISMATCH");

    // Valid signature succeeds ONCE and grants ZERO capabilities
    const verified = await service.verifySignedChallenge({
      nonce: challenge.nonce,
      wallet: externalWallet.publicKey.toBase58(),
      signature: signMessageWithKeypair(
        externalWallet,
        challenge.canonicalMessage,
      ),
    });
    expect(verified.verifiedWalletControl).toBe(true);
    expect(verified.concordiumVerified).toBe(false);
    expect(verified.capabilitiesGranted).toEqual([]);

    // Immediate replay of the exact same signed challenge MUST fail closed
    await expect(
      service.verifySignedChallenge({
        nonce: challenge.nonce,
        wallet: externalWallet.publicKey.toBase58(),
        signature: signMessageWithKeypair(
          externalWallet,
          challenge.canonicalMessage,
        ),
      }),
    ).rejects.toThrow("CHALLENGE_ALREADY_CONSUMED");

    // Expired challenge MUST fail closed
    const expiring = await service.issueChallenge({
      wallet: externalWallet.publicKey.toBase58(),
    });
    currentNow = new Date(currentNow.getTime() + 301_000);
    await expect(
      service.verifySignedChallenge({
        nonce: expiring.nonce,
        wallet: externalWallet.publicKey.toBase58(),
        signature: signMessageWithKeypair(
          externalWallet,
          expiring.canonicalMessage,
        ),
      }),
    ).rejects.toThrow("CHALLENGE_EXPIRED");
  });

  it("protects /api/admin/* with constant-time secret auth and maps all badge & queue helpers deterministically", async () => {
    expect(AGENT_REGISTRATION_PRIORITY).toEqual([
      "atlas",
      "mint",
      "oracle-alpha",
      "oracle-beta",
      "oracle-gamma",
      "bull",
      "bear",
    ]);
    expect(
      buildTrustJobDedupeKey({ action: "attest", agentId: "atlas", revision: 3 }),
    ).toBe("agent:attest:atlas:3");
    expect(computeTrustRetryDelayMs(1, () => 250)).toBe(5_250);
    expect(computeTrustRetryDelayMs(10, () => 0)).toBe(160_000);

    expect(
      deriveAgentBadgeStatus({
        state: "VERIFIED_ACTIVE",
        kind: "execution_agent",
        attestationExpiresAtUtc: "2099-01-01T00:00:00.000Z",
        nowMs: Date.parse("2026-12-06T00:00:00.000Z"),
      }),
    ).toBe("verified");
    expect(
      deriveAgentBadgeStatus({
        state: "VERIFIED_ACTIVE",
        kind: "execution_agent",
        attestationExpiresAtUtc: "2026-12-05T00:00:00.000Z",
        nowMs: Date.parse("2026-12-06T00:00:00.000Z"),
      }),
    ).toBe("expired");
    expect(
      deriveAgentBadgeStatus({ state: "REVOKED", kind: "execution_agent" }),
    ).toBe("revoked");
    expect(
      deriveAgentBadgeStatus({
        state: "NOT_APPLICABLE_SERVICE",
        kind: "supporting_service",
      }),
    ).toBe("service");

    const summary = buildPublicAgentTrustSummary({
      agentRow: {
        id: "atlas",
        kind: "execution_agent",
        capabilityMask: 1,
        solanaPublicKey: Keypair.generate().publicKey.toBase58(),
        cardVersion: "v1",
        cardUrl: "http://localhost:3000/agents/atlas/v1/agent-card.json",
        cardSha256: "a".repeat(64),
        concordiumStatus: "UNREGISTERED",
        concordiumRegistry: "<12802,0>",
        concordiumTokenId: null,
        concordiumVerifiedAt: null,
        active: true,
      },
      latestVerification: null,
      maxAgeSeconds: 300,
      ownerConfigured: false,
      appOrigin: "http://localhost:3000",
    });
    expect(summary.dimensions.executionEligible).toBe(false);
    expect(summary.dimensions.cardStatus).toBe("LOCAL_ONLY");
    expect(summary.dimensions.blockingReason).toBe("CARD_DEPLOY_PENDING");

    // Admin route auth enforcement
    const runtimeCfg = parseRuntimeConfig({
      APP_ENV: "devnet",
      SOLANA_NETWORK: "devnet",
      NEXT_PUBLIC_APP_STAGE: "qa",
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      ORBITFLARE_RPC_URL: "https://devnet.rpc.example",
      DATABASE_URL:
        "postgresql://u:p@ep-test-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require",
      DATABASE_URL_UNPOOLED:
        "postgresql://u:p@ep-test.us-east-2.aws.neon.tech/neondb?sslmode=require",
    });
    const dbStub = {
      pingPooled: async () => ({ ok: true, latencyMs: 1 }),
      pingDirect: async () => ({ ok: true, latencyMs: 1 }),
      prisma: {
        agent: { count: async () => 12, findMany: async () => [] },
        transactionIntent: { findMany: async () => [] },
      },
    } as unknown as MurmurDatabase;

    const bootLocked = {
      mode: "pre_bootstrap_shell" as const,
      ready: false,
      signingEnabled: false,
      schedulingEnabled: false,
      derivationVersion: 1,
      checkedAtUtc: new Date().toISOString(),
      agents: [],
      mismatches: [],
    };
    const secret = "super-secret-admin-token-for-part08-tests";
    const keeper = createKeeper({
      db: dbStub,
      runtime: runtimeCfg,
      boot: bootLocked,
      env: { ADMIN_API_SECRET: secret },
    });
    const app = createRuntimeApp({
      config: runtimeCfg,
      db: dbStub,
      keeper,
      probes: {
        getOrbitFlareStatus: async () => ({ ok: true, genesisMatch: true }),
        getSchedulerStatus: async () => ({
          started: true,
          schema: "pgboss",
          schemaVersion: 1,
          autonomousSchedulesEnabled: false,
          registeredQueues: [],
        }),
        getBootAssertion: () => bootLocked,
      },
    });

    const unauth = await app.request("/api/admin/trust/status");
    expect(unauth.status).toBe(401);

    const wrong = await app.request("/api/admin/trust/status", {
      headers: { Authorization: "Bearer wrong-secret-value-12345" },
    });
    expect(wrong.status).toBe(401);

    const ok = await app.request("/api/admin/trust/status", {
      headers: { Authorization: `Bearer ${secret}` },
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { concordiumNetwork: string; agents: unknown[] };
    expect(body.concordiumNetwork).toBe("testnet");
    expect(body.agents).toHaveLength(7);
  });
});
