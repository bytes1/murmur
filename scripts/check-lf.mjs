import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.cwd();
const IGNORED_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "dist",
  "target",
  ".anchor",
]);

function walk(dir, results = []) {
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, results);
    } else if (extname(full) === ".sh") {
      results.push(full);
    }
  }
  return results;
}

const shellFiles = walk(ROOT);
const failures = [];

for (const file of shellFiles) {
  const buf = readFileSync(file);
  if (buf.includes(0x0d)) {
    failures.push(file);
  }
}

if (shellFiles.length === 0) {
  console.error("ERROR: No .sh files found to verify.");
  process.exit(1);
}

if (failures.length > 0) {
  console.error("ERROR: CRLF line endings detected in shell scripts:");
  for (const f of failures) {
    console.error(`  - ${f}`);
  }
  process.exit(1);
}

console.log(`OK: Verified LF-only line endings in ${shellFiles.length} shell script(s).`);
