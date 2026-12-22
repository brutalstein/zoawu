"""Makes and changes one MetaHuman from a recipe, inside a running Unreal Editor, and photographs it.

  UnrealEditor ZoawuCast.uproject -ExecutePythonScript=cast.py
      ZOAWU_RECIPE  the recipe (JSON)
      ZOAWU_OUT     folder for the pictures, state.json and catalog.json
      ZOAWU_WATCH   "1": stay open, and apply every change of the recipe while the person is on screen
      ZOAWU_DESK    what the Studio asks (JSON, contract CastDesk): stay open while that file is there, show the
                    asked view at once and after every change, and make a shot only when it is ordered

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

import unreal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from blend import line_on, nod, share, value  # noqa: E402
import desk  # noqa: E402
import fab  # noqa: E402
from desk import apply, console, kept, wait, worth  # noqa: E402

HOME = "/Game/Zoawu/Cast"
LIBRARY = ["/MetaHumanCharacter/Optional", "/Game"]
FITTING = {f"{how}SkinWeights" for how in ("Prune", "Relax", "Hammer", "Clamp", "Normalize")} | {"ResizeUVs", "CustomRegionResizing"}  # how the engine fits cloth to a body, not how it looks
GARMENTS = ["Outfits", "SkeletalMesh"]  # where clothes go. Several pieces go on the first
IRIS_CHART = "/MetaHumanCharacter/Lookdev_UHM/Eye/Textures/T_iris_color_picker"  # u and v of an iris colour, as the engine reads them
MAPS = [f"{part}_{kind}" for part in ("face", "body") for kind in ("albedo", "normal", "cavity")] + ["face_animated_maps", "body_masks"]


# ---------------------------------------------------------------- the person


class Person:
    def __init__(self, name, shelf):
        self.maker = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
        path = f"{HOME}/{name}"
        self.asset = unreal.load_asset(path) if unreal.EditorAssetLibrary.does_asset_exist(path) else None
        self.known = bool(self.asset)
        if not self.known:
            self.asset = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
                asset_name=name, package_path=HOME, asset_class=unreal.MetaHumanCharacter, factory=unreal.new_object(type=unreal.MetaHumanCharacterFactoryNew)
            )
        # Before it is opened for work: whoever is new would keep the engine's coloured chart in place of a skin.
        self.asset.set_editor_property("preview_material_type", unreal.MetaHumanCharacterSkinPreviewMaterial.EDITABLE)
        if not self.maker.try_add_object_to_edit(self.asset):
            raise RuntimeError(f"{name} cannot be edited")
        self.plain = list(self.maker.get_face_model_coefficients(self.asset))
        self.worn = {}
        self.closet, self.dressed, self.sewn = {}, [], {}  # piece -> its place and key, what is on, piece -> its colours as they came
        self.restless = False
        self.fine = None  # since when the skin has its full maps
        self.actor = None
        self.rigged = self.known  # to take a rig off takes half a minute, so only when there may be one
        self.presets = os.path.join(shelf, "faces.json")  # the numbers of the library's faces: to open one takes seconds
        self.stale = self.known  # a person from the disk, or back from the rig service, has the body of before

    def stand(self):
        if self.actor:
            unreal.get_editor_subsystem(unreal.EditorActorSubsystem).destroy_actor(self.actor)
        self.restless = False
        if self.stale:
            self.maker.commit_body_state(self.asset)
            self.stale = False
        self.actor = self.maker.spawn_meta_human_actor(self.asset, True)
        self.actor.set_actor_label("person")

    def hair_moves(self, on):
        """Whoever stands still wears the hair as it was cut. Let loose at a person who only just appeared, long hair falls through them."""
        for hair in self.actor.get_components_by_class(unreal.GroomComponent):
            settings = hair.get_editor_property("simulation_settings")
            solver = settings.get_editor_property("solver_settings")
            if settings.get_editor_property("override_settings") and solver.get_editor_property("enable_simulation") == on:
                continue
            solver.set_editor_property("enable_simulation", on)
            settings.set_editor_property("solver_settings", solver)
            settings.set_editor_property("override_settings", True)
            hair.set_editor_property("simulation_settings", settings)

    def landmarks(self):
        return [(v.x, v.y, v.z) for v in self.maker.get_face_landmarks(self.asset)]

    def measures(self):
        return {str(c.name).lower().replace(" ", "_"): round(c.target_measurement, 2) for c in self.maker.get_body_constraints(self.asset)}

    def unrig(self):
        """A rig keeps the head as it was when it was made. Whoever is reshaped, body or face, loses it first."""
        if self.rigged:
            self.maker.remove_face_rig(self.asset)
            self.rigged = False

    def body(self, data):
        self.unrig()
        limits = list(self.maker.get_body_constraints(self.asset))  # a list: the engine's array hands out copies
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
        self.stale = False
        got = self.measures()
        missed = [f"{name} {size} became {got[name]}" for name, size in data.items() if abs(got[name] - size) > 0.02 * max(abs(size), 10)]
        if missed:
            unreal.log_warning(f"body: {', '.join(missed)}")

    def face(self, data):
        """A mix of known faces, then hands on the clay. Always from the same start, so a change never piles up."""
        mix = data.get("mix", {})
        total = sum(mix.values()) or 1.0
        shape = [0.0] * len(self.plain) if mix else list(self.plain)
        for name, share in mix.items():
            for i, c in enumerate(self.preset(name)):
                shape[i] += c * share / total
        self.unrig()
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

    def numbers(self):
        if not os.path.exists(self.presets):
            return {}
        with open(self.presets, encoding="utf-8") as f:
            return json.load(f)

    def preset(self, name):
        known = self.numbers()
        if len(known.get(name, [])) != len(self.plain):  # a new face, or a new engine with another model of a face
            other = find(name)
            if not self.maker.try_add_object_to_edit(other):
                raise RuntimeError(f"preset {name} cannot be read")
            try:
                known[name] = list(self.maker.get_face_model_coefficients(other))
            finally:
                self.maker.remove_object_to_edit(other)
            with open(self.presets + ".new", "w", encoding="utf-8") as f:
                json.dump(known, f)
            os.replace(self.presets + ".new", self.presets)
        return known[name]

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
            self.restless = True
        self.maker.on_edit_preview_collection(self.asset)
        self.maker.assemble_for_preview(self.asset)
        for slot, piece in data.items():
            knobs = {str(k.name): k for k in chosen.get_instance_parameters(item_path=unreal.MetaHumanPaletteItemPath(item_key=self.worn[slot][1]))}
            for name, value in piece.get("set", {}).items():
                if name not in knobs:
                    raise KeyError(f"{piece['item']} has no {name}; it has {sorted(knobs)}")
                turn(knobs[name], value)

    def clothes(self, data):
        """What they have on, one piece over the other. A piece that is not in this game yet is left out."""
        shelf = self.maker.get_preview_collection(self.asset)
        chosen = shelf.default_instance
        here = [piece for piece in data if fab.there(piece["item"])]
        if [piece["item"] for piece in here] != self.dressed:
            for slot in GARMENTS:
                chosen.set_single_slot_selection(slot, unreal.MetaHumanPaletteItemKey())
            for piece in here:
                slot, key = self.hung(shelf, piece["item"])
                if not chosen.try_add_slot_selection(unreal.MetaHumanPipelineSlotSelection(slot, key)):
                    raise RuntimeError(f"{piece['item']} does not go over the rest")
            self.maker.on_edit_preview_collection(self.asset)
            self.maker.assemble_for_preview(self.asset)
            self.dressed = [piece["item"] for piece in here]
        for piece in here:
            knobs = {str(k.name): k for k in chosen.get_instance_parameters(item_path=unreal.MetaHumanPaletteItemPath(item_key=self.closet[piece["item"]][1]))}
            if piece["item"] not in self.sewn:
                self.sewn[piece["item"]] = {name: worth_of(knob) for name, knob in knobs.items() if worth_of(knob) is not None}
            plain = self.sewn[piece["item"]]
            wanted = {**plain, **{name: value for name, value in piece.get("set", {}).items() if name in plain}}
            for name, value in wanted.items():
                if worth_of(knobs[name]) != value:
                    turn(knobs[name], value)

    def hung(self, shelf, item):
        """The piece in the wardrobe of this person, and where it goes: the engine says no to every other place."""
        if item not in self.closet:
            asset = find(item)
            for slot in GARMENTS:
                key = shelf.try_add_item_from_wardrobe_item(slot, asset)
                if key is not None:
                    self.closet[item] = (slot, key)
                    break
            else:
                raise RuntimeError(f"{item} is nothing to wear")
        return self.closet[item]

    def rig(self, data):
        """Epic's service gives the face its joints and shapes, while the editor goes on. The first request asks for a sign-in in the browser."""
        self.rigged = self.stale = True
        kind = getattr(unreal.MetaHumanRigType, data["type"].upper())
        self.maker.request_auto_rigging(self.asset, unreal.MetaHumanCharacterAutoRiggingRequestParams(blocking=False, report_progress=False, rig_type=kind))

    def textures(self, data):
        """Epic's service gives the skin its maps in full resolution. Needs the sign-in of the rig."""
        settings = self.asset.skin_settings
        wanted = settings.desired_texture_sources_resolutions
        for name in MAPS:
            wanted.set_editor_property(name, getattr(unreal.RequestTextureResolution, data["size"].upper()))
        settings.desired_texture_sources_resolutions = wanted
        self.maker.commit_skin_settings(self.asset, settings)
        self.fine = None
        self.maker.request_texture_sources(self.asset, unreal.MetaHumanCharacterTextureRequestParams(blocking=False, report_progress=False))

    def has(self, part):
        """Is it there? The service does not say when it is done, nor that it failed."""
        if part == "rig":  # the engine says so only of somebody whose skin is there too
            return self.maker.can_build_meta_human(self.asset, False)
        if not self.asset.get_editor_property("has_high_resolution_textures"):
            self.fine = None
            return False
        # shortcut: face and body come apart, and the engine tells only of the first; some seconds later both are there.
        self.fine = self.fine or time.time()
        return time.time() - self.fine > 4

    def save(self):
        unreal.EditorAssetLibrary.save_loaded_asset(self.asset)


def worth_of(knob):
    """What a knob of a piece of clothing stands at. None: it is no knob for a hand, such as a texture."""
    kind = str(knob.type).upper()
    if "BOOL" in kind:
        return None if str(knob.name) in FITTING else knob.get_bool()
    if "FLOAT" in kind:
        return round(knob.get_float(), 4)
    if "COLOR" in kind:
        return [round(n, 4) for n in knob.get_color().to_tuple()]
    return None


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

    def recorded(self, motion):
        """When the line of a motion was recorded: a new recording is a new motion."""
        path = os.path.join(self.folder, motion["speech"]["file"]) if motion and "speech" in motion else ""
        return os.path.getmtime(path) if os.path.exists(path) else None

    def play(self, motion):
        """A generator: the solver of a speech works while the editor goes on."""
        now = (motion, self.recorded(motion))
        if now == self.playing:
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
        self.playing = now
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


BACKDROP = 700.0  # cm from the person to the wall of the photographer's room


class Set:
    def __init__(self):
        self.stage = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        self.look = None  # what is lit now, and around which place
        self.lit = []
        self.camera = self.put("CineCameraActor")

    def put(self, kind, at=(0, 0, 0), turn=(0, 0, 0)):
        return self.stage.spawn_actor_from_class(getattr(unreal, kind), unreal.Vector(*at), unreal.Rotator(*turn), True)

    def light(self, things, centre):
        if self.look == (things, centre):
            return
        for actor in self.lit:
            self.stage.destroy_actor(actor)
        self.look, self.lit = (things, centre), []
        for thing in things:
            if thing["class"] == "Backdrop":
                self.lit += self.backdrop(centre, thing.get("set", {}).get("color", [0.18, 0.18, 0.19]))
                continue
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

    def backdrop(self, centre, colour):
        """A photographer's room all around the person, so that whoever walks around them always has it behind."""
        paper = None
        for mesh, z, scale in (("/Engine/EngineSky/SM_SkySphere", 0.0, None), ("/Engine/BasicShapes/Plane", 0.0, (30, 30, 1))):
            actor = self.put("StaticMeshActor", (centre[0], centre[1], z))
            part = actor.static_mesh_component
            part.set_mobility(unreal.ComponentMobility.MOVABLE)
            part.set_static_mesh(unreal.load_asset(mesh))
            wide = part.static_mesh.get_bounds().sphere_radius
            actor.set_actor_scale3d(unreal.Vector(*(scale or [BACKDROP / wide] * 3)))
            paper = paper or part.create_dynamic_material_instance(0, unreal.load_asset("/Engine/BasicShapes/BasicShapeMaterial"))
            paper.set_vector_parameter_value("Color", unreal.LinearColor(*colour, 1.0))
            part.set_material(0, paper)
            yield actor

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

    def map(self, points, view):
        """Where the landmarks are in the picture (0..1, and cm from the lens), and which way a pull on it goes."""
        turn, at = self.camera.get_actor_rotation(), self.camera.get_actor_location()
        axes = [(v.x, v.y, v.z) for v in (turn.get_right_vector(), turn.get_up_vector(), turn.get_forward_vector())]
        zoom = view.get("lens", 85.0) / 36.0  # picture widths per cm, one cm from the lens
        tall = view["size"][1] / view["size"][0]
        spots = []
        for p in points:
            right, up, deep = [sum(a * (c - o) for a, c, o in zip(axis, p, (at.x, at.y, at.z))) for axis in axes]
            spots.append([round(0.5 + right / deep * zoom, 4), round(0.5 - up / deep * zoom / tall, 4), round(deep, 2)] if deep > 0 else None)
        return {"spots": spots, "right": axes[0], "up": axes[1], "toward": [-c for c in axes[2]], "width_cm": view["distance"] / zoom}


# ---------------------------------------------------------------- the work, a step per editor tick


class Desk(desk.Desk):
    PARTS = ["body", "face", "head", "skin", "eyes", "makeup", "wear", "clothes", "textures", "rig"]
    STILL = PARTS[:-1]  # who does not move needs no joints
    # What a part stands on: when that is made again, so is the part.
    NEEDS = {"face": ["body"], "rig": ["body", "face"], "textures": ["skin"]}
    # Minutes at Epic's service. With the Studio open the joints wait until something moves: whoever has them takes half a minute
    # to be reshaped. The full skin stands in nobody's way, so it comes by itself as soon as the hands rest.
    LATE = ["textures", "rig"]
    EARLY = [p for p in PARTS if p not in ("textures", "rig")]
    SERVICE = 420  # s that Epic's service may take

    def __init__(self, room):
        super().__init__(room)
        self.made = os.path.join(self.out, "made.json")  # the parts that the saved person already has
        self.shelf = room.get("ZOAWU_SHELF") or os.path.join(os.path.dirname(self.out), "library")  # pictures of what can be chosen
        self.done, self.filled = {}, {}
        self.shown, self.pictures, self.unsaved = None, 0, False
        self.person = self.set = self.score = None
        self.coming, self.refused = {}, None  # what is on its way from Epic's service: part -> what was asked for, and of whom
        self.fab = fab.Fab(self.out, self.shelf, export)
        self.signed = os.path.join(self.shelf, "signed-in")  # the service knows this computer, so nothing asks for a password by surprise

    def work(self):
        self.say("working", "stage")
        t = time.time()
        levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        stage = f"{HOME}/Stage"
        levels.load_level(stage) if unreal.EditorAssetLibrary.does_asset_exist(stage) else levels.new_level(stage)
        yield from wait(5)
        self.set = Set()
        os.makedirs(self.shelf, exist_ok=True)
        self.person = Person(self.read()["name"], self.shelf)
        if self.person.known and os.path.exists(self.made):
            with open(self.made, encoding="utf-8") as f:
                self.done = json.load(f)
            self.person.rigged = "rig" in self.done
            self.done.pop("wear", None)  # the keys of what is worn are only known in the session that chose it
            if self.done.pop("clothes", None):
                self.done["clothes"] = None  # something is on, but what?
        self.person.stand()
        self.score = Score(self.person.actor, os.path.dirname(self.recipe_path))
        yield from wait(5)
        self.catalog()
        self.log.append(f"stage: {time.time() - t:.2f} s")
        yield from self.turns()
        self.leave()

    def leave(self):
        """The editor may go on in another room: nothing of this person stays open there."""
        self.score.rest()
        unreal.get_editor_subsystem(unreal.EditorActorSubsystem).destroy_actor(self.person.actor)
        self.person.maker.remove_object_to_edit(self.person.asset)

    def turn(self):
        recipe = self.news(self.recipe_path)
        if recipe:
            self.recipe = recipe
            yield from self.make(recipe, self.EARLY if self.asks else self.PARTS)
            if not self.asks:
                yield from self.shoot(recipe["shots"])
        if not self.asks or not os.path.exists(self.asks):
            return
        self.desk = self.news(self.asks) or self.desk
        self.fab.hear(self.desk.get("fab") or {})
        self.fab.fill(self.recipe.get("clothes", []))
        if self.fab.step():
            came = [item for items in self.fab.told["came"].values() for item in items]
            if any(piece["item"] in came and piece["item"] not in self.person.dressed for piece in self.recipe.get("clothes", [])):
                self.done["clothes"] = None
                yield from self.make(self.recipe, self.EARLY)
            self.say("ready", fab=self.fab.told)
        view = self.desk["view"]
        if view and "eyes" in self.card and self.shown != (self.wish(view), "fine"):
            yield from self.show(view)
            return
        for name, number in self.desk["make"].items():
            if self.filled.get(name) != number:
                self.filled[name] = number
                yield from self.shoot([s for s in self.recipe["shots"] if s["name"] == name], number)
                self.shown = None  # the camera stood somewhere else
                return
        self.keep()
        if self.arrived():
            yield from self.make(self.recipe, self.EARLY)
            return
        owed = self.recipe.get("textures")
        if owed and owed != self.done.get("textures") and "textures" not in self.coming and self.refused != owed and os.path.exists(self.signed) and time.time() - self.quiet > 6:
            self.send("textures", owed)
            self.say("ready", coming=list(self.coming))
        if time.time() - self.quiet > 45:
            yield from self.portray()

    def make(self, recipe, parts):
        started, changed = time.time(), []
        for part in parts:
            data = recipe.get(part, {})
            if part in self.LATE:
                continue
            if data != self.done.get(part, {}):
                self.say("working", part)
                yield
                for old in [part] + [p for p in self.PARTS if part in self.NEEDS.get(p, [])]:
                    self.done.pop(old, None)
                t = time.time()
                getattr(self.person, part)(data)
                self.done[part] = data
                changed.append(part)
                self.log.append(f"{part}: {time.time() - t:.2f} s")
                yield
        late = [p for p in self.LATE if p in parts and recipe.get(p) and recipe[p] != self.done.get(p)]
        if "rig" in late and "textures" not in late and not self.person.asset.get_editor_property("has_high_resolution_textures"):
            late.insert(0, "textures")
        for part in late:
            if part not in self.coming:
                self.send(part, recipe[part])
        while late and any(p in self.coming for p in late) and (self.wanted() or not self.asks):
            self.say("working", late[-1], coming=list(self.coming))
            yield from wait(10)
            changed += self.arrived()
        if late and any(recipe[p] != self.done.get(p) for p in late) and (self.wanted() or not self.asks):  # somebody who was changed meanwhile
            yield from self.make(recipe, parts)
            return
        if {"body", "face", "rig"} & set(changed) or self.person.restless:
            # Somebody who already stands there keeps the bones of the old body, and the neck comes off the shoulders.
            # New hair that is put on them does not know how it lies, and falls down like a curtain.
            self.score.rest()
            self.person.stand()
            self.score.actor = self.person.actor
            yield
        if changed:
            self.shown, self.unsaved = None, True
            if not self.asks:
                self.keep()
            self.log.append(f"changed {changed}: {time.time() - started:.1f} s")
        points = self.person.landmarks()
        owed = [p for p in self.LATE if recipe.get(p) and recipe[p] != self.done.get(p)]
        self.say("ready", landmarks=points, eyes=self.eyes(recipe, points), owed=owed, coming=list(self.coming), measures=self.person.measures(), clothes=self.person.sewn, lacking=[piece["item"] for piece in recipe.get("clothes", []) if not fab.there(piece["item"])])

    def send(self, part, data):
        """Ask Epic's service. It works from who the person is now."""
        getattr(self.person, part)(data)
        self.coming[part] = {"data": data, "of": {p: self.done.get(p) for p in ("body", "face", "skin")}, "since": time.time()}

    def arrived(self):
        """The parts that came from the service since the last look."""
        came = []
        for part, order in list(self.coming.items()):
            took = time.time() - order["since"]
            if self.person.has(part):
                del self.coming[part]
                came.append(part)
                self.done[part] = order["data"]
                # What came belongs to who the person was. Whoever was changed meanwhile is made again.
                for old in [p for p in self.NEEDS[part] if order["of"][p] != self.done.get(p)]:
                    self.done.pop(old, None)
                    self.done.pop(part, None)
                self.shown, self.unsaved = None, True
                self.log.append(f"{part}: {took:.0f} s at the service")
                with open(self.signed, "w", encoding="utf-8"):
                    pass
            elif took > self.SERVICE:
                self.refused = order["data"]
                self.coming.clear()
                raise RuntimeError("Epic's service gave no joints or no skin. Is somebody signed in?")
        return came

    def keep(self):
        """The person goes to disk. With the Studio open that waits until the picture is there: it takes half a second."""
        if self.unsaved:
            self.person.save()
            with open(self.made, "w", encoding="utf-8") as f:
                json.dump({part: self.done[part] for part in self.PARTS if part in self.done}, f)
            self.unsaved = False

    def shoot(self, shots, number=None):
        """The shots that differ from their picture, or the one that was ordered."""
        started, pictures = time.time(), []
        for shot in shots:
            wanted = self.wish(shot)
            if number is None and wanted == self.done.get("shot " + shot["name"]):
                continue
            yield from self.make(self.recipe, self.PARTS if "motion" in shot else self.STILL)
            self.say("working", shot["name"])
            motion = yield from self.arrange(shot)
            whole = (yield from self.film(shot, motion, number)) if "film" in shot else (yield from self.photograph(shot))
            if whole:
                self.done["shot " + shot["name"]] = self.wish(shot)
                pictures.append(shot["name"])
        self.log.append(f"pictures {pictures}: {time.time() - started:.1f} s")
        self.say("ready")

    def wish(self, shot):
        """Everything a picture depends on: when this is the same, so is the picture."""
        motion = self.recipe["motions"][shot["motion"]] if "motion" in shot else None
        return json.dumps([shot, self.recipe["looks"][shot["look"]], motion, self.score.recorded(motion), [self.recipe.get(p) for p in self.PARTS]])

    def arrange(self, shot):
        self.set.light(self.recipe["looks"][shot["look"]], self.card["eyes"])
        self.set.frame(shot, self.card["eyes"])
        self.person.hair_moves("motion" in shot)
        if "motion" not in shot:
            self.score.rest()
            return None
        motion = self.recipe["motions"][shot["motion"]]
        yield from self.score.play(motion)
        yield from self.score.at(shot.get("at", 0))
        return motion

    def show(self, view):
        """The live view: half the size at once, the whole as soon as nobody asks for something else."""
        wish = self.wish(view)
        if "motion" in view:
            yield from self.make(self.recipe, self.PARTS)
        yield from self.arrange(view)
        small = [max(64, n // 2) for n in view["size"]]
        for quality, size, settle in (("quick", small, 3), ("fine", view["size"], view.get("settle", 40))):
            if self.shown == (wish, quality):
                continue
            if not (yield from self.photograph({**view, "name": "view-next", "size": size, "settle": settle, "delay": 0.0}, self.stirred if quality == "fine" else None)):
                return
            self.pictures += 1
            os.replace(os.path.join(self.out, "view-next.png"), os.path.join(self.out, f"view-{self.pictures}.png"))
            old = os.path.join(self.out, f"view-{self.pictures - 4}.png")
            if os.path.exists(old):
                os.remove(old)
            self.shown = (wish, quality)
            self.say("ready", picture={"file": f"view-{self.pictures}.png", "quality": quality, "view": view, **self.set.map(self.card["landmarks"], view)})
            yield

    def eyes(self, recipe, points):
        between = recipe.get("eyes_at")
        chosen = [points[i] for i in between] if between else points
        return [sum(p[k] for p in chosen) / len(chosen) for k in range(3)]

    def film(self, shot, motion, number=None):
        """Picture after picture of the motion, each at its exact time, joined with the sound of the speech."""
        film, rate = shot["film"], shot["film"].get("rate", 30)
        folder = os.path.join(self.out, shot["name"])
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
        count = int(film["seconds"] * rate)
        for i in range(count):
            if number is not None:
                self.desk = (self.news(self.asks) if os.path.exists(self.asks) else {**self.desk, "make": {}}) or self.desk
                if self.desk["make"].get(shot["name"]) != number:
                    self.log.append(f"{shot['name']}: stopped at {i} of {count}")
                    return False
            yield from self.score.at(shot.get("at", 0) + i / rate)
            yield from self.photograph({**shot, "name": f"{shot['name']}/{i:04}", "settle": 2 if i else 60, "delay": 0.0})
            self.say("working", shot["name"], picture={"file": f"{shot['name']}/{i:04}.png", "quality": "film", "of": [i + 1, count]})
        joiner = shutil.which("ffmpeg")
        if not joiner:
            self.log.append(f"{shot['name']}: ffmpeg is not installed, so the film stays {count} pictures")
            return True
        sound = []
        if "speech" in motion:
            late = motion["speech"].get("at", 1.0) - shot.get("at", 0)
            place = f"adelay={round(late * 1000)}:all=1" if late >= 0 else f"atrim=start={-late},asetpts=PTS-STARTPTS"
            sound = ["-i", os.path.join(self.score.folder, motion["speech"]["file"]), "-af", place + ",apad", "-c:a", "aac", "-b:a", "192k"]
        command = [joiner, "-v", "error", "-y", "-framerate", str(rate), "-i", os.path.join(folder, "%04d.png"), *sound]
        command += ["-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-t", str(count / rate), folder + ".mp4"]
        subprocess.run(command, check=True, capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return True

    def photograph(self, shot, called_away=None):
        path = os.path.join(self.out, shot["name"] + ".png")
        return (yield from super().photograph(self.set.camera, path, shot["size"], shot.get("settle", 60), shot.get("delay", 0.5), called_away))

    def catalog(self):
        """What can be chosen: for the Studio's pickers, and for whoever writes a recipe."""
        registry = unreal.AssetRegistryHelpers.get_asset_registry()
        kinds = {}
        for a in registry.get_assets_by_path(LIBRARY[0], recursive=True) or []:
            folder, name = str(a.package_path).split("/Optional/", 1)[-1], str(a.asset_name)
            if "Bindings" in folder or "Clothing" in folder or "Presets" in folder:
                kinds.setdefault(folder, []).append(name)
            picture = os.path.join(self.shelf, f"{name}.png")
            if name.startswith("WI_") and not os.path.exists(picture):
                export(a.get_asset().get_editor_property("thumbnail_image"), picture)
        colours = os.path.join(self.shelf, "iris-colours.png")
        if not os.path.exists(colours):
            chart = unreal.load_asset(IRIS_CHART)
            if chart:
                export(chart, colours)
        patterns = sorted(p for p in dir(unreal.MetaHumanCharacterEyesIrisPattern) if p.isupper())
        lashes = [t for t in dir(unreal.MetaHumanCharacterEyelashesType) if t.isupper()]
        measures = [{"name": str(c.name), "min": c.min_measurement, "max": c.max_measurement, "now": c.target_measurement} for c in self.person.maker.get_body_constraints(self.person.asset)]
        for folder in {self.out, self.shelf}:
            with open(os.path.join(folder, "catalog.json"), "w", encoding="utf-8") as f:
                json.dump({"library": kinds, "body": measures, "iris": patterns, "lashes": lashes}, f, indent=1)

    def portray(self):
        """While nobody asks for anything: a portrait of the next face of the library that has none yet."""
        registry, maker = unreal.AssetRegistryHelpers.get_asset_registry(), self.person.maker
        faces = [a for a in registry.get_assets_by_path(LIBRARY[0] + "/Presets", recursive=True) or [] if str(a.asset_class_path.asset_name) == "MetaHumanCharacter"]
        known = self.person.numbers()
        unread = [str(a.asset_name) for a in faces if str(a.asset_name) not in known]
        if unread:
            self.person.preset(unread[0])
            return
        left = [a for a in faces if not os.path.exists(os.path.join(self.shelf, f"{a.asset_name}.png"))]
        if not left:
            self.quiet = float("inf")
            return
        name, face = str(left[0].asset_name), left[0].get_asset()
        self.say("ready", portraits=[len(faces) - len(left), len(faces)])
        self.score.rest()
        maker.try_add_object_to_edit(face)
        rays(False)  # somebody who comes and goes while rays are traced takes the graphics driver down
        yield from wait(5)
        actor = maker.spawn_meta_human_actor(face, True)
        try:
            actor.set_actor_location(unreal.Vector(0, AWAY, 0), False, True)
            maker.assemble_for_preview(face)
            yield from wait(10)
            points = [(v.x, v.y + AWAY, v.z) for v in maker.get_face_landmarks(face)]
            eyes = self.eyes(self.recipe, points)
            self.set.light(PORTRAIT_LIGHT, eyes)
            self.set.frame(PORTRAIT, eyes)
            yield from self.photograph({**PORTRAIT, "name": "portrait"})
            os.replace(os.path.join(self.out, "portrait.png"), os.path.join(self.shelf, f"{name}.png"))
        finally:
            self.set.stage.destroy_actor(actor)
            maker.remove_object_to_edit(face)
            self.shown = None
            yield from wait(10)
            rays(True)
        self.say("ready", portraits=[len(faces) - len(left) + 1, len(faces)])


AWAY = -2000  # cm behind the person, where the portraits are taken
PORTRAIT = {"bearing": 22, "distance": 92, "lens": 100, "aperture": 22, "look_at": [0, 0, -2], "size": [384, 480], "settle": 60, "delay": 0.0, "grade": {"auto_exposure_bias": -2.7}}
PORTRAIT_LIGHT = [
    {"class": "RectLight", "at": at, "aim": [0, 0, 0], "set": {"intensity_units": "candelas", "intensity": power, "use_temperature": True, "temperature": warmth, "source_width": 120, "source_height": 120, "attenuation_radius": 1000}}
    for at, power, warmth in (([105, 110, 45], 40, 5600), ([-110, 130, 10], 12, 6500), ([-90, -130, 60], 22, 7500))
]


def rays(on):
    console(f"r.RayTracing.ForceAllRayTracingEffects {-1 if on else 0}")
    console(f"r.Lumen.HardwareRayTracing {int(on)}")


def export(texture, path):
    task = unreal.AssetExportTask()
    for key, now in {"object": texture, "filename": path, "automated": True, "prompt": False, "exporter": unreal.TextureExporterPNG()}.items():
        task.set_editor_property(key, now)
    unreal.Exporter.run_asset_export_task(task)


if __name__ == "__main__":
    desk.run([Desk(os.environ)])
