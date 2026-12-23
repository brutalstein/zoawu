"""The film strip of a scene: one Level Sequence of the engine with the people, the cameras and the cuts.

It is the engine's own timeline and not a copy of one: whoever opens the project in Unreal finds the scene in Sequencer.
Times are seconds, places are cm.
"""

import unreal

from desk import kept, wait, worth
from framing import glide

HOME = "/Game/Zoawu/Film"
LINEAR, SMOOTH = unreal.MovieSceneKeyInterpolation.LINEAR, unreal.MovieSceneKeyInterpolation.AUTO


class Reel:
    RATE = 30

    def __init__(self, name):
        self.player = unreal.LevelSequenceEditorBlueprintLibrary
        self.stage = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        maker = unreal.AssetToolsHelpers.get_asset_tools()
        self.sheet = kept(f"{HOME}/{name}") or maker.create_asset(name, HOME, unreal.LevelSequence, unreal.LevelSequenceFactoryNew())
        self.sheet.set_display_rate(unreal.FrameRate(self.RATE, 1))
        self.cameras, self.length, self.open = [], 0.0, False
        self.people = []  # whose heads are watched

    def frame(self, seconds):
        return round(seconds * self.RATE)

    def clear(self, length):
        self.close()
        while self.sheet.get_bindings():  # a part goes together with its actor
            self.sheet.get_bindings()[0].remove()
        for track in self.sheet.get_tracks():
            self.sheet.remove_track(track)
        for camera in self.cameras:
            self.stage.destroy_actor(camera)
        self.cameras, self.people, self.length = [], [], length
        self.sheet.set_playback_start(0)
        self.sheet.set_playback_end(self.frame(length))

    # ---- people

    def person(self, actor, clips, way):
        """`clips`: part of the body -> [{clip, from, to, blend, rate, skip}]. `way`: [(second, place, yaw)]. Gives back the bindings to remove."""
        parts = {c.get_name(): c for c in actor.get_components_by_class(unreal.SkeletalMeshComponent)}
        whole = self.sheet.add_possessable(actor)
        bindings = [whole]
        self.travel(whole, way, LINEAR)
        for part, row in clips.items():
            binding = self.sheet.add_possessable(parts[part])
            bindings.append(binding)
            track = binding.add_track(unreal.MovieSceneSkeletalAnimationTrack)
            for i, each in enumerate(row):
                section = track.add_section()
                # One movement goes on under the beginning of the next.
                tail = row[i + 1]["blend"] if i + 1 < len(row) else 0
                section.set_range(self.frame(each["from"]), self.frame(each["to"] + tail))
                section.set_row_index(i % 2)
                params = section.get_editor_property("params")
                params.set_editor_property("animation", each["clip"])
                speed = params.get_editor_property("play_rate")
                speed.set_fixed_play_rate(each.get("rate", 1.0))
                params.set_editor_property("play_rate", speed)
                ticks = self.sheet.get_tick_resolution().numerator / max(1, self.sheet.get_tick_resolution().denominator)
                params.set_editor_property("first_loop_start_frame_offset", unreal.FrameNumber(round(each.get("skip", 0.0) * ticks)))
                section.set_editor_property("params", params)
                if i:
                    section.set_ease_in_duration(self.ticks(each["blend"]))
                if tail:
                    section.set_ease_out_duration(self.ticks(tail))
        return bindings

    def ticks(self, seconds):
        rate = self.sheet.get_tick_resolution()
        return round(seconds * rate.numerator / max(1, rate.denominator))

    def travel(self, binding, way, between):
        """Keys of a place and a turn: [(second, (x, y, z), yaw or (roll, pitch, yaw))]."""
        section = binding.add_track(unreal.MovieScene3DTransformTrack).add_section()
        section.set_range(0, self.frame(self.length) + 1)
        rows = section.get_all_channels()[:6]  # x y z, roll pitch yaw
        for second, place, turn in way:
            turned = turn if isinstance(turn, tuple) else (0.0, 0.0, turn)
            for row, value in zip(rows, (*place, *turned)):
                if len(way) == 1:
                    row.set_default(float(value))
                else:
                    row.add_key(unreal.FrameNumber(self.frame(second)), float(value), 0.0, unreal.MovieSceneTimeUnit.DISPLAY_RATE, between)

    # ---- the camera

    def shot(self, name, start, length, made, followed=None):
        """A camera of its own for each shot, as on a set. `made` is what framing.py found. `followed`: second -> how far its person went."""
        camera = self.stage.spawn_actor_from_class(unreal.CineCameraActor, unreal.Vector(*made["at"]), unreal.Rotator(), True)
        camera.set_actor_label(f"shot {name}")
        self.cameras.append(camera)
        lens = camera.get_cine_camera_component()
        back = lens.filmback
        back.sensor_width, back.sensor_height = 36.0, 20.25
        lens.filmback = back
        lens.current_focal_length, lens.current_aperture = made["lens"], made["aperture"]
        grade = lens.post_process_settings
        for name, value in made["grade"].items():
            grade.set_editor_property(f"override_{name}", True)
            grade.set_editor_property(name, worth(grade.get_editor_property(name), value))
        lens.post_process_settings = grade
        moves = followed or made["at"] != made["to"]
        moments = [start + i * length / max(1, self.frame(length) // 3) for i in range(self.frame(length) // 3 + 1)] if moves else [start]
        way, sharp = [], []
        for t in moments:
            k = glide((t - start) / length) if length else 0
            gone = followed(t) if followed else (0, 0, 0)
            goes = gone if made["along"] else (0, 0, 0)
            at, aim = ([p + (q - p) * k + g for p, q, g in zip(made[a], made[b], go)] for a, b, go in (("at", "to", goes), ("aim", "aim_to", gone)))
            eyes = [p + g for p, g in zip(made.get("eyes") or made["aim"], gone)]
            look = unreal.MathLibrary.find_look_at_rotation(unreal.Vector(*at), unreal.Vector(*aim))
            yaw = look.yaw if not way else way[-1][2][2] + (look.yaw - way[-1][2][2] + 180) % 360 - 180  # never the long way round
            way.append((t, tuple(at), (0.0, look.pitch, yaw)))
            ahead = look.get_forward_vector()
            sharp.append((t, max(10.0, sum(a * (e - p) for a, e, p in zip((ahead.x, ahead.y, ahead.z), eyes, at)))))
        focus = lens.focus_settings
        focus.focus_method, focus.manual_focus_distance = unreal.CameraFocusMethod.MANUAL, sharp[0][1]
        lens.focus_settings = focus
        binding = self.sheet.add_possessable(camera)
        self.travel(binding, way, SMOOTH)
        if moves:
            track = self.sheet.add_possessable(lens).add_track(unreal.MovieSceneFloatTrack)
            track.set_property_name_and_path("ManualFocusDistance", "FocusSettings.ManualFocusDistance")
            section = track.add_section()
            section.set_range(0, self.frame(self.length) + 1)
            for t, far in sharp:
                section.get_all_channels()[0].add_key(unreal.FrameNumber(self.frame(t)), far, 0.0, unreal.MovieSceneTimeUnit.DISPLAY_RATE, SMOOTH)
        cuts = next(iter(self.sheet.find_tracks_by_exact_type(unreal.MovieSceneCameraCutTrack)), None) or self.sheet.add_track(unreal.MovieSceneCameraCutTrack)
        cut = cuts.add_section()
        cut.set_range(self.frame(start), self.frame(start + length))
        cut.set_camera_binding_id(self.sheet.get_binding_id(binding))
        return camera

    # ---- to look at it

    def show(self):
        self.player.open_level_sequence(self.sheet)
        self.player.set_loop_mode(unreal.SequencerLoopMode.SLM_NO_LOOP)
        self.open = True
        yield from wait(3)

    def through_the_camera(self, on):
        self.player.set_lock_camera_cut_to_viewport(on)

    def refresh(self):
        self.player.refresh_current_level_sequence()

    def at(self, seconds):
        """Twice, a tick apart: the face copies the neck that the body had one evaluation earlier."""
        whole, part = divmod(min(seconds, max(0.0, self.length - 1 / self.RATE)) * self.RATE, 1)
        for _ in range(2):
            place = unreal.MovieSceneSequencePlaybackParams(frame=unreal.FrameTime(unreal.FrameNumber(int(whole)), part), position_type=unreal.MovieScenePositionType.FRAME)
            self.player.set_global_position(place)
            self.player.force_update()
            yield
        if self.mend():
            yield

    def mend(self):
        """Every head onto its neck."""
        return any([person.mend() for person in self.people])

    def now(self):
        place = self.player.get_global_position().frame
        return (place.frame_number.value + place.sub_frame) / self.RATE

    def play(self):
        self.player.play()

    def pause(self):
        self.player.pause()

    def playing(self):
        return self.player.is_playing()

    def close(self):
        if self.open:
            self.player.pause()
            self.player.close_level_sequence()
            self.open = False

    def leave(self):
        self.clear(0.0)
