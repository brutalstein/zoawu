/** Regenerates the kit models and renders that Studio shows before the first generation. */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { discoverBlenderExecutable, RealBlenderDccAdapter } from "../packages/engine-adapters/src/index.js";
import { ForgeProvider, loadForgeKits } from "../packages/providers/src/index.js";

const outDir = path.resolve("apps/studio-ui/public/kits");
const blender = discoverBlenderExecutable().executable;
if (!blender) throw new Error("Blender not found.");
mkdirSync(outDir, { recursive: true });

const forge = new ForgeProvider(blender);
const dcc = new RealBlenderDccAdapter({ blenderExecutable: blender });
const pending = loadForgeKits();

async function worker() {
  for (let kit = pending.shift(); kit; kit = pending.shift()) {
    const job = await forge.submit({
      projectId: "kits",
      taskId: kit.id,
      idempotencyKey: kit.id,
      capability: "primitive_prop",
      accessMode: "LOCAL",
      params: { forge: { kit: kit.id, texture_px: 512 } },
    });
    const { bytes } = await forge.download(job.providerJobId);
    const done = await dcc.normalizeAndValidateGlb(bytes, { maxTriangles: kit.max_triangles });
    if (!done.inspection.valid || !done.preview) throw new Error(`Kit '${kit.id}' failed validation.`);
    writeFileSync(path.join(outDir, `${kit.id}.glb`), done.outputBuffer);
    writeFileSync(path.join(outDir, `${kit.id}.webp`), done.preview);
    console.log(`${kit.id}: ${done.inspection.triangleCount} tris, ${done.outputBuffer.length} bytes`);
  }
}

await Promise.all([worker(), worker(), worker()]);
