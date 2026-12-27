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
    ...(process.env.CI && { maxWorkers: 2 }),
    include: [
      "packages/**/*.test.ts",
      "services/**/*.test.ts",
      "apps/**/*.test.ts",
      "tests/**/*.test.ts",
    ],
    // The pages run in a browser of their own, where nothing is counted.
    coverage: {
      include: ["packages/*/src/**", "services/*/src/**", "apps/cli/src/**"],
      reporter: ["text-summary", "json-summary"],
      thresholds: { statements: 85, branches: 75, functions: 85, lines: 85 },
    },
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
