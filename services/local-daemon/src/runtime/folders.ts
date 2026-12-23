import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Where a new game goes when nobody says otherwise: a folder of its own that is not in use yet. */
export function freeFolder(name: string, home = os.homedir()): string {
  const plain = name.normalize("NFKC").replace(/[<>:"/\\|?*\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 60);
  const base = path.join(home, "Zoawu Games", plain || "New game");
  for (let n = 1; ; n++) {
    const folder = n === 1 ? base : `${base} ${n}`;
    if (!existsSync(folder) || readdirSync(folder).length === 0) return folder;
  }
}

/** The folder window of Windows, in front of the browser. Null when it is closed without a choice. */
export function pickFolder(): Promise<string | null> {
  if (process.platform !== "win32") return Promise.reject(new Error("Type the folder in: only Windows has a folder window here."));
  const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$top = New-Object System.Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false;Opacity=0}
$top.Show(); $top.Activate()
$pick = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{Description='Folder for the game';ShowNewFolderButton=$true}
if ($pick.ShowDialog($top) -eq 'OK') { [Console]::Out.Write($pick.SelectedPath) }`;
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
      { timeout: 300_000, windowsHide: true },
      (error, out) => (error ? reject(new Error("The folder window could not be opened. Type the folder in.")) : resolve(out.trim() || null)),
    );
  });
}
