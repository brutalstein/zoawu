import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ArcadeDesign } from "@zoawu/contracts";
import { writeFileAtomicSync } from "@zoawu/core";
import { run } from "./tools.js";

export function findWindows(): string | { missing: string } {
  const csc = path.join(process.env.WINDIR ?? "", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  return process.platform === "win32" && process.env.WINDIR && existsSync(csc) ? csc : { missing: "the Windows C# compiler" };
}

// C# also reads some Unicode characters as line breaks.
const literal = (text: string) => '"' + text.replace(/[^ -~]|["\\]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`) + '"';

/** Beside the page in the game: Microsoft's window for web pages, from its SDK 1.0.4370.26. What it draws with is a part of Windows 11. */
const WINDOW = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../vendor/webview2");
const PARTS = ["Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll", "LICENSE"];

/** The game as a program of its own: one window over the whole screen, and nothing of a browser around it. */
export function windowsLauncher(design: ArcadeDesign, projectId: string): string {
  const id = design.id.replace(/[^a-z0-9-]/g, "").slice(0, 40);
  const hash = createHash("sha256").update(JSON.stringify([projectId, design.id])).digest("hex").slice(0, 16);
  const [wide, high] = design.shape === "portrait" ? [480, 800] : [1280, 720];
  return String.raw`using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle(${literal(design.title)})]
[assembly: AssemblyProduct(${literal(design.title)})]
[assembly: AssemblyDescription(${literal(design.tagline)})]
[assembly: AssemblyVersion("1.0.0.0")]

static class Game {
  public const string Title = ${literal(design.title)};
  public static string Folder, Pages, Page;

  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);

  static Stream Part(string name) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(name); }

  static void Lay(string name, string file) {
    var temp = Path.Combine(Folder, Guid.NewGuid().ToString("N") + ".tmp");
    try {
      using (var part = Part(name))
      using (var output = File.Create(temp)) part.CopyTo(output);
      if (File.Exists(file)) File.Replace(temp, file, null);
      else {
        try { File.Move(temp, file); }
        catch (IOException) {
          if (!File.Exists(file)) throw;
          File.Replace(temp, file, null);
        }
      }
    } finally {
      File.Delete(temp);
    }
  }

  static Assembly Load(object sender, ResolveEventArgs wanted) {
    using (var part = Part(new AssemblyName(wanted.Name).Name + ".dll")) {
      if (part == null) return null;
      var bytes = new MemoryStream();
      part.CopyTo(bytes);
      return Assembly.Load(bytes.ToArray());
    }
  }

  // Main names none of the window's parts, which can only be found once this looks for them.
  [STAThread]
  static void Main() {
    AppDomain.CurrentDomain.AssemblyResolve += Load;
    Start();
  }

  [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
  static void Start() {
    try {
      bool first;
      using (new Mutex(true, "${`Zoawu-${id}-${hash}`}", out first)) {
        if (!first) {
          var self = Process.GetCurrentProcess();
          foreach (var other in Process.GetProcessesByName(self.ProcessName)) if (other.Id != self.Id) SetForegroundWindow(other.MainWindowHandle);
          return;
        }
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        Folder = Path.Combine(local, "${`Zoawu-${id}-${hash}`}");
        Pages = Path.Combine(Folder, "page");
        Page = Path.Combine(Pages, "game.html");
        Directory.CreateDirectory(Pages);
        Lay("game.html", Page);
        try { Play(); }
        catch (Exception error) {
          if (!(error is WebView2RuntimeNotFoundException)) throw;
          Browse(local);
        }
      }
    } catch (Exception error) {
      MessageBox.Show(error.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
  }

  static void Play() {
    Lay("WebView2Loader.dll", Path.Combine(Folder, "WebView2Loader.dll"));
    CoreWebView2Environment.SetLoaderDllFolderPath(Folder);
    CoreWebView2Environment.GetAvailableBrowserVersionString();
    Application.EnableVisualStyles();
    Application.Run(new GameWindow());
  }

  // An older Windows without that window: the browser shows the game.
  static void Browse(string local) {
    var args = "--app=\"" + new Uri(Page).AbsoluteUri + "\" --user-data-dir=\"" + Path.Combine(Folder, "profile") + "\" --start-fullscreen";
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
    Process.Start(new ProcessStartInfo(Page) { UseShellExecute = true });
  }
}

class GameWindow : Form {
  const string Home = "https://game.example/";
  readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
  readonly Label opening = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Text = Game.Title, Font = new Font("Segoe UI", 28, FontStyle.Bold) };

  public GameWindow() {
    Text = Game.Title;
    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    BackColor = ColorTranslator.FromHtml("${design.colors.back}");
    opening.ForeColor = ColorTranslator.FromHtml("${design.colors.ink}");
    view.DefaultBackgroundColor = BackColor;
    StartPosition = FormStartPosition.CenterScreen;
    ClientSize = new Size(${wide}, ${high});
    MinimumSize = new Size(${wide / 2}, ${high / 2});
    // The title lies over the view, which has its full size from the start: a game measures its picture once.
    Controls.Add(opening);
    Controls.Add(view);
    Whole(true);
    Load += Open;
    Activated += (sender, e) => { if (!opening.Visible) view.Focus(); };
  }

  void Whole(bool on) {
    if (on == (FormBorderStyle == FormBorderStyle.None)) return;
    WindowState = FormWindowState.Normal;
    FormBorderStyle = on ? FormBorderStyle.None : FormBorderStyle.Sizable;
    if (on) Bounds = Screen.FromControl(this).Bounds;
    else {
      ClientSize = new Size(${wide}, ${high});
      CenterToScreen();
    }
  }

  async void Open(object sender, EventArgs e) {
    try {
      var how = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required --force_high_performance_gpu");
      await view.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, Path.Combine(Game.Folder, "play"), how));
      var page = view.CoreWebView2;
      var set = page.Settings;
      set.AreDevToolsEnabled = set.AreDefaultContextMenusEnabled = set.AreBrowserAcceleratorKeysEnabled = false;
      set.IsZoomControlEnabled = set.IsPinchZoomEnabled = set.IsSwipeNavigationEnabled = set.IsStatusBarEnabled = false;
      set.IsGeneralAutofillEnabled = set.IsPasswordAutosaveEnabled = false;
      page.SetVirtualHostNameToFolderMapping("game.example", Game.Pages, CoreWebView2HostResourceAccessKind.DenyCors);
      // The game stays in its window, and asks for nothing of this computer.
      page.NavigationStarting += (s, to) => to.Cancel = !to.Uri.StartsWith(Home, StringComparison.Ordinal);
      page.NewWindowRequested += (s, to) => to.Handled = true;
      page.DownloadStarting += (s, to) => to.Cancel = true;
      page.PermissionRequested += (s, to) => to.State = CoreWebView2PermissionState.Deny;
      page.ProcessFailed += (s, to) => { if (to.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) page.Reload(); };
      // Only the shell of the game is heard. The script of the game stands in a closed frame, and frames are not listened to.
      page.WebMessageReceived += (s, said) => {
        var word = said.TryGetWebMessageAsString();
        if (word == "quit") BeginInvoke(new Action(Close));
        else if (word == "full" || word == "window") BeginInvoke(new Action(() => { Whole(word == "full"); view.Focus(); }));
      };
      page.NavigationCompleted += (s, to) => {
        opening.Visible = false;
        view.Focus();
      };
      page.Navigate(Home + "game.html");
    } catch (Exception error) {
      MessageBox.Show(this, error.Message, Game.Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
      Close();
    }
  }
}
`;
}

/** Sharp on every screen, and at home on Windows 10 and 11. */
const MANIFEST = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><assemblyIdentity version="1.0.0.0" name="Game"/>
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>
<compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility>
<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware></windowsSettings></application></assembly>`;

const SIDES = [256, 64, 48, 32, 16];
/** A picture as a Windows icon, in every size that Windows shows. */
async function drawnIcon(picture: Buffer, at: string, signal: AbortSignal | undefined): Promise<Buffer> {
  writeFileSync(path.join(at, "icon"), picture);
  const script = `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Drawing; $all = [Drawing.Image]::FromFile("$pwd\\icon"); foreach ($side in ${SIDES.join()}) { $one = New-Object Drawing.Bitmap $side, $side; $g = [Drawing.Graphics]::FromImage($one); $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'; $g.DrawImage($all, 0, 0, $side, $side); $g.Dispose(); $one.Save("$pwd\\icon-$side.png", [Drawing.Imaging.ImageFormat]::Png) }`;
  const { ok, err } = await run({ exe: "powershell.exe", args: [] }, ["-NoProfile", "-NonInteractive", "-Command", script], { cwd: at, timeoutMs: 60_000, signal });
  if (!ok) throw new Error(`Windows: the icon could not be made. ${err.trim().slice(0, 300)}`);
  const images = SIDES.map((side) => readFileSync(path.join(at, `icon-${side}.png`))), head = Buffer.alloc(6 + 16 * SIDES.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(SIDES.length, 4);
  let from = head.length;
  images.forEach((image, i) => {
    const entry = 6 + 16 * i;
    head[entry] = head[entry + 1] = SIDES[i]! % 256;
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(image.length, entry + 8);
    head.writeUInt32LE(from, entry + 12);
    from += image.length;
  });
  return Buffer.concat([head, ...images]);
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
export async function packWindows({ csc, design, projectId, html, icon, out, signal }: { csc: string; design: ArcadeDesign; projectId: string; html: string; /** A picture of its own, or the mark in the colors of the game. */ icon?: Buffer | undefined; out: string; signal?: AbortSignal | undefined }): Promise<void> {
  signal?.throwIfAborted();
  const at = mkdtempSync(path.join(os.tmpdir(), "zoawu-windows-"));
  try {
    writeFileSync(path.join(at, "Game.cs"), windowsLauncher(design, projectId));
    writeFileSync(path.join(at, "game.html"), html);
    writeFileSync(path.join(at, "game.ico"), icon ? await drawnIcon(icon, at, signal) : iconOf(design));
    writeFileSync(path.join(at, "game.manifest"), MANIFEST);
    for (const part of PARTS) copyFileSync(path.join(WINDOW, part), path.join(at, part));
    const { ok, out: printed, err } = await run({ exe: csc, args: [] }, ["/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/reference:System.Drawing.dll", "/reference:System.Windows.Forms.dll", ...PARTS.slice(0, 2).map((part) => `/reference:${part}`), "/resource:game.html,game.html", ...PARTS.map((part) => `/resource:${part},${part}`), "/win32icon:game.ico", "/win32manifest:game.manifest", "/out:game.exe", "Game.cs"], { cwd: at, timeoutMs: 60_000, signal });
    signal?.throwIfAborted();
    if (!ok) throw new Error(`Windows: making the game failed. ${(err || printed).trim().slice(0, 700)}`);
    writeFileAtomicSync(out, readFileSync(path.join(at, "game.exe")));
  } finally {
    rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
