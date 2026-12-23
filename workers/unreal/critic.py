"""Measure a rendered shot offline. Run `python critic.py` for examples and timing.

critique(png, shot, camera, previous=None, *, genres=None, intent=()) takes PNG
bytes, a FilmShot and facts measured at the captured frame. camera has:

- people: cast id -> head/body/eyes boxes (left, top, right, bottom), normalized
  to the image, including coordinates outside it. Eyes is the eye band.
  Optional per person: distance (forward depth in cm), look (signed horizontal
  gaze from -1 to 1), joints (name -> projected (x, y), same coordinates),
  face_visible (False for a back view or a face known to be occluded).
- speaker (cast id speaking now), roll and angle (degrees, angle is the
  bearing from the subject to the camera), lens (actual mm), aperture (f-number),
  focus (forward depth in cm), axis (ordered pair of cast ids) and side (-1 or
  +1 relative to that order, 0 on the line).

Missing measurements are skipped. previous is the adjacent (shot, camera)
in cut order, using comparable measurements at the cut when available.
genres is FilmRecipe.genres. intent can explicitly allow black, low_key,
high_key, silhouette, tight, tilt or disorient. The shot's free-text why is
for the editor. Only explicit intent permits exceptions.
"""

import math
import struct
import zlib

from framing import SENSOR, apart


# Units: display code values (0–255), image fractions, degrees or output px.
# Each row is (limit, bad direction, severity, repair, reason).
RULES = {
    "black": (0.99, "above", "hard", "exposure", "Nearly the whole picture is black."),
    "empty": (3, "below", "hard", "candidate", "The picture has almost no visible variation."),
    "face_dark": (44, "below", "taste", "key_light", "The face has too little light to read."),
    "speaker_dark": (53, "below", "hard", "key_light", "The speaker's eyes have too little light to read."),
    "face_burnt": (0.55, "above", "hard", "exposure", "Much of the face is clipped to white."),
    "separation": (14, "below", "taste", "key_light", "The face merges with its immediate background."),
    "eye_cut": (0.01, "above", "hard", "candidate", "The edge of the picture cuts into the eyes."),
    "head_cut": (0.025, "above", "hard", "candidate", "The edge cuts off more of the head than the shot size calls for."),
    "joint_cut": (0.018, "below", "taste", "candidate", "The bottom edge lands on a joint."),
    "look_room": (0.12, "below", "taste", "candidate", "There is little room in the direction of the look."),
    "tilt": (4, "above", "taste", "candidate", "The horizon is tilted without a tilt in the intent."),
    "foreground": (0.33, "above", "taste", "candidate", "A nearer person takes up much of the picture."),
    "face_blocked": (0.30, "above", "taste", "candidate", "A nearer person's bounds overlap much of the subject's face."),
    "small": (0, "below", "taste", "lens", "The subject is too small for the intended shot size."),
    "focus": (1.5, "above", "hard", "focus", "The lens predicts visible defocus on the subject."),
    "line_cross": (0, "below", "hard", "candidate", "The cut crosses the line between the same people."),
    "jump_cut": (30, "below", "taste", "candidate", "The cut stays too close in angle and size on the same subject."),
    "sizes": {  # min subject height, look room, max foreground, min relative scale change
        "wide": (0.10, 0.07, 0.27, 0.30),  # the place carries the shot
        "full": (0.65, 0.08, 0.30, 0.30),  # the whole body and its movement should read
        "medium": (0.16, 0.12, 0.33, 0.30),  # the upper body leaves room for a shoulder
        "close": (0.32, 0.10, 0.36, 0.26),  # the face carries the shot
        "detail": (0.55, 0.05, 0.42, 0.22),  # the intended detail may fill the edge
    },
    "genres": {  # offsets for face floor, speaker floor, tilt and cut angle
        "horror": (-20, -12, 2, -5),  # leave darkness and tension, keep speech readable
        "thriller": (-12, -7, 1, -3),  # retain low-key suspense
        "action": (-3, -3, 3, -5),  # allow some instability in fast coverage
        "racing": (0, 0, 3, -5),  # banked angles and quicker cuts
        "comedy": (8, 5, 0, 0),  # keep reactions clear
    },
    "black_pixel": 8,  # allows the display black point to sit slightly above zero
    "white_pixel": 250,  # requires clipping in all channels
    "burnt_high_key": 0.80,  # bright skin and makeup can hold more highlights
    "low_key": (-12, -7),  # lower face and speech floors when darkness is requested
    "front_depth": 0.85,  # require a distinct plane before blaming a foreground person
    "look_direction": 0.35,  # near-frontal gazes do not need a preferred side
    "face_pixels": 8,  # fewer pixels cannot reliably represent a face
}

PNG = b"\x89PNG\r\n\x1a\n"
MAX_PIXELS = 1920 * 1080
MAX_PNG = 12 * 1024 * 1024


def _paeth_delta(left, up):
    """Paeth's predictor relative to the upper-left byte."""
    a, b, c = abs(up), abs(left), abs(left + up)
    return (left if a <= b and a <= c else up if b <= c else 0) & 255


# Byte deltas span -255..255. Python's negative indexing puts them at the end.
DELTAS = (*range(256), *range(-255, 0))
PAETH = tuple(bytes(_paeth_delta(a, b) for b in DELTAS) for a in DELTAS)


def _png(png):
    """Read bounded, noninterlaced 8-bit grayscale/RGB captures, with optional alpha."""
    if len(png) > MAX_PNG or not png.startswith(PNG):
        raise ValueError("Invalid PNG signature or size")
    at, data, width = len(PNG), bytearray(), 0
    while at + 12 <= len(png):
        length, kind = struct.unpack_from(">I4s", png, at)
        end = at + 8 + length
        if end + 4 > len(png):
            raise ValueError("Truncated PNG chunk")
        if zlib.crc32(memoryview(png)[at + 4:end]) != struct.unpack_from(">I", png, end)[0]:
            raise ValueError("Invalid PNG chunk CRC")
        part = memoryview(png)[at + 8:end]
        if at == len(PNG):
            if kind != b"IHDR" or length != 13:
                raise ValueError("Missing PNG header")
            width, height, bits, color, compression, filters, interlace = struct.unpack(">IIBBBBB", part)
            channels = {0: 1, 2: 3, 4: 2, 6: 4}.get(color)
            if not width or not height or width * height > MAX_PIXELS:
                raise ValueError("PNG dimensions out of range")
            if bits != 8 or not channels or compression or filters or interlace:
                raise ValueError("Unsupported PNG capture format")
        elif kind == b"IDAT":
            data.extend(part)
        elif kind == b"IEND" and length == 0 and end + 4 == len(png):
            break
        elif kind != b"PLTE" and not kind[0] & 32:
            raise ValueError("Unsupported critical PNG chunk")
        at = end + 4
    else:
        raise ValueError("Missing PNG end")

    stride = width * channels + 1
    size = stride * height
    decoder = zlib.decompressobj()
    try:
        raw = decoder.decompress(data, size + 1)
    except zlib.error as error:
        raise ValueError("Invalid PNG image data") from error
    if len(raw) != size or not decoder.eof or decoder.unused_data:
        raise ValueError("Invalid PNG image length")

    # Filters predict each channel separately. Unreal's screenshot alpha does not describe scene light.
    colors = min(channels, 3) if channels != 2 else 1
    across = width * colors
    prior, rows = bytearray(across), []
    for offset in range(0, size, stride):
        mode = raw[offset]
        start, end = offset + 1, offset + stride
        if channels == colors:
            row = bytearray(raw[start:end])
        else:
            row = bytearray(across)
            for c in range(colors):
                row[c::colors] = raw[start + c:end:channels]
        if mode == 1:
            for i in range(colors, across):
                row[i] = (row[i] + row[i - colors]) & 255
        elif mode == 2:
            row = bytearray((a + b) & 255 for a, b in zip(row, prior))
        elif mode == 3:
            for i in range(colors):
                row[i] = (row[i] + prior[i] // 2) & 255
            for i in range(colors, across):
                row[i] = (row[i] + (row[i - colors] + prior[i]) // 2) & 255
        elif mode == 4:
            for i in range(colors):
                row[i] = (row[i] + prior[i]) & 255
            for i, (value, up, corner) in enumerate(zip(row[colors:], prior[colors:], prior), colors):
                row[i] = (value + corner + PAETH[row[i - colors] - corner][up - corner]) & 255
        elif mode != 0:
            raise ValueError("Invalid PNG row filter")
        rows.append(row)
        prior = row
    return width, height, colors, rows


def _clip(box):
    return tuple(max(0.0, min(1.0, x)) for x in box)


def _area(box):
    x, y, right, bottom = box
    return max(0, right - x) * max(0, bottom - y)


def _meet(a, b):
    return max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])


def _patch(image, box, columns, lines):
    width, height, colors, rows = image
    x, y, right, bottom = _clip(box)
    lo, hi = math.ceil(x * width - 0.5), math.ceil(right * width - 0.5)
    top, end = math.ceil(y * height - 0.5), math.ceil(bottom * height - 0.5)
    nx, ny = min(hi - lo, columns), min(end - top, lines)
    if nx <= 0 or ny <= 0:
        return []
    xs = [(lo + int((i + 0.5) * (hi - lo) / nx)) * colors for i in range(nx)]
    chosen = [rows[top + int((i + 0.5) * (end - top) / ny)] for i in range(ny)]
    if colors == 1:
        return [(row[i],) * 3 for row in chosen for i in xs]
    return [(row[i], row[i + 1], row[i + 2]) for row in chosen for i in xs]


def _percentile(values, part):
    return sorted(values)[int((len(values) - 1) * part)]


def _luma(rgb):
    r, g, b = rgb
    return (54 * r + 183 * g + 19 * b) >> 8


def _separation(image, head, people, who):
    x, y, right, bottom = head
    strip, tall = (right - x) / 5, bottom - y
    differences = []
    for inner, outer in ((x + strip, x - strip), (right - 2 * strip, right)):
        inside = (inner, y + tall * 0.3, inner + strip, bottom - tall * 0.2)
        outside = (outer, inside[1], outer + strip, inside[3])
        if outside != _clip(outside) or any(
            _area(_meet(outside, box))
            for name, person in people.items() if name != who
            for box in (person.get("head"), person.get("body")) if box
        ):
            continue
        near, far = _patch(image, inside, 4, 12), _patch(image, outside, 4, 12)
        if near and far:
            colors = zip(zip(*near), zip(*far))
            differences.append(max(abs(_percentile(a, 0.5) - _percentile(b, 0.5)) for a, b in colors))
    # One clear edge is enough for separation.
    return max(differences, default=None)


def boxes(at, aim, lens, bodies):
    """What `critique` wants to know of people: `bodies` is who -> {feet, eyes, turn}, as the camera at `at` that looks at `aim` has them."""
    far = math.dist(at, aim) or 1.0
    ahead = tuple((b - a) / far for a, b in zip(at, aim))
    level = math.hypot(ahead[0], ahead[1]) or 1e-6
    right = (-ahead[1] / level, ahead[0] / level, 0.0)
    up = (-ahead[2] * right[1], ahead[2] * right[0], level)

    def spot(point):
        gone = [p - a for p, a in zip(point, at)]
        deep = sum(g * k for g, k in zip(gone, ahead))
        x, y = (sum(g * k for g, k in zip(gone, way)) for way in (right, up))
        return (0.5 + x * lens / SENSOR[0] / deep, 0.5 - y * lens / SENSOR[1] / deep, deep) if deep > 1 else None

    def box(middle, wide, above, below):
        found = [spot(tuple(m + r * w for m, r in zip(middle, right))[:2] + (middle[2] + z,)) for w in (-wide, wide) for z in (above, -below)]
        return None if None in found else (min(p[0] for p in found), min(p[1] for p in found), max(p[0] for p in found), max(p[1] for p in found))

    made = {}
    for who, body in bodies.items():
        eyes, turn = body["eyes"], math.radians(body["turn"])
        middle = spot(eyes)
        if not middle:
            continue
        looks = (math.cos(turn), math.sin(turn))
        skull = (eyes[0] - 8 * looks[0], eyes[1] - 8 * looks[1], eyes[2])
        made[who] = {
            "eyes": box(eyes, 5.5, 2.5, 2.5),
            "head": box(skull, 9, 12, 12),
            "body": box(skull, 24, 12, eyes[2] - body["feet"][2]),
            "distance": middle[2],
            "look": looks[0] * right[0] + looks[1] * right[1],
            "face_visible": looks[0] * ahead[0] + looks[1] * ahead[1] < 0.2,
        }
        made[who] = {name: value for name, value in made[who].items() if value is not None}
    return made


def critique(png, shot, camera, previous=None, *, genres=None, intent=()):
    """Return JSON-ready findings for one rendered shot. ValueError means the capture could not be read."""
    findings = []

    def check(rule, value, who="all", limit=None, say=None, repair=None):
        base, bad, severity, lever, reason = RULES[rule]
        limit = base if limit is None else limit
        if value is not None and (value > limit if bad == "above" else value < limit):
            findings.append(dict(rule=rule, who=who, value=round(value, 4), limit=round(limit, 4),
                                 severity=severity, say=say or reason, repair=repair or lever))

    size, subject = shot["size"], shot["of"]
    least, room, foreground, scale = RULES["sizes"][size]
    mix = [(RULES["genres"].get(genre, (0, 0, 0, 0)), part) for genre, part in (genres or {}).items() if part > 0]
    total = sum(part for _, part in mix) or 1
    dark, speech, roll, angle = (sum(offset[i] * part for offset, part in mix) / total for i in range(4))
    if "low_key" in intent:
        dark += RULES["low_key"][0]
        speech += RULES["low_key"][1]

    image = _png(png)
    frame = _patch(image, (0, 0, 1, 1), 64, 36)
    black = sum(_luma(rgb) <= RULES["black_pixel"] for rgb in frame) / len(frame)
    if black > RULES["black"][0]:
        if "black" not in intent:
            check("black", black)
        return findings
    spread = max(_percentile(c, 0.995) - _percentile(c, 0.005) for c in zip(*frame))
    check("empty", spread)
    if findings:
        return findings

    if "tilt" not in intent and camera.get("roll") is not None:
        check("tilt", apart(camera["roll"], 0), limit=RULES["tilt"][0] + roll)
    people = camera.get("people", {})
    for who in people if subject == "all" else (subject,):
        person = people.get(who, {})
        head, body, eyes, depth = (person.get(key) for key in ("head", "body", "eyes", "distance"))
        face_visible = person.get("face_visible", True)
        if subject != "all":
            box = body if size in ("wide", "full") else head
            if box:
                x, y, right, bottom = _clip(box)
                check("small", max(0, bottom - y) if right > x else 0, who, least)
        if "tight" not in intent:
            if eyes and face_visible:
                check("eye_cut", max(-eyes[0], -eyes[1], eyes[2] - 1, eyes[3] - 1), who)
            if head:
                x, y, right, bottom = head
                check("head_cut", max(-x, -y if size != "detail" else 0, right - 1, bottom - 1), who)
            if body and body[1] < 1 < body[3] and size in ("full", "medium"):
                joints = [(abs(1 - jy), name) for name, (jx, jy) in person.get("joints", {}).items() if 0 < jx < 1]
                if joints:
                    edge, joint = min(joints)
                    check("joint_cut", edge, who, say=f"The bottom edge lands at the {joint}.")
        look = person.get("look", 0)
        if head and face_visible and subject != "all" and abs(look) >= RULES["look_direction"]:
            check("look_room", 1 - head[2] if look > 0 else head[0], who, room)

        shown_head = _clip(head) if head else None
        visible = _area(shown_head) if shown_head else 0
        blocked = 0
        if subject != "all" and depth:
            for other, near in people.items():
                near_depth = near.get("distance")
                if other == who or near_depth is None or not 0 < near_depth < depth * RULES["front_depth"]:
                    continue
                boxes = [b for key in ("head", "body") if (b := near.get(key))]
                check("foreground", max((_area(_clip(b)) for b in boxes), default=0), other, foreground)
                if visible and boxes:
                    overlap = max(_area(_meet(shown_head, b)) for b in boxes)
                    blocked = max(blocked, overlap / visible)
            check("face_blocked", blocked, who)
        if visible and face_visible and blocked <= RULES["face_blocked"][0]:
            _face(image, head, eyes, camera, who, dark, speech, intent, check)

        focus = camera.get("focus")
        lens, aperture = camera.get("lens", shot.get("lens")), camera.get("aperture")
        if all(x is not None and x > 0 for x in (depth, focus, lens, aperture)) and focus * 10 > lens:
            if subject != "all" or camera.get("speaker") == who:
                # Thin lens, with distances converted from cm to mm by the two terms in the denominator.
                blur = lens ** 2 * abs(depth - focus) / (aperture * depth * (10 * focus - lens))
                check("focus", blur * image[1] / SENSOR[1], who)

    if previous and "disorient" not in intent:
        before, old = previous
        repair = "cut_order" if shot.get("locked") or shot.get("eye") else None
        if camera.get("axis") and tuple(camera["axis"]) == tuple(old.get("axis") or ()):
            check("line_cross", camera.get("side", 0) * old.get("side", 0), subject, repair=repair)
        a, b = camera.get("angle"), old.get("angle")
        if subject != "all" and subject == before["of"] and a is not None and b is not None:
            new, was = (c.get("people", {}).get(subject, {}).get("head") for c in (camera, old))
            if new and was:
                heights = [box[3] - box[1] for box in (new, was)]
                if min(heights) > 0 and 1 - min(heights) / max(heights) < scale:
                    check("jump_cut", apart(a, b), subject, RULES["jump_cut"][0] + angle, repair=repair)
    return findings


def _face(image, head, eyes, camera, who, dark, speech, intent, check):
    x, y, right, bottom = head
    wide, tall = right - x, bottom - y
    if min(wide * image[0], tall * image[1]) < RULES["face_pixels"]:
        return
    face = (x + wide * 0.25, y + tall * 0.3, right - wide * 0.25, bottom - tall * 0.15)
    skin = _patch(image, face, 16, 16)
    seen = _patch(image, eyes, 16, 10) if eyes else skin
    speaker = camera.get("speaker") == who
    if seen and (speaker or "silhouette" not in intent):
        rule, offset = ("speaker_dark", speech) if speaker else ("face_dark", dark)
        check(rule, _percentile([_luma(p) for p in seen], 0.75), who, RULES[rule][0] + offset)
    if skin:
        white = sum(min(rgb) >= RULES["white_pixel"] for rgb in skin) / len(skin)
        limit = RULES["burnt_high_key"] if "high_key" in intent else None
        check("face_burnt", white, who, limit)
        if "silhouette" not in intent:
            check("separation", _separation(image, head, camera["people"], who), who)


def _check():
    from random import Random
    from statistics import median
    from time import perf_counter

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    def picture(rows, width, colors, modes=(0,)):
        previous, raw = bytes(len(rows[0])), bytearray()
        for j, row in enumerate(rows):
            mode = modes[j % len(modes)]
            raw.append(mode)
            for i, value in enumerate(row):
                a, b, c = (row[i - colors] if i >= colors else 0), previous[i], (previous[i - colors] if i >= colors else 0)
                if mode == 4:
                    prediction = min((a, b, c), key=lambda n: abs(a + b - c - n))
                else:
                    prediction = (0, a, b, (a + b) // 2)[mode]
                raw.append((value - prediction) & 255)
            previous = row
        header = struct.pack(">IIBBBBB", width, len(rows), 8, {1: 0, 2: 4, 3: 2, 4: 6}[colors], 0, 0, 0)
        data = zlib.compress(raw)
        mid = len(data) // 2
        return PNG + chunk(b"IHDR", header) + chunk(b"IDAT", data[:mid]) + chunk(b"IDAT", data[mid:]) + chunk(b"IEND", b"")

    def scene(face=(154, 109, 82), ground=(36, 52, 70)):
        rows, width, height = [], 96, 54
        for y in range(height):
            row = bytearray()
            for x in range(width):
                light = 10 * ((x // 9 + y // 5) % 2)
                color = face if 0.30 <= x / width < 0.62 and 0.16 <= y / height < 0.60 else ground
                row.extend(min(255, p + light) for p in color)
            rows.append(row)
        return picture(rows, width, 3, (0, 1, 2, 3, 4))

    ada = {"feet": (200.0, 0.0, 0.0), "eyes": (200.0, 0.0, 160.0), "turn": 180}
    seen = boxes((0.0, 0.0, 160.0), (200.0, 0.0, 160.0), 50, {"ada": ada, "bo": {**ada, "eyes": (200.0, 60.0, 160.0), "turn": 90}, "cy": {**ada, "eyes": (-50.0, 0.0, 160.0)}})
    assert set(seen) == {"ada", "bo"} and seen["ada"]["face_visible"] and abs(seen["ada"]["look"]) < 1e-6
    assert abs(sum(seen["ada"]["head"][::2]) / 2 - 0.5) < 1e-6 and seen["ada"]["head"][1] < 0.5 < seen["ada"]["head"][3] < seen["ada"]["body"][3]
    assert seen["bo"]["head"][0] > seen["ada"]["head"][2] and seen["bo"]["look"] > 0.9  # Unreal: +y is to the right of +x

    who = "speaker"
    shot = {"size": "close", "of": who, "why": "Read the reaction."}
    person = {"head": (0.30, 0.16, 0.62, 0.60), "eyes": (0.37, 0.30, 0.55, 0.42),
              "body": (0.25, 0.16, 0.68, 1.68), "distance": 250, "look": 0.7}
    camera = {"people": {who: person}, "speaker": who, "focus": 250, "aperture": 2.8,
              "lens": 70, "roll": 0, "angle": 15, "axis": ("listener", who), "side": 1}
    bright = scene()

    def review(png=bright, *, frame=None, changed=None, previous=None, **options):
        frame = frame or camera
        if changed:
            frame = {**frame, "people": {**frame["people"], who: {**person, **changed}}}
        return {f["rule"]: f for f in critique(png, shot, frame, previous, **options)}

    assert not review()
    dim = scene((36, 36, 36), (11, 18, 28))
    assert review(dim)["speaker_dark"]["severity"] == "hard"
    assert not review(dim, genres={"horror": 1})
    unreadable = scene((13, 13, 13), (45, 12, 15))
    assert review(unreadable, genres={"horror": 1}, intent=("low_key", "silhouette"))["speaker_dark"]["repair"] == "key_light"
    assert "face_dark" not in review(unreadable, frame={**camera, "speaker": None}, intent=("silhouette",))
    assert "speaker_dark" not in review(unreadable, changed={"face_visible": False})
    assert "face_burnt" in review(scene((255, 255, 255)))
    assert review(scene((70, 70, 70), (70, 70, 70)))["separation"]["severity"] == "taste"
    black = picture([bytes(16)] * 12, 16, 1)
    flat = picture([bytes([180]) * 16] * 12, 16, 1)
    assert set(review(black)) == {"black"} and not review(black, intent=("black",))
    assert set(review(flat)) == {"empty"}
    assert "head_cut" in review(changed={"head": (0.3, -0.08, 0.62, 0.60)})
    assert "eye_cut" in review(changed={"eyes": (0.37, -0.02, 0.55, 0.04)})
    detail = {**shot, "size": "detail"}
    top_cut = {**camera, "people": {who: {**person, "head": (0.30, -0.14, 0.62, 0.60)}}}
    assert not critique(bright, detail, top_cut)
    medium = {**shot, "size": "medium"}
    at_knee = {**camera, "people": {who: {**person, "joints": {"knee": (0.45, 0.995)}}}}
    assert {f["rule"] for f in critique(bright, medium, at_knee)} == {"joint_cut"}
    assert "look_room" in review(changed={"head": (0.6, 0.16, 0.95, 0.60)})
    slanted = {**camera, "roll": 8}
    assert set(review(frame=slanted)) == {"tilt"} and not review(frame=slanted, intent=("tilt",))
    assert "focus" in review(frame={**camera, "focus": 55})
    assert not review(frame={**camera, "focus": 255})
    assert "small" in review(changed={"head": (0.38, 0.30, 0.55, 0.42)})
    shoulder = {**camera, "people": {**camera["people"], "listener": {"body": (-0.15, 0.12, 0.18, 1.2), "distance": 90}}}
    assert not review(frame=shoulder)
    blocked = {**shoulder, "people": {**camera["people"], "listener": {"body": (0.12, 0.12, 0.60, 1.2), "distance": 90}}}
    assert {"foreground", "face_blocked"} <= review(frame=blocked).keys()
    assert "speaker_dark" not in review(unreadable, frame=blocked)
    assert set(review(previous=(shot, {**camera, "angle": 350}))) == {"jump_cut"}
    assert not review(previous=(shot, {**camera, "angle": 65}))
    farther = {**camera, "people": {who: {**person, "head": (0.35, 0.32, 0.56, 0.50)}}}
    assert not review(previous=(medium, farther))
    reverse = (shot, {**camera, "side": -1, "angle": 120})
    assert set(review(previous=reverse)) == {"line_cross"}
    assert critique(bright, {**shot, "locked": True}, camera, reverse)[0]["repair"] == "cut_order"
    assert not review(previous=reverse, intent=("disorient",))
    assert not review(previous=(shot, {**reverse[1], "axis": ("other", who)}))

    random = Random(4)
    for colors in (1, 2, 3, 4):
        rows = [random.randbytes(7 * colors) for _ in range(10)]
        decoded = _png(picture(rows, 7, colors, (0, 1, 2, 3, 4)))
        expected = [bytes(ch for i, ch in enumerate(row) if colors in (1, 3) or i % colors != colors - 1) for row in rows]
        assert decoded[3] == expected
    for damaged in (bright[:-3], bright[:50] + bytes([bright[50] ^ 1]) + bright[51:]):
        try:
            critique(damaged, shot, camera)
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid PNG accepted")

    rows = [random.randbytes(480 * 4) for _ in range(270)]
    capture = picture(rows, 480, 4, (4,))
    times = []
    for _ in range(20):
        start = perf_counter()
        review(capture, frame=blocked, previous=reverse)
        times.append((perf_counter() - start) * 1000)
    print(f"Critic checks passed. 480x270 RGBA Paeth, 20 shots: median {median(times):.1f} ms, max {max(times):.1f} ms")
    assert max(times) < 100, "480x270 critique exceeded the 100 ms budget"


if __name__ == "__main__":
    _check()
