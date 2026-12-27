import { createHash, randomBytes } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ArcadeDesign } from "@zoawu/contracts";
import { writeFileAtomicSync } from "@zoawu/core";
import { findProgram, run } from "./tools.js";
import { filesUnder, writeZip } from "./zip.js";

const LEAST_ANDROID = 26;
/** One keytool run per keystore file so concurrent exports never corrupt it. */
const makingKey = new Map<string, Promise<void>>();

export interface AndroidKit {
  /** Folder of the build tools, the platform's `android.jar`, its number, and where Java's programs are. */
  tools: string;
  platform: string;
  level: number;
  java: (program: "java" | "javac" | "keytool" | "jar" | "jarsigner") => string;
}

const newest = (dir: string, number: (name: string) => number) => (existsSync(dir) ? readdirSync(dir).filter((n) => Number.isFinite(number(n))).sort((a, b) => number(b) - number(a)) : []);

/** The Android SDK and the JDK as they stand on this computer, or what is missing. */
export function findAndroid(env = process.env): AndroidKit | { missing: string } {
  const sdk = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Android", "Sdk"), path.join(os.homedir(), "Library", "Android", "sdk"), path.join(os.homedir(), "Android", "Sdk")].find((d) => d && existsSync(path.join(d, "build-tools")));
  if (!sdk) return { missing: "the Android SDK" };
  const version = (n: string) => n.split(/[.-]/).slice(0, 3).reduce((sum, part) => sum * 1000 + Number(part), 0);
  const build = newest(path.join(sdk, "build-tools"), version).find((n) => existsSync(path.join(sdk, "build-tools", n, "lib", "d8.jar")));
  const platform = newest(path.join(sdk, "platforms"), (n) => Number(n.replace("android-", ""))).find((n) => existsSync(path.join(sdk, "platforms", n, "android.jar")));
  if (!build || !platform) return { missing: "a platform and build tools of the Android SDK" };
  const suffix = process.platform === "win32" ? ".exe" : "", home = env.JAVA_HOME && existsSync(path.join(env.JAVA_HOME, "bin", `javac${suffix}`)) ? path.join(env.JAVA_HOME, "bin") : undefined;
  // Android Studio brings a JDK of its own.
  const studio = env.PROGRAMFILES && path.join(env.PROGRAMFILES, "Android", "Android Studio", "jbr", "bin");
  const found = home ?? (findProgram("javac") ? path.dirname(findProgram("javac")!) : studio && existsSync(path.join(studio, `javac${suffix}`)) ? studio : undefined);
  if (!found) return { missing: "a Java Development Kit" };
  return { tools: path.join(sdk, "build-tools", build), platform: path.join(sdk, "platforms", platform, "android.jar"), level: Number(platform.replace("android-", "")), java: (program) => path.join(found, `${program}${suffix}`) };
}

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** A text in the resources of Android: a quote, a backslash, or an at sign at its head has a meaning there. */
const words = (s: string) => xml(s.replace(/[\\'"]/g, "\\$&").replace(/^[@?]/, "\\$&"));

/** The name Android knows a game by. Two games never share one, also when their names are written alike in this alphabet. */
export const packageOf = (design: ArcadeDesign, projectId: string) => `games.zoawu.g${createHash("sha256").update(projectId).digest("hex").slice(0, 10)}.${`g${design.id.replace(/[^a-z0-9]/g, "")}`}`;

const manifest = (pack: string, design: ArcadeDesign, level: number, code: number) => `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${pack}" android:versionCode="${code}" android:versionName="1.0.${code}">
  <uses-sdk android:minSdkVersion="${LEAST_ANDROID}" android:targetSdkVersion="${level}"/>
  <uses-permission android:name="android.permission.VIBRATE"/>
  <application android:label="@string/name" android:icon="@mipmap/icon" android:appCategory="game" android:allowBackup="true" android:enableOnBackInvokedCallback="false" android:hardwareAccelerated="true" android:theme="@style/Game">
    <activity android:name="games.zoawu.Game" android:exported="true" android:screenOrientation="${design.shape === "portrait" ? "sensorPortrait" : "sensorLandscape"}" android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden|uiMode|density">
      <intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
    </activity>
  </application>
</manifest>`;

/** One full window with the page in it. It has no permission for the network, so nothing gets in or out. */
const ACTIVITY = `package games.zoawu;
import android.app.Activity;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
public class Game extends Activity {
  private WebView page;
  @Override protected void onCreate(Bundle kept) {
    super.onCreate(kept);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    getWindow().getAttributes().layoutInDisplayCutoutMode = android.os.Build.VERSION.SDK_INT >= 28 ? 1 : 0;
    page = new WebView(this);
    page.setBackgroundColor(getResources().getColor(R.color.back, getTheme()));
    WebSettings s = page.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setBlockNetworkLoads(true);
    s.setTextZoom(100);
    setContentView(page);
    try (InputStream in = getAssets().open("game.html")) {
      ByteArrayOutputStream all = new ByteArrayOutputStream();
      byte[] part = new byte[65536];
      for (int n; (n = in.read(part)) > 0;) all.write(part, 0, n);
      page.loadDataWithBaseURL("https://game.zoawu.invalid/", all.toString("UTF-8"), "text/html", "UTF-8", null);
    } catch (java.io.IOException e) { throw new RuntimeException(e); }
  }
  @Override public void onWindowFocusChanged(boolean has) {
    super.onWindowFocusChanged(has);
    if (has) page.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
  }
  @Override public void onBackPressed() {
    page.evaluateJavascript("!dispatchEvent(new CustomEvent('zoawu:back',{cancelable:true}))", went -> { if (!"true".equals(went)) finish(); });
  }
  @Override protected void onPause() { page.onPause(); super.onPause(); }
  @Override protected void onResume() { super.onResume(); page.onResume(); }
  @Override protected void onDestroy() { page.destroy(); super.onDestroy(); }
}`;

const resources = (design: ArcadeDesign): Record<string, string> => ({
  "values/game.xml": `<?xml version="1.0" encoding="utf-8"?><resources><string name="name">${words(design.title)}</string><color name="back">${design.colors.back}</color><style name="Game" parent="android:Theme.Material.NoActionBar.Fullscreen"><item name="android:windowBackground">@color/back</item></style></resources>`,
  "mipmap-anydpi-v26/icon.xml": `<?xml version="1.0" encoding="utf-8"?><adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/back"/><foreground android:drawable="@drawable/mark"/></adaptive-icon>`,
  "drawable/mark.xml": `<?xml version="1.0" encoding="utf-8"?><vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108"><path android:fillColor="${design.colors.main}" android:pathData="M54,26a28,28 0,1 0,0.01 0z"/><path android:fillColor="${design.colors.accent}" android:pathData="M54,33a21,21 0,1 0,0.01 0z"/><path android:fillColor="${design.colors.onAccent}" android:pathData="M48,43.5l18,10.5l-18,10.5z"/></vector>`,
});

/**
 * A light game as an app for Android phones, signed with the owner's own key, without Gradle: the tools of the SDK do it in
 * seconds. The key is made once and must stay, or phones take the next version for another game.
 */
export async function packAndroid(input: { kit: AndroidKit; design: ArcadeDesign; projectId: string; html: string; out: string; bundle?: string; key: { file: string; password: string }; signal?: AbortSignal | undefined }): Promise<void> {
  const { kit, design, html, out, bundle, key, signal } = input;
  const at = mkdtempSync(path.join(os.tmpdir(), "zoawu-android-"));
  const file = (name: string, text: string) => {
    mkdirSync(path.dirname(path.join(at, name)), { recursive: true });
    writeFileSync(path.join(at, name), text);
  };
  const tool = (name: string) => path.join(kit.tools, process.platform === "win32" ? `${name}.exe` : name);
  const env = { ...process.env, ZW_KEY: key.password };
  const step = async (what: string, exe: string, args: string[], cwd = at) => {
    signal?.throwIfAborted();
    const { ok, out, err } = await run({ exe, args: [] }, args, { cwd, timeoutMs: 180_000, env, signal });
    signal?.throwIfAborted();
    if (!ok) throw new Error(`Android: ${what} failed. ${(err || out).trim().split("\n").slice(0, 6).join("\n").slice(0, 700)}`);
  };
  try {
    file("AndroidManifest.xml", manifest(packageOf(design, input.projectId), design, kit.level, Math.floor(Date.now() / 60_000)));
    for (const [name, text] of Object.entries(resources(design))) file(`res/${name}`, text);
    file("assets/game.html", html);
    file("src/games/zoawu/Game.java", ACTIVITY);
    mkdirSync(path.join(at, "gen"));
    mkdirSync(path.join(at, "classes"));
    await step("reading the pictures", tool("aapt2"), ["compile", "--dir", "res", "-o", "res.zip"]);
    const link = ["-I", kit.platform, "--manifest", "AndroidManifest.xml", "-A", "assets", "res.zip"];
    await step("putting it together", tool("aapt2"), ["link", "-o", "bare.apk", "--java", "gen", "--custom-package", "games.zoawu", ...link]);
    await step("compiling", kit.java("javac"), ["-nowarn", "-encoding", "UTF-8", "--release", "11", "-classpath", kit.platform, "-d", "classes", path.join("src", "games", "zoawu", "Game.java"), path.join("gen", "games", "zoawu", "R.java")]);
    const classes = readdirSync(path.join(at, "classes", "games", "zoawu")).map((n) => path.join("classes", "games", "zoawu", n));
    await step("translating", kit.java("java"), ["-cp", path.join(kit.tools, "lib", "d8.jar"), "com.android.tools.r8.D8", "--release", "--lib", kit.platform, "--min-api", String(LEAST_ANDROID), "--output", ".", ...classes]);
    await step("adding the program", tool("aapt"), ["add", "bare.apk", "classes.dex"]);
    await step("aligning", tool("zipalign"), ["-f", "-p", "4", "bare.apk", "game.apk"]);
    const keyId = process.platform === "win32" ? path.resolve(key.file).toLowerCase() : path.resolve(key.file);
    while (makingKey.has(keyId)) {
      await makingKey.get(keyId)?.catch(() => undefined);
      signal?.throwIfAborted();
    }
    if (!existsSync(key.file)) {
      const createKey = (async () => {
        mkdirSync(path.dirname(key.file), { recursive: true });
        const tempKey = path.join(path.dirname(key.file), `.${path.basename(key.file)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
        try {
          await step("making a key", kit.java("keytool"), ["-genkeypair", "-keystore", tempKey, "-storetype", "PKCS12", "-alias", "game", "-keyalg", "RSA", "-keysize", "3072", "-validity", "12000", "-dname", "CN=Zoawu game", "-storepass:env", "ZW_KEY"]);
          try {
            // Hard link publishes atomically without ever replacing a key that already exists.
            linkSync(tempKey, key.file);
          } catch (error) {
            const code = (error as NodeJS.ErrnoException)?.code;
            if (code === "EEXIST") return;
            if (!existsSync(key.file)) renameSync(tempKey, key.file);
          }
        } finally {
          rmSync(tempKey, { force: true });
        }
      })();
      makingKey.set(keyId, createKey);
      try {
        await createKey;
      } finally {
        if (makingKey.get(keyId) === createKey) makingKey.delete(keyId);
      }
    }
    await step("signing", kit.java("java"), ["-jar", path.join(kit.tools, "lib", "apksigner.jar"), "sign", "--ks", key.file, "--ks-key-alias", "game", "--ks-pass", "env:ZW_KEY", "game.apk"]);
    await step("checking the signature", kit.java("java"), ["-jar", path.join(kit.tools, "lib", "apksigner.jar"), "verify", "game.apk"]);
    writeFileAtomicSync(out, readFileSync(path.join(at, "game.apk")));
    if (bundle) {
      await step("linking the Play Store bundle", tool("aapt2"), ["link", "--proto-format", "-o", "linked.apk", ...link]);
      const linked = path.join(at, "linked");
      mkdirSync(linked);
      await step("opening the linked resources", kit.java("jar"), ["xf", path.join(at, "linked.apk")], linked);
      // BundleConfig.bundletool (field 1) holds Bundletool.version (field 2).
      const version = "1.18.2";
      const config = Buffer.concat([Buffer.from([0x0a, version.length + 2, 0x12, version.length]), Buffer.from(version)]);
      const archive = path.join(at, "game.aab");
      await writeZip(archive, [
        { name: "BundleConfig.pb", source: config },
        { name: "base/manifest/AndroidManifest.xml", source: path.join(linked, "AndroidManifest.xml") },
        { name: "base/resources.pb", source: path.join(linked, "resources.pb") },
        { name: "base/dex/classes.dex", source: path.join(at, "classes.dex") },
        ...[...filesUnder(linked, "res"), ...filesUnder(linked, "assets")].map((entry) => ({ ...entry, name: "base/" + entry.name })),
      ]);
      await step("signing the Play Store bundle", kit.java("jarsigner"), ["-keystore", key.file, "-storepass:env", "ZW_KEY", archive, "game"]);
      await step("checking the bundle signature", kit.java("jarsigner"), ["-verify", archive]);
      writeFileAtomicSync(bundle, readFileSync(archive));
    }
  } finally {
    rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
export const newKeyPassword = () => randomBytes(24).toString("base64url");
