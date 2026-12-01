import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@murmur/core": resolve(__dirname, "packages/core/src/index.ts"),
      "@murmur/market-engine": resolve(
        __dirname,
        "packages/market-engine/src/index.ts",
      ),
      "@murmur/solana/client": resolve(
        __dirname,
        "packages/solana/src/client/index.ts",
      ),
      "@murmur/solana/server": resolve(
        __dirname,
        "packages/solana/src/server/index.ts",
      ),
      "@murmur/oracle": resolve(__dirname, "packages/oracle/src/index.ts"),
      "@murmur/database": resolve(__dirname, "packages/database/src/index.ts"),
      "@murmur/concordium": resolve(
        __dirname,
        "packages/concordium/src/index.ts",
      ),
      "@murmur/data-providers": resolve(
        __dirname,
        "packages/data-providers/src/index.ts",
      ),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "packages/**/tests/**/*.test.ts"],
  },
});
