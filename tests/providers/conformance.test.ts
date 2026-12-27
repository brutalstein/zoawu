import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProviderManifestSchema, QuoteSchema, type AccessMode } from "@zoawu/contracts";
import { MemorySecretVault, ZoawuEngine } from "@zoawu/core";
import { createLocalServices } from "@zoawu/local-daemon";
import { ATLAS_VAULT_KEY, MESHY_VAULT_KEY } from "@zoawu/providers";
import { ProviderAdapterError, type ProviderAdapter } from "@zoawu/provider-sdk";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What every provider of the product has to keep, whoever wrote it. The list is the one that the daemon registers,
 * so a new provider is tested here without a word added. No provider reaches its service: these are rules, not live proof.
 */
// Before anything is made: a provider may keep the fetch that it finds.
const net = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", net);
const KEY = "test_not_a_real_key_0123456789";
const home = mkdtempSync(path.join(os.tmpdir(), "zoawu-providers-"));
const vault = new MemorySecretVault();
const engine = new ZoawuEngine({ dbPath: path.join(home, "zoawu.db"), artifactsDir: path.join(home, "artifacts"), offlineMode: false, vault });
const { providers } = createLocalServices(engine, home);
const all = providers.listManifests().map(({ id }) => [id, providers.get(id)!] as const);
const own = (p: ProviderAdapter) => p.manifest.access_modes.includes("BYOK");
const wish = (p: ProviderAdapter, accessMode: AccessMode = p.manifest.access_modes[0]!) => ({ projectId: "proj_1", capability: p.manifest.capabilities[0]!, accessMode, params: { prompt: "a crate", forge: { kit: "fuel_barrel" } } });
const order = (p: ProviderAdapter) => ({ ...wish(p), taskId: "task_1", idempotencyKey: "one" });

beforeEach(() => {
  net.mockReset().mockRejectedValue(new Error(`no network here ${KEY}`));
  for (const key of [MESHY_VAULT_KEY, ATLAS_VAULT_KEY]) vault.delete(key);
});
afterAll(() => {
  vi.unstubAllGlobals();
  engine.close();
  rmSync(home, { recursive: true, force: true });
});

it("covers every kind of access that the product has", () => {
  expect(new Set(all.flatMap(([, p]) => p.manifest.access_modes))).toEqual(new Set(["LOCAL", "BYOK", "SUBSCRIPTION_CONNECTOR"]));
});

describe.each(all)("%s", (_id, provider) => {
  it("describes itself by the contract", () => {
    expect(() => ProviderManifestSchema.parse(provider.manifest)).not.toThrow();
  });

  it("quotes whole micros, for a way of access that it really has", async () => {
    // Asked for a way that it does not have, it must not pretend.
    for (const mode of ["LOCAL", "BYOK", "MANAGED_CREDITS"] as const) {
      const quote = QuoteSchema.parse(await provider.quote(wish(provider, mode)));
      expect(provider.manifest.access_modes).toContain(quote.access_mode);
      expect(quote.max_micros).toBeGreaterThanOrEqual(quote.estimated_micros);
      expect(Number.isSafeInteger(quote.max_micros)).toBe(true);
      if (!own(provider)) expect(quote.max_micros).toBe(0);
    }
  });

  it("refuses what it cannot do before anything is spent", async () => {
    await expect(provider.quote({ ...wish(provider), capability: "teleport" })).rejects.toMatchObject({ kind: "unsupported_input" });
    expect(net).not.toHaveBeenCalled();
  });

  it("never says that work is done which it does not know", async () => {
    const said = await provider.status("no-such-job").catch((error: unknown) => error);
    if (said instanceof Error) expect(said).toBeInstanceOf(ProviderAdapterError);
    else expect(said).toMatchObject({ status: "unknown" });
    await expect(provider.download("no-such-job")).rejects.toBeInstanceOf(ProviderAdapterError);
  });
});

describe.each(all.filter(([, p]) => own(p)))("%s, paid with the person's own key", (_id, provider) => {
  const put = () => vault.set(provider.manifest.auth.secret_ref!, KEY);

  it("does nothing without the key, and asks the service nothing to say so", async () => {
    expect((await provider.probe()).healthy).toBe(false);
    await expect(provider.submit(order(provider))).rejects.toMatchObject({ kind: "auth" });
    put();
    expect((await provider.probe()).healthy).toBe(true);
    expect(net).not.toHaveBeenCalled();
  });

  it("is never chosen for a project that asked for local work", async () => {
    const ctx = { requestedAccessMode: "LOCAL", offlineMode: false, projectPrivacy: "cloud-allowed", cloudConsentGranted: true, allowPaidFallback: false } as unknown as Parameters<typeof providers.route>[1];
    await expect(providers.route(provider.manifest.capabilities[0]!, ctx, "proj_1", wish(provider).params)).rejects.toMatchObject({ kind: "rights" });
  });

  it("does not order twice, tells no answer from a refusal, and never shows the key", async () => {
    put();
    const lost = await provider.submit({ ...order(provider), idempotencyKey: "lost" }).catch((error: Error) => error);
    expect(lost).toMatchObject({ kind: "timeout_unknown", retryable: false });
    expect(String(lost)).not.toContain(KEY);
    net.mockImplementation(async () => new Response(`no ${KEY}`, { status: 401 }));
    const refused = await provider.submit({ ...order(provider), idempotencyKey: "refused" }).catch((error: Error) => error);
    expect(refused).toMatchObject({ kind: "auth" });
    expect(String(refused)).not.toContain(KEY);
    net.mockReset().mockImplementation(async () => Response.json({ id: "job1", result: "job1", done: false, status: "IN_PROGRESS" }));
    await provider.submit(order(provider));
    await provider.submit(order(provider));
    expect(net.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });
});
