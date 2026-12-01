import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@murmur/core",
    "@murmur/market-engine",
    "@murmur/solana",
    "@murmur/oracle",
  ],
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
