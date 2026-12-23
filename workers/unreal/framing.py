"""Where the camera stands for a shot: plain geometry, no engine. `python framing.py` checks itself.

A shot says whom it shows, how close, from which height and with which move (contract FilmShot). The place says
what is in the way. Many spots are tried; one from where the eyes are not seen, or where no camera fits, is out,
and of the rest the best composed one is taken:

- people look into the picture, their eyes a third from the top
- two who talk stay on their sides, because the camera does not cross the line between them
- the next picture of the same person comes from clearly somewhere else
- depth behind a face rather than a wall

The place is an object with three questions: `sees(a, b)`, nothing stands between two points; `free(p)`, a camera
has room there; `depth(p, way)`, how far it is to the next thing. Lengths are cm, turns are degrees, z is up.
"""

import math

SENSOR = (36.0, 20.25)  # mm, a picture of 16:9
TALL = {"full": 205.0, "medium": 92.0, "close": 42.0, "detail": 27.0}  # cm of the person that fill the height of the picture
APERTURE = {"wide": 5.6, "full": 4.0, "medium": 2.8, "close": 2.8, "detail": 4.0}  # closer has less depth by itself
HEIGHT = {"low": -45.0, "eye": 0.0, "high": 70.0}
SIZES = ["wide", "full", "medium", "close", "detail"]
BODY = 26.0  # cm, half the width of somebody who stands there
OFF_FACE = 32.0  # degrees beside the face: from the front it is a passport, from the side half a face
STEPS = 24
AT_THE_LENS = 85.0  # cm: what is nearer fills the picture
WIDEST = 18.0  # mm: a wider lens bends the room


def add(a, b, k=1.0):
    return tuple(p + q * k for p, q in zip(a, b))


def flat(a, b):
    return math.hypot(b[0] - a[0], b[1] - a[1])


def way(degrees):
    return (math.cos(math.radians(degrees)), math.sin(math.radians(degrees)), 0.0)


def bearing(a, b):
    return math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))


def apart(a, b):
    """The angle between two turns, 0 to 180."""
    return abs((a - b + 180) % 360 - 180)


def side(a, b, p):
    """On which side of the line from a to b the point is."""
    return 1 if (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0 else -1


def gone(body, far):
    """Somebody a little later, so far from where they were."""
    return {**body, "feet": add(body["feet"], far), "eyes": add(body["eyes"], far)}


def in_the_way(a, b, body, half=BODY):
    """Does somebody stand between two points? A person is a pillar."""
    foot = body["feet"]
    dx, dy = b[0] - a[0], b[1] - a[1]
    long = dx * dx + dy * dy
    if long < 1:
        return False
    k = ((foot[0] - a[0]) * dx + (foot[1] - a[1]) * dy) / long
    if not 0.02 < k < 0.98:
        return False
    at = add(a, (b[0] - a[0], b[1] - a[1], b[2] - a[2]), k)
    return flat(at, foot) < half and foot[2] < at[2] < body["eyes"][2] + 14


class Frames:
    """Finds the camera of one shot after the other, and remembers what the viewer has seen."""

    def __init__(self, place):
        self.place = place
        self.line = {}  # two people -> the side of the camera
        self.before = None
        self.goes, self.later = [], []

    def crowded(self, at, aim):
        """How much of the picture is taken by something right before the lens, 0 to 1."""
        flat_way, tilt = bearing(at, aim), (aim[2] - at[2]) / max(1.0, flat(at, aim))
        rays = [(way(flat_way + turn)[0], way(flat_way + turn)[1], tilt + up) for turn, up in ((-22, 0), (22, 0), (0, 0.22), (0, -0.22), (-14, -0.16), (14, -0.16))]
        return sum(self.place.depth(at, ray) < AT_THE_LENS for ray in rays) / len(rays)

    def shot(self, shot, bodies, partner=None, later=()):
        """`bodies`: who -> {feet, eyes, turn} at the moment the shot begins. `partner`: whom the shown one talks to.
        `later`: how far each of them is from there at some later moments of the shot, who -> (x, y, z)."""
        self.later = [{who: gone(body, moment.get(who, (0, 0, 0))) for who, body in bodies.items()} for moment in later]
        self.goes = [(0.0, 0.0, 0.0), *(moment.get(shot["of"], (0, 0, 0)) for moment in later)]
        if shot.get("eye"):
            made = {"at": tuple(shot["eye"]["at"]), "aim": tuple(shot["eye"]["to"]), "lens": shot["lens"], "cost": 0.0, "problems": []}
            if math.dist(made["at"], made["aim"]) < 1 or any(math.dist(made["at"], b["eyes"]) < 1 for b in bodies.values()):
                return self.stuck("The camera and its target need separate positions.")
        elif not bodies or (shot["of"] != "all" and shot["of"] not in bodies):
            return self.stuck("There is nobody to frame.")
        else:
            made = self.all(shot, bodies) if shot["of"] == "all" else self.one(shot, bodies, partner)
        if not made.get("feasible", True):
            return made
        made["aperture"] = 11.0 if shot["focus"] == "deep" and shot["size"] != "wide" else APERTURE[shot["size"]]
        self.move(made, shot, bodies)
        self.remember(made, shot, bodies, partner)
        return made

    # ---- one person

    def one(self, shot, bodies, partner):
        body, size = bodies[shot["of"]], shot["size"] if shot["size"] in TALL else "full"
        tall, eyes = TALL[size], body["eyes"]
        # Eyes a third from the top; of a whole person, the person in the middle.
        middle = eyes[2] - tall / 6 if size != "full" else (eyes[2] + body["feet"][2]) / 2 + 6
        far = tall * shot["lens"] / SENSOR[1]
        best = None
        if shot["move"] == "follow" and any(math.dist(g, (0, 0, 0)) > 10 for g in self.goes):
            best = self.best(shot, bodies, partner, tall, middle, far, along=True) or self.best(shot, bodies, partner, tall, middle, far, along=False)
        else:
            best = self.best(shot, bodies, partner, tall, middle, far)
        if best is None:
            return self.stuck()
        # Room in front of the face: the picture is aimed a little to where the person looks.
        ahead = way(body["turn"])
        across = way(best["turned"] + 90)
        toward = ahead[0] * across[0] + ahead[1] * across[1]
        width = tall * SENSOR[0] / SENSOR[1]
        lead = (0.13 if size != "full" else 0.08) * width * toward
        best["aim"] = add((eyes[0], eyes[1], middle), across, lead)
        best["problems"] = [f"{shot['of']} is hidden behind somebody for a part of it."] if best.pop("hidden") > 0.3 else []
        return best

    def hidden(self, at, of, over, along):
        """For how much of the shot somebody stands before the one it is about. Of whom it looks past, only the head counts."""
        def out(moment, go):
            eye = add(at, go) if along else at
            return any(in_the_way(eye, moment[of]["eyes"], b, 15.0 if who == over else BODY) for who, b in moment.items() if who != of)
        return sum(out(moment, go) for moment, go in zip(self.later, self.goes[1:])) / max(1, len(self.later))

    def best(self, shot, bodies, partner, tall, middle, far, along=None):
        """The best spot, or none. Of somebody who walks: one from where the camera goes along with them, or stands and turns after them."""
        body = bodies[shot["of"]]
        eyes = body["eyes"]
        spots = self.past_a_shoulder(shot, bodies, far) if shot.get("over") in bodies else self.around(body, far, HEIGHT[shot["height"]])
        best = None
        for at, wanted, cost in spots:
            if along is not None and not all(self.place.free(eye) and self.place.sees(eye, add(eyes, g)) and flat(eye, add(eyes, g)) > 60 for g in self.goes for eye in (add(at, g) if along else at,)):
                continue
            if not self.place.free(at) or any(flat(at, b["feet"]) < BODY + 14 and at[2] < b["eyes"][2] + 30 for b in bodies.values()):
                continue
            seen = all(self.place.sees(at, point) for point in (eyes, (eyes[0], eyes[1], middle)))
            others = [b for who, b in bodies.items() if who not in (shot["of"], shot.get("over"))]
            if not seen or any(in_the_way(at, eyes, b) for b in others):
                continue
            hidden = self.hidden(at, shot["of"], shot.get("over"), bool(along))
            cost += 8 * hidden
            distance = math.dist(at, eyes)
            lens = min(300.0, max(12.0, distance * SENSOR[1] / tall))  # the size is what was asked for: the lens gives way
            cost += 1.4 * abs(math.log(lens / shot["lens"]))
            turned = bearing(eyes, at)
            cost += apart(turned, wanted) / 45
            if partner in bodies and partner != shot["of"]:
                pair = tuple(sorted((shot["of"], partner)))
                a, b = (bodies[who]["eyes"] for who in pair)
                if flat(a, b) > 1 and self.line.get(pair, side(a, b, at)) != side(a, b, at):
                    cost += 6
            if self.before and self.before["of"] == shot["of"] and apart(self.before["turned"], turned) < 30 and abs(SIZES.index(self.before["size"]) - SIZES.index(shot["size"])) < 2:
                cost += 3
            cost += 0.8 * (1 - min(1.0, self.place.depth(eyes, way(turned + 180)) / 400))
            if best is not None and cost >= best["cost"]:
                continue
            cost += 4 * self.crowded(at, eyes)
            if best is None or cost < best["cost"]:
                best = {"at": at, "lens": lens, "cost": cost, "turned": turned, "along": along is not False, "hidden": hidden}
        return best

    def around(self, body, far, up):
        """Spots around somebody, to either side of the face."""
        eyes = body["eyes"]
        for nearer in (1.0, 0.85, 0.7, 0.55, 0.42):
            for hand in (1, -1):
                for turn in (OFF_FACE, 20, 48, 65, 85, 8):
                    wanted = body["turn"] + hand * OFF_FACE
                    spot = add(eyes, way(body["turn"] + hand * turn), far * nearer)
                    yield (spot[0], spot[1], eyes[2] + up * min(1.0, far * nearer / 200)), wanted, 0.0

    def past_a_shoulder(self, shot, bodies, far):
        body, near = bodies[shot["of"]], bodies[shot["over"]]
        back = way(bearing(body["eyes"], near["eyes"]))
        across = (-back[1], back[0], 0.0)
        for hand in (1, -1):
            for behind in (75, 95, 60, 120):
                for beside in (36, 44, 52):
                    spot = add(add(near["eyes"], back, behind), across, hand * beside)
                    spot = (spot[0], spot[1], near["eyes"][2] + 4 + HEIGHT[shot["height"]] * 0.3)
                    yield spot, bearing(body["eyes"], spot), abs(behind - 75) / 200 + abs(beside - 40) / 100
        # No room behind the shoulder: the person alone, which is better than no picture.
        for spot, wanted, cost in self.around(body, far, HEIGHT[shot["height"]]):
            yield spot, wanted, cost + 4

    # ---- the whole place

    def all(self, shot, bodies):
        """Everybody, and where they are."""
        middle = tuple(sum(b["eyes"][k] for b in bodies.values()) / len(bodies) for k in range(3))
        spread = max([flat(middle, b["eyes"]) for b in bodies.values()] or [0]) * 2
        width = max(520.0, spread * 1.7 + 200)
        far = width * shot["lens"] / SENSOR[0]
        turns = [b["turn"] for b in bodies.values()]
        pair = tuple(sorted(bodies)) if len(bodies) == 2 and spread > 1 else None
        best = None
        for nearer in (1.0, 1.25, 0.8, 0.62, 0.48, 0.36):
            for step in range(STEPS):
                turned = step * 360 / STEPS
                for up in (0.0, 60.0, 130.0):
                    at = add(middle, way(turned), far * nearer)
                    at = (at[0], at[1], middle[2] + up + HEIGHT[shot["height"]] * 0.6)
                    if not self.place.free(at):
                        continue
                    lens = max(WIDEST, shot["lens"] * nearer) if nearer < 1 else shot["lens"]
                    inside = math.degrees(math.atan(SENSOR[0] / 2 / lens)) * 0.9
                    out = [apart(bearing(at, b["eyes"]), bearing(at, middle)) > inside for b in bodies.values()]
                    hidden = sum(o or not self.place.sees(at, b["eyes"]) or any(in_the_way(at, b["eyes"], other) for other in bodies.values() if other is not b) for o, b in zip(out, bodies.values()))
                    if hidden == len(bodies):
                        continue
                    hidden += sum(self.hidden(at, who, None, False) for who in bodies)
                    faces = sum(apart(turn, turned) > 100 for turn in turns) / len(turns)
                    cost = 4 * hidden + 1.2 * faces + 1.5 * abs(math.log(nearer)) + (0.35 if up == 0 else 0.0 if up == 60 else 0.3)
                    cost += 1.2 * (1 - min(1.0, self.place.depth(middle, way(turned + 180)) / 900))
                    if pair:
                        a, b = (bodies[who]["eyes"] for who in pair)
                        cost += 6 if self.line.get(pair, side(a, b, at)) != side(a, b, at) else 0
                        cost += 1.0 * abs(math.cos(math.radians(turned - bearing(a, b))))  # from the side both are seen
                    if best is not None and cost >= best["cost"]:
                        continue
                    cost += 5 * self.crowded(at, middle)
                    if best is None or cost < best["cost"]:
                        best = {"at": at, "lens": lens, "cost": cost, "turned": turned, "hidden": hidden}
        if best is None:
            return self.stuck()
        best["aim"] = (middle[0], middle[1], middle[2] - 30)
        best["problems"] = ["Something hides one of them from everywhere a camera fits."] if best.pop("hidden") else []
        return best

    def stuck(self, problem="No camera fits here that sees the subject. Give it more room, or set this shot up by hand."):
        return {"feasible": False, "problems": [problem]}

    # ---- the way of the camera

    def move(self, made, shot, bodies):
        """From where to where it goes while the shot lasts, as far as there is room."""
        at, aim, move = made["at"], made["aim"], shot["move"]
        far = math.dist(at, aim)
        made["to"], made["aim_to"], made["follows"] = at, aim, None
        along = made.pop("along", True)  # does the camera go along, or stand and turn?
        made["along"] = along
        if move == "follow" and shot["of"] in bodies:
            made["follows"] = shot["of"]
            return
        if move == "hold" or far < 1:
            return
        ahead = tuple((b - a) / far for a, b in zip(at, aim))
        across = way(bearing(at, aim) + 90)
        for share in (1.0, 0.7, 0.4):
            if move == "drift":
                to = add(at, across, share * min(28.0, far * 0.1))
            else:
                to = add(at, ahead, share * min(90.0, far * 0.22))
            if all(self.place.free(add(at, tuple(b - a for a, b in zip(at, to)), k / 4)) for k in range(1, 5)) and self.place.sees(to, aim):
                break
        else:
            made["problems"].append("There is no room for the camera to move, so it stands.")
            return
        made["at"], made["to"] = (to, at) if move == "pull" else (at, to)

    def remember(self, made, shot, bodies, partner):
        at = made["at"]
        pair = tuple(sorted((shot["of"], partner))) if partner in bodies and shot["of"] in bodies else tuple(sorted(bodies)) if shot["of"] == "all" and len(bodies) == 2 else None
        if pair:
            a, b = (bodies[who]["eyes"] for who in pair)
            if flat(a, b) > 1:
                now = side(a, b, at)
                if self.line.get(pair, now) != now:
                    made["problems"].append("The camera crosses the line between them: they seem to change places.")
                self.line[pair] = now
        self.before = {"of": shot["of"], "size": shot["size"], "turned": made.pop("turned", bearing(made["aim"], at))}


def glide(k):
    """How far along its way the camera is: it starts and stops softly, and is even in between."""
    soft = 0.18
    k = min(1.0, max(0.0, k))
    top = 1 / (1 - soft)
    if k < soft:
        return top * k * k / (2 * soft)
    if k > 1 - soft:
        return 1 - top * (1 - k) ** 2 / (2 * soft)
    return top * (k - soft / 2)


# ---------------------------------------------------------------- the check


class Boxes:
    """A place of plain boxes (low corner, high corner), for the check."""

    def __init__(self, *boxes):
        self.boxes = boxes

    def free(self, p, gap=15):
        return p[2] > 10 and not any(all(low[k] - gap < p[k] < high[k] + gap for k in range(3)) for low, high in self.boxes)

    def sees(self, a, b):
        far = max(1, int(math.dist(a, b) / 5))
        return all(self.free(add(a, tuple(q - p for p, q in zip(a, b)), i / far), 0) for i in range(1, far))

    def depth(self, p, way):
        return next((d for d in range(10, 1000, 10) if not self.free(add(p, way, d), 0)), 1000)


def check():
    person = lambda x, y, turn: {"feet": (x, y, 0.0), "eyes": (x, y, 165.0), "turn": turn}
    two = {"a": person(0, 0, 0), "b": person(150, 0, 180)}
    want = lambda of, size, **more: {"of": of, "size": size, "height": "eye", "move": "hold", "lens": 50.0, "focus": "subject", **more}
    open_field = Boxes()
    frames = Frames(open_field)
    wide = frames.shot(want("all", "wide", lens=30.0), two)
    talk = [frames.shot(want("a", "medium", over="b"), two, "b"), frames.shot(want("b", "medium", over="a"), two, "a"), frames.shot(want("a", "close", lens=80.0), two, "b"), frames.shot(want("b", "detail", lens=100.0), two, "a")]
    # Everybody keeps the side they were first seen on, and nothing is wrong.
    assert len({side(two["a"]["eyes"], two["b"]["eyes"], each["at"]) for each in [wide, *talk]}) == 1
    assert not any(each["problems"] for each in [wide, *talk])
    # Past the shoulder: behind b, and b does not hide a.
    x, y, _ = talk[0]["at"]
    assert x > 150 and abs(y) * 150 / x > 20
    # The size is as asked for, whatever the distance.
    for each, size, who in ((talk[2], "close", "a"), (talk[3], "detail", "b")):
        assert abs(math.dist(each["at"], two[who]["eyes"]) * SENSOR[1] / each["lens"] - TALL[size]) < 0.5
    # A wall two metres in front of a face: the camera stays on this side of it.
    wall = Boxes(((110, -900, 0), (130, 900, 300)))
    near = Frames(wall).shot(want("a", "medium", lens=65.0), {"a": two["a"]})
    assert near["at"][0] < 95 and not near["problems"] and wall.sees(near["at"], two["a"]["eyes"])
    # Walled in: no picture is passed off as a good one.
    cell = Boxes(((-60, -60, 0), (60, -40, 300)), ((-60, 40, 0), (60, 60, 300)), ((-60, -60, 0), (-40, 60, 300)), ((40, -60, 0), (60, 60, 300)))
    blocked = Frames(cell).shot(want("a", "medium"), {"a": two["a"]})
    assert not blocked.get("feasible", True) and blocked["problems"]
    same = Frames(open_field).shot(want("a", "close", eye={"at": [0, 0, 165], "to": [0, 0, 165]}), two)
    assert not same.get("feasible", True) and same["problems"]
    assert not Frames(open_field).shot(want("all", "wide"), {}).get("feasible", True)
    # A push comes nearer, and stops before what stands in its way.
    push = Frames(open_field).shot(want("a", "close", move="push"), {"a": two["a"]})
    assert math.dist(push["to"], two["a"]["eyes"]) < math.dist(push["at"], two["a"]["eyes"]) - 10
    # Somebody walks: the camera goes along, and where a wall is in its way it stands and turns after them.
    steps = [(0.0, k * 100.0, 0.0) for k in (1, 2, 3)]
    beside = Frames(open_field).shot(want("a", "full", move="follow"), {"a": two["a"]}, later=[{"a": s} for s in steps])
    assert beside["follows"] == "a" and beside["along"]
    narrow = Boxes(((80, 120, 0), (900, 140, 300)), ((-900, 120, 0), (-80, 140, 300)))
    stays = Frames(narrow).shot(want("a", "full", move="follow"), {"a": two["a"]}, later=[{"a": s} for s in steps])
    assert all(narrow.sees(add(stays["at"], g) if stays["along"] else stays["at"], add(two["a"]["eyes"], g)) for g in steps)
    # Somebody comes nearer while it lasts: whom the camera looks past does not end up before their face.
    comes = [{"b": (-k * 60.0, k * 22.0, 0.0)} for k in (1, 2, 3, 4)]
    apart_ = {"a": person(0, 0, 0), "b": person(420, -40, 180)}
    past = Frames(open_field)
    spot = past.shot(want("b", "medium", over="a", lens=35.0), apart_, "a", later=comes)["at"]
    assert not any(in_the_way(spot, add(apart_["b"]["eyes"], c["b"]), apart_["a"], 15.0) for c in comes)
    # Nobody films through a shelf that stands right before the lens.
    assert Frames(Boxes(((200, -40, 100), (220, 40, 300)))).crowded((150, 0, 165), (900, 0, 165)) > 0.4
    # One by hand is as it was set up.
    mine = Frames(open_field).shot(want("a", "close", eye={"at": [1, 2, 3], "to": [4, 5, 6]}), two)
    assert mine["at"] == (1, 2, 3) and mine["aim"] == (4, 5, 6)
    # The way of the camera has no jerk at its ends, and arrives.
    steps = [glide(i / 100) for i in range(101)]
    speeds = [b - a for a, b in zip(steps, steps[1:])]
    assert steps[0] == 0 and abs(steps[-1] - 1) < 1e-9 and min(speeds) >= 0 and speeds[0] < 0.2 * max(speeds)
    assert max(abs(b - a) for a, b in zip(speeds, speeds[1:])) < 0.1 * max(speeds)


if __name__ == "__main__":
    check()
    print("ok")
