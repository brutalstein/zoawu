"""Makes and changes one MetaHuman from a recipe, inside a running Unreal Editor, and photographs it.

  UnrealEditor ZoawuCast.uproject -ExecutePythonScript=cast.py
      ZOAWU_RECIPE  the recipe (JSON)
      ZOAWU_OUT     folder for the pictures, state.json and catalog.json
      ZOAWU_WATCH   "1": stay open, and apply every change of the recipe while the person is on screen

The recipe is the only truth. Its parts are applied one by one, and after a change only the parts
that differ are applied again. Names inside a part are the engine's own property names, so whatever
the engine can change, the recipe can change, without new code here.
"""

import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import time
import traceback

import unreal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blend import line_on, nod, share, value  # noqa: E402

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


# ---------------------------------------------------------------- what moves


class Score:
    """A motion of the recipe, laid on the person in one sequence that can stand still at any moment.

    A motion names the clip under everything for the "Face" and the "Body". A "speech" is a recording: the
    solver makes a face from it on this computer, and that is blended into the motion, head and neck included.
    """

    RATE = 30
    NECK = {"neck_01": 0.25, "neck_02": 0.3, "head": 0.45}  # who does how much of a turn of the head
    SPEECH = f"{HOME}/Speech"

    def __init__(self, actor, folder):
        self.actor, self.folder = actor, folder
        self.reel = unreal.LevelSequenceEditorBlueprintLibrary
        self.tools = unreal.AssetToolsHelpers.get_asset_tools()
        self.playing = None
        self.sheet = kept(f"{HOME}/Score") or self.tools.create_asset("Score", HOME, unreal.LevelSequence, unreal.LevelSequenceFactoryNew())
        self.sheet.set_display_rate(unreal.FrameRate(self.RATE, 1))

    def rest(self):
        if self.playing:
            self.reel.close_level_sequence()
            self.playing = None

    def play(self, motion):
        """A generator: the solver of a speech works while the editor goes on."""
        if motion == self.playing:
            return
        self.rest()
        clips = yield from self.compose(motion)
        while self.sheet.get_bindings():  # a part goes together with its actor
            self.sheet.get_bindings()[0].remove()
        end = int(min(clip.get_play_length() for clip in clips.values()) * self.RATE)
        self.sheet.set_playback_start(0)
        self.sheet.set_playback_end(end)
        parts = {c.get_name(): c for c in self.actor.get_components_by_class(unreal.SkeletalMeshComponent)}
        self.sheet.add_possessable(self.actor)
        for part, clip in clips.items():
            section = self.sheet.add_possessable(parts[part]).add_track(unreal.MovieSceneSkeletalAnimationTrack).add_section()
            section.set_range(0, end)
            params = section.get_editor_property("params")
            params.set_editor_property("animation", clip)
            section.set_editor_property("params", params)
        self.reel.open_level_sequence(self.sheet)
        self.playing = motion
        yield from wait(5)

    def at(self, seconds):
        """Twice, a tick apart: the face copies the neck that the body had one evaluation earlier."""
        whole, part = divmod(seconds * self.RATE, 1)
        frame = unreal.FrameTime(unreal.FrameNumber(int(whole)), part)
        for _ in range(2):
            self.reel.set_global_position(unreal.MovieSceneSequencePlaybackParams(frame=frame, position_type=unreal.MovieScenePositionType.FRAME))
            self.reel.force_update()
            yield

    def compose(self, motion):
        """The clips to play. The face gets no bones of its own, because only then does it follow the body."""
        speech, solve = motion.get("speech"), None
        if speech:
            solve = yield from self.solve(speech)
        name = "Line_" + mark(motion, solve and solve.get_name())
        made = {part: kept(f"{self.SPEECH}/{name}_{part}") for part in ("Face", "Body")}
        if all(made.values()):
            return made
        curves = unreal.AnimationLibrary
        for part in made:
            path = f"{self.SPEECH}/{name}_{part}"
            if unreal.EditorAssetLibrary.does_asset_exist(path):
                unreal.EditorAssetLibrary.delete_asset(path)
            made[part] = unreal.EditorAssetLibrary.duplicate_asset(find(motion[part]).get_path_name().split(".")[0], path)
        face, body = made["Face"], made["Body"]
        if speech:
            start = speech.get("at", 1.0)
            end = start + solve.get_play_length()
            for clip in made.values():
                count = curves.get_num_frames(clip)
                clip.controller.set_number_of_frames(unreal.FrameNumber(min(count, round(count * (end + speech.get("after", 1.5)) / clip.get_play_length()))))
            moments = [i / self.RATE for i in range(int(face.get_play_length() * self.RATE) + 1)]
            line = read_curves(solve)
            blend, turns = speech.get("blend", 0.35), {n: line.pop(n, ([], [])) for n in ("HeadYaw", "HeadPitch", "HeadRoll")}
            mixed = line_on(read_curves(face), line, moments, start, end, blend, speech.get("keep", ["eye", "Head"]), speech.get("scale"))
            write_curves(face, moments, mixed)
            yield
            self.turn_head(body, turns, start, end, blend, speech.get("head", 1.0))
        curves.remove_all_bone_animation(face)
        curves.add_curve(face, "HeadControlSwitch", unreal.RawCurveTrackTypes.RCT_FLOAT, False)
        curves.add_float_curve_key(face, "HeadControlSwitch", 0.0, 1.0)
        for clip in made.values():
            unreal.EditorAssetLibrary.save_loaded_asset(clip)
        return made

    def turn_head(self, body, turns, start, end, blend, gain):
        """The head goes with the words, around where the motion under it already holds it."""
        middle = [sum(v) / len(v) if v else 0.0 for _, v in turns.values()]
        poses, options, bones = unreal.AnimPoseExtensions, unreal.AnimPoseEvaluationOptions(), list(self.NECK)
        count = unreal.AnimationLibrary.get_num_frames(body)
        tracks = {bone: ([], [], []) for bone in bones}
        for i in range(count + 1):
            t = i * body.get_play_length() / count
            pose = poses.get_anim_pose_at_frame(body, i, options)
            weight = gain * share(t, start, end, blend)
            turn = [weight * (value(k, t - start) - m) for k, m in zip(turns.values(), middle)]
            chain = [poses.get_bone_pose(pose, b, unreal.AnimPoseSpaces.WORLD).rotation for b in ["spine_05", *bones]]
            for bone, q in zip(bones, nod([(q.x, q.y, q.z, q.w) for q in chain], turn, self.NECK.values())):
                local = poses.get_bone_pose(pose, bone, unreal.AnimPoseSpaces.LOCAL)
                for track, v in zip(tracks[bone], (local.translation, unreal.Quat(*q), local.scale3d)):
                    track.append(v)
        for bone, track in tracks.items():
            body.controller.set_bone_track_keys(bone, *track)

    def solve(self, speech):
        """The face that says a recording. Made once for each recording and setting."""
        path = os.path.join(self.folder, speech["file"])
        with open(path, "rb") as f:
            name = "Speech_" + mark(hashlib.sha256(f.read()).hexdigest(), speech.get("set"), speech.get("with"))
        if kept(f"{self.SPEECH}/{name}"):
            return kept(f"{self.SPEECH}/{name}")
        task = unreal.AssetImportTask()
        for key, now in {"filename": path, "destination_path": self.SPEECH, "destination_name": f"{name}_Sound", "automated": True, "replace_existing": True, "save": True}.items():
            task.set_editor_property(key, now)
        self.tools.import_asset_tasks([task])
        maker = unreal.get_editor_subsystem(unreal.MetaHumanAnimatorScriptingSubsystem)
        params = unreal.MetaHumanPerformanceAudioParams()
        apply(params, speech.get("set", {}))
        params.enable_options = [getattr(unreal.MetaHumanPerformanceAudioSolveOption, o.upper()) for o in speech.get("with", ["HEAD_MOVEMENT"])]
        place = unreal.MetaHumanAnimatorOutputLocation(package_path=self.SPEECH, asset_name=f"{name}_Solve")
        work = maker.generate_animation_from_audio(kept(f"{self.SPEECH}/{name}_Sound"), params, place)
        limit = time.time() + 300
        while not work.is_complete:
            if time.time() > limit:
                raise TimeoutError(f"{speech['file']}: the solver gave no face")
            yield
        if work.error:
            raise RuntimeError(f"{speech['file']}: {work.error}")
        options = unreal.MetaHumanPerformanceAnimationExportOptions(asset_path=self.SPEECH, asset_name=name)
        made = maker.export_performance_animation_sequence(kept(f"{self.SPEECH}/{name}_Solve"), options)
        if not made.completed:
            raise RuntimeError(f"{speech['file']}: {made.error_message} {made.next_action}")
        return made.animation_sequence


def kept(path):
    return unreal.load_asset(path) if unreal.EditorAssetLibrary.does_asset_exist(path) else None


def mark(*things):
    return hashlib.sha256(json.dumps(things, sort_keys=True).encode()).hexdigest()[:10]


def read_curves(clip):
    library, kind = unreal.AnimationLibrary, unreal.RawCurveTrackTypes.RCT_FLOAT
    return {str(name): tuple(list(k) for k in library.get_float_keys(clip, name)) for name in library.get_animation_curve_names(clip, kind)}


def write_curves(clip, moments, curves):
    library, kind = unreal.AnimationLibrary, unreal.RawCurveTrackTypes.RCT_FLOAT
    library.remove_all_curve_data(clip)
    clip.controller.open_bracket("a line", False)
    for name, values in curves.items():
        library.add_curve(clip, name, kind, False)
        library.add_float_curve_keys(clip, name, moments, values)
    clip.controller.close_bracket(False)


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
        self.person = self.set = self.score = None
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
        self.score = Score(self.person.actor, os.path.dirname(self.recipe_path))
        yield from wait(5)
        self.catalog()
        seen = None
        while True:
            stamp = os.path.getmtime(self.recipe_path)
            if stamp != seen and time.time() - stamp > 0.3:  # not while somebody is still writing it
                seen = stamp
                try:
                    yield from self.make(self.read())
                except Exception:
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
            if data and data != self.done.get(part):
                self.say(status="working", part=part)
                for old in [part] + [p for p in self.PARTS if part in self.NEEDS.get(p, [])]:
                    self.done.pop(old, None)
                t = time.time()
                try:
                    getattr(self.person, part)(data)
                except Exception:
                    if part == "textures":  # a rig that failed says nothing; it shows here
                        self.done.pop("rig", None)
                    raise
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
            motion = recipe["motions"][shot["motion"]] if "motion" in shot else None
            wanted = [shot, looks[shot["look"]], motion]
            if changed or wanted != self.done.get("shot " + shot["name"]):
                self.set.light(shot["look"], looks[shot["look"]], eyes)
                self.set.frame(shot, eyes)
                if motion:
                    yield from self.score.play(motion)
                    yield from self.score.at(shot.get("at", 0))
                else:
                    self.score.rest()
                yield from self.film(shot, motion) if "film" in shot else self.photograph(shot)
                self.done["shot " + shot["name"]] = wanted
                pictures.append(shot["name"])
        self.log.append(f"changed {changed}, pictures {pictures}: {time.time() - started:.1f} s")
        self.say(status="ready", landmarks=points, eyes=eyes)

    def eyes(self, recipe, points):
        between = recipe.get("eyes_at")
        if between:
            chosen = [points[i] for i in between]
            return [sum(p[k] for p in chosen) / len(chosen) for k in range(3)]
        return [sum(p[k] for p in points) / len(points) for k in range(3)]

    def film(self, shot, motion):
        """Picture after picture of the motion, each at its exact time, joined with the sound of the speech."""
        film, rate = shot["film"], shot["film"].get("rate", 30)
        folder = os.path.join(self.out, shot["name"])
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
        count = int(film["seconds"] * rate)
        for i in range(count):
            yield from self.score.at(shot.get("at", 0) + i / rate)
            yield from self.photograph({**shot, "name": f"{shot['name']}/{i:04}", "settle": 2 if i else 60, "delay": 0.0})
            if i % rate == 0:
                self.say(status="working", part=f"film {shot['name']} {i}/{count}")
        joiner = shutil.which("ffmpeg")
        if not joiner:
            self.log.append(f"{shot['name']}: ffmpeg is not installed, so the film stays {count} pictures")
            return
        sound = []
        if "speech" in motion:
            late = motion["speech"].get("at", 1.0) - shot.get("at", 0)
            place = f"adelay={round(late * 1000)}:all=1" if late >= 0 else f"atrim=start={-late},asetpts=PTS-STARTPTS"
            sound = ["-i", os.path.join(self.score.folder, motion["speech"]["file"]), "-af", place + ",apad", "-c:a", "aac", "-b:a", "192k"]
        command = [joiner, "-v", "error", "-y", "-framerate", str(rate), "-i", os.path.join(folder, "%04d.png"), *sound]
        command += ["-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-t", str(count / rate), folder + ".mp4"]
        subprocess.run(command, check=True, capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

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
