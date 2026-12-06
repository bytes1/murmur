/**
 * Prepare Sage's immutable v1 Concordium service Agent Card (`murmur.service-card.v1`)
 * without introducing any Solana execution wallet or placeholder address.
 *
 * Usage (Windows CMD):
 *   pnpm.cmd --filter @murmur/runtime exec tsx ../../scripts/prepare-sage-card.ts --account <CONCORDIUM_BASE58_ACCOUNT> [--write]
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { AccountAddress } from "@concordium/web-sdk";
import { loadLocalEnvFallback } from "../apps/runtime/src/config";
import { SAGE_SERVICE } from "../apps/runtime/src/commerce/config";
import { SAGE_CARD_SCHEMA, sageServiceCardSchema } from "../apps/runtime/src/commerce/identity";

const REPO_ROOT = resolve(__dirname, "..");

function parseArgs(argv: readonly string[]) {
  let account: string | null = null;
  let write = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--account" && argv[i + 1]) {
      account = argv[i + 1]!;
      i += 1;
    } else if (argv[i] === "--write") {
      write = true;
    }
  }
  return { account, write };
}

function main() {
  const env = loadLocalEnvFallback(REPO_ROOT);
  const args = parseArgs(process.argv.slice(2));
  const rawAccount = args.account ?? env.SAGE_CONCORDIUM_RECEIVING_ACCOUNT?.trim() ?? "";
  if (!rawAccount) {
    console.error("ERROR: Provide --account <CONCORDIUM_BASE58_ACCOUNT> or set SAGE_CONCORDIUM_RECEIVING_ACCOUNT.");
    process.exit(1);
  }
  let normalizedAccount: string;
  try {
    normalizedAccount = AccountAddress.fromBase58(rawAccount).toString();
  } catch {
    console.error("ERROR: Invalid Concordium Base58 account address.");
    process.exit(1);
  }
  const card = sageServiceCardSchema.parse({
    schema: SAGE_CARD_SCHEMA,
    agentId: "sage",
    network: SAGE_SERVICE.network,
    receivingAccount: normalizedAccount,
    service: SAGE_SERVICE.id,
    version: SAGE_SERVICE.version,
    capability: "SERVICE_PROVIDE",
    endpoint: SAGE_SERVICE.endpoint,
  });
  const rawJson = `${JSON.stringify(card, null, 2)}\n`;
  const sha256Hex = createHash("sha256").update(rawJson, "utf8").digest("hex");
  const targetPath = resolve(REPO_ROOT, "apps/web/public/agents/sage/v1/agent-card.json");
  const appOrigin = new URL(env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").origin;
  const publicUrl = new URL("/agents/sage/v1/agent-card.json", appOrigin).href;

  if (args.write) {
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, rawJson, "utf8");
  }

  console.log(
    JSON.stringify(
      {
        written: args.write,
        path: targetPath,
        publicUrl,
        sha256Hex,
        envSnippet: {
          SAGE_CONCORDIUM_RECEIVING_ACCOUNT: normalizedAccount,
          SAGE_COMMERCE_CARD_SHA256: sha256Hex,
        },
        nextSteps: [
          "Commit and deploy apps/web/public/agents/sage/v1/agent-card.json to your public HTTPS Vercel origin.",
          "Register Sage's card URI and exact SHA-256 hash on Concordium TestNet CIS-8004 (<12802,0>) from the Sage receiving account.",
          "Set SAGE_CONCORDIUM_REGISTRY_TOKEN_ID to the minted token ID in Railway / .env.local.",
        ],
      },
      null,
      2,
    ),
  );
}

main();
