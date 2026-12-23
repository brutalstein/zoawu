import { describe, expect, it } from "vitest";
import type { Project } from "../../packages/contracts/src/index.js";
import { planProblems, writePlan } from "../../services/local-daemon/src/play/writer.js";
import type { LocalRuntimeServices } from "../../services/local-daemon/src/runtime/executor.js";
import { atoll } from "../support/atoll.js";

const project = { project_id: "proj_test", name: "Test", privacy: "hybrid-consent" } as Project;

/** Stands in for a writer: gives one answer after the other and keeps what it was asked. */
const writer = (answers: unknown[]) => {
  const asked: string[] = [];
  const adapter = {
    manifest: {},
    submit: async ({ params, heard }: { params: { prompt: string }; heard?: (soFar: string) => void }) => (asked.push(params.prompt), heard?.("{"), { providerJobId: "job" }),
    download: async () => ({ bytes: Buffer.from(JSON.stringify({ response: JSON.stringify(answers.shift()) })) }),
  };
  const services = { providers: new Map([["claude.subscription", adapter]]), localLlm: { manifest: { id: "local" } }, tools: { allowed: () => new Set(["claude"]) }, engine: { offlineMode: false, policy: { evaluateProvider: () => undefined } } };
  return { asked, services: services as unknown as LocalRuntimeServices };
};

describe("the writer of missions", () => {
  it("has whatever does not fit or hang together put right, and says so", async () => {
    const shapeless = { ...atoll(), title: 7 }, loose = { ...atoll(), hero: { ...atoll().hero, outfit: "nowhere" } };
    expect(planProblems(shapeless)[0]).toMatch(/^title: /);
    expect(planProblems(loose).length).toBeGreaterThan(0);
    const { asked, services } = writer([shapeless, loose, atoll()]), told: string[] = [];
    const plan = await writePlan(services, { tool: "claude" }, { project, ask: "An atoll", tell: (said) => told.push(said) });
    expect(plan.title).toBe(atoll().title);
    expect(asked).toHaveLength(3);
    expect(asked[1]).toContain("- title: ");
    expect(told[0]).toMatch(/^Puts \d+ things? right$/);
  });

  it("gives up after a few rounds and names what is wrong", async () => {
    const { services } = writer(Array.from({ length: 4 }, () => ({})));
    await expect(writePlan(services, { tool: "claude" }, { project, ask: "An atoll" })).rejects.toThrow(/does not hang together/);
  });
});
