"""Buildings from a drawing: walls with their openings, floors, posts, rails, steps and a roof.

The drawing (a `house` piece of the recipe) is worked out in the Studio, in cm from the middle of the house,
with the floor at 0. Here it becomes one mesh for each thing it is made of. Edges are broken by a few
millimetres, as on everything real, so that they catch the light.
"""

import hashlib
import json
import math

EDGE = 0.7
STEPS, SLOPE = "_steps", "slope"
THICK = {"inner": 12, "outer": 24}
MADE_OF = {"wall": "plastered_wall", "floor": "oak_wood_planks", "frame": "oak_veneer_01", "roof": "thatch_roof_angled", "ceiling": "bamboo_wall", "stone": "white_sandstone_blocks_02", "tiles": "interior_tiles", "deck": "weathered_brown_planks"}  # when the recipe names nothing
TILE = {"wall": 260, "floor": 220, "frame": 180, "roof": 260, "ceiling": 240, "stone": 240, "tiles": 120, "deck": 200}


# ---------------------------------------------------------------- the forms: no engine in here


class Form:
    def __init__(self):
        self.points, self.faces = [], []

    def quad(self, a, b, c, d):
        """Seen from the side where a, b, c, d go round against the clock."""
        n = len(self.points)
        self.points += [a, b, c, d]
        self.faces += [(n, n + 1, n + 2), (n, n + 2, n + 3)]

    def tri(self, a, b, c):
        n = len(self.points)
        self.points += [a, b, c]
        self.faces.append((n, n + 1, n + 2))

    def box(self, middle, half, yaw=0.0, edge=EDGE):
        """A block with broken edges."""
        e = min(edge, min(half) * 0.45)
        cos, sin = math.cos(yaw), math.sin(yaw)

        def world(x, y, z):
            return (middle[0] + x * cos - y * sin, middle[1] + x * sin + y * cos, middle[2] + z)

        # Each corner of the block becomes three points, one on each of its faces.
        def corner(sx, sy, sz):
            x, y, z = sx * half[0], sy * half[1], sz * half[2]
            return (world(x, y - sy * e, z - sz * e), world(x - sx * e, y, z - sz * e), world(x - sx * e, y - sy * e, z))

        c = {(i, j, k): corner(i, j, k) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)}
        for s in (-1, 1):
            turn = lambda four: self.quad(*(four if s > 0 else four[::-1]))
            turn([c[s, -1, -1][0], c[s, 1, -1][0], c[s, 1, 1][0], c[s, -1, 1][0]])
            turn([c[1, s, -1][1], c[-1, s, -1][1], c[-1, s, 1][1], c[1, s, 1][1]])
            turn([c[-1, -1, s][2], c[1, -1, s][2], c[1, 1, s][2], c[-1, 1, s][2]])
        for i in (-1, 1):
            for j in (-1, 1):
                a = [c[i, j, -1][0], c[i, j, -1][1], c[i, j, 1][1], c[i, j, 1][0]]
                self.quad(*(a if i * j > 0 else a[::-1]))
                a = [c[i, -1, j][0], c[i, 1, j][0], c[i, 1, j][2], c[i, -1, j][2]]
                self.quad(*(a if i * j > 0 else a[::-1]))
                a = [c[-1, i, j][1], c[1, i, j][1], c[1, i, j][2], c[-1, i, j][2]]
                self.quad(*(a[::-1] if i * j > 0 else a))
                for k in (-1, 1):
                    a = c[i, j, k]
                    self.tri(*(a if i * j * k > 0 else a[::-1]))

    def pole(self, x, y, low, high, wide, sides=14):
        r = wide / 2
        ring = [(x + r * math.cos(math.tau * i / sides), y + r * math.sin(math.tau * i / sides)) for i in range(sides)]
        for i in range(sides):
            a, b = ring[i], ring[(i + 1) % sides]
            self.quad((*a, low), (*b, low), (*b, high), (*a, high))
            self.tri((*a, high), (*b, high), (x, y, high))


def beam(form, a, b, wide, tall):
    """A straight piece of timber from a to b, both in the middle of its ends."""
    along = [q - p for p, q in zip(a, b)]
    size = math.sqrt(sum(c * c for c in along)) or 1
    f = [c / size for c in along]
    side = (-f[1], f[0], 0.0)
    norm = math.hypot(side[0], side[1])
    side = (side[0] / norm, side[1] / norm, 0.0) if norm > 1e-6 else (1.0, 0.0, 0.0)
    up = (f[1] * side[2] - f[2] * side[1], f[2] * side[0] - f[0] * side[2], f[0] * side[1] - f[1] * side[0])
    w, t = wide / 2, tall / 2
    ends = [[tuple(p[i] + side[i] * w * s + up[i] * t * u for i in range(3)) for s, u in ((-1, -1), (1, -1), (1, 1), (-1, 1))] for p in (a, b)]
    for i in range(4):
        j = (i + 1) % 4
        form.quad(ends[0][i], ends[0][j], ends[1][j], ends[1][i])
    form.quad(*ends[0][::-1])
    form.quad(*ends[1])


def wall(forms, line, high, outer_high=None):
    """One wall, in pieces around what is open in it, with the frames and the glass of its openings."""
    (ax, ay), (bx, by) = line["a"], line["b"]
    long, yaw = math.hypot(bx - ax, by - ay), math.atan2(by - ay, bx - ax)
    thick = line.get("thick", THICK["outer" if line.get("outer") else "inner"])
    base, top = line.get("low", 0), line.get("high", high)
    stuff = forms[line.get("of", "wall")]
    cos, sin = math.cos(yaw), math.sin(yaw)

    def block(form, start, end, low, up, deep=thick, edge=EDGE):
        if end - start > 0.5 and up - low > 0.5:
            t = (start + end) / 2
            form.box((ax + cos * t, ay + sin * t, (low + up) / 2), ((end - start) / 2, deep / 2, (up - low) / 2), yaw, edge)

    if line.get("tops"):
        # Under a slope the wall ends where the slope is: [how far along, how high] from one end to the other.
        ox, oy = -sin * thick / 2, cos * thick / 2
        at = lambda t, z, side: (ax + cos * t + ox * side, ay + sin * t + oy * side, z)
        for (t0, z0), (t1, z1) in zip(line["tops"], line["tops"][1:]):
            stuff.quad(at(t0, base, -1), at(t1, base, -1), at(t1, z1, -1), at(t0, z0, -1))
            stuff.quad(at(t1, base, 1), at(t0, base, 1), at(t0, z0, 1), at(t1, z1, 1))
            stuff.quad(at(t0, z0, -1), at(t1, z1, -1), at(t1, z1, 1), at(t0, z0, 1))
        for (t, z), way in ((line["tops"][0], 1), (line["tops"][-1], -1)):
            stuff.quad(*[at(t, base, 1), at(t, base, -1), at(t, z, -1), at(t, z, 1)][::way])
        return

    at = 0.0
    for gap in sorted(line.get("open", []), key=lambda g: g["at"]):
        left, right = gap["at"] - gap["wide"] / 2, gap["at"] + gap["wide"] / 2
        low, up = base + gap.get("sill", 0), min(top, base + gap.get("sill", 0) + gap["high"])
        block(stuff, at, left, base, top)
        block(stuff, left, right, base, low)
        block(stuff, left, right, up, top)
        at = right
        kind = gap.get("kind", "door")
        if kind == "gap":
            continue
        f, deep = 6, thick + 4
        block(forms["frame"], left, left + f, low, up, deep)
        block(forms["frame"], right - f, right, low, up, deep)
        block(forms["frame"], left + f, right - f, up - f, up, deep)
        if kind in ("window", "glass"):
            block(forms["frame"], left + f, right - f, low, low + (f if kind == "window" else 3), deep + (6 if kind == "window" else 0))
            panes = max(1, round((right - left) / 130))
            step = (right - left - 2 * f) / panes
            for i in range(panes):
                block(forms["glass"], left + f + i * step, left + f + (i + 1) * step, low + 3, up - f, 1.2, 0.1)
                if i:
                    block(forms["frame"], left + f + i * step - 2, left + f + i * step + 2, low + 3, up - f, 7)
    block(stuff, at, long, base, top)
    if not line.get("bare"):
        # A skirting board, left out where one walks through.
        at = 0.0
        for gap in sorted((g for g in line.get("open", []) if not g.get("sill")), key=lambda g: g["at"]):
            block(forms["frame"], at, gap["at"] - gap["wide"] / 2, base, base + 9, thick + 2.4, 0.4)
            at = gap["at"] + gap["wide"] / 2
        block(forms["frame"], at, long, base, base + 9, thick + 2.4, 0.4)


def hipped(forms, x, y, w, d, base, over, pitch, courses=9, stuff="roof"):
    """A roof of straw: courses that lie over each other, each with its thick lower edge."""
    if d > w:
        swap = lambda p: (x + (p[1] - 0), y + p[0], p[2])
        w, d = d, w
    else:
        swap = lambda p: (x + p[0], y + p[1], p[2])
    turned = swap((1, 0, 0)) == (x, y + 1, 0)
    a, b = w / 2 + over, d / 2 + over
    rise = b * math.tan(math.radians(pitch))
    low = base - over * math.tan(math.radians(pitch))
    ridge = max(0.0, a - b * 0.8)
    form = forms[stuff]

    def ring(t, out=0.0, down=0.0):
        """The four corners at a share of the way up."""
        p, q, z = a + (ridge - a) * t + out, b * (1 - t) + out, low + rise * t - down
        return [swap(c) for c in ((-p, -q, z), (p, -q, z), (p, q, z), (-p, q, z))]

    def around(under, above):
        for i in range(4):
            j = (i + 1) % 4
            four = [under[i], under[j], above[j], above[i]]
            form.quad(*(four[::-1] if turned else four))

    for k in range(courses):
        t0, t1 = k / courses, (k + 1) / courses
        lip = 16 if k == 0 else 5
        around(ring(t0, 3, lip), ring(t0, 3, 0))  # the cut ends of the straw
        around(ring(t0, 3, 0), ring(min(1, t1 + 0.01), 0, 0))
    under = [swap(c) for c in ((-a, -b, low - 16), (a, -b, low - 16), (ridge, 0, low + rise - 16), (-ridge, 0, low + rise - 16), (-a, b, low - 16), (a, b, low - 16))]
    inside = forms["ceiling"]
    for four in ([under[1], under[0], under[3], under[2]], [under[4], under[5], under[2], under[3]]):
        inside.quad(*(four[::-1] if turned else four))
    for three in ([under[0], under[4], under[3]], [under[5], under[1], under[2]]):
        inside.tri(*(three[::-1] if turned else three))
    # Rafters, seen from below.
    count = max(2, int(2 * a / 110))
    for i in range(count + 1):
        px = -a + 2 * a * i / count
        share = 1 if abs(px) <= ridge else max(0.02, (a - abs(px)) / max(1, a - ridge))
        for s in (-1, 1):
            beam(forms["frame"], swap((px, s * b, low - 20)), swap((px, s * b * (1 - share), low + rise * share * 0.97 - 28)), 8, 11)
    beam(forms["frame"], swap((-ridge, 0, low + rise - 26)), swap((ridge, 0, low + rise - 26)), 14, 18)


def draw(piece):
    """The whole house as forms, by what they are made of."""
    forms = {k: Form() for k in ("wall", "floor", "frame", "roof", "ceiling", "stone", "glass", "tiles", "water", "deck", *(k + STEPS for k in ("floor", "frame", "stone", "tiles", "deck")), SLOPE)}
    high = piece.get("high", 320)
    for each in piece.get("floors", []):
        (x, y), (w, d) = each["at"], each["size"]
        top, thick, stuff = each.get("top", 0), each.get("thick", 18), forms[each.get("of", "floor")]
        stuff.box((x, y, top - thick / 2), (w / 2, d / 2, thick / 2), 0.0, 1.2)
    for line in piece.get("walls", []):
        wall(forms, line, high)
    for post in piece.get("posts", []):
        (x, y), wide = post["at"], post.get("wide", 18)
        forms[post.get("of", "frame")].pole(x, y, post["from"], post["to"], wide)
    for each in piece.get("beams", []):
        beam(forms["frame"], each["a"], each["b"], each.get("wide", 14), each.get("tall", 20))
    for rail in piece.get("rails", []):
        (ax, ay), (bx, by), z = rail["a"], rail["b"], rail.get("low", 0)
        long, yaw = math.hypot(bx - ax, by - ay), math.atan2(by - ay, bx - ax)
        count = max(1, round(long / 160))
        for i in range(count + 1):
            t = i / count
            forms["frame"].box((ax + (bx - ax) * t, ay + (by - ay) * t, z + 50), (3.5, 3.5, 50), yaw)
        forms["frame"].box(((ax + bx) / 2, (ay + by) / 2, z + 102), (long / 2 + 5, 5, 2.5), yaw)
        for k in range(3):
            beam(forms["frame"], (ax, ay, z + 25 + 24 * k), (bx, by, z + 25 + 24 * k), 1.4, 1.4)
    for flight in piece.get("steps", []):
        # Feet stand on the steps, and the body goes up the slope over their edges: a body that is wider than a step hangs on each of them.
        steps = forms[flight.get("of", "deck") + STEPS]
        (x, y, z), yaw = flight["at"], math.radians(flight.get("yaw", 0))
        count = max(1, math.ceil(flight["drop"] / 17))
        rise, run, wide = flight["drop"] / count, flight.get("run", 32), flight.get("wide", 160)
        for i in range(count):
            out, top = run * (i + 0.5), z - rise * (i + 1)
            steps.box((x + math.cos(yaw) * out, y + math.sin(yaw) * out, top - 5), (run / 2 + 1.5, wide / 2, 5), yaw, 1.0)
        far, under = run * count, 3 * math.hypot(run, rise) / run
        beam(forms[SLOPE], (x, y, z - under), (x + math.cos(yaw) * far, y + math.sin(yaw) * far, z - flight["drop"] - under), wide, 6)
        for s in (-1, 1):
            ox, oy = -math.sin(yaw) * s * (wide / 2 - 6), math.cos(yaw) * s * (wide / 2 - 6)
            beam(forms[("stone" if flight.get("of") == "stone" else "frame") + STEPS], (x + ox, y + oy, z - 16), (x + ox + math.cos(yaw) * far, y + oy + math.sin(yaw) * far, z - flight["drop"] - 10), 7, 20)
    for roof in [r for r in (piece.get("roof"), *piece.get("roofs", [])) if r]:
        (x, y), (w, d) = roof["at"], roof["size"]
        base, over = roof.get("base", high), roof.get("over", 110)
        if roof["kind"] == "thatch":
            hipped(forms, x, y, w, d, base, over, roof.get("pitch", 34), roof.get("courses", 9))
        else:
            forms["wall"].box((x, y, base + 14), (w / 2 + over, d / 2 + over, 14), 0.0, 2)
            forms["ceiling"].box((x, y, base - 1.5), (w / 2 + over - 14, d / 2 + over - 14, 1.5), 0.0, 0.3)
            for ex, ey, hw, hd in ((0, -d / 2 - over + 8, w / 2 + over, 8), (0, d / 2 + over - 8, w / 2 + over, 8), (-w / 2 - over + 8, 0, 8, d / 2 + over - 16), (w / 2 + over - 8, 0, 8, d / 2 + over - 16)):
                forms["wall"].box((x + ex, y + ey, base + 40), (hw, hd, 12), 0.0, 1.5)
    return {k: f for k, f in forms.items() if f.faces}


# ---------------------------------------------------------------- the same in the engine

try:
    import unreal
except ImportError:
    unreal = None


def glass():
    """Clear, a little green, and it mirrors the sky."""
    import world
    from desk import kept

    path = f"{world.SURFACE}/M_Glass_1"
    made = kept(path)
    if made:
        return made
    library, P = unreal.MaterialEditingLibrary, unreal.MaterialProperty
    made = world.tools().create_asset("M_Glass_1", world.SURFACE, unreal.Material, unreal.MaterialFactoryNew())
    made.set_editor_property("blend_mode", unreal.BlendMode.BLEND_TRANSLUCENT)
    made.set_editor_property("translucency_lighting_mode", unreal.TranslucencyLightingMode.TLM_SURFACE_PER_PIXEL_LIGHTING)
    made.set_editor_property("two_sided", True)
    for value, into, y in (((0.02, 0.03, 0.028), P.MP_BASE_COLOR, 0), (0.03, P.MP_ROUGHNESS, 150), (0.5, P.MP_SPECULAR, 250)):
        kind = unreal.MaterialExpressionConstant3Vector if isinstance(value, tuple) else unreal.MaterialExpressionConstant
        node = library.create_material_expression(made, kind, -300, y)
        node.set_editor_property("constant" if isinstance(value, tuple) else "r", unreal.LinearColor(*value, 1) if isinstance(value, tuple) else value)
        library.connect_material_property(node, "", into)
    edge = library.create_material_expression(made, unreal.MaterialExpressionFresnel, -500, 400)
    edge.set_editor_property("exponent", 4.0)
    edge.set_editor_property("base_reflect_fraction", 0.08)
    library.connect_material_property(edge, "", P.MP_OPACITY)
    library.recompile_material(made)
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def pool():
    """Water that lies still: clear, a little blue, with small ripples."""
    import world
    from desk import kept

    made = kept(f"{world.SURFACE}/M_Pool_1")
    if made:
        return made
    library, P = unreal.MaterialEditingLibrary, unreal.MaterialProperty
    made = world.tools().create_asset("M_Pool_1", world.SURFACE, unreal.Material, unreal.MaterialFactoryNew())
    made.set_editor_property("blend_mode", unreal.BlendMode.BLEND_TRANSLUCENT)
    made.set_editor_property("translucency_lighting_mode", unreal.TranslucencyLightingMode.TLM_SURFACE_PER_PIXEL_LIGHTING)

    def node(kind, y, **facts):
        new = library.create_material_expression(made, getattr(unreal, "MaterialExpression" + kind), -500, y)
        for name, value in facts.items():
            new.set_editor_property(name, value)
        return new

    for value, into, y in ((0.02, P.MP_ROUGHNESS, 150), (0.255, P.MP_SPECULAR, 250)):
        library.connect_material_property(node("Constant", y, r=value), "", into)
    library.connect_material_property(node("Constant3Vector", 0, constant=unreal.LinearColor(0.02, 0.22, 0.27, 1)), "", P.MP_BASE_COLOR)
    library.connect_material_property(node("Fresnel", 400, exponent=4.0, base_reflect_fraction=0.22), "", P.MP_OPACITY)
    waves = node("Custom", 550, output_type=unreal.CustomMaterialOutputType.CMOT_FLOAT3, code="""
float2 g = 0;
for (int i = 0; i < 6; i++) {
  float a = i * 2.4 + 0.7, k = 6.2832 / (38 + 23 * i);
  float2 d = float2(cos(a), sin(a));
  g += d * cos(dot(P.xy, d) * k + T * (1.1 + 0.35 * i) + sin(dot(P.yx, d) * k * 0.6)) * 0.022;
}
return normalize(float3(g, 1));""")
    pins = []
    for name in ("P", "T"):
        pin = unreal.CustomInput()
        pin.set_editor_property("input_name", name)
        pins.append(pin)
    waves.set_editor_property("inputs", pins)
    library.connect_material_expressions(node("WorldPosition", 650), "", waves, "P")
    library.connect_material_expressions(node("Time", 750), "", waves, "T")
    library.connect_material_property(waves, "", P.MP_NORMAL)
    library.recompile_material(made)
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def look(folder, stuff, made_of=None):
    """What a part of a house looks like, or nothing while its pictures are on their way."""
    import world

    if stuff in ("glass", "water"):
        return glass() if stuff == "glass" else pool()
    stuff = stuff.removesuffix(STEPS)
    made_of = made_of or {"surface": MADE_OF[stuff]}
    return world.scan_surface(folder, made_of["surface"], made_of.get("tile", TILE[stuff]), made_of.get("tone"), fitted=True)


def leaf(folder, home):
    """A door that hangs at 0 and lies along x: `LEAF` in packages/core/src/world/site/index.ts."""
    path = f"{home}/Houses/Leaf"
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        mesh = unreal.load_asset(path)
    else:
        form = Form()
        form.box((51, 0, 105), (51, 2.2, 104.5))
        for s in (-1, 1):
            for z in (55, 155):  # two raised panels on each side
                form.box((51, s * 2.4, z), (38, 0.5, 38), 0.0, 0.4)
            form.box((94, s * 3.2, 102), (2.2, 1.0, 9), 0.0, 0.4)
            form.box((89, s * 6.4, 105), (6.5, 0.9, 0.9), 0.0, 0.4)
            form.box((94, s * 4.8, 105), (0.9, 2.0, 0.9), 0.0, 0.3)
        mesh = as_mesh(form, path, True)
    if not mesh:
        return False
    wood = look(folder, "frame", {"surface": "oak_veneer_01", "tile": 160, "tone": [0.8, 0.66, 0.54]}) or look(folder, "frame")
    if wood and mesh.get_material(0) != wood:
        mesh.set_material(0, wood)
        unreal.EditorAssetLibrary.save_loaded_asset(mesh)
    return True


def metres(form):
    """Where each point lies on its face, in metres. Every face has points of its own, so each is laid out flat."""
    found = [(0.0, 0.0)] * len(form.points)
    for face in form.faces:
        a, b, c = (form.points[i] for i in face)
        u, v = [q - p for p, q in zip(a, b)], [q - p for p, q in zip(a, c)]
        n = [abs(u[1] * v[2] - u[2] * v[1]), abs(u[2] * v[0] - u[0] * v[2]), abs(u[0] * v[1] - u[1] * v[0])]
        across, up = ((0, 1) if n[2] >= max(n[0], n[1]) else (1, 2) if n[0] > n[1] else (0, 2))
        for i in face:
            p = form.points[i]
            found[i] = (p[across] / 100, -p[up] / 100)
    return found


def as_mesh(form, path, nanite):
    buffers = unreal.GeometryScriptSimpleMeshBuffers()
    buffers.vertices = [unreal.Vector(*p) for p in form.points]
    buffers.uv0 = [unreal.Vector2D(*uv) for uv in metres(form)]
    buffers.triangles = [unreal.IntVector(a, c, b) for a, b, c in form.faces]  # the engine goes round the other way
    mesh = unreal.DynamicMesh()
    unreal.GeometryScript_MeshEdits.append_buffers_to_mesh(mesh, buffers, 0)
    unreal.GeometryScript_Normals.set_per_face_normals(mesh)
    options = unreal.GeometryScriptCreateNewStaticMeshAssetOptions()
    for name, value in {"enable_recompute_normals": False, "enable_recompute_tangents": True, "enable_nanite": nanite, "enable_collision": True, "collision_mode": unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE}.items():
        options.set_editor_property(name, value)
    made = unreal.GeometryScript_NewAssetUtils.create_new_static_mesh_asset_from_mesh(mesh, path, options)
    made = made[0] if isinstance(made, tuple) else made
    if not made:
        raise RuntimeError(f"no mesh at {path}")
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def meshes(piece, home):
    """A generator: the meshes of a house by what they are made of. The same drawing is made once."""
    drawing = piece["drawing"]
    key = hashlib.sha1(json.dumps(drawing, sort_keys=True).encode()).hexdigest()[:10]
    found = {}
    for stuff, form in draw(drawing).items():
        path = f"{home}/Houses/H3_{key}_{stuff}"
        found[stuff] = unreal.load_asset(path) if unreal.EditorAssetLibrary.does_asset_exist(path) else as_mesh(form, path, stuff not in ("glass", "water", SLOPE))
        yield
    return found
