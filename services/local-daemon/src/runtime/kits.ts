import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { rename, rm, statfs } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { OrchestratorError, SafePathBroker, writeFileAtomicSync } from "@zoawu/core";

interface KitFile {
  url: string;
  sha256: string;
  bytes: number;
  /** Its name in the kit's folder. A .zip is unpacked into a folder of that name, without the ending. */
  to: string;
}
export interface Kit {
  id: string;
  files: KitFile[];
  /** Written as `<id>.json` when everything is there. The programs that use the kit read it. */
  card: Record<string, string>;
}

const hub = (repo: string, revision: string, file: string) => `https://huggingface.co/${repo}/resolve/${revision}/${file}`;
const git = (repo: string, tag: string, file: string) => `https://github.com/${repo}/releases/download/${tag}/${file}`;

const AUDIO_GGUF = ["audio-cpp/audio.cpp-gguf", "11e3c47bb075d56ca5ecce2a71efd10a912188a9"] as const;
const AUDIO_APP: KitFile = { url: git("0xShug0/audio.cpp", "v0.9.9", "audio-v0.9.9-bin-windows-x64-vulkan-portable.zip"), sha256: "99e8a05111441e504b9c3df7a4f8c4a3d79abc3fd2c4ea14e50d09e11718295f", bytes: 59411087, to: "app.zip" };
const TRELLIS = ["ilintar/trellis2-gguf", "b351a711f70feb136c98297c501a69b28586e594"] as const;
const trellis = (name: string, bytes: number, sha256: string): KitFile => ({ url: hub(...TRELLIS, `q8/${name}.gguf`), sha256, bytes, to: `models/${name}.gguf` });

/** Programs that Zoawu fetches by itself. Every file is pinned: its address, its size and its hash. All of them may be used commercially. */
export const KITS: Kit[] = [
  {
    id: "voice",
    files: [
      AUDIO_APP,
      { url: hub(...AUDIO_GGUF, "VoxCPM2-GGUF/voxcpm2-q8_0.gguf"), sha256: "8df1faf274e1bdeedef1fd9ddd6aba6632536f66f2e080991d2352af35ceef72", bytes: 2955007488, to: "voxcpm2.gguf" },
    ],
    card: { name: "VoxCPM2", cli: "app/audiocpp_server.exe", model: "voxcpm2.gguf", license: "apache_2_0" },
  },
  {
    id: "effects",
    files: [
      AUDIO_APP,
      { url: hub(...AUDIO_GGUF, "MOSS-SoundEffect-v2-GGUF/moss-soundeffect-v2-q8_0.gguf"), sha256: "99feab80176e5fdd178aa005fa5e4079f8f6a8c45e576b8c4b48f26981ce63a1", bytes: 4001175520, to: "moss-soundeffect-v2.gguf" },
    ],
    card: { name: "MOSS-SoundEffect 2", cli: "app/audiocpp_server.exe", model: "moss-soundeffect-v2.gguf", license: "apache_2_0" },
  },
  {
    id: "pictures",
    files: [
      { url: git("leejet/stable-diffusion.cpp", "master-1300-43c763e", "sd-master-43c763e-bin-win-vulkan-x64.zip"), sha256: "cf6b9b5a947d8f718fa1a1473ebadcc82658d300082cb5eceb071ca72f06d3a5", bytes: 32961382, to: "app.zip" },
      { url: hub("leejet/Z-Image-Turbo-GGUF", "c61c0e422dc8b541b7548cf33a4ef8302b0f8085", "z_image_turbo-Q4_K.gguf"), sha256: "14b375ab4f226bc5378f68f37e899ef3c2242b8541e61e2bc1aff40976086fbd", bytes: 3864250304, to: "z-image-turbo.gguf" },
      { url: hub("Qwen/Qwen3-4B-GGUF", "bc640142c66e1fdd12af0bd68f40445458f3869b", "Qwen3-4B-Q4_K_M.gguf"), sha256: "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5", bytes: 2497280256, to: "words.gguf" },
      { url: hub("Comfy-Org/z_image_turbo", "6fc90a3b1b653e935a0d175e260736de25b84df5", "split_files/vae/ae.safetensors"), sha256: "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38", bytes: 335304388, to: "ae.safetensors" },
      // FLUX.2 klein changes a picture that is there. It reads the words with the same model.
      { url: hub("leejet/FLUX.2-klein-4B-GGUF", "3b1f5a9dc3abb32238b053aeb3d823c30afdacbd", "flux-2-klein-4b-Q8_0.gguf"), sha256: "0bba6951258ec8f92d51114a8fa13e66828297bfff58a738f52729b3ef66fa28", bytes: 4300629440, to: "changes.gguf" },
      { url: hub("Comfy-Org/vae-text-encorder-for-flux-klein-4b", "5b3abca5c0dc1ecd4eaf3340868d09063fc1c965", "split_files/vae/flux2-vae.safetensors"), sha256: "868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3", bytes: 336211292, to: "changes-vae.safetensors" },
    ],
    card: { name: "Z-Image Turbo", cli: "app/sd-cli.exe", model: "z-image-turbo.gguf", license: "apache_2_0" },
  },
  {
    id: "shapes",
    files: [
      { url: git("pwilkin/trellis.cpp", "v0.8.1", "trellis-vulkan-windows-x64.zip"), sha256: "d6c70678635f5367f9aa93261e9310e7c0c327ca8395399cf2ef869ccc2e72ba", bytes: 14131887, to: "app.zip" },
      trellis("birefnet", 882749024, "10c5dd4dcac904cf81c9a16180eb66f167dd52ab55867f54a44567b0b2babbc1"),
      trellis("dinov3", 323657920, "0dd4ffd4b46a248f5b7d49c35275d68461fbf73f57ddb4c1fa8afb4f7bb45a0d"),
      trellis("ss_flow", 1376059040, "ea6d8a42b20661a5c6a52e5ffbdc1df7aca9b212792193873b418c69f871422c"),
      trellis("ss_dec", 147379392, "2790b5eecb261cc877d9bf175ce2bd6dd48cd65be8c042c5f5bc023dfca01cf7"),
      trellis("shape_flow_512", 1376125952, "29b639f4ff22ded8f91b619376a835f64b9874b0ebcadb9ac6c305195bf5d1f9"),
      trellis("shape_flow_1024", 1376125952, "997e9fc10ab95fda11c4cd1cbaf425101980ac36a2ef80e9c83e0b9c4bfc9680"),
      trellis("shape_dec", 881361568, "0de7c7a675022dd8696d526a9279e5a50b2a35c8a79452f434a72dc53d40f169"),
      trellis("tex_flow_512", 1376178176, "389a2cbdda59d53b21e5989650d9d36b7ac603266eaef06712cd07a9fc377210"),
      trellis("tex_flow_1024", 1376178176, "cb2cb3aee74ba09c018f918ed8c146bc7e4f96335b61fa0d1fc1ff1a7811e6da"),
      trellis("tex_dec", 881344576, "88b4fced46455e02f316664d5c43584a311921dd9a1cdc1b7b7d981cca9214d4"),
    ],
    card: { name: "TRELLIS.2", cli: "app/trellis-cli.exe", model: "models", license: "mit" },
  },
];

/** The computer keeps this much free, whatever is fetched. */
const SPARE = 8e9;
const STOP_MS = 5_000;
const total = (kit: Kit) => kit.files.reduce((sum, f) => sum + f.bytes, 0);

const unzip = async (zip: string, to: string, signal: AbortSignal) => {
  mkdirSync(to, { recursive: true });
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  await new Promise<void>((resolve, reject) => {
    let error: Error | undefined;
    const child = execFile(tar, ["-xf", zip, "-C", to], { windowsHide: true, signal });
    child.on("error", (err) => { error = err; });
    child.once("close", (code) => {
      if (code === 0 && !error) resolve();
      else reject(error ?? new OrchestratorError("KIT_UNPACK", "The kit could not be unpacked."));
    });
  });
};

const freeBytes = async (dir: string) => {
  const { bavail, bsize } = await statfs(dir);
  return bavail * bsize;
};

async function hashOf(file: string, signal: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest("hex");
}

interface Job {
  done: number;
  of: number;
  stop: AbortController;
  started?: boolean;
  problem?: string;
}

/** Fetches kits, one after the other. What was fetched before a break is not fetched again. */
export class Kits {
  private readonly going = new Map<string, Job>();
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private readonly homeDir: string, private readonly kits: readonly Kit[] = KITS, private readonly get: typeof fetch = fetch, private readonly unpack = unzip, private readonly free = freeBytes) {}

  /** How far each one is, of those that were asked for in this run. */
  state(id: string): { done: number; of: number; problem?: string } | undefined {
    const now = this.going.get(id);
    return now && { done: now.done, of: now.of, ...(now.problem && { problem: now.problem }) };
  }
  bytes(id: string): number | undefined {
    const kit = this.kits.find((k) => k.id === id);
    return kit && total(kit);
  }

  /** Starts to fetch. The promise is for tests and scripts: the Studio asks for the state instead. */
  fetch(id: string): Promise<void> {
    const kit = this.kits.find((k) => k.id === id);
    if (!kit) throw new OrchestratorError("KIT_NOT_FOUND", `Zoawu cannot fetch '${id}'.`);
    const old = this.going.get(id);
    if (old && !old.problem) throw new OrchestratorError("KIT_BUSY", "This is being fetched already.");
    const job: Job = { done: 0, of: total(kit), stop: new AbortController() };
    this.going.set(id, job);
    const work = this.turn.then(() => this.bring(kit, job));
    this.turn = work.catch(() => undefined);
    return work.then(
      () => void this.going.delete(id),
      (err: unknown) => {
        if (job.stop.signal.aborted) job.problem = "Download stopped.";
        else if ((err as NodeJS.ErrnoException)?.code === "ENOSPC") job.problem = "There is not enough room on the disk.";
        else job.problem = err instanceof OrchestratorError ? err.message : "The kit could not be installed. Try again.";
        throw err;
      },
    );
  }

  stop(id: string): void {
    const job = this.going.get(id);
    if (!job || job.problem) return;
    job.stop.abort();
    if (!job.started) job.problem = "Download stopped.";
  }

  /** Stops every kit download and unpack in flight and waits briefly for cleanup. */
  async stopAll(): Promise<void> {
    for (const id of [...this.going.keys()]) this.stop(id);
    await Promise.race([this.turn, sleep(STOP_MS, undefined, { ref: false })]);
  }

  private async bring(kit: Kit, job: Job): Promise<void> {
    const signal = job.stop.signal;
    signal.throwIfAborted();
    job.started = true;
    const broker = new SafePathBroker(this.homeDir);
    const own = (relative: string) => {
      const at = broker.resolveRelative(relative);
      if (path.relative(path.join(broker.canonicalRoot, relative), at)) throw new OrchestratorError("KIT_PATH", "The kit folder has been moved. Put it back and try again.");
      return at;
    };
    const dir = `tools/${kit.id}`, stage = `${dir}.coming`;
    const home = own(dir), coming = own(stage), next = own(`${stage}/kit`), before = own(`${dir}.before`);
    if (!existsSync(home) && existsSync(before)) renameSync(before, home);
    mkdirSync(coming, { recursive: true });
    const files = kit.files.map((file) => {
      const zipped = file.to.endsWith(".zip");
      const place = `${stage}/${zipped ? "" : "kit/"}${file.to}`;
      return { file, at: own(place), part: own(`${place}.part`), out: zipped ? own(`${stage}/kit/${file.to.slice(0, -4)}`) : undefined };
    });
    const room = async (wanted: number) => {
      const short = wanted + SPARE - await this.free(coming);
      if (short > 0) throw new OrchestratorError("KIT_SPACE", `There is not enough room on the disk. Free ${Math.ceil(short / 1e9)} GB and try again.`);
    };
    const size = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    const had = files.reduce((sum, { file, at, part }) => {
      const partial = size(part);
      return sum + (size(at) === file.bytes ? file.bytes : partial <= file.bytes ? partial : 0);
    }, 0);
    await room(total(kit) - had);
    for (const { file, at, part } of files) await this.file(file, at, part, (bytes) => (job.done += bytes), signal);
    for (const { at, out } of files) {
      if (!out) continue;
      signal.throwIfAborted();
      await rm(out, { recursive: true, force: true });
      try {
        await this.unpack(at, out, signal);
        await room(0);
      } catch (error) {
        await rm(out, { recursive: true, force: true });
        throw error;
      }
    }
    signal.throwIfAborted();
    const card = own(`${stage}/kit/${kit.id}.json`);
    if (!statSync(own(`${stage}/kit/${kit.card.cli}`), { throwIfNoEntry: false })?.isFile() ||
        !existsSync(own(`${stage}/kit/${kit.card.model}`))) {
      throw new OrchestratorError("KIT_INCOMPLETE", "Some of the kit's files are missing.");
    }
    writeFileAtomicSync(card, `${JSON.stringify(kit.card, null, 1)}\n`);

    try {
      if (existsSync(home)) {
        await rm(before, { recursive: true, force: true });
        signal.throwIfAborted();
        renameSync(home, before);
      }
      try {
        renameSync(next, home);
      } catch (error) {
        if (existsSync(before)) renameSync(before, home);
        throw error;
      }
    } catch (error) {
      if (["EACCES", "EPERM", "EBUSY", "EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) {
        throw new OrchestratorError("KIT_IN_USE", "Close the program or wait for its work to finish, then try again.");
      }
      throw error;
    }
    // A Windows process may still hold files in the old folder after the swap.
    await Promise.allSettled([rm(before, { recursive: true, force: true }), rm(coming, { recursive: true, force: true })]);
  }

  /** One file, from where it broke off. It gets its name only when its hash is right. */
  private async file(file: KitFile, at: string, part: string, tell: (bytes: number) => void, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    mkdirSync(path.dirname(at), { recursive: true });
    if (existsSync(at)) {
      if (statSync(at).size === file.bytes && (await hashOf(at, signal)) === file.sha256) return tell(file.bytes);
      await rm(at);
      throw new OrchestratorError("KIT_HASH", `${path.basename(file.to)} did not match the kit and was thrown away.`);
    }
    let from = existsSync(part) ? statSync(part).size : 0;
    if (from > file.bytes) await rm(part), (from = 0);
    if (from < file.bytes) {
      const broken = () => new OrchestratorError("KIT_DOWNLOAD", `The connection broke off at ${path.basename(file.to)}. Try again to continue.`);
      const answer = await this.get(file.url, { signal, ...(from && { headers: { range: `bytes=${from}-` } }) }).catch(() => { throw broken(); });
      if (!answer.ok || !answer.body || (answer.status === 206 && answer.headers.get("content-range") !== `bytes ${from}-${file.bytes - 1}/${file.bytes}`)) {
        await answer.body?.cancel();
        throw new OrchestratorError("KIT_DOWNLOAD", `Could not download ${path.basename(file.to)}. Try again.`);
      }
      if (answer.status !== 206) from = 0;
      tell(from);
      let got = from;
      const count = new Transform({
        transform(chunk: Buffer, _enc, next) {
          got += chunk.length;
          if (got > file.bytes) return next(new OrchestratorError("KIT_SIZE", `${path.basename(file.to)} is larger than expected.`));
          tell(chunk.length);
          next(null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(answer.body as never), count, createWriteStream(part, { flags: from ? "a" : "w" }), { signal });
      } catch (error) {
        if (got > file.bytes) await rm(part, { force: true });
        if (error instanceof OrchestratorError || signal.aborted || (error as NodeJS.ErrnoException).syscall) throw error;
        throw broken();
      }
      if (got < file.bytes) throw broken();
    } else tell(from);
    if ((await hashOf(part, signal)) !== file.sha256) {
      await rm(part);
      throw new OrchestratorError("KIT_HASH", `${path.basename(file.to)} did not match the kit and was thrown away.`);
    }
    signal.throwIfAborted();
    await rename(part, at);
  }
}
