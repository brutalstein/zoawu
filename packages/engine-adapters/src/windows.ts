import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ArcadeDesign } from "@zoawu/contracts";
import { writeFileAtomicSync } from "@zoawu/core";
import { run } from "./tools.js";

export function findWindows(): string | { missing: string } {
  const csc = path.join(process.env.WINDIR ?? "", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  return process.platform === "win32" && process.env.WINDIR && existsSync(csc) ? csc : { missing: "the Windows C# compiler" };
}

// C# also reads some Unicode characters as line breaks.
const literal = (text: string) => '"' + text.replace(/[^ -~]|["\\]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`) + '"';

export function windowsLauncher(design: ArcadeDesign, projectId: string): string {
  const id = design.id.replace(/[^a-z0-9-]/g, "").slice(0, 40);
  const hash = createHash("sha256").update(JSON.stringify([projectId, design.id])).digest("hex").slice(0, 16);
  return String.raw`using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

static class Game {
  [STAThread]
  static void Main() {
    try {
      var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
      var folder = Path.Combine(local, "${`Zoawu-${id}-${hash}`}");
      Directory.CreateDirectory(folder);
      var page = Path.Combine(folder, "game.html");
      var temp = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".tmp");
      try {
        using (var html = Assembly.GetExecutingAssembly().GetManifestResourceStream("game.html"))
        using (var output = File.Create(temp)) html.CopyTo(output);
        if (File.Exists(page)) File.Replace(temp, page, null);
        else {
          try { File.Move(temp, page); }
          catch (IOException) {
            if (!File.Exists(page)) throw;
            File.Replace(temp, page, null);
          }
        }
      } finally {
        File.Delete(temp);
      }
      var url = new Uri(page).AbsoluteUri;
      var args = "--app=\"" + url + "\" --user-data-dir=\"" + Path.Combine(folder, "profile") + "\" --window-size=${design.shape === "portrait" ? "480,800" : "1000,620"}";
      var roots = new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), local };
      foreach (var browser in new[] { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe" }) {
        foreach (var root in roots) {
          if (String.IsNullOrEmpty(root)) continue;
          var exe = Path.Combine(root, browser);
          if (!File.Exists(exe)) continue;
          try {
            Process.Start(new ProcessStartInfo(exe, args) { UseShellExecute = false });
            return;
          } catch (Win32Exception) {}
        }
      }
      Process.Start(new ProcessStartInfo(page) { UseShellExecute = true });
    } catch (Exception error) {
      MessageBox.Show(error.Message, ${literal(design.title)}, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
  }
}
`;
}

/** The Android mark in a 32-bit Windows icon, with a bitmap and its transparency mask. */
function iconOf({ colors }: ArcadeDesign): Buffer {
  const side = 32, start = 22, bitmap = start + 40;
  const icon = Buffer.alloc(bitmap + side * side * 4 + side * 4);
  icon.writeUInt16LE(1, 2);
  icon.writeUInt16LE(1, 4);
  icon[6] = icon[7] = side;
  icon.writeUInt16LE(1, 10);
  icon.writeUInt16LE(32, 12);
  icon.writeUInt32LE(icon.length - start, 14);
  icon.writeUInt32LE(start, 18);
  icon.writeUInt32LE(40, start);
  icon.writeUInt32LE(side, start + 4);
  icon.writeUInt32LE(side * 2, start + 8);
  icon.writeUInt16LE(1, start + 12);
  icon.writeUInt16LE(32, start + 14);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const markX = (x + 0.5) * 108 / side, markY = (side - y - 0.5) * 108 / side;
      const radius = Math.hypot(markX - 54, markY - 54);
      const triangle = markX >= 48 && Math.abs(markY - 54) <= (66 - markX) * 10.5 / 18;
      const color = triangle ? colors.onAccent : radius <= 21 ? colors.accent : radius <= 28 ? colors.main : colors.back;
      icon.writeUInt32LE(0xff000000 + Number.parseInt(color.slice(1), 16), bitmap + (y * side + x) * 4);
    }
  }
  return icon;
}

/** An unsigned game with its page inside. The compiler is part of the .NET Framework on Windows. */
export async function packWindows({ csc, design, projectId, html, out, signal }: { csc: string; design: ArcadeDesign; projectId: string; html: string; out: string; signal?: AbortSignal | undefined }): Promise<void> {
  signal?.throwIfAborted();
  const at = mkdtempSync(path.join(os.tmpdir(), "zoawu-windows-"));
  try {
    writeFileSync(path.join(at, "Game.cs"), windowsLauncher(design, projectId));
    writeFileSync(path.join(at, "game.html"), html);
    writeFileSync(path.join(at, "game.ico"), iconOf(design));
    const { ok, out: printed, err } = await run({ exe: csc, args: [] }, ["/nologo", "/target:winexe", "/reference:System.Windows.Forms.dll", "/resource:game.html,game.html", "/win32icon:game.ico", "/out:game.exe", "Game.cs"], { cwd: at, timeoutMs: 60_000, signal });
    signal?.throwIfAborted();
    if (!ok) throw new Error(`Windows: making the game failed. ${(err || printed).trim().slice(0, 700)}`);
    writeFileAtomicSync(out, readFileSync(path.join(at, "game.exe")));
  } finally {
    rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
