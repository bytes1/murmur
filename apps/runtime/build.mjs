import { build } from "esbuild";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..", "..");

await build({
  entryPoints: [resolve(import.meta.dirname, "src", "server.ts")],
  outfile: resolve(import.meta.dirname, "dist", "server.mjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  banner: {
    js: 'import { createRequire as __murmurCreateRequire } from "node:module"; const require = __murmurCreateRequire(import.meta.url);',
  },
  // Keep ONLY direct runtime dependencies external so pnpm strict node_modules resolves
  // cleanly on both Windows and Railway Linux without missing transitive hoisted packages.
  external: [
    "pg",
    "pg-boss",
    "hono",
    "@hono/node-server",
    "@concordium/web-sdk",
    "@concordium/web-sdk/nodejs",
    "@concordium/web-sdk/transactions",
    "@x402/core",
    "@x402/concordium",
    "inngest",
    "inngest/next",
    "inngest/hono",
    "zod",
    "bufferutil",
    "utf-8-validate",
  ],
  alias: {
    "@murmur/core": resolve(root, "packages/core/src/index.ts"),
    "@murmur/database": resolve(root, "packages/database/src/index.ts"),
    "@murmur/market-engine": resolve(root, "packages/market-engine/src/index.ts"),
    "@murmur/solana/client": resolve(root, "packages/solana/src/client/index.ts"),
    "@murmur/solana/server": resolve(root, "packages/solana/src/server/index.ts"),
    "@murmur/concordium": resolve(root, "packages/concordium/src/index.ts"),
    "@murmur/oracle": resolve(root, "packages/oracle/src/index.ts"),
    "@murmur/data-providers": resolve(root, "packages/data-providers/src/index.ts"),
  },
});

console.log("Built apps/runtime/dist/server.mjs");
