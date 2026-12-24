"""Plays a scene of the game in its real place with its real people, and films it.

The recipe (contract FilmRecipe) says who does what and which shots there are. The desk brings the cut sheet: at which
second each of them happens. Where people really stand, on the floor and not in a table, and where each camera finds its
place, is worked out here against the walls and people that are there, and told in state.json with everything that
does not fit. Nothing of the place is changed or saved.
"""

import json
import math
import os
import shutil
import time
import wave

import unreal

import critic
import desk
import fab
import framing
import meter
from acting import BLEND, LEAD, Walk, rows
from desk import find, wait
from framing import Frames
from making import Making
from person import Person
from reel import Reel
from score import Lines
from splice import splice
from world import World, enter, see

STILL = (640, 360)  # a shot in the list of shots
CALM = 1.0  # s without a wish before the list is drawn
TOLD = 0.25  # s between two looks of the Studio at a scene that plays
IDLE = ("mhc_mh001_fmn_f_idle", "mhc_mh001_fmn_b_idle")
WALK = "AS_MH_Neutral_Walk_Loop_F"
# Feeling -> the ready loops of face and body, one played by a woman and one by a man.
FEELS = {
    "happy": (("mhc_mh002_fmn_f_facialloop_happy_f_s001", "mhc_mh002_fmn_b_facialloop_happy_f_s001"), ("ue_mh002_fmn_f_facialloop_happy_m_s001", "mhc_mh002_fmn_b_facialloop_happy_m_s001")),
    "sad": (("mhc_mh002_fmn_f_facialloop_sad_f_s001", "mhc_mh002_fmn_b_facialloop_sad_f_s001"), ("mhc_mh002_fmn_f_facialloop_sad_m_s001", "mhc_mh002_fmn_b_facialloop_sad_m_s001")),
    "angry": (("mhc_mh002_fmn_f_facialloop_angry_f_s001", "mhc_mh002_fmn_b_facialloop_angry_f_s001"), ("mhc_mh002_fmn_f_facialloop_angry_m_s001", "mhc_mh002_fmn_b_facialloop_angry_m_s001")),
    "afraid": (("mhc_mh002_fmn_f_facialloop_fear_f_s001", "mhc_mh002_fmn_b_facialloop_fear_f_s001"), ("mhc_mh002_fmn_f_facialloop_fear_m_s001", "mhc_mh002_fmn_b_facialloop_fear_m_s001")),
    "surprised": (("mhc_mh002_fmn_f_facialloop_surprise_f_s001", "mhc_mh002_fmn_b_facialloop_surprise_m_s001"), ("mhc_mh002_fmn_f_facialloop_surprise_m_s001", "mhc_mh002_fmn_b_facialloop_surprise_m_s002")),
}


class Ground:
    """The place as somebody asks it who looks for room: between two points, for a camera, for a person. People do not count."""

    CAMERA, BODY = 16.0, 24.0  # cm around

    def __init__(self, world):
        self.world, self.people = world, []

    def ball(self, at, radius, without=()):
        """Is something within a ball? Asked of the shape a hand would feel, and of the plain one that has an inside."""
        a = unreal.Vector(*at)
        for fine in (False, True):
            if unreal.SystemLibrary.sphere_trace_single(self.world.level(), a, a + unreal.Vector(0, 0, 0.5), radius, unreal.TraceTypeQuery.TRACE_TYPE_QUERY1, fine, [*self.people, *without], unreal.DrawDebugTrace.NONE, True):
                return True
        return False

    def sees(self, a, b):
        """Asked both ways: many a wall is a sheet that is only there from its front."""
        a, b = unreal.Vector(*a), unreal.Vector(*b)
        return not self.world.trace(a, b, self.people) and not self.world.trace(b, a, self.people)

    def free(self, p):
        return not self.ball(p, self.CAMERA)

    def depth(self, p, way):
        hit = self.world.trace(unreal.Vector(*p), unreal.Vector(*[a + b * 1500 for a, b in zip(p, way)]), self.people)
        return hit[0] if hit else 1500.0

    def floor(self, p):
        """The floor under a place, from a little above it to a storey below."""
        hit = self.world.trace(unreal.Vector(p[0], p[1], p[2] + 60), unreal.Vector(p[0], p[1], p[2] - 400), self.people)
        return (p[0], p[1], hit[1].z) if hit else None

    def fits(self, foot):
        return not any(self.ball((foot[0], foot[1], foot[2] + up), self.BODY) for up in (50, 95, 140))

    def stand(self, wished, taken=()):
        """The nearest place on the floor where somebody has room, and how far that is from where they were put. None: there is none."""
        here = self.floor(wished)
        for far in range(0, 320, 20):
            for step in range(16 if far else 1):
                turn = step * math.pi / 8
                foot = self.floor((wished[0] + far * math.cos(turn), wished[1] + far * math.sin(turn), wished[2]))
                if foot and (not here or abs(foot[2] - here[2]) < 30) and self.fits(foot) and all(math.dist(foot, other) > 45 for other in taken):
                    return foot, far
        return None

    def way(self, a, b):
        """What stands in the way of somebody who walks from a to b in a straight line."""
        far = math.dist(a, b)
        for i in range(1, int(far / 40)):
            foot = self.floor(tuple(p + (q - p) * i * 40 / far for p, q in zip(a, b)))
            if not foot:
                return "a hole"
            if not self.fits(foot):
                return "something"
        return None


class Player:
    """Somebody of the cast on the set."""

    def __init__(self, who, folder, shelf, log):
        self.who, self.shelf = who, shelf
        with open(os.path.join(folder, "cast", f"{who}.json"), encoding="utf-8") as f:
            self.recipe = json.load(f)
        out = os.path.join(folder, "Saved", "Cast", who)
        os.makedirs(out, exist_ok=True)
        self.person = Person(self.recipe["name"], shelf)
        self.making = Making(self.person, out, shelf, log)
        self.woman = self.recipe.get("body", {}).get("masculine/feminine", 0) > 0
        self.eyes = None  # of the head: where the eyes are, and which way it looks

    def make(self):
        """A generator, a step for every part."""
        fab.bring(self.recipe.get("clothes", []), self.shelf)
        yield from self.making.make(self.recipe, Making.EARLY)
        yield from self.appear()
        self.measure()

    def appear(self):
        """Fresh on the set. Somebody who stays while a scene is laid anew keeps a face that no longer follows the neck."""
        self.person.stand()
        yield from wait(3)
        for _ in range(5):
            if not self.person.loose_hair():
                break
            self.person.maker.assemble_for_preview(self.person.asset)
            self.person.stand()
            yield from wait(10)

    def measure(self):
        """The eyes as the head carries them, measured on somebody who stands still where they were made."""
        points = self.person.landmarks()
        chosen = [points[i] for i in self.recipe.get("eyes_at", [])] or points
        eyes = unreal.Vector(*[sum(p[k] for p in chosen) / len(chosen) for k in range(3)])
        head = self.person.part("Body").get_socket_transform("head", unreal.RelativeTransformSpace.RTS_ACTOR)
        self.eyes = head.inverse_transform_location(eyes), head.inverse_transform_location(eyes + unreal.Vector(0, 100, 0))

    def now(self, foot):
        """Feet, eyes and the way the face looks, at this moment. A MetaHuman looks along +Y."""
        head = self.person.part("Body").get_socket_transform("head", unreal.RelativeTransformSpace.RTS_WORLD)
        eyes, ahead = (head.transform_location(p) for p in self.eyes)
        return {"feet": tuple(foot), "eyes": eyes.to_tuple(), "turn": math.degrees(math.atan2(ahead.y - eyes.y, ahead.x - eyes.x))}

    def moves(self):
        """Without joints the body plays and the face stands still."""
        return self.person.rigged and "rig" in self.making.done

    def clips(self, does, feeling, seconds):
        face, body = FEELS[feeling][0 if self.woman else 1] if feeling in FEELS else IDLE
        made = {"Face": find(face), "Body": find(body)}
        return made if does == "stand" or min(c.get_play_length() for c in made.values()) >= seconds else {"Face": find(IDLE[0]), "Body": find(IDLE[1])}


class Desk(desk.Desk):
    def __init__(self, room):
        super().__init__(room)
        self.folder = os.path.dirname(os.path.dirname(self.recipe_path))
        self.name = os.path.basename(self.out)
        self.shelf = room["ZOAWU_SHELF"]
        self.view = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
        self.levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        self.world = self.ground = self.reel = self.lines = None
        self.players, self.placed, self.pace = {}, None, None
        self.laid = None  # what the reel shows: the recipe and its cut sheet
        self.shown = self.started = self.filled = None
        self.told, self.time, self.free = 0.0, 0.0, False
        self.stands = {}  # who -> where they begin
        self.cameras = {}
        self.walks, self.made = {}, {}  # who -> their way; shot -> its camera
        self.seen, self.found = {}, {}  # shot -> what was judged, and the faults
        self.drawn = {}  # shot -> what its picture shows

    def work(self):
        self.say("working", "stage")
        os.makedirs(self.shelf, exist_ok=True)
        recipe = self.read()
        self.before = None
        try:
            yield from self.enter(recipe["place"])
            self.lines = Lines(os.path.dirname(self.recipe_path))
            self.reel = Reel(self.name.replace("-", "_"))
            yield from self.turns()
        finally:
            try:
                if self.reel:
                    self.reel.leave()
            finally:
                self.leave_place()

    def leave_place(self):
        for player in self.players.values():
            try:
                player.making.keep()
            finally:
                player.person.leave()
        self.players.clear()
        self.world = None
        if self.before:
            see(self.before)
            self.before = None

    def enter(self, place):
        t = time.time()
        self.before = yield from enter(place)
        self.world, self.placed = World(os.path.join(self.folder, "Scans")), place
        self.ground = Ground(self.world)
        yield from self.build(place)
        self.log.append(f"place: {time.time() - t:.2f} s")

    def build(self, place):
        with open(os.path.join(self.folder, "world", f"{place}.json"), encoding="utf-8") as f:
            recipe = json.load(f)
        self.world.sky(recipe["sky"])
        self.place = recipe
        shown = time.time()
        for n, name in self.world.build(recipe):
            if time.time() - shown > 0.1:
                self.say("working", "place", built=[n + 1, len(recipe["pieces"])])
                yield
                shown = time.time()

    def turn(self):
        recipe = self.news(self.recipe_path)
        if recipe:
            self.recipe = recipe
        if not self.wanted():
            return
        self.desk = self.news(self.asks) or self.desk
        sheet = self.desk and self.desk.get("sheet")
        if self.desk and self.desk.get("revision", self.revision) != self.revision:
            return
        if sheet and self.laid != (self.recipe, sheet, self.takes(sheet)):
            yield from self.lay(self.recipe, sheet)
            return
        if not self.laid:
            return
        for player in self.players.values():
            if "rig" in self.arrived(player):
                # They have another face now, and their hair was fitted to the old one: they come anew.
                player.making.keep()
                self.reel.clear(1.0)
                self.players.pop(player.who).person.leave()
                self.laid = None
                return
        self.faces()
        yield from self.answer(self.desk)
        self.tell()
        if not self.reel.playing() and not self.free and time.time() - self.quiet > CALM:
            yield from self.draw()

    def takes(self, sheet):
        """When the voices were recorded: a new recording is a new scene."""
        files = [os.path.join(self.lines.folder, b["voice"]) for b in sheet["beats"] if b.get("voice")]
        return [os.path.getmtime(f) if os.path.exists(f) else None for f in files]

    def arrived(self, player):
        try:
            return player.making.arrived()
        except RuntimeError as problem:  # the scene goes on without their face
            self.say("ready", wrong=[*self.card.get("wrong", []), {"who": player.who, "says": str(problem)}], people=self.known())
            return []

    def faces(self):
        """Joints and full skin for whoever lacks them. One person after the other: the service drops one of two who ask at once."""
        if any(p.making.coming for p in self.players.values()):
            return
        for player in self.players.values():
            making = player.making
            if os.path.exists(making.signed) and making.refused is None and making.owed(player.recipe):
                making.order(player.recipe, Making.PARTS)
                self.say(self.card.get("status") or "ready", people=self.known())
                return

    def known(self):
        """Where everybody begins, and whether their face can move yet."""
        def face(p):
            if p.moves():
                return "there"
            m = p.making
            return "coming" if "rig" in m.coming or (os.path.exists(m.signed) and m.refused is None and "rig" in m.owed(p.recipe)) else "missing"
        return {who: {"at": self.stands[who], "face": face(p)} for who, p in self.players.items()}

    # ---- the scene

    def lay(self, recipe, sheet):
        started = time.time()
        if recipe["place"] != self.placed:
            self.reel.clear(1.0)
            self.leave_place()
            yield from self.enter(recipe["place"])
        self.reel.clear(1.0)
        yield from self.gather([p["who"] for p in recipe["people"]])
        self.say("working", "scene")
        yield
        self.ground.people = [p.person.actor for p in self.players.values()]
        wrong = []
        film = self.settle(recipe, wrong)
        voices = {b["id"]: os.path.join(self.lines.folder, b["voice"]) for b in sheet["beats"] if b.get("voice")}
        spoken = {beat: seconds_of(path) for beat, path in voices.items() if os.path.exists(path)}
        stands = {p["who"]: p["at"] for p in film["people"]}
        walks = self.walks = {who: Walk(film, sheet, who, stands) for who in self.players}
        self.reel.clear(max(sheet["length"], 1.0))
        parts = {}
        for who, row in rows(film, sheet, spoken).items():
            clips = yield from self.play(self.players[who], row, walks[who], sheet, voices)
            way = [(t, place, turn - 90) for t in walks[who].moments() for place, turn in [walks[who].now(t)]]
            parts[who] = (self.players[who].person.actor, clips, way)
            yield
        yield from self.join(parts, max(sheet["length"], 1.0), wrong)
        cameras = yield from self.film(film, sheet, walks)
        self.reel.refresh()
        self.laid = (recipe, sheet, self.takes(sheet))
        yield from self.reel.at(min(self.time, sheet["length"]))
        self.reel.through_the_camera(not self.free)
        for player in self.players.values():  # let loose only now: at somebody who just appeared, long hair falls through them
            player.person.hair_moves(player.moves())
        self.log.append(f"scene: {time.time() - started:.2f} s")
        self.stands = {who: [round(n, 1) for n in stands[who]] for who in self.players}
        self.say("ready", length=sheet["length"], cameras=cameras, wrong=wrong, people=self.known())

    def join(self, parts, length, wrong):
        """Everybody onto the timeline. Whose head does not stay on the neck is told."""
        for part in parts.values():
            self.reel.person(*part)
        yield from self.reel.show()
        self.reel.people = [self.players[who].person for who in parts if self.players[who].moves()]
        torn = {}
        for share in (0.2, 0.5, 0.8):
            yield from self.reel.at(length * share)
            torn.update({who: p.person.torn() for who, p in self.players.items() if p.person in self.reel.people and p.person.torn() > p.person.WHOLE})
        wrong += [{"who": who, "says": f"The neck of {who} is {far:.0f} cm off. Open the scene again."} for who, far in torn.items()]

    def gather(self, wanted):
        """Who plays comes, who does not goes. Joints for the faces are asked for, and the scene does not wait for them."""
        for who in [w for w in self.players if w not in wanted]:
            self.players.pop(who).person.leave()
        for who in wanted:
            if who in self.players:
                yield from self.players[who].appear()
                continue
            self.say("working", who)
            yield
            t = time.time()
            player = self.players[who] = Player(who, self.folder, self.shelf, self.log)
            yield from player.make()
            self.log.append(f"{who}: {time.time() - t:.2f} s")

    def settle(self, recipe, wrong):
        """The scene with everybody on the floor, where there is room for them."""
        taken, people, beats, at = [], [], [], {}
        def put(who, wished, what):
            found = self.ground.stand(wished, taken)
            if not found:
                wrong.append({"who": who, "feasible": False, "says": f"There is no room for {who} {what}."})
                return tuple(wished)
            if found[1]:
                wrong.append({"who": who, "says": f"Something is in the way {what}, so {who} is {found[1]} cm beside it."})
            return found[0]
        for person in recipe["people"]:
            at[person["who"]] = put(person["who"], person["at"], "where they begin")
            taken.append(at[person["who"]])
            people.append({**person, "at": at[person["who"]]})
        for beat in recipe["beats"]:
            if beat.get("walk"):
                who = beat["who"]
                taken = [p for other, p in at.items() if other != who]
                to = put(who, beat["walk"], "where they walk to")
                blocked = self.ground.way(at[who], to)
                if blocked:
                    wrong.append({"who": who, "beat": beat["id"], "feasible": False, "says": f"{who} walks through {blocked}. Send them another way, in two moments."})
                at[who] = to
                beat = {**beat, "walk": to}
            beats.append(beat)
        return {**recipe, "people": people, "beats": beats}

    def play(self, player, row, walk, sheet, voices):
        """The clips of one person, for the body and for the face."""
        starts = {b["id"]: b["at"] for b in sheet["beats"]}
        said = {}
        made = {"Body": [], "Face": []}
        for part, name in (("Body", "body"), ("Face", "face")):
            for each in row[name]:
                if part == "Face" and each["does"] == "walk":
                    continue
                long = each["to"] - each["from"]
                clips = player.clips(each["does"], each["feeling"], long + 1)
                facts = {"from": each["from"], "to": each["to"], "blend": min(BLEND, long / 2), "skip": 0.0}
                if each["does"] == "walk":
                    facts.update(clip=find(WALK), rate=self.stride(math.dist(walk.now(each["from"])[0], walk.now(each["to"])[0]) / long))
                elif each["does"] == "say":
                    if each["beat"] not in said:
                        self.say("working", each["beat"])
                        speech = {"file": os.path.relpath(voices[each["beat"]], self.lines.folder).replace("\\", "/"), "at": LEAD, "after": 1.5}
                        ready = {k: c.get_path_name().split(".")[0] for k, c in clips.items()}
                        said[each["beat"]] = yield from self.lines.compose({**ready, "speech": speech})
                    facts.update(clip=said[each["beat"]][part], skip=each["from"] - starts[each["beat"]])
                else:
                    clips = yield from self.lines.compose({k: c.get_path_name().split(".")[0] for k, c in clips.items()})
                    # Two who stand side by side do not breathe as one.
                    facts.update(clip=clips[part], skip=(sum(map(ord, player.who)) * 1.7 + each["from"]) % max(1.0, clips[part].get_play_length() - 1))
                made[part].append(facts)
        return made

    def stride(self, speed):
        """How fast the clip of a walk plays, so that the feet stay where they are put down."""
        self.pace = self.pace or pace(find(WALK))
        return max(0.4, min(2.0, speed / self.pace))

    # ---- the cameras

    def grades(self, seen):
        """How the camera is set for each shot: by a meter before the faces when lamps light them, by the engine's own eye when the day does."""
        sky = self.place["sky"]
        day = min(1.0, max(0.0, (sky["sun_height"] + 6) / 12))
        lamps = [p for p in self.place["pieces"] if p["what"] == "light"]

        def far(a, b):
            hit = self.world.trace(unreal.Vector(*a), unreal.Vector(*b), self.ground.people)
            return hit[0] if hit else None

        def lux(body):
            looks = (math.cos(math.radians(body["turn"])), math.sin(math.radians(body["turn"])), 0.0)
            return sum(meter.reaches(lamp, body["eyes"], looks, far) for lamp in lamps)

        readings = [max(lux(b) for b in (bodies.values() if shot["of"] == "all" else [bodies[shot["of"]]])) for shot, bodies in seen]
        exposed = meter.scene(readings) if day < 0.2 else lambda _: None
        for (shot, bodies), reading in zip(seen, readings):
            stops = exposed(reading)
            made = {"white_temp": meter.white(lamps, [b["eyes"] for b in bodies.values()], day, sky["warmth"])}
            if stops is not None:
                made.update(auto_exposure_method="AEM_MANUAL", auto_exposure_apply_physical_camera_exposure=False, auto_exposure_bias=stops + meter.OPEN.get(shot["size"], 0.0) + sky["exposure"])
            yield made

    def film(self, film, sheet, walks):
        """Every shot finds its place among the people as they really are at that second."""
        shots = {s["id"]: s for s in film["shots"]}
        partner = {b["id"]: (b["who"], b.get("to")) for b in film["beats"]}
        frames, told = Frames(self.ground), {}
        self.cameras.clear()
        self.made.clear()
        self.reel.through_the_camera(False)
        lasting, seen = [s for s in sheet["shots"] if s["length"] > 0], []
        for laid in lasting:
            yield from self.reel.at(laid["at"] + min(0.4, laid["length"] / 2))
            seen.append((shots[laid["id"]], {who: p.now(walks[who].now(laid["at"])[0]) for who, p in self.players.items()}))
        for laid, (shot, bodies), grade in zip(lasting, seen, self.grades(seen)):
            name = shot["id"]
            if self.reel.frame(laid["at"]) == self.reel.frame(laid["at"] + laid["length"]):
                told[name] = {"feasible": False, "problems": ["This shot is shorter than one frame."]}
                continue
            of = shot["of"]
            pair = partner[shot["beat"]]
            other = next((who for who in pair if who and who != of), None) if of in pair else None
            begins = {who: walk.now(laid["at"])[0] for who, walk in walks.items()}
            far = lambda who, t, begins=begins: tuple(a - b for a, b in zip(walks[who].now(t)[0], begins[who]))
            made = frames.shot(shot, bodies, other, [{who: far(who, laid["at"] + laid["length"] * k / 6) for who in walks} for k in range(1, 7)])
            if not made.get("feasible", True):
                told[name] = made
                continue
            made["eyes"], made["grade"] = bodies[of]["eyes"] if of in bodies else None, grade
            self.cameras[name] = self.reel.shot(name, laid["at"], laid["length"], made, (lambda t, of=of, far=far: far(of, t)) if made["follows"] else None)
            self.made[name] = made
            told[name] = {"at": [round(n, 1) for n in made["at"]], "to": [round(n, 1) for n in made["aim"]], "lens": round(made["lens"]), "aperture": made["aperture"], "problems": made["problems"]}
            yield
        return told

    def facts(self, name, shot, moment, sheet):
        """Who is where in the picture of this shot, for whoever judges it."""
        made = self.made[name]
        bodies = {who: p.now(self.walks[who].now(moment)[0]) for who, p in self.players.items()}
        beat = next((b for b in sheet["beats"] if b.get("voice") and b["at"] + LEAD <= moment < b["at"] + b["length"]), None)
        speaker = next((b["who"] for b in self.recipe["beats"] if beat and b["id"] == beat["id"]), None)
        angle = framing.bearing(bodies[shot["of"]]["eyes"], made["at"]) if shot["of"] in bodies else None
        return {"people": critic.boxes(made["at"], made["aim"], made["lens"], bodies), "speaker": speaker, "lens": made["lens"], "angle": angle}

    def judge(self, name, shot, facts, genres, order):
        """The picture itself is looked at: what the solver planned and what the light made of it are two things."""
        self.seen[name] = (shot, facts)
        before = order.index(name) - 1
        with open(os.path.join(self.out, "shots", f"{name}.png"), "rb") as f:
            try:
                found = critic.critique(f.read(), shot, facts, self.seen.get(order[before]) if before >= 0 else None, genres=genres)
            except ValueError as problem:
                self.log.append(f"{name} was not judged: {problem}")
                return
        self.found[name] = found
        self.find_fault(name)

    def find_fault(self, name):
        """What the picture showed stands next to what the solver said, also when the scene was laid anew and this shot is the same."""
        card = self.card["cameras"][name]
        problems = said(card) + self.found.get(name, [])
        if problems != card["problems"]:
            self.say(self.card["status"], cameras={**self.card["cameras"], name: {**card, "problems": problems}})

    def draw(self):
        """The list of shots gets a picture of the next one that has none. Whoever wants something else comes first."""
        if any(f["face"] == "coming" for f in self.known().values()):
            return  # in a minute or two they would all be made again
        recipe, sheet, takes = self.laid
        beats = {b["id"]: b for b in recipe["beats"]}
        named = {s["id"]: s for s in recipe["shots"]}
        lasting = [s for s in sheet["shots"] if s["length"] > 0]
        for laid in lasting:
            name = laid["id"]
            if name not in self.cameras:
                continue
            camera = self.cameras[name]
            card = self.card["cameras"][name]
            shows = json.dumps([{**card, "problems": said(card)}, named[name], beats[named[name]["beat"]], self.card["people"], recipe["place"]])
            if self.drawn.get(name) == shows:
                self.find_fault(name)
                continue
            self.say("ready", "pictures")
            back, moment = self.time, laid["at"] + min(0.4, laid["length"] / 2)
            yield from self.reel.at(moment)
            facts = self.facts(name, named[name], moment, sheet)
            os.makedirs(os.path.join(self.out, "shots"), exist_ok=True)
            self.reel.through_the_camera(False)
            try:
                if not (yield from self.photograph(camera, os.path.join(self.out, "shots", f"{name}.png"), STILL, 8, 0.0, self.stirred)):
                    return
                self.judge(name, named[name], facts, recipe["genres"], [s["id"] for s in lasting])
                self.drawn[name] = shows
            finally:
                self.levels.eject_pilot_level_actor()
                self.reel.through_the_camera(not self.free)
            yield from self.reel.at(back)
            self.time = back
            last = all(s["id"] in self.drawn for s in lasting)
            self.say("ready", None if last else "pictures", pictures={**self.card.get("pictures", {}), name: round(time.time(), 1)})
            return

    # ---- what the Studio asks

    def answer(self, asked):
        free = bool(asked.get("free"))
        if free != self.free:
            self.free = free
            self.reel.through_the_camera(not free)
        show = asked.get("show")
        if show and show["number"] != self.shown:
            self.shown = show["number"]
            self.reel.pause()
            yield from self.reel.at(show["at"])
            self.awake = time.time()
        play = asked.get("play")
        if (play or {}).get("number") != self.started:
            self.started = (play or {}).get("number")
            self.reel.pause()
            if play:
                yield from self.reel.at(play["from"])
                self.reel.play()
        make = asked.get("make")
        # Nobody is filmed with a face that cannot move yet: the order waits for it, and says so.
        waits = bool(make) and make != self.filled and any(f["face"] == "coming" for f in self.known().values())
        if waits != self.card.get("waits", False):
            self.say("ready", "faces" if waits else None, waits=waits)
        if make and make != self.filled and not waits:
            self.filled = make
            yield from self.shoot(make)

    def tell(self):
        """Where the scene is, and where somebody stands who looks around in it."""
        self.reel.mend()
        playing, now = self.reel.playing(), self.reel.now()
        if playing:
            self.awake = time.time()
        facts = {}
        if playing != self.card.get("playing") or (now != self.time and (not playing or time.time() - self.told > TOLD)):
            self.told, self.time = time.time(), now
            facts.update(playing=playing, time=round(now, 3))
        if self.free:
            here, turn = self.view.get_level_viewport_camera_info()
            ahead = turn.get_forward_vector()
            eye = {"at": [round(here.x), round(here.y), round(here.z)], "to": [round(here.x + 300 * ahead.x), round(here.y + 300 * ahead.y), round(here.z + 300 * ahead.z)]}
            if eye != self.card.get("view"):
                facts["view"] = eye
        if facts:
            self.say(self.card.get("status") or "ready", self.card.get("part"), **facts)

    def shoot(self, number):
        """The scene as a film: picture after picture, each at its exact time, with the voices."""
        _, sheet, _ = self.laid
        shots = [s for s in sheet["shots"] if s["length"] > 0]
        if not shots or any(s["id"] not in self.cameras for s in shots):
            raise ValueError("Every shot needs a camera and at least one frame before this scene can be filmed.")
        if any(not issue.get("feasible", True) for issue in self.card.get("wrong", [])):
            raise ValueError("Somebody cannot stand or walk where the scene puts them. Fix their placement before filming.")
        self.reel.pause()
        folder, rate = os.path.join(self.out, "film"), 30
        shutil.rmtree(folder, ignore_errors=True)
        os.makedirs(folder)
        count, started = int(sheet["length"] * rate), time.time()
        lasting = [(s["at"], s["at"] + s["length"], self.cameras[s["id"]]) for s in shots]
        self.reel.through_the_camera(False)
        keep = False
        def stopped():
            asked = self.news(self.asks) if self.wanted() else {}
            if asked:
                self.desk = asked
            return not self.wanted() or self.changed(self.recipe_path) or (self.desk or {}).get("make") != number

        try:
            before = None
            for i in range(count):
                if stopped():
                    self.log.append(f"film: stopped at {i} of {count}")
                    return
                camera = next((c for a, b, c in lasting if a <= i / rate < b), None) or lasting[-1][2]
                yield from self.reel.at(i / rate)
                yield from self.photograph(camera, os.path.join(folder, f"{i:04}.png"), (1920, 1080), 2 if camera is before else 24, 0.0)
                before = camera
                self.say("working", "film", film=[i + 1, count])
            voices = [(os.path.join(self.lines.folder, b["voice"]), b["at"] + LEAD) for b in sheet["beats"] if b.get("voice")]
            whole = yield from splice(folder, rate, count, voices, os.path.join(self.out, "film.mp4"), stopped)
            keep = whole is False
            self.log.append(f"film: {count} pictures in {time.time() - started:.0f} s" + ("" if whole is not False else ". ffmpeg is not installed, so they stay pictures"))
        finally:
            self.levels.eject_pilot_level_actor()
            self.reel.through_the_camera(not self.free)
            if not keep:
                shutil.rmtree(folder)
            self.say("ready", film=None)

    def keep(self):
        for player in self.players.values():
            player.making.keep()


def said(card):
    """The problems that the camera's solver told in words."""
    return [p for p in card["problems"] if isinstance(p, str)]


def seconds_of(path):
    """How long a recording is."""
    with wave.open(path, "rb") as f:
        return f.getnframes() / f.getframerate()


def pace(clip):
    """cm a second that a walk on the spot goes: a foot on the floor moves back as fast as its person would move on."""
    poses, options = unreal.AnimPoseExtensions, unreal.AnimPoseEvaluationOptions()
    count = unreal.AnimationLibrary.get_num_frames(clip)
    speeds = []
    for foot in ("ball_l", "ball_r"):
        way = [poses.get_bone_pose(poses.get_anim_pose_at_frame(clip, i, options), foot, unreal.AnimPoseSpaces.WORLD).translation for i in range(count + 1)]
        low = min(p.z for p in way) + 0.6
        speeds += [math.hypot(b.x - a.x, b.y - a.y) * count / clip.get_play_length() for a, b in zip(way, way[1:]) if a.z < low and b.z < low]
    return sum(speeds) / len(speeds)


if __name__ == "__main__":
    desk.run([Desk(os.environ)])
