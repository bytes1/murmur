import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: [
      "app/**/*.{ts,tsx}",
      "components/**/*.{ts,tsx}",
      "features/**/*.{ts,tsx}",
      "hooks/**/*.{ts,tsx}",
      "lib/**/*.{ts,tsx}",
    ],
    ignores: ["app/api/**/route.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@murmur/solana",
              message:
                "Mixed root imports from @murmur/solana are forbidden. Use @murmur/solana/client in apps/web.",
            },
            {
              name: "@murmur/solana/server",
              message:
                "@murmur/solana/server is server-only and must never be imported in apps/web.",
            },
            {
              name: "@murmur/database",
              message:
                "@murmur/database is server-only and must never be imported in apps/web.",
            },
            {
              name: "@murmur/concordium",
              message:
                "@murmur/concordium is server-only and must never be imported in apps/web.",
            },
            {
              name: "@murmur/data-providers",
              message:
                "@murmur/data-providers is server-only and must never be imported in apps/web.",
            },
            {
              name: "@murmur/runtime",
              message:
                "@murmur/runtime is server-only and must never be imported in apps/web.",
            },
            {
              name: "fs",
              message: "Node built-in fs cannot be imported in apps/web.",
            },
            {
              name: "node:fs",
              message: "Node built-in node:fs cannot be imported in apps/web.",
            },
            {
              name: "fs/promises",
              message: "Node built-in fs/promises cannot be imported in apps/web.",
            },
            {
              name: "node:fs/promises",
              message:
                "Node built-in node:fs/promises cannot be imported in apps/web.",
            },
            {
              name: "crypto",
              message:
                "Use Web Crypto (globalThis.crypto.subtle) instead of Node crypto in apps/web.",
            },
            {
              name: "node:crypto",
              message:
                "Use Web Crypto (globalThis.crypto.subtle) instead of node:crypto in apps/web.",
            },
            {
              name: "child_process",
              message: "Node child_process is forbidden in apps/web.",
            },
            {
              name: "node:child_process",
              message: "Node node:child_process is forbidden in apps/web.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
