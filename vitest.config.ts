import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@zoawu/contracts": path.resolve(__dirname, "packages/contracts/src/index.ts"),
      "@zoawu/core/studio": path.resolve(__dirname, "packages/core/src/studio.ts"),
      "@zoawu/core": path.resolve(__dirname, "packages/core/src/index.ts"),
      "@zoawu/provider-sdk": path.resolve(__dirname, "packages/provider-sdk/src/index.ts"),
      "@zoawu/providers": path.resolve(__dirname, "packages/providers/src/index.ts"),
      "@zoawu/engine-adapters": path.resolve(__dirname, "packages/engine-adapters/src/index.ts"),
      "@zoawu/local-daemon": path.resolve(__dirname, "services/local-daemon/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: [
      "packages/**/*.test.ts",
      "services/**/*.test.ts",
      "apps/**/*.test.ts",
      "tests/**/*.test.ts",
    ],
    testTimeout: 15_000,
  },
});
