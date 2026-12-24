import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomicSync, type SafePathBroker } from "@zoawu/core";
import { readUProject } from "./unreal-adapter.js";

const TEMPLATE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "templates", "unreal-play");
const PLUGINS = ["ZoawuPlay", "Water", "GeometryScripting"];

/** What the plays of all games share: what things there are, how land looks, how people move, who there is and what they wear, what there is to hear. */
export const playBook = (name: "barks" | "goods" | "looks" | "moves" | "music" | "people" | "sounds" | "things"): unknown => JSON.parse(readFileSync(path.join(TEMPLATE, `${name}.json`), "utf8"));

/** The packs that some data takes its things from: `/Game/<pack>/…`. What Zoawu makes itself is no pack. */
export function packsOf(...data: unknown[]): string[] {
  const found = new Set([...JSON.stringify(data).matchAll(/"\/Game\/([A-Za-z0-9_-]+)\//g)].map((m) => m[1]!));
  found.delete("Zoawu");
  return [...found].sort();
}

/**
 * Brings packs from the store of this computer into a game and answers which are in neither. A file is linked and not copied, so a
 * game costs no room for it. The editor writes beside a file and swaps, so a change made in one game stays in that game.
 */
export function bringPacks(root: SafePathBroker, store: string, packs: string[]): string[] {
  const missing: string[] = [];
  for (const pack of packs) {
    const from = path.join(store, "Content", pack), to = root.resolveRelative(`Content/${pack}`);
    if (existsSync(from)) link(from, to);
    else if (!existsSync(to)) missing.push(pack);
  }
  return missing;
}

/** The same for packs that are plugins of content. In the store they lie at any depth, where the engine put them. */
export function bringPlugins(root: SafePathBroker, store: string, packs: string[]): string[] {
  const at = path.join(store, "Plugins"), all = existsSync(at) ? readdirSync(at, { recursive: true, encoding: "utf8" }) : [];
  return packs.filter((pack) => {
    const file = all.find((f) => path.basename(f) === `${pack}.uplugin`), to = root.resolveRelative(`Plugins/${pack}`);
    if (file) link(path.dirname(path.join(at, file)), to);
    return !file && !existsSync(to);
  });
}

function link(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (entry.isDirectory()) link(source, target);
    else if (entry.isFile() && !existsSync(target)) {
      try {
        linkSync(source, target);
      } catch {
        copyFileSync(source, target); // another disk
      }
    }
  }
}

/** Is this asset in the game? `/Game/A/B` or `/Game/A/B.B`. */
export const hasAsset = (root: SafePathBroker) => (asset: string, kind: "uasset" | "umap" = "uasset"): boolean =>
  asset.startsWith("/Engine/") || (asset.startsWith("/Game/") && existsSync(root.resolveRelative(`Content/${asset.slice(6).split(".")[0]!}.${kind}`)));

/** Makes a game able to play missions: the plugin, what it stands on, and the settings. What is there already stays. */
export function bringPlay(root: SafePathBroker, place: string, packs: string[] = []): void {
  // A source of an older plugin that the new one no longer has would still be compiled.
  const code = "Plugins/ZoawuPlay/Source/ZoawuPlay", ours = path.join(TEMPLATE, "ZoawuPlay/Source/ZoawuPlay");
  for (const file of existsSync(root.resolveRelative(code)) ? readdirSync(root.resolveRelative(code)) : []) if (/^Zw\w+\.(cpp|h)$/.test(file) && !existsSync(path.join(ours, file))) rmSync(root.resolveRelative(`${code}/${file}`));
  cpSync(path.join(TEMPLATE, "ZoawuPlay"), root.resolveRelative("Plugins/ZoawuPlay"), { recursive: true });
  const { fullPath } = readUProject(root.canonicalRoot);
  const project = JSON.parse(readFileSync(fullPath, "utf8")) as { Plugins?: Array<{ Name: string; Enabled: boolean }> };
  const plugins = (project.Plugins ??= []);
  const before = JSON.stringify(plugins);
  for (const Name of [...PLUGINS, ...packs]) {
    const listed = plugins.find((p) => p.Name === Name);
    if (listed) listed.Enabled = true;
    else plugins.push({ Name, Enabled: true });
  }
  if (JSON.stringify(plugins) !== before) writeFileAtomicSync(root.resolveRelative(path.basename(fullPath)), `${JSON.stringify(project, null, 2)}\n`);

  const map = `/Game/Zoawu/Worlds/${place}`;
  settle(root, "Config/DefaultEngine.ini", {
    "/Script/EngineSettings.GameMapsSettings": [`GameDefaultMap=${map}.${place}`],
    // As in the template of a new game, for one that is older than these.
    "/Script/Engine.RendererSettings": ["r.EyeAdaptation.CachedLightingPreExposure=12", "r.MotionBlur.Amount=0.3"],
    // Sixty frames a second on a laptop, measured on an island of palms (docs/evidence). Shadows of the sun as fine as a
    // pixel, not finer, cost a third; the picture gives up a little sharpness before it gives up a frame. Above 67 % the
    // memory of an 8 GB card runs over, and every frame takes three times as long.
    SystemSettings: [
      "r.Shadow.Virtual.ResolutionLodBiasDirectional=0", "r.Shadow.Virtual.ResolutionLodBiasDirectionalMoving=0",
      "r.DynamicRes.OperationMode=2", "r.DynamicRes.FrameTimeBudget=15.5", "r.DynamicRes.MinScreenPercentage=42", "r.DynamicRes.MaxScreenPercentage=67",
      "r.TSR.History.ScreenPercentage=100",
      // Triangles of two pixels instead of one: 2.5 ms of a frame among palms, and no difference in the pictures.
      "r.Nanite.MaxPixelsPerEdge=2",
      // The shadow of a cloud is hundreds of metres wide and soft: half as fine costs a third.
      "r.VolumetricCloud.ShadowMap.MaxResolution=256",
    ],
    // Bodies and falling things are reckoned in steps of a sixtieth of a second at most, however slow the picture is: a
    // long step carries them through walls, and lets them land elsewhere on a slower computer.
    "/Script/Engine.PhysicsSettings": ["bSubstepping=True", "MaxSubstepDeltaTime=0.016667", "MaxSubsteps=6"],
    // Bodies answer to shots on a channel of their own; walls do not.
    "/Script/Engine.CollisionProfile": ['+DefaultChannelResponses=(Channel=ECC_GameTraceChannel1,DefaultResponse=ECR_Ignore,bTraceType=True,bStaticObject=False,Name="ZoawuShot")'],
    // Fine enough for doors, and a way may lead from one end of an island to the other.
    "/Script/NavigationSystem.RecastNavMesh": ["DefaultMaxSearchNodes=65536", "NavMeshResolutionParams[1]=(CellSize=10,CellHeight=10,AgentMaxStepHeight=35)"],
    // Everybody in a full house gives way to everybody else (ZwMind).
    "/Script/AIModule.CrowdManager": ["MaxAgents=120", "MaxAgentRadius=60"],
    // As tall as a person (ZwPerson): the engine's own measure would lead under a parasol that stops them.
    "/Script/NavigationSystem.NavigationSystemV1": ['+SupportedAgents=(Name="Person",AgentRadius=35,AgentHeight=184,NavDataClass="/Script/NavigationSystem.RecastNavMesh")'],
  });
  settle(root, "Config/DefaultGame.ini", {
    "/Script/UnrealEd.ProjectPackagingSettings": [
      `+MapsToCook=(FilePath="${map}")`,
      // The mission names its assets in words, which the cook cannot follow.
      '+DirectoriesToAlwaysStageAsUFS=(Path="Zoawu/Play")',
    ],
  });
}

/** Sets lines of an ini file. `Key=` replaces the key, `+Key=` adds the line when it is not there. */
export function settle(root: SafePathBroker, file: string, sections: Record<string, string[]>): void {
  const target = root.resolveRelative(file);
  const lines = existsSync(target) ? readFileSync(target, "utf8").replace(/\r\n/g, "\n").trimEnd().split("\n") : [];
  const before = lines.join("\n");
  for (const [section, wanted] of Object.entries(sections)) {
    let head = lines.indexOf(`[${section}]`);
    if (head < 0) head = lines.push(...(lines.length ? [""] : []), `[${section}]`) - 1;
    for (const line of wanted) {
      const rest = lines.slice(head + 1), next = rest.findIndex((l) => l.startsWith("[")), own = next < 0 ? rest : rest.slice(0, next);
      if (own.includes(line)) continue;
      const key = line.slice(0, line.indexOf("=") + 1), at = line.startsWith("+") ? -1 : own.findIndex((l) => l.startsWith(key));
      lines.splice(head + 1 + Math.max(at, 0), at < 0 ? 0 : 1, line);
    }
  }
  if (lines.join("\n") !== before) {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileAtomicSync(target, `${lines.join("\n")}\n`);
  }
}
