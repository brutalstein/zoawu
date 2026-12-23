import { describe, expect, it } from "vitest";
import {
  checkedAddMicros,
  checkedSubMicros,
  CONTRACT_REGISTRY,
  CONTRACT_SCHEMA_VERSION,
  exportJsonSchemas,
  ProjectSchema,
  ProviderManifestSchema,
  TaskSchema,
} from "@zoawu/contracts";

describe("C02: Versioned Contracts & JSON Schema Export", () => {
  it("exports Draft 2020-12 JSON schemas for every registered contract", () => {
    const schemas = exportJsonSchemas();
    const names = Object.keys(CONTRACT_REGISTRY);
    expect(names.length).toBeGreaterThanOrEqual(15);
    for (const name of names) {
      const schema = schemas[name as keyof typeof schemas];
      expect(schema).toBeDefined();
      expect(schema.$schema).toContain("2020-12");
      expect(schema.type).toBe("object");
    }
  });

  it("validates Project, Task, and ProviderManifest contracts strictly", () => {
    const now = new Date().toISOString();
    const project = ProjectSchema.parse({
      schema_version: CONTRACT_SCHEMA_VERSION,
      project_id: "proj_signal_below",
      name: "Signal Below",
      revision: 1,
      engine: { id: "unreal", version: "probe-required" },
      target: { platform: "windows-x64", resolution: [1920, 1080], fps_goal: 60 },
      root_handle: "root_local_1",
      privacy: "local-only",
      budget: { currency: "USD", max_micros: 0 },
      gdd_revision: 1,
      style_revision: 1,
      created_at: now,
      updated_at: now,
    });
    expect(project.project_id).toBe("proj_signal_below");

    // Rejects invalid schema_version
    expect(() =>
      ProjectSchema.parse({ ...project, schema_version: 999 }),
    ).toThrow();

    // Rejects unsafe ID characters
    expect(() =>
      TaskSchema.parse({
        schema_version: 1,
        task_id: "../escape",
        project_id: "proj_signal_below",
        expected_project_revision: 1,
        capability: "engine.import_asset",
        depends_on: [],
        inputs: [],
        payload: {},
        output_contract: "engine-import-report.v1",
        policy: { cloud_allowed: false, max_cost_micros: 0, max_attempts: 2 },
        idempotency_key: "k1",
        state: "READY",
        created_at: now,
        updated_at: now,
      }),
    ).toThrow();

    // Validates ProviderManifest with explicit unknowns
    const manifest = ProviderManifestSchema.parse({
      schema_version: 1,
      id: "example.provider",
      provider: "example",
      adapter_version: "0.1.0",
      status: "candidate",
      capabilities: ["image_to_mesh"],
      access_modes: ["BYOK"],
      auth: { type: "api_key", secret_ref: "local_vault:example" },
      model: { id: "mesh-v1", version: "1.0.0", sunset_at: null },
      formats: { inputs: ["png"], outputs: ["glb"] },
      price: {
        currency: "USD",
        unit: "generation",
        amount_micros: 500_000,
        source_url: "https://example.invalid/pricing",
        checked_at: now,
      },
      rights: {
        code_license: "apache_2_0",
        output_license: "unknown",
        commercial_use: "unknown",
        attribution_required: true,
        managed_resale: "unknown",
      },
      data_policy: { retention: "unknown", training_opt_out: "unknown" },
    });
    expect(manifest.rights.commercial_use).toBe("unknown");
  });

  it("enforces checked integer micros arithmetic without overflow or negative balance", () => {
    expect(checkedAddMicros(1_000_000, 250_000)).toBe(1_250_000);
    expect(checkedSubMicros(1_000_000, 250_000)).toBe(750_000);
    expect(() => checkedSubMicros(100, 101)).toThrow(RangeError);
    expect(() => checkedAddMicros(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError);
    expect(() => checkedAddMicros(-1, 10)).toThrow(RangeError);
    expect(() => checkedAddMicros(1.5, 2)).toThrow(RangeError);
  });
});
