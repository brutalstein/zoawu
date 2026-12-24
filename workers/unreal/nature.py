"""Land, sea and what grows on it, for places that have no walls.

A piece of the recipe says little: how large an island is, how wide its beach, what grows where and how thick.
The rest follows from numbers alone, so the same recipe always gives the same coast.
"""

import hashlib
import json
import math
import random

# ---------------------------------------------------------------- the lie of the land: no engine in here


def smooth(low, high, x):
    t = min(1.0, max(0.0, (x - low) / (high - low))) if high != low else float(x >= high)
    return t * t * (3 - 2 * t)


class Noise:
    """Soft hills of chance, -1 to 1. `packages/core/src/world/land.ts` counts the same way, to the digit: what stands on
    the land is placed there."""

    def __init__(self, seed):
        self.seed = int(seed)
        self.known = {}

    def way(self, i, j):
        got = self.known.get((i, j))
        if not got:
            h = (i * 374761393 + j * 668265263 + self.seed * 69069) & 0xFFFFFFFF
            h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
            turn = (h ^ (h >> 16)) / 4294967296 * math.tau
            got = self.known[i, j] = (math.cos(turn), math.sin(turn))
        return got

    def __call__(self, x, y):
        xi, yi = math.floor(x), math.floor(y)
        fx, fy = x - xi, y - yi
        u, v = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)

        def corner(i, j):
            a, b = self.way(xi + i, yi + j)
            return a * (fx - i) + b * (fy - j)

        low = corner(0, 0) + u * (corner(1, 0) - corner(0, 0))
        high = corner(0, 1) + u * (corner(1, 1) - corner(0, 1))
        return (low + v * (high - low)) * 1.5


class Land:
    """An island as numbers: `height(x, y)` in cm over the sea, in the measures of the place."""

    def __init__(self, piece):
        self.x, self.y, self.z = piece["at"]
        self.w, self.d = piece["size"]
        self.high = piece.get("high", 300)
        self.beach = piece.get("beach", 2500)
        self.lagoon = piece.get("lagoon", 9000)
        self.deep = piece.get("deep", 2500)
        self.wild = piece.get("wild", 0.5)
        self.flat = piece.get("flat", [])
        self.noise = Noise(piece.get("seed", 1))

    def shore(self, x, y):
        """cm from the water's edge, less than nothing in the sea."""
        u, v = (x - self.x) / (self.w / 2), (y - self.y) / (self.d / 2)
        r = math.hypot(u, v)
        a, b = (u / r, v / r) if r > 1e-6 else (1.0, 0.0)
        edge = 0.82 + self.wild * (0.26 * self.noise(a * 1.3 + 7, b * 1.3) + 0.10 * self.noise(a * 3.7, b * 3.7 + 19))
        return (edge - r) * min(self.w, self.d) / 2 + 160 * self.noise(x / 1900, y / 1900)

    def height(self, x, y):
        s = self.shore(x, y)
        n = self.noise
        if s < 0:
            out = -s
            low = 170 * smooth(0, 3500, out) * (1 + 0.25 * n(x / 2600, y / 2600)) + 0.02 * min(out, 1000)
            drop = smooth(self.lagoon, self.lagoon * 1.6, out)
            h = -(low + (self.deep - low) * drop)
        else:
            rise = 150 * smooth(0, self.beach, s) + 0.03 * min(s, 600)
            inland = smooth(self.beach * 0.8, self.beach * 0.8 + 6000, s)
            h = rise + (self.high - 150) * inland * (0.55 + 0.45 * n(x / 5200 + 3, y / 5200)) + 26 * n(x / 640, y / 640) * smooth(self.beach * 0.4, self.beach, s)
        for pad in self.flat:
            # Where somebody builds, the ground is made level first.
            (px, py), (w, d), top = pad["at"], pad["size"], pad["high"]
            turn = math.radians(-pad.get("yaw", 0))
            dx, dy = x - px, y - py
            dx, dy = dx * math.cos(turn) - dy * math.sin(turn), dx * math.sin(turn) + dy * math.cos(turn)
            out = math.hypot(max(0, abs(dx) - w / 2), max(0, abs(dy) - d / 2))
            h = top + (h - top) * smooth(60, pad.get("soft", 900), out)
        return h + self.z


def scatter(piece, rng=None):
    """Where something may grow: even, but in no rows. Gives x, y and a number of chance for each place."""
    rng = rng or random.Random(piece.get("seed", 1))
    (x, y, _), (w, d), step = piece["at"], piece["size"], piece["every"]
    patches = Noise(piece.get("seed", 1) + 91)
    bare = piece.get("bare", 0.3)  # the share of the ground that is left open, in patches
    for i in range(int(w / step)):
        for j in range(int(d / step)):
            u, v = (i + rng.random()) * step - w / 2, (j + rng.random()) * step - d / 2
            chance = rng.random()
            if piece.get("round", True) and math.hypot(u / (w / 2), v / (d / 2)) > 1:
                continue
            if (patches((x + u) / (step * 9), (y + v) / (step * 9)) + 1) / 2 + (chance - 0.5) * 0.3 < bare:
                continue
            yield x + u, y + v, rng.random()


# ---------------------------------------------------------------- the same in the engine

try:
    import unreal
except ImportError:  # the numbers above are tried without an editor
    unreal = None

GROUND = "/Game/Zoawu/Ground"
LAYERS = {"sand": "coast_sand_01", "soil": "forest_leaves_03", "rock": "coast_land_rocks_01"}  # when the recipe names none
LIGHT = {"sand": 0.178, "soil": 0.047}  # how light each is, on the mean
SEA = "/Water/Materials/WaterSurface/Water_Material_Ocean"


def ground_look(folder, piece):
    """The ground of a land in its own colour, or nothing while its pictures are on their way."""
    import world
    from desk import kept

    layers = {**LAYERS, **(piece.get("layers") or {})}
    parent = ground_material(folder, layers, piece["at"][2])
    if not parent:
        return None
    tone = piece.get("tone", [0.8, 0.76, 0.68])
    name = f"{parent.get_name()}_" + hashlib.sha1(repr((tone, piece["at"][2])).encode()).hexdigest()[:6]
    made = kept(f"{GROUND}/{name}")
    if not made:
        made = world.tools().create_asset(name, GROUND, unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
        library = unreal.MaterialEditingLibrary
        library.set_material_instance_parent(made, parent)
        library.set_material_instance_vector_parameter_value(made, "tone", unreal.LinearColor(*tone, 1))
        library.set_material_instance_scalar_parameter_value(made, "sea", piece["at"][2])
        unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def wet_ground(actor):
    """Tells the water that this is its bed: depth, foam and waves follow from it."""
    system = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem)
    root = system.k2_gather_subobject_data_for_instance(actor)[0]
    system.add_new_subobject(unreal.AddNewSubobjectParams(parent_handle=root, new_class=unreal.WaterTerrainComponent, blueprint_context=None))


def ground_material(folder, layers, sea):
    """Sand that is wet at the edge, soil where things grow, rock where it is steep."""
    import world
    from desk import kept

    name = "M_Land_7_" + "_".join(layers[k] for k in ("sand", "soil", "rock"))
    made = kept(f"{GROUND}/{name}")
    if made:
        return made
    maps = {}
    for layer, slug in layers.items():
        for kind in ("diff", "nor_dx", "arm"):
            asset = world.surface_map(folder, slug, kind)
            if not asset:
                return None
            maps[layer, kind] = asset
    library = unreal.MaterialEditingLibrary
    made = world.tools().create_asset(name, GROUND, unreal.Material, unreal.MaterialFactoryNew())
    P = unreal.MaterialProperty

    def node(kind, x, y, **facts):
        new = library.create_material_expression(made, getattr(unreal, "MaterialExpression" + kind), x, y)
        for key, value in facts.items():
            new.set_editor_property(key, value)
        return new

    def wire(a, out, b, into):
        if not library.connect_material_expressions(a, out, b, into):
            raise RuntimeError(f"{name}: {into or b.get_name()} cannot be wired")

    def code(x, y, text, kind, **inputs):
        new = node("Custom", x, y)
        new.set_editor_property("code", text)
        new.set_editor_property("output_type", getattr(unreal.CustomMaterialOutputType, f"CMOT_FLOAT{kind}"))
        pins = []
        for pin in inputs:
            each = unreal.CustomInput()
            each.set_editor_property("input_name", pin)
            pins.append(each)
        new.set_editor_property("inputs", pins)
        for pin, (source, out) in inputs.items():
            wire(source, out, new, pin)
        return new

    where = node("WorldPosition", -2200, 0)
    slope = node("VertexNormalWS", -2200, 300)
    level = node("ScalarParameter", -2200, 200, parameter_name="sea", default_value=sea)
    # The smallest picture of a surface is its mean: a bright scan and a dark one then lie on the ground alike.
    def mean(layer, x, y):
        new = node("TextureSample", x, y, texture=maps[layer, "diff"], sampler_type=unreal.MaterialSamplerType.SAMPLERTYPE_COLOR, sampler_source=unreal.SamplerSourceMode.SSM_WRAP_WORLD_GROUP_SETTINGS, mip_value_mode=unreal.TextureMipValueMode.TMVM_MIP_LEVEL, const_mip_value=15)
        return code(x + 300, y, f"return {LIGHT[layer]} / max(0.005, dot(M, float3(0.2126, 0.7152, 0.0722)));", 1, M=(new, "RGB"))

    even, bright = mean("soil", -1550, 2200), mean("sand", -1550, 2400)
    samples = {}
    for row, layer in enumerate(("sand", "soil", "rock")):
        tile = {"sand": 260, "soil": 300, "rock": 420}[layer]
        flat = code(-1900, row * 700, f"return P.xy / {tile}.0;", 2, P=(where, ""))
        wide = code(-1900, row * 700 + 100, f"return float2(P.x * 0.8 - P.y * 0.6, P.x * 0.6 + P.y * 0.8) / {tile * 7.3};", 2, P=(where, ""))
        for column, kind in enumerate(("diff", "nor_dx", "arm")):
            sort = {"diff": "SAMPLERTYPE_COLOR", "nor_dx": "SAMPLERTYPE_NORMAL", "arm": "SAMPLERTYPE_MASKS"}[kind]
            for size, uv in (("near", flat),) + ((("far", wide),) if kind == "diff" else ()):
                new = node("TextureSample", -1550, row * 700 + column * 220 + (110 if size == "far" else 0), texture=maps[layer, kind], sampler_type=getattr(unreal.MaterialSamplerType, sort), sampler_source=unreal.SamplerSourceMode.SSM_WRAP_WORLD_GROUP_SETTINGS)
                wire(uv, "", new, "UVs")
                samples[layer, kind, size] = new
    share = code(-1100, 100, """
float h = P.z - Sea;
Far *= Even;
float ragged = (Far.g - 0.35) * 160;
// Where people walk and build, the sand lies open.
float trodden = smoothstep(0.3, 0.75, C.r + (Far.g - 0.35) * 0.8);
float soil = smoothstep(150, 235, h + ragged) * (1 - trodden);
float rock = smoothstep(0.80, 0.62, N.z);
float wet = 1 - smoothstep(6, 42, h + ragged * 0.12);
return float3(soil, rock, wet);""", 3, P=(where, ""), Sea=(level, ""), N=(slope, ""), Even=(even, ""), C=(node("VertexColor", -1400, -200), ""), Far=(samples["soil", "diff", "far"], "RGB"))
    inputs = {}
    for layer in ("sand", "soil", "rock"):
        inputs[layer] = (samples[layer, "diff", "near"], "RGB")
        inputs[layer + "F"] = (samples[layer, "diff", "far"], "RGB")
    base = code(-600, 0, """
soil *= Even;
soilF *= Even;
sand *= Bright;
sandF *= Bright;
float3 a = sand * lerp(0.85, 1.15, saturate(dot(sandF, 0.6)));
// The grain comes from the scan, the colour from the place: ground coral is nearly white, lava is black.
a = Tone * lerp(1, a / 0.27, 0.6);
float3 b = soil * lerp(0.7, 1.35, saturate(dot(soilF, 0.8)));
// Sand shows between the leaves, and moss in the shade.
b = lerp(b * 1.5, Tone * 0.7, smoothstep(0.22, 0.5, soilF.g) * 0.6);
b = lerp(b, dot(b, 0.33) * float3(0.75, 1.0, 0.42), 0.4);
float3 c = rock * lerp(0.8, 1.2, saturate(dot(rockF, 0.6)));
float3 all = lerp(lerp(a, b, S.x), c, S.y);
return saturate(all * lerp(1.0, 0.62, S.z * (1 - S.y)));""", 3, S=(share, ""), Even=(even, ""), Bright=(bright, ""), Tone=(node("VectorParameter", -900, -200, parameter_name="tone", default_value=unreal.LinearColor(0.62, 0.55, 0.44, 1)), "RGB"), **inputs)
    bumps = code(-600, 300, "return normalize(lerp(lerp(A, B, S.x), C, S.y) * float3(1 - 0.6 * S.z, 1 - 0.6 * S.z, 1));", 3, S=(share, ""), **{k: (samples[l, "nor_dx", "near"], "RGB") for k, l in (("A", "sand"), ("B", "soil"), ("C", "rock"))})
    rest = {k: (samples[l, "arm", "near"], "RGB") for k, l in (("A", "sand"), ("B", "soil"), ("C", "rock"))}
    rough = code(-600, 600, "float r = lerp(lerp(A.g, B.g, S.x), C.g, S.y); return lerp(r, 0.28, S.z * 0.8);", 1, S=(share, ""), **rest)
    shade = code(-600, 800, "return lerp(lerp(A.r, B.r, S.x), C.r, S.y);", 1, S=(share, ""), **rest)
    for source, into in ((base, P.MP_BASE_COLOR), (bumps, P.MP_NORMAL), (rough, P.MP_ROUGHNESS), (shade, P.MP_AMBIENT_OCCLUSION)):
        if not library.connect_material_property(source, "", into):
            raise RuntimeError(f"{name}: {into} cannot be wired")
    library.recompile_material(made)
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def trodden(x, y, ways, pads):
    """1 on a path or a place that was made level, 0 in the wild."""
    most = 0.0
    for (ax, ay, bx, by), half in ways:
        if min(ax, bx) - 400 < x < max(ax, bx) + 400 and min(ay, by) - 400 < y < max(ay, by) + 400:
            dx, dy = bx - ax, by - ay
            t = min(1.0, max(0.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy or 1)))
            most = max(most, 1 - smooth(half * 0.6, half + 90, math.hypot(x - ax - dx * t, y - ay - dy * t)))
    for pad in pads:
        (px, py), (w, d), turn = pad["at"], pad["size"], math.radians(-pad.get("yaw", 0))
        dx, dy = x - px, y - py
        dx, dy = dx * math.cos(turn) - dy * math.sin(turn), dx * math.sin(turn) + dy * math.cos(turn)
        most = max(most, 1 - smooth(60, 420, math.hypot(max(0, abs(dx) - w / 2), max(0, abs(dy) - d / 2))))
    return most


def land_mesh(piece, path):
    """A generator: the island as a mesh. Fine where people walk, and it goes under the sea at its rim."""
    shape = {k: v for k, v in piece.items() if k not in ("id", "at", "layers", "tone")}
    shape["at"] = piece["at"][:2]
    path += "_" + hashlib.sha1(json.dumps(shape, sort_keys=True).encode()).hexdigest()[:8]
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        return unreal.load_asset(path)
    land = Land(piece)
    cells = piece.get("cells", 480)
    reach = 1.0 + 2.2 * land.lagoon / min(land.w, land.d) * 1.6
    w, d = land.w * reach, land.d * reach
    # Closer together in the middle, wider apart out in the water.
    steps = [t / cells * 2 - 1 for t in range(cells + 1)]
    along = [0.62 * t + 0.38 * t ** 3 for t in steps]
    V, V2 = unreal.Vector, unreal.Vector2D
    points, uvs, colours = [], [], []
    ways = [((*w["a"], *w["b"]), w["wide"] / 2) for w in piece.get("paths", [])]
    for j, v in enumerate(along):
        y = land.y + v * d / 2
        for u in along:
            x = land.x + u * w / 2
            points.append(V(x - land.x, y - land.y, land.height(x, y) - land.z))
            uvs.append(V2(u, v))
            colours.append(unreal.LinearColor(trodden(x, y, ways, land.flat), 0, 0, 1))
        if j % 12 == 0:
            yield
    faces, n, I = [], cells + 1, unreal.IntVector
    for j in range(cells):
        for i in range(cells):
            a = j * n + i
            faces += (I(a, a + n, a + 1), I(a + 1, a + n, a + n + 1))
        if j % 24 == 0:
            yield
    buffers = unreal.GeometryScriptSimpleMeshBuffers()
    buffers.vertices, buffers.uv0, buffers.triangles, buffers.vertex_colors = points, uvs, faces, colours
    yield
    mesh = unreal.DynamicMesh()
    unreal.GeometryScript_MeshEdits.append_buffers_to_mesh(mesh, buffers, 0)
    unreal.GeometryScript_Normals.recompute_normals(mesh, unreal.GeometryScriptCalculateNormalsOptions())
    yield
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        unreal.EditorAssetLibrary.delete_asset(path)
    options = unreal.GeometryScriptCreateNewStaticMeshAssetOptions()
    options.set_editor_property("enable_recompute_normals", False)
    options.set_editor_property("enable_recompute_tangents", True)
    options.set_editor_property("enable_nanite", True)
    options.set_editor_property("enable_collision", True)
    options.set_editor_property("collision_mode", unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE)
    made = unreal.GeometryScript_NewAssetUtils.create_new_static_mesh_asset_from_mesh(mesh, path, options)
    made = made[0] if isinstance(made, tuple) else made
    if not made:
        raise RuntimeError(f"no mesh at {path}")
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def sea_look(clear):
    """The engine's ocean with another water in it."""
    import world
    from desk import kept

    name = "MI_Sea_" + "_".join(str(round(c)) for c in clear)
    made = kept(f"{GROUND}/{name}")
    if not made:
        parent = unreal.load_asset(SEA)
        made = world.tools().create_asset(name, GROUND, unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
        library = unreal.MaterialEditingLibrary
        library.set_material_instance_parent(made, parent)
        known = library.get_material_instance_vector_parameter_value(parent, "Absorption")
        library.set_material_instance_vector_parameter_value(made, "Absorption", unreal.LinearColor(*clear, known.a))
        unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def sea_actors(put, piece):
    """The engine's own ocean: waves, depth, foam. Returns the zone and the water."""
    zone, sea = put("WaterZone", piece["id"] + " zone"), put("WaterBodyOcean", piece["id"])
    reach, waves = piece.get("reach", 400000), piece.get("waves", 12)
    for actor in (zone, sea):
        actor.set_actor_location(unreal.Vector(*piece["at"]), False, True)
    zone.set_editor_property("zone_extent", unreal.Vector2D(reach, reach))
    body = sea.get_water_body_component()
    body.set_editor_property("ocean_extents", unreal.Vector2D(reach, reach))
    if piece.get("clear"):
        body.set_editor_property("water_material", sea_look(piece["clear"]))
    kind = unreal.new_object(unreal.GerstnerWaterWaves, sea)
    maker = unreal.new_object(unreal.GerstnerWaterWaveGeneratorSimple, kind)
    facts = {"num_waves": 24, "min_wavelength": 180.0, "max_wavelength": 900.0 + waves * 45, "min_amplitude": waves * 0.03, "max_amplitude": float(waves), "wind_angle_deg": float(piece.get("from", 30)), "direction_angular_spread_deg": 220.0, "small_wave_steepness": 0.35, "large_wave_steepness": 0.2, "seed": 3}
    for name, value in facts.items():
        maker.set_editor_property(name, value)
    kind.set_editor_property("gerstner_wave_generator", maker)
    sea.set_water_waves(kind)
    return zone, sea


def tuned(material, facts, home):
    """A child of a material that somebody else made, with some of its numbers changed."""
    import world

    folder, name = f"{home}/Growth", f"{material.get_name()}_" + hashlib.sha1(json.dumps([material.get_path_name(), facts], sort_keys=True).encode()).hexdigest()[:8]
    if unreal.EditorAssetLibrary.does_asset_exist(f"{folder}/{name}"):
        return unreal.load_asset(f"{folder}/{name}")
    library = unreal.MaterialEditingLibrary
    made = world.tools().create_asset(name, folder, unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    library.set_material_instance_parent(made, material)
    for key, value in facts.items():
        if isinstance(value, list):
            library.set_material_instance_vector_parameter_value(made, key, unreal.LinearColor(*value, 1))
        else:
            library.set_material_instance_scalar_parameter_value(made, key, value)
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def bodied(mesh, home):
    """The mesh itself when something can bump into it, or else a copy with a capsule in its thick middle: leaves at the edge give way."""
    setup = mesh.get_editor_property("body_setup")
    if setup.get_editor_property("collision_trace_flag") == unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE or unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem).get_simple_collision_count(mesh):
        return mesh
    path = f"{home}/Growth/{mesh.get_name()}_Bodied"
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        return unreal.load_asset(path)
    copy = unreal.EditorAssetLibrary.duplicate_loaded_asset(mesh, path)
    box = copy.get_bounds()
    capsule = unreal.KSphylElem()
    radius = 0.55 * min(box.box_extent.x, box.box_extent.y)
    capsule.set_editor_property("center", box.origin)
    capsule.set_editor_property("radius", radius)
    capsule.set_editor_property("length", max(1.0, 2 * (box.box_extent.z - radius)))
    setup = copy.get_editor_property("body_setup")
    shapes = setup.get_editor_property("agg_geom")
    shapes.set_editor_property("sphyl_elems", [capsule])
    setup.set_editor_property("agg_geom", shapes)
    for known in (False, True):  # the shape that ways go round is made from the new one only when this changes
        copy.set_editor_property("has_navigation_data", known)
    unreal.EditorAssetLibrary.save_loaded_asset(copy)
    return copy


def clear_growth(level, home):
    """Takes away what was planted here before."""
    for path in unreal.EditorAssetLibrary.list_assets(f"{home}/Growth", recursive=False) if unreal.EditorAssetLibrary.does_directory_exist(f"{home}/Growth") else []:
        sort = unreal.load_asset(path)
        if isinstance(sort, unreal.FoliageType):
            unreal.InstancedFoliageActor.remove_all_instances(level, sort)


def grow(world, home, piece, on, folder):
    """A generator: plants the ground of `on` with what the piece names. All of one kind is one thing to the engine."""
    import world as places

    level = world.level()
    rng = random.Random(piece.get("seed", 1))
    kinds = piece["kinds"]
    shares = [k.get("share", 1) for k in kinds]
    clear = [(c["at"], c["size"], math.radians(-c.get("yaw", 0)), c.get("wall")) for c in piece.get("clear", [])]
    meshes, crowns = [], []
    for kind in kinds:
        mesh = unreal.load_asset(kind["asset"]) if "asset" in kind else places.scan_mesh(folder, kind["scan"], planted=True)
        if not mesh:
            return None
        meshes.append(mesh)
        box = mesh.get_bounding_box()
        crowns.append(max(box.max.x, -box.min.x, box.max.y, -box.min.y))

    def barred(x, y, crown=0):
        """Whether it would stand in a way or a house, or, with a crown, whether that would grow through a wall."""
        for (cx, cy), (w, d), t, wall in clear:
            more = max(0, crown - 100) if wall else 0
            if (wall or not crown) and abs((x - cx) * math.cos(t) - (y - cy) * math.sin(t)) < w / 2 + more and abs((x - cx) * math.sin(t) + (y - cy) * math.cos(t)) < d / 2 + more:
                return True
        return False

    low, high = piece.get("between", [160, 1e9])
    sets = [[] for _ in kinds]
    for count, (x, y, chance) in enumerate(scatter(piece)):
        if count % 400 == 0:
            yield
        if barred(x, y):
            continue
        z = on.height(x, y)
        if not low <= z - on.z <= high:
            continue
        which = rng.choices(range(len(kinds)), shares)[0]
        kind = kinds[which]
        small, large = kind.get("size", [0.8, 1.25])
        size = small + (large - small) * chance
        lean = kind.get("lean", 4)
        turn = unreal.Rotator(pitch=rng.uniform(-lean, lean), yaw=rng.uniform(0, 360), roll=rng.uniform(-lean, lean))
        if barred(x, y, max(1, crowns[which] * size)):
            continue
        sets[which].append(unreal.Transform(unreal.Vector(x, y, z - kind.get("sink", 5)), turn, unreal.Vector(size, size, size)))
    made = []
    try:
        for index, (kind, spots, mesh) in enumerate(zip(kinds, sets, meshes)):
            if kind.get("solid"):
                mesh = bodied(mesh, home)
            places.dense(mesh, leafy=True)
            path = f"{home}/Growth/G_" + hashlib.sha1(json.dumps([piece["id"], index, kind], sort_keys=True).encode()).hexdigest()[:10]
            sort = unreal.load_asset(path) if unreal.EditorAssetLibrary.does_asset_exist(path) else places.tools().create_asset(path.rsplit("/", 1)[1], path.rsplit("/", 1)[0], unreal.FoliageType_InstancedStaticMesh, unreal.FoliageType_InstancedStaticMeshFactory())
            unreal.InstancedFoliageActor.remove_all_instances(level, sort)
            sort.set_editor_property("mesh", mesh)
            sort.set_editor_property("mobility", unreal.ComponentMobility.STATIC)
            far = kind.get("far")
            if far:
                span = unreal.Int32Interval()
                span.set_editor_property("min", int(far * 0.8)), span.set_editor_property("max", int(far))
                sort.set_editor_property("cull_distance", span)
            if kind.get("skins"):  # another material for one of its parts, by the number of the part
                own = [m.get_editor_property("material_interface") for m in mesh.get_editor_property("static_materials")]
                sort.set_editor_property("override_materials", [unreal.load_asset(kind["skins"][str(i)]) if str(i) in kind["skins"] else m for i, m in enumerate(own)])
            if kind.get("tune"):  # the same material with other numbers
                own = [m.get_editor_property("material_interface") for m in mesh.get_editor_property("static_materials")]
                sort.set_editor_property("override_materials", [tuned(m, kind["tune"][str(i)], home) if str(i) in kind["tune"] else m for i, m in enumerate(own)])
            body = sort.get_editor_property("body_instance")
            if kind.get("solid"):
                body.set_editor_property("collision_profile_name", "BlockAll")
            sort.set_editor_property("body_instance", body)
            unreal.EditorAssetLibrary.save_loaded_asset(sort)
            made.append(sort)
            unreal.InstancedFoliageActor.add_instances(level, sort, spots)
            yield
    except BaseException:
        for sort in made:
            unreal.InstancedFoliageActor.remove_all_instances(level, sort)
        raise
    return made
