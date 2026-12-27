import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

/** These drive a real browser, which takes the whole computer where no graphics card helps. */
const BROWSER = ["tests/arcade/isolation.test.ts", "tests/arcade/page.test.ts", "tests/arcade/downloads.test.ts", "tests/arcade/engines.test.ts", "tests/arcade/own-models.test.ts", "tests/arcade/ready-assets.test.ts", "tests/studio/studio-in-browser.test.ts"];
/** Needs Blender and Unity, and runs only when it is asked for: `pnpm test:live`. */
const LIVE = "tests/engines/live-blender-and-unity.test.ts";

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
    // The small CI machine also builds Android apps in these tests: with more, vitest gets no answer in time.
    ...(process.env.CI && { maxWorkers: 2 }),
    // First everything that only counts, then the browsers: side by side one takes from the other the time that it is measured by.
    projects: [
      { extends: true, test: { name: "code", include: ["packages/**/*.test.ts", "services/**/*.test.ts", "apps/**/*.test.ts", "tests/**/*.test.ts"], exclude: [...configDefaults.exclude, ...BROWSER, LIVE], sequence: { groupOrder: 0 } } },
      { extends: true, test: { name: "browser", include: BROWSER, sequence: { groupOrder: 1 }, ...(process.env.CI && { maxWorkers: 1 }) } },
      { extends: true, test: { name: "live", include: [LIVE], sequence: { groupOrder: 2 } } },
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
