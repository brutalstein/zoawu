import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CAST = path.resolve("samples/cast-unreal");
const recipes = readdirSync(path.join(CAST, "cast")).filter((f) => f.endsWith(".json"));

describe("people made in Unreal", () => {
  it.each(recipes)("%s only photographs in a light it has, one picture per name", (file) => {
    const recipe = JSON.parse(readFileSync(path.join(CAST, "cast", file), "utf8"));
    const shots: Array<{ name: string; look: string }> = recipe.shots;
    expect(shots.length).toBeGreaterThan(0);
    for (const shot of shots) expect(Object.keys(recipe.looks)).toContain(shot.look);
    expect(new Set(shots.map((s) => s.name)).size).toBe(shots.length);
  });

  it.each(recipes)("%s only films motions it has, with lines that can be recorded again", (file) => {
    const recipe = JSON.parse(readFileSync(path.join(CAST, "cast", file), "utf8"));
    const motions: Record<string, { speech?: { says: string; voice: { instruction: string; seed: number } } }> = recipe.motions ?? {};
    for (const shot of recipe.shots) if (shot.motion || shot.film) expect(Object.keys(motions)).toContain(shot.motion);
    for (const { speech } of Object.values(motions)) {
      if (!speech) continue;
      expect(speech.says).toBeTruthy();
      expect(speech.voice.instruction).toBeTruthy();
      expect(speech.voice.seed).toBeTypeOf("number");
    }
  });

  for (const [what, file] of [
    ["blends a spoken line into a motion", "blend.py"],
    ["finds where the camera stands", "framing.py"],
    ["knows who does what at every second of a scene", "acting.py"],
    ["measures the light on a face", "meter.py"],
  ] as const) {
    it(what, ({ skip }) => {
      const run = spawnSync("python", ["-B", path.resolve("workers/unreal", file)], { encoding: "utf8", timeout: 12_000 });
      if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
      expect(run.error).toBeUndefined();
      expect(run.status, run.stderr).toBe(0);
      expect(run.stderr).toBe("");
      expect(run.stdout.trim()).toBe("ok");
    });
  }

  it("keeps the token that the editor writes into the project settings out of the repo", () => {
    expect(readFileSync(path.join(CAST, "Config/DefaultEngine.ini"), "utf8")).not.toContain("SecurityToken");
  });

  const runWorkerCheck = (script: string, skip: () => void) => {
    const run = spawnSync("python", ["-B", "-c", script, path.resolve("workers/unreal")], { encoding: "utf8", timeout: 12_000 });
    if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") skip();
    expect(run.error).toBeUndefined();
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.stdout.trim()).toBe("ok");
  };

  it("unrigs an already rigged person before re-requesting a different rig type", ({ skip }) => {
    runWorkerCheck(
      `
import json, os, sys, tempfile, types
from types import SimpleNamespace

sys.path.insert(0, sys.argv[1])
calls = []
state = {"rigged": True}
asset = SimpleNamespace(set_editor_property=lambda k, v: None, get_editor_property=lambda k: True)
class Maker:
    def try_add_object_to_edit(self, a): return True
    def get_face_model_coefficients(self, a): return [0.0]
    def remove_face_rig(self, a):
        calls.append("unrig")
        state["rigged"] = False
    def request_auto_rigging(self, a, params):
        calls.append(("rig", params.rig_type))
    def can_build_meta_human(self, a, flag):
        return state["rigged"]

maker = Maker()
unreal = types.ModuleType("unreal")
unreal.MetaHumanCharacterEditorSubsystem = object()
unreal.MetaHumanCharacterSkinPreviewMaterial = SimpleNamespace(EDITABLE=1)
unreal.MetaHumanRigType = SimpleNamespace(JOINTS_ONLY=1, JOINTS_AND_BLEND_SHAPES=2)
unreal.MetaHumanCharacterAutoRiggingRequestParams = lambda **kw: SimpleNamespace(**kw)
unreal.EditorAssetLibrary = SimpleNamespace(does_asset_exist=lambda p: True, save_loaded_asset=lambda a: None)
unreal.load_asset = lambda p: asset
unreal.get_editor_subsystem = lambda cls: maker
sys.modules["unreal"] = unreal

from making import Making
from person import Person

with tempfile.TemporaryDirectory() as tmp:
    out, shelf = os.path.join(tmp, "out"), os.path.join(tmp, "shelf")
    os.makedirs(out)
    os.makedirs(shelf)
    with open(os.path.join(out, "made.json"), "w", encoding="utf-8") as f:
        json.dump({"rig": {"type": "JOINTS_ONLY"}, "textures": {"size": "RES2K"}}, f)
    p = Person("Ada", shelf)
    m = Making(p, out, shelf, [])
    assert p.rigged and m.done["rig"] == {"type": "JOINTS_ONLY"}
    recipe = {"rig": {"type": "JOINTS_AND_BLEND_SHAPES"}, "textures": {"size": "RES2K"}}
    m.order(recipe, Making.PARTS)
    assert calls == ["unrig", ("rig", 2)], calls
    assert "rig" not in m.done and m.unsaved
    assert m.arrived() == []
    state["rigged"] = True
    assert m.arrived() == ["rig"]
    assert m.done["rig"] == {"type": "JOINTS_AND_BLEND_SHAPES"}
    assert os.path.exists(m.signed)
print("ok")
`,
      skip,
    );
  });

  it("retries a cast film order when a recipe edit interrupts it mid-render", ({ skip }) => {
    runWorkerCheck(
      `
import json, os, sys, tempfile, types
from types import SimpleNamespace

sys.path.insert(0, sys.argv[1])
unreal = types.ModuleType("unreal")
sys.modules["unreal"] = unreal

import cast

with tempfile.TemporaryDirectory() as tmp:
    out, shelf = os.path.join(tmp, "out"), os.path.join(tmp, "shelf")
    os.makedirs(out)
    os.makedirs(shelf)
    recipe_path = os.path.join(tmp, "ada.json")
    desk_path = os.path.join(out, "desk.json")
    recipe = {
        "name": "Ada",
        "looks": {"day": []},
        "motions": {"m": {"Face": "F", "Body": "B"}},
        "shots": [{"name": "talk", "look": "day", "motion": "m", "distance": 100, "size": [64, 64], "film": {"seconds": 0.2, "rate": 10}}],
    }
    with open(recipe_path, "w", encoding="utf-8") as f:
        json.dump(recipe, f)
    with open(desk_path, "w", encoding="utf-8") as f:
        json.dump({"view": None, "make": {"talk": 5}}, f)

    d = cast.Desk({"ZOAWU_RECIPE": recipe_path, "ZOAWU_OUT": out, "ZOAWU_DESK": desk_path, "ZOAWU_SHELF": shelf})
    d.person = SimpleNamespace(dressed=[], landmarks=lambda: [(0, 0, 0)], measures=lambda: {}, sewn={}, restless=False, hair_moves=lambda on: None)
    d.making = SimpleNamespace(make=lambda r, parts: iter(()), order=lambda r, parts: [], owed=lambda r: [], coming={}, done={}, refused=None, signed=os.path.join(shelf, "signed-in"), keep=lambda: None, arrived=lambda: [])
    d.score = SimpleNamespace(folder=tmp, recorded=lambda m: None, play=lambda m: iter(()), at=lambda t: iter(()), rest=lambda: None)
    d.set = SimpleNamespace(light=lambda l, c: None, frame=lambda s, c: None)
    d.fab = SimpleNamespace(hear=lambda w: None, fill=lambda c: None, step=lambda: False, learn=lambda s: None, told={"came": {}})

    edited = [False]
    spliced = []
    def fake_photo(shot, called_away=None):
        if not edited[0]:
            edited[0] = True
            updated = {**recipe, "looks": {"day": [{"class": "RectLight"}]}}
            with open(recipe_path, "w", encoding="utf-8") as f:
                json.dump(updated, f)
            st = os.stat(recipe_path)
            os.utime(recipe_path, (st.st_atime, st.st_mtime + 5))
        return True
        yield
    def fake_splice(*args, **kwargs):
        spliced.append(True)
        return True
        yield
    d.photograph = fake_photo
    cast.splice = fake_splice

    list(d.turn())
    assert spliced == []
    assert d.filled.get("talk") != 5, d.filled

    list(d.turn())
    assert spliced == [True], spliced
    assert d.filled.get("talk") == 5, d.filled

    with open(desk_path, "w", encoding="utf-8") as f:
        json.dump({"view": None, "make": {"gone": 9}}, f)
    st = os.stat(desk_path)
    os.utime(desk_path, (st.st_atime, st.st_mtime + 5))
    list(d.turn())
    assert d.filled.get("gone") == 9, d.filled
print("ok")
`,
      skip,
    );
  });

  it("handles transient Fab file renames, atomic package copies, and late imports from an earlier listing", ({ skip }) => {
    runWorkerCheck(
      `
import json, os, shutil, sys, tempfile, types
from types import SimpleNamespace

sys.path.insert(0, sys.argv[1])
wardrobe_assets = {}
unreal = types.ModuleType("unreal")
unreal.ToolsetRegistry = SimpleNamespace(execute_tool=lambda tool, fn, args: SimpleNamespace(is_complete=True, error="", value=json.dumps({"returnValue": json.dumps({"status": "ok"})})))
unreal.AssetRegistryHelpers = SimpleNamespace(get_asset_registry=lambda: SimpleNamespace(get_assets_by_path=lambda folder, recursive=True: list(wardrobe_assets.values())))
unreal.EditorAssetLibrary = SimpleNamespace(does_asset_exist=lambda item: item in wardrobe_assets, save_directory=lambda *a, **kw: None)
unreal.log_error = lambda msg: None
sys.modules["unreal"] = unreal

import fab

def make_asset(name):
    pkg = "/Game/Fab/MetaHuman/" + name
    return pkg, SimpleNamespace(
        package_name=pkg,
        asset_name=name,
        asset_class_path=SimpleNamespace(asset_name="MetaHumanWardrobeItem"),
        get_asset=lambda: SimpleNamespace(get_editor_property=lambda k: None),
    )

with tempfile.TemporaryDirectory() as tmp:
    out, shelf, lib = os.path.join(tmp, "out"), os.path.join(tmp, "shelf"), os.path.join(tmp, "lib")
    os.makedirs(out)
    os.makedirs(shelf)
    fab.folder_of = lambda listing: os.path.join(lib, listing)
    now = [1000.0]
    fab.time.time = lambda: now[0]

    # 1. Transient FileNotFoundError during os.path.getsize does not abort folder_size.
    dir_r = fab.folder_of("race")
    os.makedirs(dir_r)
    with open(os.path.join(dir_r, "keep.bin"), "wb") as f:
        f.write(b"12345")
    with open(os.path.join(dir_r, "vanish.tmp"), "wb") as f:
        f.write(b"12")
    real_getsize = os.path.getsize
    def flaky_getsize(p):
        if p.endswith("vanish.tmp"):
            raise FileNotFoundError(p)
        return real_getsize(p)
    os.path.getsize = flaky_getsize
    try:
        assert fab.folder_size(dir_r) == 5
    finally:
        os.path.getsize = real_getsize

    # 2. Non-atomic copy interruption leaves no truncated .mhpkg on the shared shelf.
    f = fab.Fab(out, shelf, lambda img, p: None)
    cid = "33333333-3333-4333-8333-333333333333"
    os.makedirs(fab.folder_of(cid))
    with open(os.path.join(fab.folder_of(cid), "CoatC.mhpkg"), "wb") as fh:
        fh.write(b"good-package")
    pkg_c, asset_c = make_asset("WI_CoatC")
    wardrobe_assets[pkg_c] = asset_c
    real_copyfile = shutil.copyfile
    def failing_copy(src, dst):
        with open(dst, "wb") as fh:
            fh.write(b"partial")
        raise RuntimeError("interrupted")
    shutil.copyfile = failing_copy
    try:
        try:
            list(f.download({"id": cid, "name": "Coat C", "engine": "5.9"}, set()))
        except RuntimeError as err:
            assert "interrupted" in str(err)
        else:
            raise AssertionError("expected interrupted copy")
        assert not os.path.exists(fab.package(shelf, cid))
        assert not os.path.exists(fab.package(shelf, cid) + ".new")
    finally:
        shutil.copyfile = real_copyfile
    wardrobe_assets.clear()

    # 3. After listing A times out, A's late import is never saved under listing B.
    aid = "11111111-1111-4111-8111-111111111111"
    bid = "22222222-2222-4222-8222-222222222222"
    f = fab.Fab(out, shelf, lambda img, p: None)
    f.found = [{"id": aid, "name": "Coat A", "engine": "5.9"}, {"id": bid, "name": "Jacket B", "engine": "5.9"}]
    f.begin(aid, f.fetch(aid))
    for _ in range(5):
        f.step()
    now[0] += fab.LIMIT + 1
    for _ in range(15):
        f.step()
    assert aid not in f.at_work and aid in f.unsettled

    f.begin(bid, f.fetch(bid))
    for _ in range(5):
        f.step()
    os.makedirs(fab.folder_of(aid), exist_ok=True)
    with open(os.path.join(fab.folder_of(aid), "CoatA.mhpkg"), "wb") as fh:
        fh.write(b"a")
    pkg_a, asset_a = make_asset("WI_CoatA")
    wardrobe_assets[pkg_a] = asset_a
    for _ in range(30):
        f.step()
    assert bid not in f.told["came"] and bid not in f.cards(), (f.told, f.cards())

    os.makedirs(fab.folder_of(bid), exist_ok=True)
    with open(os.path.join(fab.folder_of(bid), "JacketB.mhpkg"), "wb") as fh:
        fh.write(b"b")
    pkg_b, asset_b = make_asset("WI_JacketB")
    wardrobe_assets[pkg_b] = asset_b
    for _ in range(60):
        f.step()
        if bid in f.told["came"]:
            break
    assert f.told["came"].get(bid) == [pkg_b], f.told
    assert [p["item"] for p in f.cards()[bid]["pieces"]] == [pkg_b], f.cards()
    assert os.path.exists(fab.package(shelf, bid))
print("ok")
`,
      skip,
    );
  });

  it("cleans up cast portray, lights, cross-drive portrait moves, and work startup failures", ({ skip }) => {
    runWorkerCheck(
      `
import errno, json, os, sys, tempfile, types
from types import SimpleNamespace

sys.path.insert(0, sys.argv[1])
console_cmds, destroyed, spawned = [], [], []

class BadComponent:
    def set_mobility(self, m): pass
    def get_editor_property(self, name):
        raise KeyError(name)
    def set_editor_property(self, name, val):
        raise KeyError(name)

class Stage:
    def spawn_actor_from_class(self, cls, at, rot, transient):
        actor = SimpleNamespace(kind=cls, root_component=BadComponent(), set_actor_rotation=lambda *a: None, set_actor_scale3d=lambda *a: None, set_actor_location=lambda *a: None)
        spawned.append(actor)
        return actor
    def destroy_actor(self, actor):
        destroyed.append(actor)

class Maker:
    def __init__(self):
        self.removed = []
    def try_add_object_to_edit(self, f): return True
    def remove_object_to_edit(self, f): self.removed.append(f)
    def spawn_meta_human_actor(self, f, flag):
        actor = SimpleNamespace(kind="portrait", set_actor_location=lambda *a: None)
        self.last_actor = actor
        return actor
    def assemble_for_preview(self, f): pass
    def get_face_landmarks(self, f): return [unreal.Vector(0, 0, 160)]

stage = Stage()
levels = SimpleNamespace(load_level=lambda s: None, new_level=lambda s: None)
maker = Maker()
face_entry = SimpleNamespace(asset_name="FaceA", asset_class_path=SimpleNamespace(asset_name="MetaHumanCharacter"), get_asset=lambda: "face-asset")

unreal = types.ModuleType("unreal")
unreal.SystemLibrary = SimpleNamespace(execute_console_command=lambda w, line: console_cmds.append(line))
unreal.EditorActorSubsystem = object()
unreal.LevelEditorSubsystem = object()
unreal.MetaHumanCharacterEditorSubsystem = object()
unreal.EditorAssetLibrary = SimpleNamespace(does_asset_exist=lambda p: True)
unreal.AssetRegistryHelpers = SimpleNamespace(get_asset_registry=lambda: SimpleNamespace(get_assets_by_path=lambda p, recursive=True: [face_entry]))
unreal.Vector = lambda *a: SimpleNamespace(x=a[0], y=a[1], z=a[2])
unreal.Rotator = lambda *a, **kw: SimpleNamespace(a=a, kw=kw)
unreal.MathLibrary = SimpleNamespace(find_look_at_rotation=lambda a, b: SimpleNamespace())
unreal.ComponentMobility = SimpleNamespace(MOVABLE=1)
unreal.CineCameraActor = "CineCameraActor"
unreal.RectLight = "RectLight"
unreal.get_editor_subsystem = lambda cls: stage if cls is unreal.EditorActorSubsystem else levels if cls is unreal.LevelEditorSubsystem else maker
sys.modules["unreal"] = unreal

import cast

with tempfile.TemporaryDirectory() as tmp:
    out, shelf = os.path.join(tmp, "out"), os.path.join(tmp, "shelf")
    os.makedirs(out)
    os.makedirs(shelf)
    recipe_path = os.path.join(tmp, "ada.json")
    with open(recipe_path, "w", encoding="utf-8") as f:
        json.dump({"name": "Ada"}, f)

    # 1. Closing portray() during wait(5) and during photograph() restores rays(True) and releases edit lock without RuntimeError.
    d = cast.Desk({"ZOAWU_RECIPE": recipe_path, "ZOAWU_OUT": out, "ZOAWU_SHELF": shelf})
    d.recipe = {}
    d.set = cast.Set()
    d.score = SimpleNamespace(rest=lambda: None)
    d.person = SimpleNamespace(maker=maker, numbers=lambda: {"FaceA": [0.0]})
    gen = d.portray()
    next(gen)
    gen.close()
    assert maker.removed == ["face-asset"], maker.removed
    assert "r.Lumen.HardwareRayTracing 1" in console_cmds, console_cmds

    maker.removed.clear()
    destroyed.clear()
    console_cmds.clear()
    d.set.light = lambda *a: None
    d.set.frame = lambda *a: None
    def wait_photo(shot):
        yield "photo"
        return True
    d.photograph = wait_photo
    gen = d.portray()
    while next(gen) != "photo":
        pass
    gen.close()
    assert maker.last_actor in destroyed
    assert maker.removed == ["face-asset"]
    assert "r.Lumen.HardwareRayTracing 1" in console_cmds

    # 2. Cross-drive EXDEV during move_file copies via temp file and removes source.
    src, dst = os.path.join(out, "portrait.png"), os.path.join(shelf, "FaceB.png")
    with open(src, "wb") as f:
        f.write(b"png-bytes")
    real_replace = os.replace
    def exdev_replace(a, b):
        if a == src and b == dst:
            raise OSError(errno.EXDEV, "cross-device")
        return real_replace(a, b)
    os.replace = exdev_replace
    try:
        cast.move_file(src, dst)
    finally:
        os.replace = real_replace
    assert not os.path.exists(src)
    with open(dst, "rb") as f:
        assert f.read() == b"png-bytes"
    assert not os.path.exists(dst + ".new")

    # 3. Set.light() tracks spawned actor and does not cache self.look when apply() fails.
    destroyed.clear()
    s = cast.Set()
    try:
        s.light([{"class": "RectLight", "set": {"bad": 1}}], [0, 0, 0])
    except KeyError:
        pass
    else:
        raise AssertionError("expected KeyError")
    assert len(s.lit) == 1 and s.look is None
    bad_actor, cam = s.lit[0], s.camera
    s.clear()
    assert bad_actor in destroyed and cam in destroyed and s.camera is None and s.lit == []

    # 4. Desk.work() releases Person and Set if Making() raises on corrupt made.json.
    destroyed.clear()
    left = []
    with open(os.path.join(out, "made.json"), "w", encoding="utf-8") as f:
        f.write("{broken")
    real_person = cast.Person
    cast.Person = lambda name, sh: SimpleNamespace(known=True, leave=lambda: left.append(name))
    try:
        d2 = cast.Desk({"ZOAWU_RECIPE": recipe_path, "ZOAWU_OUT": out, "ZOAWU_SHELF": shelf})
        try:
            list(d2.work())
        except json.JSONDecodeError:
            pass
        else:
            raise AssertionError("expected JSONDecodeError")
        assert left == ["Ada"], left
        assert d2.set.camera is None and any(a.kind == "CineCameraActor" for a in destroyed)
    finally:
        cast.Person = real_person
print("ok")
`,
      skip,
    );
  });
});
