import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const STATIC_DIR = join(process.cwd(), "apps", "web", ".next", "static");

if (!existsSync(STATIC_DIR)) {
  console.error(
    `ERROR: Production static bundle not found at ${STATIC_DIR}. Run "pnpm build" first.`,
  );
  process.exit(1);
}

const FORBIDDEN_BUNDLE_STRINGS = [
  "MURMUR_SOLANA_SERVER_ONLY",
  "ORBITFLARE_RPC_URL",
  "AGENT_MASTER_SEED",
  "TREASURY_PRIVATE_KEY",
  "ATTESTER_PRIVATE_KEY",
  "SETTLEMENT_PRIVATE_KEY",
  "ADMIN_API_SECRET",
  "INNGEST_SIGNING_KEY",
  "INNGEST_EVENT_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "OPENAI_API_KEY",
  "COINGECKO_API_KEY",
  "x-cg-demo-api-key",
  "XAI_API_KEY",
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "ATLAS_CONCORDIUM_WALLET_EXPORT_JSON",
  "X402_SPONSOR_WALLET_EXPORT_JSON",
  "CONCORDIUM_REPUTATION_WALLET_EXPORT_JSON",
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "devnet.rpc.orbitflare.com",
];

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, files);
    } else if (extname(full) === ".js" || extname(full) === ".mjs") {
      files.push(full);
    }
  }
  return files;
}

const jsFiles = walk(STATIC_DIR);
const violations = [];

for (const file of jsFiles) {
  const content = readFileSync(file, "utf8");
  const rel = relative(process.cwd(), file).replace(/\\/g, "/");
  for (const token of FORBIDDEN_BUNDLE_STRINGS) {
    if (content.includes(token)) {
      violations.push(`${rel} contains forbidden server token "${token}"`);
    }
  }
}

if (jsFiles.length === 0) {
  console.error("ERROR: No JS chunks found in apps/web/.next/static.");
  process.exit(1);
}

if (violations.length > 0) {
  console.error("ERROR: Client bundle boundary scan failed:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `OK: Inspected ${jsFiles.length} production client JS chunk(s); zero server-only tokens or secrets found.`,
);
