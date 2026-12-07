import {
  CONCORDIUM_TESTNET_CONFIG as ccd, readPublicCard, solanaExternalKey, TrustFault, type ConcordiumRegistry, type RegistryAgent,
} from "@murmur/concordium";
import { Prisma, type MurmurDatabase } from "@murmur/database";
import { z } from "zod";
import { parseWalletPublicKey } from "../agents/challenges";
import { hash } from "./auth";

export const badgeUri = "https://docs.concordium.com/a2a-extensions/concordium-badge/v1";
export const registryId = `${ccd.caip2}:${ccd.cis8004Contract.index}.0`;
const bindingRegistry = `${ccd.caip2}:${ccd.cis8Contract.index}.0`;
export const tokenId = z.string().regex(/^(0|[1-9]\d{0,19})$/).refine((v) => BigInt(v) < 2n ** 64n);

function publicHttps(value: string) {
  if (value.length > 512 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.search && !url.hash &&
    /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) && !/\.(local|internal|localhost|test|example|invalid)$/i.test(url.hostname);
}
const endpoint = z.string().max(512).refine(publicHttps);
const version = z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[A-Za-z0-9.-]{1,24})?$/);
const text = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{C}]+$/u);
const identity = z.object({
  tokenAddress: z.string().max(150),
  owner: z.object({ account: z.string().max(120) }),
  contracts: z.object({ cis8004: z.string().max(120), cis8: z.string().max(120) }),
});
const card = z.object({
  type: z.literal("https://eips.ethereum.org/EIPS/eip-8004#registration-v1"),
  name: text(128), description: text(2048), image: endpoint, version,
  active: z.literal(true), x402Support: z.boolean(),
  services: z.array(z.object({ name: text(50), endpoint, version: text(40).optional() })).max(16),
  registrations: z.array(z.object({ agentId: z.number().int().safe().nonnegative(), agentRegistry: z.string().max(120) })).min(1).max(16),
  supportedInterfaces: z.array(z.object({ url: endpoint, protocolBinding: text(40), protocolVersion: text(40) })).min(1).max(12).optional(),
  capabilities: z.object({ extensions: z.array(z.object({ uri: z.string().max(400), params: z.unknown() })).max(16).optional() }).optional(),
  concordium: z.unknown().optional(),
  skills: z.array(z.object({ id: text(70), name: text(100), description: text(300), tags: z.array(text(40)).max(12) })).max(20).optional(),
});

export function parseAnchoredExternalCard(raw: Uint8Array, anchor: RegistryAgent) {
  if (!anchor.cardHash || raw.byteLength > 65_536 || hash(raw) !== anchor.cardHash) throw new TrustFault("EXTERNAL_CARD_HASH_MISMATCH");
  try {
    const parsed = card.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
    const badges = parsed.capabilities?.extensions?.filter(({ uri }) => uri === badgeUri) ?? [];
    if (badges.length > 1) throw new Error();
    const details = identity.parse(badges.length ? badges[0]?.params : parsed.concordium);
    if (details.tokenAddress !== `${ccd.caip2}/cis-2:${anchor.tokenAddress}` ||
        details.owner.account !== `${ccd.caip2}:${anchor.owner}` ||
        details.contracts.cis8004 !== registryId || details.contracts.cis8 !== bindingRegistry ||
        !parsed.registrations.some((item) => String(item.agentId) === anchor.tokenId && item.agentRegistry === registryId)) throw new Error();
    return { name: parsed.name, cardVersion: parsed.version, publicServices: parsed.services };
  } catch { throw new TrustFault("EXTERNAL_CARD_SCHEMA_OR_IDENTITY_INVALID"); }
}

type Profile = NonNullable<Awaited<ReturnType<MurmurDatabase["prisma"]["externalAgentProfile"]["findUnique"]>>>;
export const currentState = (profile: Pick<Profile, "status" | "checkedAt">, now = Date.now()) =>
  profile.status === "VERIFIED" && now - profile.checkedAt.getTime() > 15 * 60_000 ? "STALE" : profile.status;

export function createExternalIdentity({ db, registry, readCard = readPublicCard }: {
  db: MurmurDatabase["prisma"]; registry: Pick<ConcordiumRegistry, "lookup">; readCard?: typeof readPublicCard;
}) {
  const profiles = db.externalAgentProfile;
  const find = (wallet: string) => profiles.findUnique({ where: { stage_wallet: { stage: "qa", wallet } } });
  async function check(wallet: string, token: string, uri: string) {
    if (!publicHttps(uri)) throw new TrustFault("EXTERNAL_CARD_URL_INVALID");
    const firstParty = await db.agent.findFirst({ where: { solanaPublicKey: wallet }, select: { id: true } });
    if (firstParty) throw new TrustFault("FIRST_PARTY_WALLET_INELIGIBLE");
    const result = await registry.lookup(solanaExternalKey(parseWalletPublicKey(wallet).toBytes()), token);
    const anchor = result.registered;
    if (anchor?.status === "Revoked") throw new TrustFault("EXTERNAL_IDENTITY_REVOKED");
    if (!anchor || anchor.tokenId !== token || result.linked?.status !== "Active" ||
        result.linked.tokenId !== anchor.tokenId || result.linked.owner !== anchor.owner || result.bindingOwner !== anchor.owner ||
        anchor.uri !== uri || !anchor.cardHash) throw new TrustFault("EXTERNAL_REGISTRY_OR_BINDING_MISMATCH");
    const metadata = parseAnchoredExternalCard(await readCard(new URL(uri)), anchor);
    return { ...metadata, registryTokenId: token, registryBlock: result.blockHash, tokenAddress: anchor.tokenAddress,
      concordiumOwner: anchor.owner, cardUri: uri, cardSha256: anchor.cardHash,
      registeredAt: new Date(anchor.registeredAt), status: "VERIFIED", checkedAt: new Date() };
  }

  return {
    async refresh(wallet: string, token: string, uri: string, requireExisting = false) {
      const previous = await find(wallet);
      if (requireExisting && !previous) throw new TrustFault("EXTERNAL_PROFILE_REQUIRED");
      if (previous && previous.registryTokenId !== token) throw new TrustFault("EXTERNAL_PROFILE_TOKEN_CHANGED");
      try {
        const update = await check(wallet, token, uri);
        if (requireExisting && previous &&
            (previous.concordiumOwner !== update.concordiumOwner || previous.cardSha256 !== update.cardSha256)) {
          throw new TrustFault("EXTERNAL_PROFILE_REVERIFICATION_REQUIRED");
        }
        return await profiles.upsert({ where: { stage_wallet: { stage: "qa", wallet } }, update,
          create: { stage: "qa", wallet, ...update } });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new TrustFault("EXTERNAL_TOKEN_ALREADY_LINKED");
        if (previous && error instanceof TrustFault) {
          const state = error.code === "EXTERNAL_IDENTITY_REVOKED" ? "REVOKED" :
            ["EXTERNAL_REGISTRY_OR_BINDING_MISMATCH", "REGISTRY_TOKEN_MISSING", "EXTERNAL_CARD_HASH_MISMATCH",
              "EXTERNAL_PROFILE_REVERIFICATION_REQUIRED"].includes(error.code) ? "REVERIFICATION_REQUIRED" : null;
          if (state) await profiles.updateMany({ where: { id: previous.id, checkedAt: previous.checkedAt },
            data: { status: state, checkedAt: new Date() } });
        }
        throw error;
      }
    },
    async verifyCurrent(wallet: string) {
      const previous = await find(wallet);
      if (!previous) throw new TrustFault("EXTERNAL_PROFILE_REQUIRED");
      return this.refresh(wallet, previous.registryTokenId, previous.cardUri, true);
    },
  };
}
