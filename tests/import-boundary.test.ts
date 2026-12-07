import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..");

function walkFiles(dir: string, exts: Set<string>, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (
      entry === "node_modules" ||
      entry === ".next" ||
      entry === "dist" ||
      entry === ".git"
    ) {
      continue;
    }
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.has(extname(full))) {
      out.push(full);
    }
  }
  return out;
}

describe("Browser/server import boundary & workspace hygiene (section 2.1)", () => {
  it("exposes only ./client and ./server on @murmur/solana with no mixed root barrel", () => {
    const pkg = JSON.parse(
      readFileSync(join(ROOT, "packages/solana/package.json"), "utf8"),
    ) as {
      main?: string;
      exports?: Record<string, string>;
    };

    expect(pkg.main).toBeUndefined();
    expect(pkg.exports).toBeDefined();
    expect(Object.keys(pkg.exports ?? {}).sort()).toEqual([
      "./client",
      "./server",
    ]);
  });

  it("ensures apps/web has no src/ directory conflict and transpiles browser-safe workspace packages", () => {
    expect(existsSync(join(ROOT, "apps/web/src"))).toBe(false);
    expect(existsSync(join(ROOT, "apps/web/app"))).toBe(true);

    const nextConfig = readFileSync(
      join(ROOT, "apps/web/next.config.ts"),
      "utf8",
    );
    for (const pkgName of [
      "@murmur/core",
      "@murmur/market-engine",
      "@murmur/solana",
      "@murmur/oracle",
    ]) {
      expect(nextConfig).toContain(`"${pkgName}"`);
    }
  });

  it("forbids server-only imports, Node built-ins, and secret env vars in browser-reachable code", () => {
    const browserDirs = [
      join(ROOT, "apps/web/app"),
      join(ROOT, "apps/web/components"),
      join(ROOT, "apps/web/features"),
      join(ROOT, "apps/web/hooks"),
      join(ROOT, "apps/web/lib"),
      join(ROOT, "packages/core/src"),
      join(ROOT, "packages/market-engine/src"),
      join(ROOT, "packages/solana/src/client"),
      join(ROOT, "packages/oracle/src"),
    ];

    const forbiddenPatterns: Array<{ label: string; pattern: RegExp }> = [
      {
        label: "@murmur/solana/server import",
        pattern: /from\s+["']@murmur\/solana\/server["']/,
      },
      {
        label: "mixed @murmur/solana root import",
        pattern: /from\s+["']@murmur\/solana["']/,
      },
      {
        label: "@murmur/database import",
        pattern: /from\s+["']@murmur\/database["']/,
      },
      {
        label: "@murmur/concordium import",
        pattern: /from\s+["']@murmur\/concordium["']/,
      },
      {
        label: "@murmur/data-providers import",
        pattern: /from\s+["']@murmur\/data-providers["']/,
      },
      {
        label: "@murmur/runtime import",
        pattern: /from\s+["']@murmur\/runtime["']/,
      },
      {
        label: "Node built-in fs/crypto/child_process import",
        pattern:
          /from\s+["'](?:node:)?(?:fs|fs\/promises|crypto|child_process|net|tls|dgram)["']/,
      },
      {
        label: "@x402/* import in browser code",
        pattern: /from\s+["']@x402\/(?:concordium|core)/,
      },
      {
        label: "inngest import in browser code",
        pattern: /from\s+["']inngest(?:\/[^"']*)?["']/,
      },
      {
        label: "Server-only secret env reference",
        pattern:
          /\b(?:ORBITFLARE_RPC_URL|AGENT_MASTER_SEED|TREASURY_PRIVATE_KEY|ATTESTER_PRIVATE_KEY|SETTLEMENT_PRIVATE_KEY|ADMIN_API_SECRET|INNGEST_SIGNING_KEY|INNGEST_EVENT_KEY|ATLAS_CONCORDIUM_WALLET_EXPORT_JSON|X402_SPONSOR_WALLET_EXPORT_JSON|DATABASE_URL|DATABASE_URL_UNPOOLED)\b/,
      },
    ];

    const violations: string[] = [];
    const tsExts = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]);

    for (const dir of browserDirs) {
      for (const file of walkFiles(dir, tsExts)) {
        const rel = relative(ROOT, file).replace(/\\/g, "/");
        // Next.js App Router server-only Route Handlers under apps/web/app/api/**/route.ts
        // are strictly isolated on Node.js and validated separately below.
        if (/^apps\/web\/app\/api\/(?:.+\/)?route\.ts$/.test(rel)) {
          continue;
        }
        const content = readFileSync(file, "utf8");
        for (const { label, pattern } of forbiddenPatterns) {
          if (pattern.test(content)) {
            violations.push(`${rel}: forbidden ${label}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("ensures every Next.js API route handler under apps/web/app/api is strictly server-only Node.js", () => {
    const apiDir = join(ROOT, "apps/web/app/api");
    if (!existsSync(apiDir)) return;
    const files = walkFiles(apiDir, new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]));
    expect(files.length).toBeGreaterThanOrEqual(1);
    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      expect(rel).toMatch(/^apps\/web\/app\/api\/(?:.+\/)?route\.ts$/);
      const content = readFileSync(file, "utf8");
      expect(content).toContain('import "server-only"');
      expect(content).toContain('export const runtime = "nodejs"');
      expect(content).not.toMatch(/["']use client["']/);
    }
  });

  it("verifies all WSL shell scripts use LF-only line endings", () => {
    const shFiles = walkFiles(join(ROOT, "scripts"), new Set([".sh"]));
    expect(shFiles.length).toBeGreaterThanOrEqual(2);
    for (const file of shFiles) {
      const bytes = readFileSync(file);
      expect(bytes.includes(0x0d), `${file} contains CR bytes`).toBe(false);
    }
  });

  it("validates any committed static Agent Cards strictly against schema and manifest (zero placeholders)", async () => {
    const { AgentCardsManifestSchema, AgentCardV1Schema, hashAgentCardBytes } =
      await import("@murmur/core");
    const publicAgentsDir = join(ROOT, "apps/web/public/agents");
    if (!existsSync(publicAgentsDir)) return;
    const cards = walkFiles(publicAgentsDir, new Set([".json"]));
    if (cards.length === 0) return;

    const manifestPath = join(
      ROOT,
      "packages/core/src/agents/cards-manifest.json",
    );
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = AgentCardsManifestSchema.parse(
      JSON.parse(readFileSync(manifestPath, "utf8")),
    );
    const byId = new Map(manifest.entries.map((e) => [e.agentId, e]));

    for (const cardPath of cards) {
      const raw = readFileSync(cardPath, "utf8");
      expect(raw).not.toMatch(/PLACEHOLDER|REPLACE_ME|TODO/i);
      const json = JSON.parse(raw) as { schema?: string; agentId?: string; receivingAccount?: string; network?: string; service?: string; version?: string; capability?: string; endpoint?: string; solana?: unknown };
      if (json.schema === "murmur.service-card.v1") {
        expect(json.agentId).toBe("sage");
        expect(json.solana).toBeUndefined();
        expect(json.receivingAccount).toMatch(/^[1-9A-HJ-NP-Za-km-z]{45,60}$/);
        expect(json.network).toBe("ccd:4221332d34e1694168c2a0c0b3fd0f27");
        expect(json.capability).toBe("SERVICE_PROVIDE");
        continue;
      }
      const parsed = AgentCardV1Schema.parse(json);
      const sha = await hashAgentCardBytes(raw);
      const entry = byId.get(parsed.agentId);
      expect(entry).toBeDefined();
      expect(entry?.sha256Hex).toBe(sha);
      expect(entry?.solanaPublicKey).toBe(parsed.solana.publicKey);
    }
  });
});
