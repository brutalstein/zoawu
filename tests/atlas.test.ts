import { MemorySecretVault } from "@zoawu/core";
import { ATLAS_VAULT_KEY, AtlasByokProvider } from "@zoawu/providers";
import { expect, it } from "vitest";

const KEY = "wl_test_not_a_real_key";
const ask = { projectId: "p", taskId: "t", idempotencyKey: "one", capability: "place_picture", accessMode: "BYOK" as const, params: { prompt: "a quiet lagoon" } };
const withKey = () => {
  const vault = new MemorySecretVault();
  vault.set(ATLAS_VAULT_KEY, KEY);
  return vault;
};

it("asks once, waits, and fetches the picture without showing the key to the file server", async () => {
  const asked: Array<{ url: string; key: string | undefined }> = [];
  const atlas = new AtlasByokProvider({
    vault: withKey(),
    fetchFn: async (url, init) => {
      asked.push({ url: String(url), key: (init?.headers as Record<string, string> | undefined)?.["WLT-Api-Key"] });
      if (String(url).startsWith("https://files.example/")) return new Response("png");
      return Response.json({ id: "op1", done: !String(url).includes("tasks:"), response: { frames: [{ imageAsset: { url: "https://files.example/a.png" } }] } });
    },
  });
  const job = await atlas.submit(ask);
  expect((await atlas.submit(ask)).status).toBe("succeeded");
  expect(asked.filter((a) => a.url.includes("tasks:"))).toHaveLength(1);
  expect((await atlas.download(job.providerJobId)).bytes.toString()).toBe("png");
  expect(asked.at(-1)).toEqual({ url: "https://files.example/a.png", key: undefined });
});

it("says what is wrong, and never the key", async () => {
  await expect(new AtlasByokProvider({ vault: new MemorySecretVault() }).submit(ask)).rejects.toMatchObject({ kind: "auth" });
  const answers = (status: number) => new AtlasByokProvider({ vault: withKey(), fetchFn: async () => new Response(`bad ${KEY}`, { status }) }).submit(ask);
  await expect(answers(402)).rejects.toMatchObject({ kind: "quota" });
  await expect(answers(422)).rejects.toSatisfy((err: Error) => !err.message.includes(KEY));
});
