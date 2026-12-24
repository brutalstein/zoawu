import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@zoawu/contracts": path.resolve(import.meta.dirname, "packages/contracts/src/index.ts"),
      "@zoawu/core/studio": path.resolve(import.meta.dirname, "packages/core/src/studio.ts"),
      "@zoawu/core": path.resolve(import.meta.dirname, "packages/core/src/index.ts"),
      "@zoawu/provider-sdk": path.resolve(import.meta.dirname, "packages/provider-sdk/src/index.ts"),
      "@zoawu/providers": path.resolve(import.meta.dirname, "packages/providers/src/index.ts"),
      "@zoawu/engine-adapters": path.resolve(import.meta.dirname, "packages/engine-adapters/src/index.ts"),
      "@zoawu/local-daemon": path.resolve(import.meta.dirname, "services/local-daemon/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    // The small CI machine also builds Android apps and drives a browser in these tests: with more, vitest gets no answer in time.
    ...(process.env.CI && { minWorkers: 1, maxWorkers: 2 }),
    include: [
      "packages/**/*.test.ts",
      "services/**/*.test.ts",
      "apps/**/*.test.ts",
      "tests/**/*.test.ts",
    ],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
