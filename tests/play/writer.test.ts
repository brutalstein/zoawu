import { describe, expect, it } from "vitest";
import { loose } from "../../services/local-daemon/src/runtime/minds.js";
import type { Project } from "../../packages/contracts/src/index.js";
import { changePlan, planProblems, writePlan } from "../../services/local-daemon/src/play/writer.js";
import type { LocalRuntimeServices } from "../../services/local-daemon/src/runtime/executor.js";
import { atoll } from "../support/atoll.js";

const project = { project_id: "proj_test", name: "Test", privacy: "hybrid-consent" } as Project;

/** Stands in for a writer: gives one answer after the other and keeps what it was asked. */
const writer = (answers: unknown[]) => {
  const asked: string[] = [], schemas: unknown[] = [];
  const adapter = {
    manifest: {},
    submit: async ({ params, heard }: { params: { prompt: string; schema: unknown }; heard?: (soFar: string) => void }) => (asked.push(params.prompt), schemas.push(params.schema), heard?.("{"), { providerJobId: "job" }),
    download: async () => ({ bytes: Buffer.from(JSON.stringify({ response: JSON.stringify(answers.shift()) })) }),
    cancel: async () => ({}),
  };
  const services = { providers: new Map([["claude.subscription", adapter]]), localLlm: { manifest: { id: "local" } }, tools: { allowed: () => new Set(["claude"]) }, engine: { offlineMode: false, noteTokens: () => undefined, policy: { evaluateProvider: () => undefined } } };
  return { asked, schemas, services: services as unknown as LocalRuntimeServices };
};

describe("the writer of missions", () => {
  it("has whatever does not fit or hang together put right, and says so", async () => {
    const shapeless = { ...atoll(), title: 7 }, loose = { ...atoll(), hero: { ...atoll().hero, outfit: "nowhere" } };
    expect(planProblems(shapeless)[0]).toMatch(/^title: /);
    expect(planProblems(loose).length).toBeGreaterThan(0);
    // Each time only what is different comes back.
    const none = { buildings: [], grounds: [], outfits: [], people: [], things: [], stories: [], goals: [], gone: [] };
    const { asked, schemas, services } = writer([shapeless, { ...none, title: atoll().title, hero: loose.hero }, { ...none, hero: atoll().hero }]), told: string[] = [];
    const plan = await writePlan(services, { tool: "claude" }, { project, ask: "An atoll", tell: (said) => told.push(said) });
    expect(plan).toEqual(atoll());
    expect(asked).toHaveLength(3);
    expect(asked[1]).toContain("- title: ");
    for (const schema of schemas) expect(JSON.stringify(schema)).not.toMatch(/"(m(in|ax)(Length|Items|imum))":/);
    expect(told[0]).toMatch(/^Puts \d+ things? right$/);
  });

  it("changes, adds and takes out what is asked for, and keeps the rest in its order", () => {
    const plan = atoll(), [first, second] = plan.people, stranger = { ...first!, id: "stranger" };
    const { people, goals, title } = changePlan(plan, { title: "New", people: [{ ...second!, name: "Somebody Else" }, stranger], gone: [{ of: "people", id: first!.id }] }) as unknown as typeof plan;
    expect(people.map((p) => p.id)).toEqual([...plan.people.slice(1).map((p) => p.id), "stranger"]);
    expect([people[0]!.name, title]).toEqual(["Somebody Else", "New"]);
    expect(goals).toEqual(plan.goals);
    for (const odd of [null, 7, { people: 3, gone: [null] }]) expect(changePlan(plan, odd)).toEqual(plan);
  });

  it("tells the limits of an answer in words, so that nothing is thrown away for one of them", () => {
    const schema = { type: "object", required: ["id"], properties: { id: { type: "string", maxLength: 5, description: "a name" }, pattern: { type: "array", minItems: 2, items: { enum: ["maxLength"] } } } };
    expect(loose(schema)).toEqual({
      type: "object",
      required: ["id"],
      properties: { id: { type: "string", description: "a name; at most 5 characters" }, pattern: { type: "array", description: "at least 2", items: { enum: ["maxLength"] } } },
    });
  });

  it("gives up after a few rounds and names what is wrong", async () => {
    const { services } = writer(Array.from({ length: 4 }, () => ({})));
    await expect(writePlan(services, { tool: "claude" }, { project, ask: "An atoll" })).rejects.toThrow(/does not hang together/);
  });

  it("recovers from malformed or id-less items during repair and skips blank streaming partials", async () => {
    const base = atoll();
    const broken = { ...base, people: [{ ...base.people[0]!, id: undefined }, base.people[1]!, base.people[1]!, ...base.people.slice(2)] };
    const none = { buildings: [], grounds: [], outfits: [], people: [], things: [], stories: [], goals: [], gone: [] };
    const { services } = writer([broken, { ...none, people: [base.people[0]!, base.people[1]!] }]);
    const told: string[] = [];
    const plan = await writePlan(services, { tool: "claude" }, { project, ask: "An atoll", tell: (said) => told.push(said) });
    expect(plan.people.map((p) => p.id)).toEqual(expect.arrayContaining(base.people.map((p) => p.id)));
    expect(plan.people).toHaveLength(base.people.length);
    expect(told.every((line) => line.trim().length > 0 && !line.endsWith(" "))).toBe(true);
    expect(changePlan(base, [])).toEqual(base);
  });
});
