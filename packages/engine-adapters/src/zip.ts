import { readdirSync, statSync } from "node:fs";
import { open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";

const deflate = promisify(deflateRaw);

export interface ZipEntry {
  /** Path inside the archive, with forward slashes. */
  name: string;
  source: string | Buffer;
}

/** Every regular file under `root/dir`. Links are left out, so nothing outside the folder gets in. */
export function filesUnder(root: string, dir: string, skip: (name: string) => boolean = () => false): ZipEntry[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const name = `${dir}/${entry.name}`;
    if (skip(entry.name)) return [];
    if (entry.isDirectory()) return filesUnder(root, name, skip);
    return entry.isFile() ? [{ name, source: path.join(root, name) }] : [];
  });
}

function dosTime(date: Date): [time: number, day: number] {
  return [
    (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  ];
}

/**
 * Writes a plain zip, one file in memory at a time. It appears under its name only once complete.
 * shortcut: no ZIP64, so it refuses archives over 4 GB or 65,535 files. Add it when a game gets there.
 */
export async function writeZip(target: string, entries: ZipEntry[]): Promise<void> {
  if (entries.length > 0xffff) throw new Error(`Too many files for one archive: ${entries.length}.`);
  const partial = `${target}.partial`;
  const out = await open(partial, "w");
  const central: Buffer[] = [];
  let offset = 0;
  try {
    for (const { name, source } of entries) {
      const raw = typeof source === "string" ? await readFile(source) : source;
      const packed = await deflate(raw);
      const [body, method] = packed.length < raw.length ? [packed, 8] : [raw, 0];
      const label = Buffer.from(name, "utf8");
      const [time, day] = dosTime(typeof source === "string" ? statSync(source).mtime : new Date());

      // The fields both headers share, from "version needed" to "extra length".
      const shared = Buffer.alloc(26);
      shared.writeUInt16LE(20, 0);
      shared.writeUInt16LE(0x800, 2); // names are UTF-8
      shared.writeUInt16LE(method, 4);
      shared.writeUInt16LE(time, 6);
      shared.writeUInt16LE(day, 8);
      shared.writeUInt32LE(crc32(raw), 10);
      shared.writeUInt32LE(body.length, 14);
      shared.writeUInt32LE(raw.length, 18);
      shared.writeUInt16LE(label.length, 22);

      const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), shared, label]);
      const rest = Buffer.alloc(14); // comment length, disk, attributes, then the header's offset
      rest.writeUInt32LE(offset, 10);
      central.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00", "latin1"), shared, rest, label]));
      offset += local.length + body.length;
      if (offset > 0xffff_ffff) throw new Error("The archive would be larger than 4 GB.");
      await out.writeFile(local);
      await out.writeFile(body);
    }
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.write("PK\x05\x06", "latin1");
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    await out.writeFile(Buffer.concat([directory, end]));
    await out.close();
    await rename(partial, target);
  } catch (err) {
    await out.close().catch(() => undefined);
    await rm(partial, { force: true });
    throw err;
  }
}
