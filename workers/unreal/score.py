"""What moves in a person: ready clips of the engine, and spoken lines that a recording lays over them."""

import hashlib
import json
import os
import time

import unreal

from blend import line_on, nod, share, value
from desk import apply, find, kept, wait

HOME = "/Game/Zoawu/Cast"


class Lines:
    """Clips to play, for the "Face" and the "Body": ready ones, and ones that say a recording.

    A motion names the clip under everything for both. A "speech" is a recording: the solver makes a face from it
    on this computer, and that is blended into the motion, head and neck included.
    """

    RATE = 30
    NECK = {"neck_01": 0.25, "neck_02": 0.3, "head": 0.45}  # who does how much of a turn of the head
    SPEECH = f"{HOME}/Speech"

    def __init__(self, folder):
        self.folder = folder  # where the recordings are
        self.tools = unreal.AssetToolsHelpers.get_asset_tools()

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


class Score(Lines):
    """A motion of the recipe, laid on the person in one sequence that can stand still at any moment."""

    def __init__(self, actor, folder):
        super().__init__(folder)
        self.actor = actor
        self.reel = unreal.LevelSequenceEditorBlueprintLibrary
        self.playing = None
        self.sheet = kept(f"{HOME}/Score") or self.tools.create_asset("Score", HOME, unreal.LevelSequence, unreal.LevelSequenceFactoryNew())
        self.sheet.set_display_rate(unreal.FrameRate(self.RATE, 1))

    def rest(self):
        if self.playing:
            self.reel.close_level_sequence()
            self.playing = None

    def recorded(self, motion):
        """When the line of a motion was recorded: a new recording is a new motion."""
        speech = motion.get("speech") if motion else None
        if not speech:
            return None
        path = os.path.join(self.folder, speech["file"])
        if not os.path.exists(path):
            return None
        if "says" in speech or "voice" in speech:
            try:
                with open(path + ".json", encoding="utf-8") as f:
                    slip = json.load(f)
            except (OSError, ValueError):
                return None
            if not isinstance(slip, dict) or slip.get("says") != speech.get("says") or slip.get("voice") != speech.get("voice"):
                return None
        return os.path.getmtime(path)

    def clear(self):
        self.rest()
        for binding in reversed(self.sheet.get_bindings()):
            if binding.is_valid():
                binding.remove()

    def play(self, motion):
        """A generator: the solver of a speech works while the editor goes on."""
        recorded = self.recorded(motion)
        now = (motion, recorded)
        if now == self.playing:
            return
        self.clear()
        clips = yield from self.compose(motion if recorded is not None or "speech" not in motion else {k: v for k, v in motion.items() if k != "speech"})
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
