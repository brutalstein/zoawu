"""How a spoken line goes into a motion: plain numbers, no engine. `python blend.py` checks itself."""

import bisect
import math


def value(keys, t):
    """The value of (times, values) at t, straight between the keys, held outside them."""
    times, values = keys
    if not times:
        return 0.0
    i = bisect.bisect_right(times, t)
    if i == 0:
        return values[0]
    if i == len(times):
        return values[-1]
    a, b = times[i - 1], times[i]
    return values[i - 1] + (values[i] - values[i - 1]) * (t - a) / (b - a)


def share(t, start, end, blend):
    """How much of the line is on the face: rises before it starts, falls after it ends, without a corner."""
    x = min((t - start) / blend + 1, (end - t) / blend + 1, 1.0)
    x = max(x, 0.0)
    return x * x * (3 - 2 * x)


def line_on(base, line, times, start, end, blend, keep=(), scale=None):
    """Curve name -> values at `times`. What the line does not touch, or `keep` names, stays as in the base."""
    base = {n.lower(): k for n, k in base.items()}
    line = {n.lower(): k for n, k in line.items() if k[0] and not any(part.lower() in n.lower() for part in keep)}
    made = {}
    for name in {**base, **line}:
        under = [value(base[name], t) if name in base else 0.0 for t in times]
        if name in line:
            gain = math.prod(g for part, g in (scale or {}).items() if part.lower() in name)
            for i, t in enumerate(times):
                w = share(t, start, end, blend)
                if w:
                    under[i] += (gain * value(line[name], t - start) - under[i]) * w
        made[name] = under
    return made


# Quaternions as (x, y, z, w); times(a, b) turns by b first, as the engine does.


def times(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz)


def back(q):
    return (-q[0], -q[1], -q[2], q[3])


def about(axis, degrees):
    half = math.radians(degrees) / 2
    return (*[a * math.sin(half) for a in axis], math.cos(half))


def nod(chain, turn, shares):
    """The local rotations of a chain of bones, whose tip turns by `turn` (yaw, pitch, roll) and each bone by its share.

    chain: rotations in the person's space: the parent of the first bone, then the bones.
    The person looks along +Y with Z up.
    """
    made, before, sofar = [], chain[0], 0.0
    for rotation, part in zip(chain[1:], shares):
        sofar += part
        yaw, pitch, roll = (sofar * d for d in turn)
        now = times(times(times(about((0, 0, 1), yaw), about((1, 0, 0), pitch)), about((0, 1, 0), roll)), rotation)
        made.append(times(back(before), now))
        before = now
    return made


def check():
    near = lambda a, b: all(abs(x - y) < 1e-6 for x, y in zip(a, b))
    assert [share(t, 1, 3, 0.5) for t in (0, 0.5, 1, 2, 3, 3.5, 9)] == [0, 0, 1, 1, 1, 0, 0]
    assert share(0.75, 1, 3, 0.5) == 0.5
    base = {"Jaw": ([0, 4], [0, 4]), "eyeBlink": ([0], [1])}
    line = {"jaw": ([0, 2], [10, 10]), "EyeBlink": ([0], [0]), "brow": ([0], [1]), "empty": ([], [])}
    made = line_on(base, line, [0, 2, 4], 1, 3, 0.5, keep=["eye"], scale={"brow": 0.5})
    assert made == {"jaw": [0, 10, 4], "eyeblink": [1, 1, 1], "brow": [0, 0.5, 0]}
    rest = [about((1, 0, 0), a) for a in (5, 20, 10, 0)]
    still = nod(rest, (0, 0, 0), (0.3, 0.3, 0.4))
    assert all(near(times(p, q), r) for p, q, r in zip(rest, still, rest[1:]))
    at = rest[0]
    for q in nod(rest, (30, 0, 0), (0.3, 0.3, 0.4)):
        at = times(at, q)
    assert near(at, times(about((0, 0, 1), 30), rest[-1]))


if __name__ == "__main__":
    check()
    print("ok")
