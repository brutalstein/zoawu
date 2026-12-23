import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

/** The rules of docs/architecture.md. A package without folders holds one subject and stays flat. */
const ENTRIES: Record<string, string[]> = {
  "packages/core/src": ["index.ts", "studio.ts"],
  "services/local-daemon/src": ["index.ts"],
  "apps/studio-ui/src": ["main.tsx", "styles.css"],
  tests: [],
};
const USES: Record<string, string[]> = {
  "packages/contracts": [],
  "packages/core": ["contracts"],
  "packages/provider-sdk": ["contracts", "core"],
  "packages/engine-adapters": ["contracts", "core"],
  "packages/providers": ["contracts", "core", "provider-sdk", "engine-adapters"],
  "services/local-daemon": ["contracts", "core", "provider-sdk", "engine-adapters", "providers"],
  "apps/studio-ui": ["contracts", "core/studio"],
};

it("leaves no source file loose beside the departments", () => {
  for (const [root, entries] of Object.entries(ENTRIES)) expect([root, globSync("*.*", { cwd: root }).sort()]).toEqual([root, entries]);
});

it("lets a layer use only the layers it stands on, through their entry points", () => {
  const wrong: string[] = [];
  for (const [root, may] of Object.entries(USES)) {
    for (const file of globSync("src/**/*.{ts,tsx}", { cwd: root })) {
      for (const [line, type, name] of readFileSync(path.join(root, file), "utf8").matchAll(/^(?:import|export)( type)?[^;]*? from "@zoawu\/([^"]+)";/gm)) {
        // A type leaves nothing behind in the build.
        if (!may.includes(name!) && !(type && may.includes(`${name}/studio`))) wrong.push(`${root}/${file}: ${line}`);
      }
    }
  }
  expect(wrong).toEqual([]);
});
