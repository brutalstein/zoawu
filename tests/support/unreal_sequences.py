"""Run the editor worker's desks, with no programs outside this Python process."""

import json
import os
import sys
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time_ns
from types import SimpleNamespace
from unittest.mock import patch

import unreal

sys.path.append(str(Path(__file__).resolve().parents[2] / "workers" / "unreal"))
sys.path.append(str(Path(__file__).resolve().parents[2] / "workers" / "voice"))
import desk  # noqa: E402
import fab  # noqa: E402
import film  # noqa: E402
import making  # noqa: E402
import say  # noqa: E402
import splice  # noqa: E402
import studio  # noqa: E402
import world  # noqa: E402


class Person:
    known, WHOLE = True, 1

    def __init__(self, name, _):
        self.name, self.left = name, False
        self.actor = SimpleNamespace(get_components_by_class=lambda _: [self.part("Body"), self.part("Face")])

    def stand(self):
        assert not self.left

    def loose_hair(self):
        return False

    def landmarks(self):
        return [(0, 0, 160)]

    def part(self, name):
        head = SimpleNamespace(inverse_transform_location=lambda v: v, transform_location=lambda v: v)
        return SimpleNamespace(get_name=lambda: name, get_socket_transform=lambda *_: head)

    def torn(self):
        return 0

    def mend(self):
        assert not self.left
        return False

    def hair_moves(self, on):
        self.hair_moving = on

    def leave(self):
        assert not self.left
        self.left = True


class Place:
    def __init__(self, _):
        pass

    def sky(self, sky):
        self.light = sky

    def build(self, recipe):
        return (p["id"] for p in recipe["pieces"])

    def level(self):
        return self

    def trace(self, a, b, _):
        return (a.z, unreal.Vector(a.x, a.y, 0)) if a.z >= 0 > b.z else None


class NextRoom(desk.Desk):
    def work(self):
        self.say("ready")
        while self.wanted():
            yield


def ticks_until(condition):
    for _ in range(300):
        if condition():
            return
        assert unreal.editor.tick and not unreal.editor.errors, unreal.editor.errors
        unreal.editor.tick(1 / 60)
    raise AssertionError("The editor never reached the requested state")


def read(file):
    return json.loads(file.read_text(encoding="utf-8")) if file.exists() else {}


def scene(root):
    stamp = time_ns()

    def write(file, value):
        nonlocal stamp
        stamp += 1_000_000
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps(value), encoding="utf-8")
        os.utime(file, ns=(stamp, stamp))

    def room(worker, name):
        out = root / "Saved" / worker / name
        return {"worker": worker, "ZOAWU_RECIPE": str(root / worker / f"{name}.json"), "ZOAWU_OUT": str(out),
                "ZOAWU_DESK": str(out / "desk.json"), "ZOAWU_SHELF": str(root / "shelf")}

    tab, next_tab = room("film", "take"), room("world", "room")
    spec, ask, out = (Path(tab[key]) for key in ("ZOAWU_RECIPE", "ZOAWU_DESK", "ZOAWU_OUT"))
    room_file, state = root / "Saved" / "room.json", out / "state.json"
    write(room_file, tab)
    write(Path(next_tab["ZOAWU_RECIPE"]), {"sky": {"sun_height": 30, "warmth": 6000}, "pieces": []})
    for who in ("alice", "bob"):
        write(root / "cast" / f"{who}.json", {"name": who})
        write(root / "Saved" / "Cast" / who / "made.json", {"rig": {"type": "test"}})
    people = [{"who": who, "at": [i * 150, 0, 0], "turn": 0} for i, who in enumerate(("alice", "bob"))]
    shot = {"id": "wide", "beat": "wait", "of": "all", "size": "wide", "lens": 35, "focus": "deep", "move": "hold",
            "eye": {"at": [-300, 200, 150], "to": [0, 0, 150]}}
    recipe = {"place": "room", "people": people, "beats": [{"id": "wait", "who": "alice", "feeling": "calm"}], "shots": [shot]}
    sheet = {"length": 0.1, "beats": [{"id": "wait", "at": 0, "length": 0.1}], "shots": [{"id": "wide", "at": 0, "length": 0.1}]}
    write(spec, recipe)
    write(ask, {"sheet": sheet})

    clip = SimpleNamespace(get_path_name=lambda: "/Game/Clips/Idle.Idle", get_play_length=lambda: 5)
    cast = {}

    def person(name, shelf):
        cast[name] = Person(name, shelf)
        return cast[name]

    def enter(_):
        yield
        return None

    def compose(_self, _motion):
        yield
        return {"Body": clip, "Face": clip}

    with (patch.dict(os.environ, ZOAWU_ROOM=str(room_file)), patch.object(film, "Person", person),
          patch.object(film, "World", Place), patch.object(film, "enter", enter), patch.object(film, "find", lambda _: clip),
          patch.object(film.Lines, "compose", compose), patch.object(film, "CALM", float("inf")),
          patch.object(world, "Desk", NextRoom), patch.object(splice.shutil, "which", return_value=None)):
        studio.run(studio.rooms())
        ticks_until(lambda: read(state).get("status") == "ready")
        assert set(read(state)["people"]) == {"alice", "bob"}
        old_camera, = unreal.actors.cameras
        player = unreal.LevelSequenceEditorBlueprintLibrary
        cut, = player.sheet.tracks[0].sections
        assert cut.span == (0, 3) and cut.camera.target is old_camera

        write(ask, {"sheet": sheet, "play": {"from": 0.02, "number": 1}})
        ticks_until(lambda: read(state).get("playing") is True)
        write(ask, {"sheet": sheet, "play": None})
        ticks_until(lambda: read(state).get("playing") is False)

        write(ask, {"sheet": sheet, "make": 2})
        ticks_until(lambda: read(state).get("film") == [1, 3])
        ask.write_text('{"sheet":', encoding="utf-8")
        os.utime(ask, ns=(stamp + 500_000, stamp + 500_000))
        unreal.editor.tick(1 / 60)
        assert read(state)["status"] == "working"
        write(spec, {**recipe, "people": people[:1], "shots": [{**shot, "lens": 50}]})
        write(ask, {"sheet": sheet})
        ticks_until(lambda: read(state).get("film", False) is None)
        assert not (out / "film" / "0002.png").exists()
        ticks_until(lambda: set(read(state).get("people", {})) == {"alice"})
        assert cast["bob"].left and old_camera not in unreal.actors.cameras
        assert read(state)["cameras"]["wide"]["lens"] == 50

        write(ask, {"sheet": sheet, "make": 3})
        ticks_until(lambda: (out / "film" / "0002.png").exists() and read(state)["status"] == "ready")
        assert "ffmpeg is not installed" in read(state)["log"][-1]
        assert unreal.levels.pilot is None and player.locked

        other = Path(next_tab["ZOAWU_DESK"])
        write(other, {})
        write(room_file, next_tab)
        ask.unlink()
        ticks_until(lambda: read(other.with_name("state.json")).get("status") == "ready")
        assert cast["alice"].left and player.sheet is None and not unreal.actors.cameras
        other.unlink()
        ticks_until(lambda: getattr(unreal.editor, "closed", False))
        assert unreal.editor.tick is None and not unreal.editor.alive


def never_arrives(root):
    orders = []
    person = SimpleNamespace(known=False, rig=lambda order: orders.append(order), has=lambda _: False,
                             asset=unreal.Properties(has_high_resolution_textures=True))
    work = making.Making(person, root, root, [])
    recipe = {"rig": {"type": "test"}}
    with patch.object(making.time, "time", return_value=100) as clock:
        assert work.order(recipe, ["rig"]) == ["rig"]
        assert work.order(recipe, ["rig"]) == ["rig"] and orders == [recipe["rig"]]
        assert work.arrived() == []
        clock.return_value += work.SERVICE + 1
        try:
            work.arrived()
        except RuntimeError as error:
            assert "gave no joints" in str(error)
        else:
            raise AssertionError("An order that never arrived must time out")
    assert not work.coming and work.refused == recipe["rig"] and not Path(work.signed).exists()


def shopping(root):
    calls = []
    listing = {"listingId": "12345678-1234-1234-1234-123456789abc", "title": "Coat", "seller": "Maker", "free": True,
               "installOptions": [{"assetFormat": "metahuman", "engineVersion": "5.9"}]}
    response = SimpleNamespace(is_complete=False, error=None, value=json.dumps({"returnValue": json.dumps({"results": [listing]})}))

    def tool(_toolset, name, data):
        calls.append((name, json.loads(data)))
        return response

    shop = fab.Fab(root, root / "shelf", lambda *_: None)
    wish = {"look": {"words": "coat", "n": 1}}
    with patch.object(unreal, "ToolsetRegistry", SimpleNamespace(execute_tool=tool), create=True):
        shop.hear(wish)
        shop.step()
        shop.step()
        assert calls[0][1]["bFreeOnly"] and shop.told["looking"]
        response.is_complete = True
        shop.step()
        assert read(Path(shop.found_file))["cards"][0]["name"] == "Coat"
        shop.hear(wish)
        shop.step()
        assert len(calls) == 1 and not shop.told["looking"]
        response.error = "You must be signed in"
        shop.hear({"fetch": {listing["listingId"]: 2}})
        with (patch.object(fab, "wardrobe", return_value={}), patch.object(fab, "folder_of", return_value=str(root))):
            shop.step()
            shop.step()
        assert calls[-1][0] == "InstallFabListing" and shop.told["need"] == "sign-in"
        assert shop.told["owed"] == [listing["listingId"]] and not shop.told["coming"]


def joining(root):
    film_file, graphs, frames = root / "film.mp4", [], 60

    def ffmpeg(_program, *args, graph=None, limit=900):
        graphs.append(graph or "")
        yield
        if args[-1] != "-":
            Path(args[-1]).write_bytes(b"new")
        if "ebur128=peak=true" in args:
            return "Summary: I: -16.0 LUFS Peak: -2.0 dBFS"
        measured = {"input_i": -20, "input_tp": -5, "input_lra": 2, "input_thresh": -30, "target_offset": 0}
        return json.dumps(measured) if "null" in args else f"frame={frames}\n"

    def join(stopped=lambda: False):
        steps = splice.splice(str(root), 30, 60, [("early.wav", -0.25), ("late.wav", 0.5)], str(film_file), stopped)
        try:
            while True:
                next(steps)
        except StopIteration as end:
            return end.value

    film_file.write_bytes(b"old")
    with patch.object(splice.shutil, "which", return_value="ffmpeg"), patch.object(splice, "run", ffmpeg):
        looks = iter([False, False, True])
        assert join(lambda: next(looks)) is None and film_file.read_bytes() == b"old"
        frames = 59
        try:
            join()
        except RuntimeError as error:
            assert "60" in str(error) and film_file.read_bytes() == b"old"
        else:
            raise AssertionError("A film with missing pictures must not count as made")
        frames = 60
        assert join() is True and film_file.read_bytes() == b"new"
        # A voice that began before the film is heard from its middle, and a later one waits.
        early, late = [part for part in max(graphs, key=len).split(";") if "atrim=start" in part][:2]
        assert "start=0.25" in early and "adelay=0S" in early and "start=0.0" in late and "adelay=24000S" in late
    assert not list(root.glob(".splice-*"))


def recording(root):
    spec, take = root / "lines.json", root / "voice" / "a.wav"
    made = []

    def record(command, **_):
        made.append(command)
        Path(command[-1]).write_bytes(b"take")

    def say_it(license):
        with patch.dict(os.environ, ZOAWU_VOICE_CLI="cli", ZOAWU_VOICE_MODEL="model", ZOAWU_VOICE_LICENSE=license):
            say.main(str(spec))
        return len(made)

    spec.write_text(json.dumps({"motions": {"a": {"speech": {"file": "voice/a.wav", "says": "Hello.", "voice": {"seed": 1}}}}}), encoding="utf-8")
    with patch.object(say.subprocess, "run", record), patch("builtins.print"):
        assert say_it("non_commercial") == 1 and say_it("non_commercial") == 1
        slip = read(Path(f"{take}.json"))
        assert slip["license"] == "non_commercial" and slip["sha256"] == sha256(b"take").hexdigest()
        # Another license is how a voice gets fit for a release, so the same words are recorded again.
        assert say_it("commercial") == 2 and read(Path(f"{take}.json"))["license"] == "commercial"


if __name__ == "__main__":
    with TemporaryDirectory(prefix="zoawu-worker-") as folder:
        root = Path(folder)
        scene(root)
        never_arrives(root)
        shopping(root)
        joining(root)
        recording(root)
    print("ok")
