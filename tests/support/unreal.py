"""The editor boundary used by the offline worker checks."""

from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace


@dataclass
class Vector:
    x: float = 0
    y: float = 0
    z: float = 0

    def to_tuple(self):
        return self.x, self.y, self.z

    def __add__(self, other):
        return Vector(*(a + b for a, b in zip(self.to_tuple(), other.to_tuple())))


class Rotator(Vector):
    pitch = yaw = 0

    def get_forward_vector(self):
        return Vector(1, 0, 0)


class Properties(SimpleNamespace):
    def get_editor_property(self, name):
        return getattr(self, name, None)

    def set_editor_property(self, name, value):
        setattr(self, name, value)


class Channel:
    def __init__(self):
        self.keys = []

    def set_default(self, value):
        self.default = value

    def add_key(self, frame, value, *_):
        self.keys.append((frame.value, value))


class Section(Properties):
    def __init__(self):
        super().__init__(params=Properties(play_rate=SimpleNamespace(set_fixed_play_rate=lambda _: None)))
        self.channels = [Channel() for _ in range(6)]

    def set_range(self, start, end):
        self.span = start, end

    def get_all_channels(self):
        return self.channels

    def set_row_index(self, row):
        self.row = row

    def set_camera_binding_id(self, binding):
        self.camera = binding


class Track:
    def __init__(self):
        self.sections = []

    def add_section(self):
        section = Section()
        self.sections.append(section)
        return section


class MovieSceneCameraCutTrack(Track):
    pass


class Binding:
    def __init__(self, sheet, target):
        self.sheet, self.target, self.tracks = sheet, target, []

    def add_track(self, kind):
        track = kind()
        self.tracks.append(track)
        return track

    def remove(self):
        self.sheet.bindings.remove(self)


class LevelSequence:
    def __init__(self):
        self.bindings, self.tracks = [], []

    def set_display_rate(self, rate):
        self.rate = rate

    def set_playback_start(self, at):
        self.start = at

    def set_playback_end(self, at):
        self.end = at

    def get_tick_resolution(self):
        return FrameRate(24_000, 1)

    def get_bindings(self):
        return list(self.bindings)

    def get_tracks(self):
        return list(self.tracks)

    def add_possessable(self, target):
        binding = Binding(self, target)
        self.bindings.append(binding)
        return binding

    def add_track(self, kind):
        track = kind()
        self.tracks.append(track)
        return track

    def find_tracks_by_exact_type(self, kind):
        return [track for track in self.tracks if type(track) is kind]

    def remove_track(self, track):
        self.tracks.remove(track)

    def get_binding_id(self, binding):
        assert binding in self.bindings
        return binding


class Sequencer:
    sheet = None
    playing = locked = False

    def open_level_sequence(self, sheet):
        self.sheet = sheet

    def close_level_sequence(self):
        self.sheet = None

    def set_loop_mode(self, mode):
        self.loop = mode

    def set_lock_camera_cut_to_viewport(self, locked):
        self.locked = locked

    def refresh_current_level_sequence(self):
        assert self.sheet is not None

    def set_global_position(self, position):
        self.position = position

    def get_global_position(self):
        return self.position

    def force_update(self):
        assert self.sheet is not None

    def play(self):
        self.playing = True

    def pause(self):
        self.playing = False

    def is_playing(self):
        return self.playing


class CineCameraActor:
    def __init__(self):
        self.lens = Properties(filmback=Properties(), post_process_settings=Properties(), focus_settings=Properties())

    def set_actor_label(self, label):
        self.label = label

    def get_cine_camera_component(self):
        return self.lens


class Actors:
    def __init__(self):
        self.cameras = []

    def spawn_actor_from_class(self, kind, *_):
        actor = kind()
        self.cameras.append(actor)
        return actor

    def destroy_actor(self, actor):
        self.cameras.remove(actor)


class Levels:
    pilot = None

    def pilot_level_actor(self, camera):
        self.pilot = camera

    def set_exact_camera_view(self, exact):
        assert exact and self.pilot

    def eject_pilot_level_actor(self):
        self.pilot = None

    def is_in_play_in_editor(self):
        return False


def picture(width, height, path, camera, **_):
    assert (width, height) == (1920, 1080) and camera is levels.pilot
    Path(path).write_bytes(b"frame")
    return SimpleNamespace(is_task_done=lambda: True)


def register_slate_post_tick_callback(callback):
    editor.tick = callback
    return callback


def unregister_slate_post_tick_callback(callback):
    assert editor.tick is callback
    editor.tick = None


def log_error(message):
    editor.errors.append(message)


editor, levels, actors = SimpleNamespace(errors=[], tick=None), Levels(), Actors()
EditorActorSubsystem, LevelEditorSubsystem, UnrealEditorSubsystem = Actors, Levels, object()
subsystems = {Actors: actors, Levels: levels, UnrealEditorSubsystem: SimpleNamespace(get_level_viewport_camera_info=lambda: ())}
get_editor_subsystem = subsystems.__getitem__
EditorPythonScripting = SimpleNamespace(set_keep_python_script_alive=lambda value: setattr(editor, "alive", value))
SystemLibrary = SimpleNamespace(
    execute_console_command=lambda *_: None,
    sphere_trace_single=lambda *_: None,
    quit_editor=lambda: setattr(editor, "closed", True),
)
AutomationLibrary = SimpleNamespace(take_high_res_screenshot=picture)
LevelSequenceEditorBlueprintLibrary = Sequencer()
EditorAssetLibrary = SimpleNamespace(does_asset_exist=lambda _: False)
AssetToolsHelpers = SimpleNamespace(get_asset_tools=lambda: SimpleNamespace(create_asset=lambda _name, _home, kind, _factory: kind()))
MathLibrary = SimpleNamespace(find_look_at_rotation=lambda *_: Rotator())
MovieScene3DTransformTrack = MovieSceneSkeletalAnimationTrack = Track
class UnusedValue:
    pass


LevelSequenceFactoryNew = SkeletalMeshComponent = EnumBase = LinearColor = Color = Vector2D = Name = Text = UnusedValue
MovieSceneKeyInterpolation = SimpleNamespace(LINEAR="linear", AUTO="auto")
CameraFocusMethod = SimpleNamespace(MANUAL="manual")
SequencerLoopMode = SimpleNamespace(SLM_NO_LOOP="none")
MovieScenePositionType = SimpleNamespace(FRAME="frame")
TraceTypeQuery = SimpleNamespace(TRACE_TYPE_QUERY1=1)
DrawDebugTrace = SimpleNamespace(NONE=0)
RelativeTransformSpace = SimpleNamespace(RTS_ACTOR="actor", RTS_WORLD="world")
FrameRate = lambda numerator, denominator: SimpleNamespace(numerator=numerator, denominator=denominator)
FrameNumber = lambda value: SimpleNamespace(value=value)
FrameTime = lambda frame_number, sub_frame: SimpleNamespace(frame_number=frame_number, sub_frame=sub_frame)
MovieSceneSequencePlaybackParams = SimpleNamespace
