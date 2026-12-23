"""What every worker in the Unreal Editor stands on: a recipe that is the only truth, and a desk where the Studio asks.

A worker reads two files whenever they change. The recipe says what is to be there. The desk says what the
person at the Studio looks at and orders; when that file is gone, the worker puts its things away and leaves.
It answers in state.json. All work is a generator: every yield gives the editor a tick to draw, load and compile.
"""

import hashlib
import json
import os
import time
import traceback

import unreal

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


LIBRARY = ["/MetaHumanCharacter/Optional", "/Game"]


def find(name):
    if name.startswith("/"):
        return unreal.load_asset(name)
    registry = unreal.AssetRegistryHelpers.get_asset_registry()
    for shelf in LIBRARY:
        for a in registry.get_assets_by_path(shelf, recursive=True) or []:
            if str(a.asset_name) == name:
                return a.get_asset()
    raise KeyError(f"nothing in the library is called {name}")


def kept(path):
    return unreal.load_asset(path) if unreal.EditorAssetLibrary.does_asset_exist(path) else None


def wait(ticks):
    for _ in range(ticks):
        yield


def console(line):
    unreal.SystemLibrary.execute_console_command(None, line)


def write_json(path, data):
    """A reader sees either whole version, including when Windows briefly locks the destination."""
    pending = path + ".new"
    try:
        with open(pending, "w", encoding="utf-8") as f:
            json.dump(data, f, allow_nan=False)
        for attempt in range(50):
            try:
                os.replace(pending, path)
                return
            except PermissionError:
                if attempt == 49:
                    raise
                time.sleep(0.01)
    finally:
        if os.path.exists(pending):
            os.remove(pending)


# ---------------------------------------------------------------- the desk


class Desk:
    def __init__(self, room):
        self.recipe_path = room["ZOAWU_RECIPE"]
        self.out = room["ZOAWU_OUT"]
        self.watch = room.get("ZOAWU_WATCH") == "1"
        self.asks = room.get("ZOAWU_DESK")
        self.log, self.card, self.seen = [], {}, {}
        self.recipe = self.desk = None
        self.revision = None
        self.quiet = self.awake = time.time()
        self.resting = False  # between two turns, with nothing to do
        os.makedirs(self.out, exist_ok=True)

    def read(self):
        with open(self.recipe_path, encoding="utf-8") as f:
            return json.load(f)

    def wanted(self):
        """Somebody still sits at the desk."""
        return self.watch or bool(self.asks) and os.path.exists(self.asks)

    def stirred(self):
        """Somebody changed the recipe or asks for something else."""
        return not self.wanted() or any(self.changed(p) for p in (self.recipe_path, self.asks) if p)

    def changed(self, path):
        try:
            return os.stat(path).st_mtime_ns != self.seen.get(path)
        except FileNotFoundError:
            return True

    def news(self, path):
        """What the file says, if it says something new. Half a file means that somebody is still writing it."""
        try:
            stamp = os.stat(path).st_mtime_ns
        except FileNotFoundError:
            return None
        if stamp == self.seen.get(path):
            return None
        try:
            with open(path, "rb") as f:
                raw = f.read()
            data = json.loads(raw)
        except FileNotFoundError:
            return None
        except (json.JSONDecodeError, UnicodeDecodeError, PermissionError):
            if time.time() - stamp / 1e9 < 2:
                return None
            self.seen[path] = stamp
            raise
        self.seen[path] = stamp
        if path == self.recipe_path:
            self.revision = hashlib.sha256(raw).hexdigest()[:16]
        self.quiet = self.awake = time.time()
        return data

    def say(self, status, part=None, **facts):
        """state.json: how it goes, and everything known so far."""
        self.card.update(facts, status=status, part=part)
        write_json(os.path.join(self.out, "state.json"), {**self.card, "log": self.log[-40:]})

    def failed(self):
        self.log.append(traceback.format_exc())
        unreal.log_error(self.log[-1])
        self.say("failed")

    def turns(self):
        """Turn after turn, until nobody sits at the desk. What fails waits for a change: the same again would fail again."""
        while True:
            try:
                yield from self.turn()
            except Exception:
                self.failed()
                self.resting = True
                while self.wanted() and not self.stirred():
                    yield
            if not self.wanted():
                self.keep()
                return
            self.resting = True
            yield
            self.resting = False

    def photograph(self, camera, path, size, settle=60, delay=0.5, called_away=None):
        """True when the picture is there, False when somebody called the photographer away before it was taken."""
        levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        levels.pilot_level_actor(camera)
        levels.set_exact_camera_view(True)  # with its lens: a timeline that let go of the picture leaves the eye of the editor in it
        for _ in range(settle):
            if called_away and called_away():
                return False
            yield
        if os.path.exists(path):
            os.remove(path)
        task = unreal.AutomationLibrary.take_high_res_screenshot(size[0], size[1], path, camera, delay=delay)
        limit = time.time() + 180
        while not (task.is_task_done() and os.path.exists(path)):
            if time.time() > limit:
                raise TimeoutError(f"no picture at {path}")
            yield
        return True


class Pace:
    """How fast the editor draws. Left alone it draws as fast as the computer can, also for nobody, and takes the computer from
    everybody else. It works, and answers a hand, at full speed; a picture that stands still needs less; one that nobody sees, nearly none."""

    FULL, CALM, NEAR, ALONE = 60, 30, 15, 4

    def __init__(self):
        self.now = self.eye = None
        self.watched, self.look_again = True, 0
        self.sign = os.path.join(os.path.dirname(os.environ.get("ZOAWU_ROOM", "")), "zoawu-watched.json")
        self.view = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
        self.levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)

    def seen(self):
        """The Studio says whether a page shows the picture."""
        if time.time() > self.look_again:
            self.look_again = time.time() + 0.2
            try:
                with open(self.sign, encoding="utf-8") as f:
                    self.watched = bool(json.load(f))
            except (OSError, json.JSONDecodeError):
                pass
        return self.watched

    def keep(self, desk):
        eye = [each.to_tuple() for each in self.view.get_level_viewport_camera_info() or ()]
        if desk and eye != self.eye:
            desk.awake = time.time()
        self.eye = eye
        still = time.time() - desk.awake if desk and desk.resting else 0
        if still < 3 or self.levels.is_in_play_in_editor():
            rate = self.FULL
        elif self.seen():
            rate = self.CALM if still < 20 else self.NEAR
        else:
            rate = self.NEAR if still < 30 else self.ALONE
        if rate != self.now:
            self.now = rate
            console(f"t.MaxFPS {rate}")


def run(rooms):
    """Works through the desks that `rooms` gives, one after the other, and closes the editor after the last."""
    unreal.EditorPythonScripting.set_keep_python_script_alive(True)
    # The Studio is sent the viewport, and the game is played in it. A second sender for the game would push the first one out.
    console("PixelStreaming2.Editor.AutoStreamPIE 0")
    # Hair asks where its head is at the end of a picture. As the engine comes, it stays behind when a timeline moves the person.
    console("r.HairStrands.SwapType 1")

    pace, at = Pace(), [None]
    room = os.environ.get("ZOAWU_ROOM")
    heartbeat = os.path.join(os.path.dirname(room), "zoawu-heartbeat") if room else None
    next_beat = 0.0

    def work():
        for desk in rooms:
            at[0] = desk
            try:
                yield from desk.work()
            except Exception:
                desk.failed()
                while desk.asks and desk.wanted():
                    yield
            yield from wait(5)

    steps = work()

    def tick(_):
        nonlocal next_beat
        try:
            next(steps)
            pace.keep(at[0])
            now = time.monotonic()
            if heartbeat and now >= next_beat:
                with open(heartbeat, "w", encoding="utf-8") as f:
                    f.write(str(now))
                next_beat = now + 1
        except Exception as error:
            if not isinstance(error, StopIteration):
                unreal.log_error(traceback.format_exc())
            try:
                steps.close()
            finally:
                unreal.unregister_slate_post_tick_callback(handle)
                unreal.EditorPythonScripting.set_keep_python_script_alive(False)
                unreal.SystemLibrary.quit_editor()
            return

    handle = unreal.register_slate_post_tick_callback(tick)
