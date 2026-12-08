import { createHash, randomBytes } from "node:crypto";
import {
  allowedCardUrl, readPublicCard, signCis8CanonicalBytes, TrustFault, verifyEd25519MessageSignature,
} from "@murmur/concordium";
import { EXECUTION_AGENTS } from "@murmur/core";
import { deriveSolanaKeypairFromMasterSeed } from "@murmur/solana/server";
import { z } from "zod";
import type { Keeper } from "../agents/keeper";
import type { BootAssertionResult } from "../agents/boot-assertions";
import type { RuntimeConfig } from "../config";
import { CommerceError, purchaseConfig, SAGE_SERVICE, type CommerceConfig } from "./config";

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const sourceEventIdSchema = z.string().regex(/^(source:[0-9a-f]{64}|[a-zA-Z0-9_-]{1,90})$/);
export const resourceBody = z.object({ sourceEventId: sourceEventIdSchema, requestId: digestSchema }).strict();
export const SAGE_CARD_SCHEMA = "murmur.service-card.v1";
export const AUTH_HEADER = "Murmur-Service-Proof";
const proofSchema = z.object({ nonce: z.string().regex(/^[a-f0-9]{48}$/), issued: z.number().int(),
  expires: z.number().int(), signature: z.string().regex(/^[a-f0-9]{128}$/) }).strict();
export const sageServiceCardSchema = z.object({
  schema: z.literal(SAGE_CARD_SCHEMA), agentId: z.literal("sage"), network: z.literal(SAGE_SERVICE.network),
  receivingAccount: z.string().max(60), service: z.literal(SAGE_SERVICE.id), version: z.literal(SAGE_SERVICE.version),
  capability: z.literal("SERVICE_PROVIDE"), endpoint: z.literal(SAGE_SERVICE.endpoint),
}).strict();

function message(config: CommerceConfig, body: z.infer<typeof resourceBody>, nonce: string, issued: number, expires: number,
  bodyHash: string, paymentDigest: string | null) {
  return Buffer.from(JSON.stringify([
    "murmur:agent-service-request:v1", config.origin, "POST", SAGE_SERVICE.endpoint,
    SAGE_SERVICE.network, SAGE_SERVICE.buyerAgentId, SAGE_SERVICE.providerAgentId, SAGE_SERVICE.id,
    SAGE_SERVICE.version, body.requestId, body.sourceEventId, bodyHash, paymentDigest, nonce, issued, expires,
  ]));
}

export function createCommerceIdentity(config: CommerceConfig, runtime: RuntimeConfig, keeper: Keeper, boot: BootAssertionResult) {
  const atlas = EXECUTION_AGENTS.find((role) => role.id === "atlas")!;
  function atlasSigner() {
    if (boot.mode !== "verified_ready" || !runtime.agentMasterSeedBase64 || atlas.derivationIndex === null) {
      throw new CommerceError("ATLAS_BOOT_IDENTITY_UNAVAILABLE");
    }
    const { keypair } = deriveSolanaKeypairFromMasterSeed(runtime.agentMasterSeedBase64, atlas.derivationIndex, runtime.agentDerivationVersion);
    return keypair;
  }

  async function verifyParticipants() {
    const selected = purchaseConfig(config);
    if (keeper.config.owner !== selected.payer) throw new CommerceError("ATLAS_PAYER_REGISTRY_OWNER_MISMATCH");
    const wallet = atlasSigner().publicKey.toBase58();
    // Keeper verifies the supplied wallet and the registration, owner, card and CIS-8 binding in one refresh.
    const identity = await keeper.verifyAgent("atlas", wallet);
    const reason = identity.dimensions.blockingReason;
    if (identity.lifecycleState === "UNAVAILABLE" && (reason === "REGISTRY_REQUEST_FAILED" || reason === "REGISTRY_UNAVAILABLE")) {
      throw new TrustFault(reason);
    }
    if (!identity.tokenId || identity.dimensions.registryStatus !== "ACTIVE" || identity.dimensions.ownerStatus !== "MATCHED" ||
        identity.dimensions.cardStatus !== "VERIFIED_DEPLOYED" || identity.dimensions.keyBindingStatus !== "BOUND_VERIFIED" ||
        identity.dimensions.revocationSource !== "NONE") throw new CommerceError("ATLAS_COMMERCE_IDENTITY_UNVERIFIED");
    if (!config.sageToken || !config.sageCardHash) throw new CommerceError("SAGE_REGISTRY_IDENTITY_REQUIRED");
    const cardUrl = allowedCardUrl(config.cardOrigin, { id: "sage", url: new URL("/agents/sage/v1/agent-card.json", config.cardOrigin).href });
    const sage = await keeper.registry.getAgentByToken(config.sageToken);
    if (!sage || sage.owner !== selected.recipient || sage.status !== "Active" ||
        sage.uri !== cardUrl.href || sage.cardHash !== config.sageCardHash) throw new CommerceError("SAGE_COMMERCE_IDENTITY_UNVERIFIED");
    const raw = await readPublicCard(cardUrl);
    if (sha256(raw) !== config.sageCardHash) throw new CommerceError("SAGE_CARD_HASH_MISMATCH");
    const card = sageServiceCardSchema.safeParse(JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(raw)));
    if (!card.success || card.data.receivingAccount !== selected.recipient) throw new CommerceError("SAGE_CARD_IDENTITY_MISMATCH");
    return { atlasToken: identity.tokenId, sageToken: sage.tokenId };
  }

  function sign(body: z.infer<typeof resourceBody>, rawBody: string, paymentHeader: string | null, time = Date.now()) {
    const keypair = atlasSigner();
    const nonce = randomBytes(24).toString("hex");
    const expires = time + 45_000;
    const bytes = message(config, body, nonce, time, expires, sha256(rawBody), paymentHeader ? sha256(paymentHeader) : null);
    const signature = signCis8CanonicalBytes({ secretKey: keypair.secretKey, expectedPublicKey: keypair.publicKey.toBytes(),
      canonicalBytes: bytes });
    return Buffer.from(JSON.stringify({ nonce, issued: time, expires, signature })).toString("base64url");
  }

  function verify(header: string | undefined, body: z.infer<typeof resourceBody>, rawBody: string, paymentHeader: string | null,
    time = Date.now()) {
    if (!header || header.length > 600 || !/^[A-Za-z0-9_-]+$/.test(header)) throw new CommerceError("SERVICE_PROOF_INVALID");
    try {
      const proof = proofSchema.parse(JSON.parse(Buffer.from(header, "base64url").toString("utf8")));
      if (proof.issued > time + 2000 || proof.expires <= time || proof.expires - proof.issued !== 45_000 ||
          !verifyEd25519MessageSignature({ publicKeyBytes: atlasSigner().publicKey.toBytes(),
            messageBytes: message(config, body, proof.nonce, proof.issued, proof.expires, sha256(rawBody), paymentHeader ? sha256(paymentHeader) : null),
            signatureBytes: Buffer.from(proof.signature, "hex") })) throw new Error();
      return { hash: sha256(proof.nonce), expiresAt: new Date(proof.expires) };
    } catch { throw new CommerceError("SERVICE_PROOF_INVALID"); }
  }
  return { sign, verify, verifyParticipants };
}
