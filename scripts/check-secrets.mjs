import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const IGNORED_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "dist",
  "target",
  ".anchor",
  "wallets",
]);

const IGNORED_FILES = new Set([".env.local", ".env.development.local", ".env.test.local"]);

const FORBIDDEN_FILES = [
  /^\.env$/,
  /^\.env\.(?!example$|local$|development\.local$|test\.local$).+$/,
  /-keypair\.json$/i,
  /\.pem$/i,
  /\.key$/i,
];

const SECRET_PATTERNS = [
  { name: "CoinGecko API key", regex: /\bCG-[A-Za-z0-9_-]{20,}\b/ },
  {
    name: "OrbitFlare API key in URL",
    regex: /orbitflare\.com[^\s"']*api_key=(?!YOUR_LICENSE_KEY\b|TEST_PLACEHOLDER_KEY\b)[A-Za-z0-9_-]{8,}/i,
  },
  { name: "OpenAI API key", regex: /\bsk-[A-Za-z0-9_-]{24,}\b/ },
  { name: "Google API key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "Private key PEM block", regex: /-----BEGIN (?:EC |RSA |OPENSSH )?PRIVATE KEY-----/ },
];

const findings = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const rel = relative(ROOT, full).replace(/\\/g, "/");
    const stat = statSync(full);

    if (stat.isDirectory()) {
      walk(full);
      continue;
    }

    if (IGNORED_FILES.has(entry)) continue;

    for (const pattern of FORBIDDEN_FILES) {
      if (pattern.test(entry)) {
        findings.push(`Forbidden secret/key file in workspace: ${rel}`);
      }
    }

    if (stat.size > 512 * 1024) continue;
    const text = readFileSync(full, "utf8");
    for (const { name, regex } of SECRET_PATTERNS) {
      if (regex.test(text)) {
        findings.push(`${name} detected in ${rel}`);
      }
    }
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error("ERROR: Secret hygiene check failed:");
  for (const item of findings) {
    console.error(`  - ${item}`);
  }
  process.exit(1);
}

console.log("OK: Secret hygiene scan passed with zero forbidden files or leaked credentials.");
