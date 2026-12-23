import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { findProgram } from "@zoawu/engine-adapters";
import { OrchestratorError } from "@zoawu/core";
import type { MapPacker } from "@zoawu/providers";

/** Shade, roughness and metal of a surface into one picture, by FFmpeg. */
export const packMaps: MapPacker = async ({ shade, rough, metal }) => {
  const ffmpeg = findProgram("ffmpeg");
  if (!ffmpeg) throw new OrchestratorError("TOOL_MISSING", "FFmpeg is needed for the surfaces of ambientCG. See Tools.");
  const folder = await mkdtemp(path.join(os.tmpdir(), "zoawu-maps-"));
  try {
    const inputs: string[] = [];
    const planes: string[] = [];
    // The planes of a gbr picture: green, blue, red.
    for (const [name, bytes, flat] of [["rough", rough, 0], ["metal", metal, 0], ["shade", shade, 255]] as const) {
      const n = planes.length;
      if (bytes) await writeFile(path.join(folder, `${name}.jpg`), bytes);
      // Without a picture of its own, the one of roughness gives the size.
      inputs.push("-i", path.join(folder, `${bytes ? name : "rough"}.jpg`));
      planes.push(`[${n}:v]setsar=1,format=gray${bytes ? "" : `,lutyuv=y=${flat}`}[p${n}]`);
    }
    const out = path.join(folder, "arm.jpg");
    const graph = `${planes.join(";")};[p0][p1][p2]mergeplanes=0x001020:gbrp,scale=out_range=full,format=yuvj444p`;
    await promisify(execFile)(ffmpeg, ["-v", "error", ...inputs, "-filter_complex", graph, "-frames:v", "1", "-q:v", "2", out], { timeout: 60_000, windowsHide: true });
    return await readFile(out);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};
