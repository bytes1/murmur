import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";

const runGit = (args, input) => {
  const result = spawnSync("git", args, { input, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.error || (result.status !== 0 && !(args[0] === "grep" && result.status === 1))) {
    throw new Error(`Git ${args[0]} could not be completed`);
  }
  return result.stdout;
};

const privateSettings = /^(?:ORBITFLARE_(?:RPC|WS)_URL|DATABASE_URL(?:_UNPOOLED)?|AGENT_MASTER_SEED|ADMIN_API_SECRET|INNGEST_(?:SIGNING|EVENT)_KEY|[A-Z_]+_WALLET_EXPORT_JSON|[A-Z_]+_PRIVATE_KEY|[A-Z_]+_API_KEY)$/;
const values = new Set();
function add(name, raw) {
  if (!privateSettings.test(name) || !raw) return;
  const value = raw.trim().replace(/^(['"])(.*)\1$/, "$2");
  if (value.length < 16 || /^(?:your_|example|placeholder|<)/i.test(value)) return;
  values.add(value);
  if (URL.canParse(value)) {
    const url = new URL(value);
    for (const fragment of [url.password, url.searchParams.get("api_key")]) {
      if (fragment && fragment.length >= 16) values.add(fragment);
    }
  }
}
for (const [name, value] of Object.entries(process.env)) add(name, value);
let localSources = 0;
for (const file of [".env", ".env.local", ".env.development.local", ".env.production.local", "apps/web/.env.local", "apps/runtime/.env.local"]) {
  if (!existsSync(file)) continue;
  localSources++;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) add(match[1], match[2]);
  }
}

const findings = new Set();
const forbiddenName = /(?:^\.env(?:\.(?!example$).+)?$|keypair\.json$|\.(?:pem|key)$)/i;
const patterns = [
  "-----BEGIN (OPENSSH |RSA |EC |ENCRYPTED )?PRIVATE KEY-----",
  "\\bsk-(proj-)?[A-Za-z0-9_-]{24,}\\b",
  "\\bAIza[A-Za-z0-9_-]{35}\\b",
  "\\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\\b",
  "postgres(ql)?://[^[:space:]@/:]+:npg_[A-Za-z0-9_]{8,}@",
].join("\n");
const revisions = runGit(["rev-list", "--all"]).trim().split(/\r?\n/).filter(Boolean);
for (let i = 0; i < revisions.length; i += 20) {
  const batch = revisions.slice(i, i + 20);
  for (const [flags, input] of [["-E", patterns], ["-F", Array.from(values).join("\n")]]) {
    if (!input) continue;
    const result = runGit(["grep", "-I", "-l", flags, "-f", "-", ...batch, "--"], `${input}\n`);
    for (const path of result.trim().split(/\r?\n/).filter(Boolean)) findings.add(`History credential match in ${path}`);
  }
}
for (const path of runGit(["log", "--all", "--format=", "--name-only", "--"]).split(/\r?\n/)) {
  if (path && forbiddenName.test(basename(path))) findings.add(`History private filename match in ${path}`);
}

let scanned = 0;
function scanArtifacts(path) {
  if (!existsSync(path)) return;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      scanArtifacts(child);
      continue;
    }
    if (!entry.isFile() || !/\.(?:env|[cm]?js|map|html|txt|json|log|rsc|css)$/i.test(entry.name)) continue;
    const data = readFileSync(child);
    scanned++;
    if (Array.from(values).some((value) => data.includes(value))) findings.add(`Artifact credential match in ${relative(".", child)}`);
  }
}

for (const path of ["apps/web/.next/static", "apps/web/.next/server/app", "apps/web/public", "apps/runtime/dist",
  "test-results/part13", "test-results/part14", "test-results/part15"]) scanArtifacts(path);
if (findings.size) {
  for (let finding of findings) {
    for (const value of values) finding = finding.replaceAll(value, "[redacted]");
    console.error(finding);
  }
  process.exitCode = 1;
} else {
  console.log(`Release secret scan completed for ${revisions.length} Git revisions and ${scanned} text artifacts (${localSources} local env files checked in memory).`);
}
