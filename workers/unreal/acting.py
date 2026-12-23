"""Who does what at which second of a scene: plain numbers, no engine. `python acting.py` checks itself.

From the scene (contract FilmRecipe) and its cut sheet follows, for every person, what the body and the face play one
after the other, and where the feet are. The body and the face are two rows, because somebody can talk while walking.
"""

from framing import bearing, glide

LEAD = 0.35  # s from the beginning of a moment to the first word, as in the cut sheet
AFTER = 0.5  # s that somebody stays with what they said
BLEND = 0.3  # s in which one movement becomes the next
TURNING = 0.6  # s to face another way


def rows(film, sheet, spoken):
    """who -> {"body": [...], "face": [...]}: each {does, feeling, from, to, beat}, without a gap from the first to the last second.
    `spoken`: moment -> seconds of its recording."""
    beats = {b["id"]: b for b in film["beats"]}
    made = {}
    for person in film["people"]:
        who = person["who"]
        body, face = [], []
        for laid in sheet["beats"]:
            beat = beats[laid["id"]]
            if beat["who"] != who:
                continue
            start, end = laid["at"], laid["at"] + laid["length"]
            walks, says = laid.get("walk", 0), spoken.get(laid["id"], 0)
            line = min(LEAD + says + AFTER, sheet["length"] - start) if says else 0
            entry = lambda does, long: {"does": does, "feeling": beat["feeling"], "from": start, "to": start + long, "beat": laid["id"]}
            if walks:
                body.append(entry("walk", walks))
            if says:
                face.append(entry("say", line))
                if not walks:
                    body.append(entry("say", line))
            for row, busy in ((body, walks or line), (face, line)):
                if end - start - busy > 2 * BLEND:  # what they feel goes on after the last word
                    row.append({**entry("stand", end - start), "from": start + busy})
        made[who] = {"body": filled(body, sheet["length"]), "face": filled(face, sheet["length"])}
    return made


def filled(row, length):
    """Whoever has nothing to do stands and listens."""
    calm = lambda a, b: {"does": "stand", "feeling": "calm", "from": a, "to": b, "beat": None}
    made, at = [], 0.0
    for each in row:
        if each["from"] - at > 2 * BLEND:
            made.append(calm(at, each["from"]))
        elif made:
            made[-1]["to"] = each["from"]
        else:
            each = {**each, "from": 0.0} if each["does"] == "stand" or each["from"] <= 0 else each
            if each["from"] > 0:
                made.append(calm(0.0, each["from"]))
        made.append(dict(each))
        at = each["to"]
    if length - at > 1e-6:
        made.append(calm(at, length))
    # Two that are the same are one.
    joined = []
    for each in made:
        last = joined[-1] if joined else None
        if last and each["does"] == last["does"] == "stand" and each["feeling"] == last["feeling"]:
            last["to"] = each["to"]
        else:
            joined.append(each)
    return joined


class Walk:
    """Where the feet of one person are, and which way they face, at every second."""

    def __init__(self, film, sheet, who, stands):
        """`stands`: who -> where they really begin, on the floor of the place."""
        beats = {b["id"]: b for b in film["beats"]}
        at = {p["who"]: tuple(stands[p["who"]]) for p in film["people"]}
        self.at, self.turn = at[who], next(p["turn"] for p in film["people"] if p["who"] == who)
        self.ways = []  # (from s, to s, from, to, turned before, turned while walking, turned after)
        turned = self.turn
        for laid in sheet["beats"]:
            beat = beats[laid["id"]]
            if not beat.get("walk") or not laid.get("walk"):
                continue
            a, b = at[beat["who"]], tuple(beat["walk"])
            at[beat["who"]] = b
            if beat["who"] == who:
                ahead = bearing(a, b)
                after = bearing(b, at[beat["to"]]) if beat.get("to") else ahead
                self.ways.append((laid["at"], laid["at"] + laid["walk"], a, b, turned, ahead, after))
                turned = after

    def now(self, t):
        place, turned = self.at, self.turn
        for start, end, a, b, before, ahead, after in self.ways:
            if t < start:
                break
            if t >= end + TURNING:
                place, turned = b, after
                continue
            k = glide((t - start) / (end - start))
            place = tuple(p + (q - p) * k for p, q in zip(a, b))
            turned = toward(before, ahead, (t - start) / TURNING) if t < end else toward(ahead, after, (t - end) / TURNING)
        return place, turned

    def moments(self, step=0.1):
        """The seconds at which something changes, close enough to be joined by straight lines."""
        found = {0.0}
        for start, end, *_ in self.ways:
            count = int((end + TURNING - start) / step) + 1
            found.update(min(start + i * step, end + TURNING) for i in range(count + 1))
        return sorted(found)


def toward(a, b, k):
    """The shorter way round from one turn to another."""
    k = min(1.0, max(0.0, k))
    return a + ((b - a + 180) % 360 - 180) * k * k * (3 - 2 * k)


def check():
    film = {
        "people": [{"who": "a", "at": [0, 0, 0], "turn": 0}, {"who": "b", "at": [500, 0, 0], "turn": 180}],
        "beats": [
            {"id": "come", "who": "a", "to": "b", "feeling": "calm", "walk": [300, 0, 0]},
            {"id": "ask", "who": "a", "to": "b", "feeling": "calm", "says": "Hello?"},
            {"id": "shout", "who": "b", "to": "a", "feeling": "angry", "says": "Out."},
        ],
    }
    sheet = {"length": 9.0, "beats": [{"id": "come", "at": 0, "length": 3, "walk": 2.2}, {"id": "ask", "at": 3, "length": 2}, {"id": "shout", "at": 5, "length": 4}]}
    made = rows(film, sheet, {"ask": 1.0, "shout": 1.0})
    for person in made.values():
        for row in person.values():  # from the first second to the last, without a gap
            assert row[0]["from"] == 0 and row[-1]["to"] == 9
            assert all(a["to"] == b["from"] for a, b in zip(row, row[1:]))
    assert [(r["does"], r["feeling"]) for r in made["a"]["body"]] == [("walk", "calm"), ("stand", "calm"), ("say", "calm"), ("stand", "calm")]
    assert [(r["does"], r["feeling"]) for r in made["b"]["face"]] == [("stand", "calm"), ("say", "angry"), ("stand", "angry")]
    walk = Walk(film, sheet, "a", {"a": (0, 0, 0), "b": (500, 0, 0)})
    assert walk.now(0) == ((0, 0, 0), 0) and walk.now(9)[0] == (300, 0, 0)
    xs = [walk.now(t / 10)[0][0] for t in range(90)]
    assert xs == sorted(xs) and max(b - a for a, b in zip(xs, xs[1:])) < 20  # never faster than somebody walks
    assert toward(170, -170, 1) == 190 and toward(0, 90, 0) == 0
    assert walk.moments()[0] == 0 and abs(walk.moments()[-1] - 2.8) < 1e-6
    back = Walk({**film, "beats": [{**film["beats"][0], "walk": [-300, 0, 0]}]}, {"length": 4, "beats": [sheet["beats"][0]]}, "a", {"a": (0, 0, 0), "b": (500, 0, 0)})
    assert back.now(1.1)[1] % 360 == 180 and back.now(4)[1] % 360 == 0  # goes away, and then looks at whom they talk to


if __name__ == "__main__":
    check()
    print("ok")
