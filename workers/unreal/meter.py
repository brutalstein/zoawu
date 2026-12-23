"""A light meter in front of a face: how much light of the lamps reaches it, how the camera is set for that, and what is
white. Plain numbers, no engine. `python meter.py` checks itself.

The engine's own eye looks at the whole picture. In a dark room it opens up until a lit face burns out, and it does so
anew after every cut. On a set somebody holds a meter before the face, and the whole scene is exposed for that.
"""

import math

SKIN = 0.35  # how much light skin gives back
WANTED = 0.24  # how bright a lit face is in the picture, 1 being white
BOUNCE = 0.1  # of all the light in a room, what comes back from its walls
OPEN = {"wide": 1.6, "full": 0.8}  # stops more where the room is the picture and the faces are small
ROOM = 1200.0  # cm: lamps farther away do not count
SHADE = 45.0  # cm: what is this near to a lamp is its shade


def reaches(lamp, face, looks, sees):
    """lux on a face from one lamp (a piece of the world with what = light). `sees(a, b)`: how far from a something stands in the way, or None."""
    at = lamp["at"]
    far = math.dist(at, face)
    if far > ROOM:
        return 0.0
    metres = max(0.3, far / 100)
    toward = [(a - f) / max(1.0, far) for a, f in zip(at, face)]
    pitch, yaw = (math.radians(n) for n in (lamp.get("turn") or (0, 0, 0))[:2])
    shines = (math.cos(pitch) * math.cos(yaw), math.cos(pitch) * math.sin(yaw), math.sin(pitch))
    along = -sum(a * b for a, b in zip(toward, shines))
    lumens = lamp.get("lumens", 0)
    if lamp["light"] == "spot":
        wide = math.cos(math.radians(lamp.get("cone", 45)))
        candela = lumens / (2 * math.pi * (1 - wide)) if along > wide else 0.0
    elif lamp["light"] == "panel":
        candela = lumens / math.pi * max(0.0, along)
    else:
        candela = lumens / (4 * math.pi)
    round_about = BOUNCE * lumens / (4 * math.pi * metres * metres)
    stands = sees(face, at)
    if stands is not None and far - stands > SHADE:
        return round_about * 0.3
    front = max(0.35, sum(a * b for a, b in zip(toward, looks)))
    return candela * front / (metres * metres) + round_about


def bias(lux):
    """Stops for a camera that is set by hand, so that skin in this light is as bright as it should be."""
    return math.log2(WANTED * math.pi / (SKIN * max(lux, 1e-3)))


def scene(readings):
    """One exposure for a scene, and how far each face may pull it. Whoever stands in the dark stays darker, but is still seen."""
    lit = [r for r in readings if r > 0]
    if not lit:
        return lambda lux: None
    middle = math.exp(sum(math.log(r) for r in lit) / len(lit))
    return lambda lux: bias(middle * min(2.0, max(0.5, (max(lux, 1e-3) / middle) ** 0.6)))


def white(lamps, faces, day, sky=6500.0):
    """What the camera takes for white: most of the way to the lamps that the people stand under, so that skin is skin and
    the lamp is still warm. By day it is the sky."""
    sum_, weight = 6500.0 * day, day
    for lamp in lamps:
        for face in faces:
            metres = max(1.0, math.dist(lamp["at"], face) / 100)
            near = lamp.get("lumens", 0) / 1000 / (metres * metres) if metres < ROOM / 100 else 0.0
            sum_, weight = sum_ + near * lamp.get("kelvin", 3200), weight + near
    return sky * ((sum_ / weight if weight > 1e-3 else 6500.0) / 6500.0) ** 0.65


def check():
    bulb = {"light": "bulb", "at": (0, 0, 200), "lumens": 4 * math.pi * 100, "kelvin": 2700}
    open_ = lambda a, b: None
    near, away = (reaches(bulb, (100, 0, 200), way, open_) for way in ((-1, 0, 0), (1, 0, 0)))
    assert abs(near - 110) < 1e-6 and away < near / 2  # 100 candela a metre away, and what comes back from the walls
    assert abs(reaches(bulb, (200, 0, 200), (-1, 0, 0), open_) - near / 4) < 1e-6
    assert reaches(bulb, (100, 0, 200), (-1, 0, 0), lambda a, b: 20.0) < 4  # behind a wall
    assert reaches(bulb, (100, 0, 200), (-1, 0, 0), lambda a, b: 80.0) == near  # the shade of the lamp is no wall
    spot = {**bulb, "light": "spot", "turn": (-90, 0, 0), "cone": 30}
    assert reaches(spot, (0, 0, 100), (0, 0, 1), open_) > 5 * reaches(spot, (150, 0, 200), (0, 0, 1), open_)
    assert bias(200) == bias(100) - 1  # twice the light, one stop less
    set_ = scene([100, 100, 100])
    assert abs(set_(100) - bias(100)) < 1e-6 and bias(100) < set_(10) <= bias(100) + 1
    assert scene([0])(5) is None
    assert 6400 < white([], [(0, 0, 0)], 1) < 6600 and 2700 < white([bulb], [(0, 0, 100)], 0) < 4500


if __name__ == "__main__":
    check()
    print("ok")
