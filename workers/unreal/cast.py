"""Makes and changes one MetaHuman from a recipe, inside a running Unreal Editor, and photographs it.

  UnrealEditor ZoawuCast.uproject -ExecutePythonScript=cast.py
      ZOAWU_RECIPE  the recipe (JSON)
      ZOAWU_OUT     folder for the pictures, state.json and catalog.json
      ZOAWU_WATCH   "1": stay open, and apply every change of the recipe while the person is on screen

The recipe is the only truth. Its parts are applied one by one, and after a change only the parts
that differ are applied again. Names inside a part are the engine's own property names, so whatever
the engine can change, the recipe can change, without new code here.
"""

import json
import math
import os
import time
import traceback

import unreal

HOME = "/Game/Zoawu/Cast"
LIBRARY = ["/MetaHumanCharacter/Optional", "/Game"]
MAPS = [f"{part}_{kind}" for part in ("face", "body") for kind in ("albedo", "normal", "cavity")] + ["face_animated_maps", "body_masks"]


# ---------------------------------------------------------------- the engine's properties, as data


def worth(now, value):
    """The JSON value as the type the property holds now."""
    if isinstance(value, dict):
        apply(now, value)
        return now
    if isinstance(now, unreal.EnumBase):
        return getattr(type(now), value.upper())
    if isinstance(now, (unreal.LinearColor, unreal.Color)):
        return type(now)(*value) if len(value) == 4 else type(now)(*value, 1.0 if isinstance(now, unreal.LinearColor) else 255)
    if isinstance(now, (unreal.Vector, unreal.Vector2D, unreal.Rotator)):
        return type(now)(*value)
    if isinstance(value, str) and value.startswith("/") and not isinstance(now, (str, unreal.Name, unreal.Text)):
        return unreal.load_asset(value)
    return value


def apply(target, data):
    for name, value in data.items():
        target.set_editor_property(name, worth(target.get_editor_property(name), value))


# ---------------------------------------------------------------- the person


class Person:
    def __init__(self, name):
        self.maker = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
        path = f"{HOME}/{name}"
        self.asset = unreal.load_asset(path) if unreal.EditorAssetLibrary.does_asset_exist(path) else None
        self.known = bool(self.asset)
        if not self.known:
            self.asset = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
                asset_name=name, package_path=HOME, asset_class=unreal.MetaHumanCharacter, factory=unreal.new_object(type=unreal.MetaHumanCharacterFactoryNew)
            )
        if not self.maker.try_add_object_to_edit(self.asset):
            raise RuntimeError(f"{name} cannot be edited")
        self.asset.preview_material_type = unreal.MetaHumanCharacterSkinPreviewMaterial.EDITABLE
        self.plain = list(self.maker.get_face_model_coefficients(self.asset))
        self.worn = {}
        self.actor = None

    def stand(self):
        self.actor = self.maker.spawn_meta_human_actor(self.asset, True)
        self.actor.set_actor_label("person")

    def landmarks(self):
        return [(v.x, v.y, v.z) for v in self.maker.get_face_landmarks(self.asset)]

    def body(self, data):
        limits = self.maker.get_body_constraints(self.asset)
        known = {str(c.name).lower().replace(" ", "_"): c for c in limits}
        for c in limits:
            c.is_active = False
        for name, size in data.items():
            if name not in known:
                raise KeyError(f"body has no measure {name}; it has {sorted(known)}")
            known[name].is_active = True
            known[name].target_measurement = size
        self.maker.set_body_constraints(self.asset, limits)
        self.maker.commit_body_state(self.asset)

    def face(self, data):
        """A mix of known faces, then hands on the clay. Always from the same start, so a change never piles up."""
        mix = data.get("mix", {})
        total = sum(mix.values()) or 1.0
        shape = [0.0] * len(self.plain) if mix else list(self.plain)
        for name, share in mix.items():
            for i, c in enumerate(self.preset(name)):
                shape[i] += c * share / total
        self.maker.remove_face_rig(self.asset)
        self.maker.set_face_model_coefficients(self.asset, shape)
        points = self.landmarks()
        moves = {}
        for touch in data.get("sculpt", []):
            for i, weight in reach(points, touch):
                old = moves.get(i, (0.0, 0.0, 0.0))
                moves[i] = tuple(o + d * weight for o, d in zip(old, touch["move"]))
        if moves:
            self.maker.translate_face_landmarks(self.asset, list(moves), [unreal.Vector(*d) for d in moves.values()])
        if "settings" in data:
            settings = self.asset.face_evaluation_settings
            apply(settings, data["settings"])
            self.asset.set_editor_property("face_evaluation_settings", settings)
        self.maker.commit_face_state(self.asset)

    def preset(self, name):
        other = find(name)
        if not self.maker.try_add_object_to_edit(other):
            raise RuntimeError(f"preset {name} cannot be read")
        try:
            return list(self.maker.get_face_model_coefficients(other))
        finally:
            self.maker.remove_object_to_edit(other)

    def skin(self, data):
        settings = unreal.MetaHumanCharacterSkinSettings()
        apply(settings, data)
        self.maker.commit_skin_settings(self.asset, settings)

    def eyes(self, data):
        settings = unreal.MetaHumanCharacterEyesSettings()
        for side in ("eye_left", "eye_right"):
            apply(settings.get_editor_property(side), data.get("both", {}))
            apply(settings.get_editor_property(side), data.get(side, {}))
        self.maker.commit_eyes_settings(self.asset, settings)

    def makeup(self, data):
        settings = unreal.MetaHumanCharacterMakeupSettings()
        apply(settings, data)
        self.maker.commit_makeup_settings(self.asset, settings)

    def head(self, data):
        settings = unreal.MetaHumanCharacterHeadModelSettings()
        apply(settings, data)
        self.maker.commit_head_model_settings(self.asset, settings)

    def wear(self, data):
        """Hair, beard, brows, clothes: slot -> {item, set}."""
        shelf = self.maker.get_preview_collection(self.asset)
        chosen = shelf.default_instance
        for slot in set(self.worn) - set(data):
            chosen.set_single_slot_selection(slot, unreal.MetaHumanPaletteItemKey())
            del self.worn[slot]
        for slot, piece in data.items():
            if self.worn.get(slot, (None,))[0] == piece["item"]:
                continue
            key = shelf.try_add_item_from_wardrobe_item(slot, find(piece["item"]))
            if key is None:
                raise RuntimeError(f"{piece['item']} does not go on {slot}")
            chosen.set_single_slot_selection(slot, key)
            self.worn[slot] = (piece["item"], key)
        self.maker.on_edit_preview_collection(self.asset)
        self.maker.assemble_for_preview(self.asset)
        for slot, piece in data.items():
            knobs = {str(k.name): k for k in chosen.get_instance_parameters(item_path=unreal.MetaHumanPaletteItemPath(item_key=self.worn[slot][1]))}
            for name, value in piece.get("set", {}).items():
                if name not in knobs:
                    raise KeyError(f"{piece['item']} has no {name}; it has {sorted(knobs)}")
                turn(knobs[name], value)

    def rig(self, data):
        """Epic's service gives the face its joints and shapes. The first request asks for a sign-in in the browser."""
        kind = getattr(unreal.MetaHumanRigType, data["type"].upper())
        self.maker.request_auto_rigging(self.asset, unreal.MetaHumanCharacterAutoRiggingRequestParams(blocking=True, report_progress=False, rig_type=kind))

    def textures(self, data):
        """Epic's service gives the skin its maps in full resolution. Needs the sign-in of the rig."""
        settings = self.asset.skin_settings
        wanted = settings.desired_texture_sources_resolutions
        for name in MAPS:
            wanted.set_editor_property(name, getattr(unreal.RequestTextureResolution, data["size"].upper()))
        settings.desired_texture_sources_resolutions = wanted
        self.maker.commit_skin_settings(self.asset, settings)
        self.maker.request_texture_sources(self.asset, unreal.MetaHumanCharacterTextureRequestParams(blocking=True, report_progress=False))
        # Neither request says whether it worked. Only a person with a rig and full maps can be built.
        if not self.maker.can_build_meta_human(self.asset, True):
            raise RuntimeError("Epic's service gave no rig or no skin maps. Is somebody signed in?")

    def save(self):
        unreal.EditorAssetLibrary.save_loaded_asset(self.asset)


def turn(knob, value):
    if isinstance(value, bool):
        knob.set_bool(value=value)
    elif isinstance(value, (int, float)):
        knob.set_float(value=float(value))
    else:
        knob.set_color(value=unreal.LinearColor(*value))


def reach(points, touch):
    """The landmarks near a touch, and how much each follows it. `at` is a landmark's number or a place."""
    at = touch["at"]
    centre = points[at] if isinstance(at, int) else at
    radius = touch.get("radius", 0.0)
    for i, p in enumerate(points):
        d = math.dist(p, centre)
        if d < 1e-4 or d < radius:
            yield i, 1.0 if radius == 0 else 0.5 + 0.5 * math.cos(math.pi * d / radius)


def find(name):
    if name.startswith("/"):
        return unreal.load_asset(name)
    registry = unreal.AssetRegistryHelpers.get_asset_registry()
    for shelf in LIBRARY:
        for a in registry.get_assets_by_path(shelf, recursive=True) or []:
            if str(a.asset_name) == name:
                return a.get_asset()
    raise KeyError(f"nothing in the library is called {name}")


# ---------------------------------------------------------------- the set: lights, camera, picture


class Set:
    def __init__(self):
        self.stage = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        self.look = None
        self.lit = []
        self.camera = self.put("CineCameraActor")

    def put(self, kind, at=(0, 0, 0), turn=(0, 0, 0)):
        return self.stage.spawn_actor_from_class(getattr(unreal, kind), unreal.Vector(*at), unreal.Rotator(*turn), True)

    def light(self, name, things, centre):
        for actor in self.lit:
            self.stage.destroy_actor(actor)
        self.look, self.lit = name, []
        for thing in things:
            at = [c + a for c, a in zip(centre, thing.get("at", (0, 0, 0)))]
            actor = self.put(thing["class"], at)
            if "aim" in thing:
                to = unreal.Vector(*[c + a for c, a in zip(centre, thing["aim"])])
                actor.set_actor_rotation(unreal.MathLibrary.find_look_at_rotation(unreal.Vector(*at), to), False)
            if "turn" in thing:  # pitch, yaw, roll in degrees
                p, y, r = thing["turn"]
                actor.set_actor_rotation(unreal.Rotator(roll=r, pitch=p, yaw=y), False)
            part = actor.get_component_by_class(getattr(unreal, thing["part"])) if "part" in thing else actor.root_component
            if hasattr(part, "set_mobility"):
                part.set_mobility(unreal.ComponentMobility.MOVABLE)
            apply(part, thing.get("set", {}))
            if "scale" in thing:
                actor.set_actor_scale3d(unreal.Vector(*thing["scale"]))
            self.lit.append(actor)

    def frame(self, shot, centre):
        """The camera by meaning: bearing from the person's front, height of the lens over the eyes, distance."""
        bearing, away = math.radians(shot.get("bearing", 0)), shot["distance"]
        look = [c + a for c, a in zip(centre, shot.get("look_at", (0, 0, 0)))]
        # A MetaHuman faces +Y. A positive bearing goes to the person's left, as seen by the person.
        eye = [look[0] + math.sin(bearing) * away, look[1] + math.cos(bearing) * away, look[2] + shot.get("height", 0)]
        at, to = unreal.Vector(*eye), unreal.Vector(*look)
        self.camera.set_actor_location_and_rotation(at, unreal.MathLibrary.find_look_at_rotation(at, to), False, True)
        lens = self.camera.get_cine_camera_component()
        lens.current_focal_length = shot.get("lens", 85.0)
        lens.current_aperture = shot.get("aperture", 5.6)
        apply(lens, {"filmback": {"sensor_width": 36.0, "sensor_height": 36.0 * shot["size"][1] / shot["size"][0]}})
        focus = lens.focus_settings
        focus.focus_method = unreal.CameraFocusMethod.MANUAL
        focus.manual_focus_distance = math.dist(eye, look) - shot.get("focus_nearer", 0.0)
        lens.focus_settings = focus
        grade = lens.post_process_settings
        for name, value in {"auto_exposure_method": "AEM_MANUAL", "auto_exposure_apply_physical_camera_exposure": False, **shot.get("grade", {})}.items():
            grade.set_editor_property(f"override_{name}", True)
            grade.set_editor_property(name, worth(grade.get_editor_property(name), value))
        lens.post_process_settings = grade


# ---------------------------------------------------------------- the work, a step per editor tick


class Desk:
    PARTS = ["body", "face", "head", "skin", "eyes", "makeup", "wear", "rig", "textures"]
    # What a part stands on: when that is made again, so is the part.
    NEEDS = {"face": ["body"], "rig": ["body", "face"], "textures": ["skin", "rig"]}

    def __init__(self):
        self.recipe_path = os.environ["ZOAWU_RECIPE"]
        self.out = os.environ["ZOAWU_OUT"]
        self.watch = os.environ.get("ZOAWU_WATCH") == "1"
        self.made = os.path.join(self.out, "made.json")  # the parts that the saved person already has
        self.done, self.log = {}, []
        self.person = self.set = None
        os.makedirs(self.out, exist_ok=True)

    def read(self):
        with open(self.recipe_path, encoding="utf-8") as f:
            return json.load(f)

    def say(self, **state):
        path = os.path.join(self.out, "state.json")
        with open(path + ".new", "w", encoding="utf-8") as f:
            json.dump({**state, "log": self.log[-40:]}, f, indent=1)
        os.replace(path + ".new", path)

    def work(self):
        """A generator: every yield gives the editor a tick to draw, load and compile."""
        recipe = self.read()
        levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        stage = f"{HOME}/Stage"
        levels.load_level(stage) if unreal.EditorAssetLibrary.does_asset_exist(stage) else levels.new_level(stage)
        yield from wait(5)
        self.set = Set()
        self.person = Person(recipe["name"])
        if self.person.known and os.path.exists(self.made):
            with open(self.made, encoding="utf-8") as f:
                self.done = json.load(f)
            self.done.pop("wear", None)  # the keys of what is worn are only known in the session that chose it
        self.person.stand()
        yield from wait(5)
        self.catalog()
        seen = None
        while True:
            stamp = os.path.getmtime(self.recipe_path)
            if stamp != seen:
                seen = stamp
                try:
                    yield from self.make(self.read())
                except Exception:
                    self.done.pop("rig", None)
                    self.log.append(traceback.format_exc())
                    unreal.log_error(self.log[-1])
                    self.say(status="failed")
                    if not self.watch:
                        return
            if not self.watch:
                return
            yield

    def make(self, recipe):
        started, changed = time.time(), []
        for part in self.PARTS:
            data = recipe.get(part, {})
            if data and (data != self.done.get(part) or set(self.NEEDS.get(part, [])) & set(changed)):
                self.say(status="working", part=part)
                t = time.time()
                getattr(self.person, part)(data)
                self.done[part] = data
                changed.append(part)
                self.log.append(f"{part}: {time.time() - t:.2f} s")
                yield
        if changed:
            self.person.save()
            with open(self.made, "w", encoding="utf-8") as f:
                json.dump({part: self.done[part] for part in self.PARTS if part in self.done}, f)
        points = self.person.landmarks()
        eyes = self.eyes(recipe, points)
        pictures = []
        looks = recipe["looks"]
        for shot in recipe["shots"]:
            if changed or shot != self.done.get("shot " + shot["name"]) or looks != self.done.get("looks"):
                self.set.light(shot["look"], looks[shot["look"]], eyes)
                self.set.frame(shot, eyes)
                yield from self.photograph(shot)
                self.done["shot " + shot["name"]] = shot
                pictures.append(shot["name"])
        self.done["looks"] = looks
        self.log.append(f"changed {changed}, pictures {pictures}: {time.time() - started:.1f} s")
        self.say(status="ready", landmarks=points, eyes=eyes)

    def eyes(self, recipe, points):
        between = recipe.get("eyes_at")
        if between:
            chosen = [points[i] for i in between]
            return [sum(p[k] for p in chosen) / len(chosen) for k in range(3)]
        return [sum(p[k] for p in points) / len(points) for k in range(3)]

    def photograph(self, shot):
        settle = shot.get("settle", 60)
        unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).pilot_level_actor(self.set.camera)
        yield from wait(settle)
        path = os.path.join(self.out, shot["name"] + ".png")
        if os.path.exists(path):
            os.remove(path)
        task = unreal.AutomationLibrary.take_high_res_screenshot(shot["size"][0], shot["size"][1], path, self.set.camera, delay=shot.get("delay", 0.5))
        limit = time.time() + 180
        while not (task.is_task_done() and os.path.exists(path)):
            if time.time() > limit:
                raise TimeoutError(f"no picture for {shot['name']}")
            yield

    def catalog(self):
        """What can be chosen: for the Studio's pickers, and for whoever writes a recipe."""
        registry = unreal.AssetRegistryHelpers.get_asset_registry()
        kinds = {}
        for a in registry.get_assets_by_path(LIBRARY[0], recursive=True) or []:
            folder = str(a.package_path).split("/Optional/", 1)[-1]
            if "Bindings" in folder or "Clothing" in folder or "Presets" in folder:
                kinds.setdefault(folder, []).append(str(a.asset_name))
        measures = [{"name": str(c.name), "min": c.min_measurement, "max": c.max_measurement, "now": c.target_measurement} for c in self.person.maker.get_body_constraints(self.person.asset)]
        with open(os.path.join(self.out, "catalog.json"), "w", encoding="utf-8") as f:
            json.dump({"library": kinds, "body": measures}, f, indent=1)


def wait(ticks):
    for _ in range(ticks):
        yield


def main():
    desk = Desk()
    unreal.EditorPythonScripting.set_keep_python_script_alive(True)
    steps = desk.work()

    def tick(_):
        try:
            next(steps)
        except StopIteration:
            leave()
        except Exception:
            desk.log.append(traceback.format_exc())
            unreal.log_error(desk.log[-1])
            desk.say(status="failed")
            leave()

    def leave():
        unreal.unregister_slate_post_tick_callback(handle)
        unreal.EditorPythonScripting.set_keep_python_script_alive(False)
        unreal.SystemLibrary.quit_editor()

    handle = unreal.register_slate_post_tick_callback(tick)


if __name__ == "__main__":
    main()
