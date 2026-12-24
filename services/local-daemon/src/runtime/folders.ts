import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const pathKey = (dir: string) => {
  const resolved = path.resolve(dir);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};

/** Where a new game goes when nobody says otherwise: a folder of its own that is not in use yet. */
export function freeFolder(name: string, home = os.homedir(), taken: Iterable<string> = []): string {
  const plain = name.normalize("NFKC").replace(/[<>:"/\\|?*\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 60);
  const base = path.join(home, "Zoawu Games", plain || "New game");
  const used = new Set([...taken].map(pathKey));
  const realHome = existsSync(home) ? realpathSync.native(home) : home;
  const isTaken = (folder: string) =>
    used.has(pathKey(folder)) || used.has(pathKey(path.join(realHome, path.relative(home, folder))));
  for (let n = 1; ; n++) {
    const folder = n === 1 ? base : `${base} ${n}`;
    if (!existsSync(folder) && !isTaken(folder)) return folder;
  }
}

let picking: { promise: Promise<string | null>; end: AbortController; waiters: number } | undefined;

/** The folder window of Windows, in front of the browser. Null when it is closed without a choice. */
export function pickFolder(signal?: AbortSignal): Promise<string | null> {
  if (process.platform !== "win32") return Promise.reject(new Error("Type the folder in: only Windows has a folder window here."));
  if (signal?.aborted) return Promise.resolve(null);
  if (!picking) {
    const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$top = New-Object System.Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false;Opacity=0}
$top.Show(); $top.Activate()
$pick = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{Description='Folder for the game';ShowNewFolderButton=$true}
if ($pick.ShowDialog($top) -eq 'OK') { [Console]::Out.Write($pick.SelectedPath) }`;
    const end = new AbortController();
    const promise = new Promise<string | null>((resolve, reject) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
        { timeout: 300_000, windowsHide: true, signal: end.signal },
        (error, out) => {
          if (end.signal.aborted) resolve(null);
          else if (error) reject(new Error("The folder window could not be opened. Type the folder in."));
          else resolve(out.trim() || null);
        },
      );
    }).finally(() => {
      if (picking?.end === end) picking = undefined;
    });
    picking = { promise, end, waiters: 0 };
  }
  const current = picking;
  current.waiters++;
  return new Promise<string | null>((resolve, reject) => {
    let done = false;
    const finish = (ok: boolean, value: unknown): void => {
      if (done) return;
      done = true;
      signal?.removeEventListener("abort", onAbort);
      current.waiters--;
      if (ok) resolve(value as string | null);
      else reject(value);
    };
    const onAbort = (): void => {
      // Close the shared dialog only when no caller is still waiting on it.
      if (!done && current.waiters <= 1) current.end.abort();
      finish(true, null);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    current.promise.then(
      (folder) => finish(true, folder),
      (error) => finish(false, error),
    );
  });
}
