import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@murmur/core",
    "@murmur/market-engine",
    "@murmur/solana",
    "@murmur/oracle",
    "@murmur/database",
    "@murmur/concordium",
    "@murmur/data-providers",
    "@murmur/runtime",
  ],
  serverExternalPackages: [
    "pg",
    "pg-boss",
    "@prisma/client",
    "@prisma/adapter-pg",
    "@concordium/web-sdk",
    "@grpc/grpc-js",
    "@x402/core",
    "@x402/concordium",
    "inngest",
  ],
  outputFileTracingIncludes: {
    "/api/**": [
      "./public/agents/**/*",
      "../../packages/core/src/agents/cards-manifest.json",
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
