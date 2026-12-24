"""Builds and changes a place from a recipe, inside a running Unreal Editor, while somebody walks around in it.

The recipe (contract WorldRecipe) is the only truth: the sky and a list of pieces. After a change only the
pieces that differ are touched. The person at the Studio sees the viewport itself, live, and may also move
things there by hand: what the hand did goes into state.json as `hands`, and the Studio writes it into the recipe.

A piece is measured in cm, its place is where its middle stands on the ground: a thing keeps its feet
on the floor when it is made bigger or changed for another.
"""

import hashlib
import inspect
import json
import math
import os
import time
from contextlib import closing

import unreal

import desk
import house
import nature
from desk import apply, console, kept, wait

HOME = "/Game/Zoawu/Worlds"
SCANS = "/Game/Zoawu/Scans"
WAYS_S = 180  # the engine may still be busy with new meshes
MESH_RETRIES = 3
SURFACE = "/Game/Zoawu/Surfaces"
FITTED = "M_Fitted_1"
MASTER = "M_Surface_1"  # another number when the material below is changed: projects keep what they were made with
PLAYER = "/Game/ThirdPerson/Blueprints/BP_ThirdPersonGameMode"  # who walks here, when the game has nobody of its own
MARK = "zoawu"  # the tag of everything here that the recipe made; whatever else is in the level is left alone
LAID = ("land", "sea", "grow")  # what is made in its place, and not stood there
SHAPES = {"box": "Cube", "ball": "Sphere", "pillar": "Cylinder", "cone": "Cone", "sheet": "Plane"}
FUNCTIONS = "/Engine/Functions/Engine_MaterialFunctions01/Texturing"
# What belongs to the editor and not to the picture.
CLEAR = ["LevelEditor.ToggleImmersive", "DisableAllScreenMessages", "ShowFlag.BillboardSprites 0", "ShowFlag.Grid 0", "ShowFlag.AudioRadius 0", "ShowFlag.LightRadius 0", "ShowFlag.CameraFrustums 0", "ShowFlag.Bounds 0", "ShowFlag.Volumes 0", "ShowFlag.ModeWidgets 0"]
# Light in real units, and an eye that gets used to it. A project may have this off for its portraits.
EYE = {"r.DefaultFeature.AutoExposure": "1", "r.DefaultFeature.AutoExposure.ExtendDefaultLuminanceRange": "1"}


def tools():
    return unreal.AssetToolsHelpers.get_asset_tools()


# ---------------------------------------------------------------- what things are made of


def as_one():
    """How a file is taken in whose meshes belong together: as one mesh, each part where it stands in the file."""
    stack = unreal.InterchangePipelineStackOverride()
    whole = unreal.InterchangeGenericAssetsPipeline()
    whole.get_editor_property("mesh_pipeline").set_editor_property("combine_static_meshes_behavior", unreal.InterchangeCombineStaticMeshesBehavior.ALL)
    stack.add_pipeline(whole)
    return stack


def take_in(files, folder, options=None):
    """The files as assets in the folder. Returns the paths of everything that is there now."""
    tasks = []
    for file in files:
        task = unreal.AssetImportTask()
        for key, value in {"filename": file, "destination_path": folder, "automated": True, "replace_existing": True, "save": True}.items():
            task.set_editor_property(key, value)
        if options:
            task.set_editor_property("options", options)
        tasks.append(task)
    tools().import_asset_tasks(tasks)
    return unreal.EditorAssetLibrary.list_assets(folder, recursive=True)


def meshes(folder):
    found = [unreal.load_asset(p) for p in sorted(unreal.EditorAssetLibrary.list_assets(folder, recursive=True))]
    return [m for m in found if isinstance(m, unreal.StaticMesh)]


def dense(mesh, leafy=False):
    """Lets the engine draw only as many triangles as can be seen, from any distance. Without it one kind of grass of a
    ready pack, planted in thousands, costs more than the whole village. `leafy`: thin leaves keep their fullness from
    afar. What can be seen through cannot be drawn so, and stays as it was made."""
    nanite = mesh.get_editor_property("nanite_settings")
    keep = unreal.NaniteShapePreservation.PRESERVE_AREA if leafy else unreal.NaniteShapePreservation.NONE
    # A file from outside may come in with it, but never with its leaves looked after.
    if nanite.enabled and (not leafy or nanite.get_editor_property("shape_preservation") == keep):
        return False
    for part in mesh.get_editor_property("static_materials"):
        material = part.get_editor_property("material_interface")
        if material and material.get_blend_mode() not in (unreal.BlendMode.BLEND_OPAQUE, unreal.BlendMode.BLEND_MASKED):
            return False
        base = material and material.get_base_material()
        if base and not unreal.MaterialEditingLibrary.has_material_usage(base, unreal.MaterialUsage.MATUSAGE_NANITE):
            unreal.MaterialEditingLibrary.set_material_usage(base, unreal.MaterialUsage.MATUSAGE_NANITE)
            unreal.EditorAssetLibrary.save_loaded_asset(base)
    nanite.enabled = True
    nanite.set_editor_property("shape_preservation", keep)
    unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem).set_nanite_settings(mesh, nanite, True)
    unreal.EditorAssetLibrary.save_loaded_asset(mesh)
    return True


def readied(file, planted):
    """The file as the engine should read it. A thing that could change its form would come in as a body with bones: scans do
    not. And leaves that are said to be seen through are read as leaves that are cut out: only that can be drawn dense."""
    with open(file, encoding="utf-8") as f:
        data = json.load(f)
    before = json.dumps(data)
    for mesh in data.get("meshes", []):
        mesh.pop("weights", None)
        for part in mesh["primitives"]:
            part.pop("targets", None)
    for node in data.get("nodes", []):
        node.pop("weights", None)
    for m in data.get("materials", []) if planted else []:
        if m.get("alphaMode") == "BLEND":
            m["alphaMode"], m["alphaCutoff"] = "MASK", 0.35
    if json.dumps(data) == before:
        return file
    ready = file[: -len(".gltf")] + "_ready.gltf"
    with open(ready, "w", encoding="utf-8") as f:
        json.dump(data, f)
    return ready


def scan_mesh(folder, name, planted=False):
    """A scanned thing. One file may hold several, such as the pieces of a fence: `name#2` is the third of them, and
    the Studio has named its mesh `name_002`. `name#whole` is all of them, as they stand together."""
    slug, _, number = name.partition("#")
    whole = number == "whole"
    place = f"{SCANS}/{slug}{'_whole' if whole else ''}"
    if not unreal.EditorAssetLibrary.does_directory_exist(place) or not meshes(place):
        file = os.path.join(folder, slug, slug + ".gltf")
        if not os.path.exists(file) or not os.path.exists(os.path.join(folder, slug, "source.json")):
            return None  # still on its way from the library
        take_in([readied(file, planted)], place, as_one() if whole else None)
    found = meshes(place)
    if not found:
        raise RuntimeError(f"{slug} holds no model that Unreal can read")
    mesh = found[0 if whole else int(number or 0) % len(found)]
    if not planted and dense(mesh):  # only what is used: a kit may hold a hundred pieces
        body = mesh.get_editor_property("body_setup")
        body.set_editor_property("collision_trace_flag", unreal.CollisionTraceFlag.CTF_USE_COMPLEX_AS_SIMPLE)
        unreal.EditorAssetLibrary.save_loaded_asset(mesh)
    return mesh


def surface_map(folder, slug, kind):
    """One picture of a scanned surface, or nothing while it is on its way."""
    place = f"{SURFACE}/{slug}"
    asset = kept(f"{place}/T_{slug}_{kind}")
    if asset:
        return asset
    file = os.path.join(folder, slug, f"T_{slug}_{kind}.jpg")
    if not os.path.exists(file) or not os.path.exists(os.path.join(folder, slug, "source.json")):
        return None
    take_in([file], place)
    asset = unreal.load_asset(f"{place}/T_{slug}_{kind}")
    asset.set_editor_property("srgb", kind == "diff")
    if kind != "diff":
        asset.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_NORMALMAP if kind == "nor_dx" else unreal.TextureCompressionSettings.TC_MASKS)
    unreal.EditorAssetLibrary.save_loaded_asset(asset)
    return asset


def scan_surface(folder, slug, tile, tone=None, fitted=False):
    """A scanned surface, laid over things in true size, whatever their form. `tone`: its colour times this.
    `fitted`: it follows the metres in the first UV of the mesh, and so turns with the thing."""
    place, name = f"{SURFACE}/{slug}", f"{FITTED if fitted else MASTER}_{slug}_{round(tile)}"
    if tone:
        name += "_" + hashlib.sha1(repr([round(c, 3) for c in tone]).encode()).hexdigest()[:6]
    made = kept(f"{place}/{name}")
    if made:
        return made
    maps = {kind: surface_map(folder, slug, kind) for kind in ("diff", "nor_dx", "arm")}
    if not all(maps.values()):
        return None
    made = tools().create_asset(name, place, unreal.MaterialInstanceConstant, unreal.MaterialInstanceConstantFactoryNew())
    library = unreal.MaterialEditingLibrary
    library.set_material_instance_parent(made, master(fitted))
    for kind, asset in maps.items():
        library.set_material_instance_texture_parameter_value(made, kind, asset)
    library.set_material_instance_scalar_parameter_value(made, "tile", tile)
    if tone:
        library.set_material_instance_vector_parameter_value(made, "tint", unreal.LinearColor(*tone, 1))
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def master(fitted=False):
    """One material for all scanned surfaces: laid on from three sides in world size, and it gets wet."""
    MASTER = FITTED if fitted else globals()["MASTER"]
    path = f"{SURFACE}/{MASTER}"
    made = kept(path)
    if made:
        return made
    library = unreal.MaterialEditingLibrary
    made = tools().create_asset(MASTER, SURFACE, unreal.Material, unreal.MaterialFactoryNew())
    P = unreal.MaterialProperty

    def node(kind, x, y, **facts):
        new = library.create_material_expression(made, getattr(unreal, "MaterialExpression" + kind), x, y)
        for key, value in facts.items():
            new.set_editor_property(key, value)
        return new

    def wire(a, out, b, into):
        if not library.connect_material_expressions(a, out, b, into):
            raise RuntimeError(f"{MASTER}: {into or b.get_name()} cannot be wired")

    size = node("ScalarParameter", -1400, 0, parameter_name="tile", default_value=200.0)
    sizes = node("AppendVector", -1200, 0)
    wire(size, "", sizes, "A"), wire(size, "", sizes, "B")
    sizes3 = node("AppendVector", -1050, 0)
    wire(sizes, "", sizes3, "A"), wire(size, "", sizes3, "B")

    metres = node("TextureCoordinate", -1400, 200)
    counted = node("Divide", -1200, 200)
    hundred = node("Multiply", -1300, 260, const_b=100.0)
    wire(metres, "", hundred, "A"), wire(hundred, "", counted, "A"), wire(size, "", counted, "B")

    def laid(kind, y, function, sort, stand_in):
        if fitted:
            picture = node("TextureSampleParameter2D", -750, y, parameter_name=kind, texture=unreal.load_asset(stand_in), sampler_type=getattr(unreal.MaterialSamplerType, sort))
            wire(counted, "", picture, "UVs")
            return picture
        picture = node("TextureObjectParameter", -1050, y, parameter_name=kind, texture=unreal.load_asset(stand_in), sampler_type=getattr(unreal.MaterialSamplerType, sort))
        call = node("MaterialFunctionCall", -750, y)
        call.set_material_function(unreal.load_asset(f"{FUNCTIONS}/{function}"))
        wire(picture, "", call, "TextureObject")
        wire(sizes3, "", call, "TextureSize")
        return call

    colour = laid("diff", 0, "WorldAlignedTexture", "SAMPLERTYPE_COLOR", "/Engine/EngineMaterials/DefaultDiffuse")
    bumps = laid("nor_dx", 300, "WorldAlignedNormal", "SAMPLERTYPE_NORMAL", "/Engine/EngineMaterials/DefaultNormal")
    rest = laid("arm", 600, "WorldAlignedTexture", "SAMPLERTYPE_MASKS", "/Engine/EngineMaterials/DefaultDiffuse_TC_Masks")
    out = "RGB" if fitted else "XYZ Texture"
    split = [node("ComponentMask", -450, 600 + 80 * i, r=i == 0, g=i == 1, b=i == 2, a=False) for i in range(3)]
    for part in split:
        wire(rest, out, part, "")

    # Wet stone is darker and shines: water fills the pores, most on what faces the sky.
    wet = node("CollectionParameter", -900, 950, collection=weather(), parameter_name="wet")
    up = node("VertexNormalWS", -1100, 1050)
    top = node("ComponentMask", -950, 1050, r=False, g=False, b=True, a=False)
    wire(up, "", top, "")
    held = node("Saturate", -800, 1050)
    wire(top, "", held, "")
    soak = node("LinearInterpolate", -650, 1000, const_a=0.45, const_b=1.0)
    wire(held, "", soak, "Alpha")
    water = node("Multiply", -450, 950)
    wire(wet, "", water, "A"), wire(soak, "", water, "B")
    dark = node("LinearInterpolate", -300, 1000, const_a=1.0, const_b=0.5)
    wire(water, "", dark, "Alpha")
    tint = node("VectorParameter", -450, -200, parameter_name="tint", default_value=unreal.LinearColor(1, 1, 1, 1))
    toned = node("Multiply", -300, -50)
    wire(colour, out, toned, "A"), wire(tint, "", toned, "B")
    base = node("Multiply", -100, 0)
    wire(toned, "", base, "A"), wire(dark, "", base, "B")
    slick = node("Multiply", -300, 700, const_b=0.22)
    wire(split[1], "", slick, "A")
    rough = node("LinearInterpolate", -100, 650)
    wire(split[1], "", rough, "A"), wire(slick, "", rough, "B"), wire(water, "", rough, "Alpha")
    for source, pin, into in ((base, "", P.MP_BASE_COLOR), (bumps, out, P.MP_NORMAL), (split[0], "", P.MP_AMBIENT_OCCLUSION), (rough, "", P.MP_ROUGHNESS), (split[2], "", P.MP_METALLIC)):
        if not library.connect_material_property(source, pin, into):
            raise RuntimeError(f"{MASTER}: {into} cannot be wired")
    library.recompile_material(made)
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def plain():
    """What a shape is made of before it has a surface: matt and grey, so that the light on it can be judged."""
    path = f"{SURFACE}/M_Plain"
    made = kept(path)
    if made:
        return made
    library = unreal.MaterialEditingLibrary
    made = tools().create_asset("M_Plain", SURFACE, unreal.Material, unreal.MaterialFactoryNew())
    colour = library.create_material_expression(made, unreal.MaterialExpressionConstant3Vector, -300, 0)
    colour.set_editor_property("constant", unreal.LinearColor(0.3, 0.3, 0.3, 1))
    rough = library.create_material_expression(made, unreal.MaterialExpressionConstant, -300, 200)
    rough.set_editor_property("r", 0.8)
    library.connect_material_property(colour, "", unreal.MaterialProperty.MP_BASE_COLOR)
    library.connect_material_property(rough, "", unreal.MaterialProperty.MP_ROUGHNESS)
    library.recompile_material(made)
    unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


def weather():
    """What the weather does to every surface at once."""
    path = f"{SURFACE}/Weather"
    made = kept(path)
    if not made:
        made = tools().create_asset("Weather", SURFACE, unreal.MaterialParameterCollection, unreal.MaterialParameterCollectionFactoryNew())
        wet = unreal.CollectionScalarParameter()
        wet.set_editor_property("parameter_name", "wet")
        made.set_editor_property("scalar_parameters", [wet])
        unreal.EditorAssetLibrary.save_loaded_asset(made)
    return made


# ---------------------------------------------------------------- the place


def enter(name):
    """A generator: goes to the level of a place, and sees it as an eye does. Gives back how it was seen before, for `see`."""
    levels, path = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem), f"{HOME}/{name}"
    if not unreal.EditorAssetLibrary.does_asset_exist(path):
        # The engine makes the map of the ways people walk only as it opens a level that has bounds for one: never in a level that is new.
        levels.new_level(path)
        ground = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).spawn_actor_from_class(unreal.NavMeshBoundsVolume, unreal.Vector(0, 0, 0))
        ground.tags = [MARK]
        levels.save_current_level()
    levels.load_level(path)
    yield from wait(5)
    levels.editor_set_viewport_realtime(True)
    for line in CLEAR:
        console(line)
    before = {name: unreal.SystemLibrary.get_console_variable_string_value(name) for name in EYE}
    see(EYE)
    return before


def see(eye):
    for name, value in eye.items():
        console(f"{name} {value}")


class World:
    def __init__(self, folder):
        self.folder = folder  # where the Studio puts what it fetched
        self.stage = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        for actor in self.stage.get_all_level_actors():
            if MARK in [str(t) for t in actor.tags]:
                self.stage.destroy_actor(actor)
        nature.clear_growth(self.level(), HOME)
        self.air = {}
        self.actors, self.done, self.owed = {}, {}, set()
        self.parts, self.grown, self.wanted = {}, {}, {}  # more actors of a piece, what it planted, and the whole recipe
        self.spawning = None
        self.held = {}  # what a hand moved, and when: the recipe is a moment behind the hand

    def put(self, kind, name):
        actor = self.stage.spawn_actor_from_class(getattr(unreal, kind) if isinstance(kind, str) else kind, unreal.Vector(0, 0, 0))
        if self.spawning is not None:
            self.spawning.append(actor)
        actor.tags = [MARK]
        actor.set_actor_label(name)
        return actor

    # ---- the sky

    def sky(self, data):
        if not self.air:
            self.moon = self.put("DirectionalLight", "sky moon")
            for kind in ("DirectionalLight", "SkyAtmosphere", "VolumetricCloud", "SkyLight", "ExponentialHeightFog", "PostProcessVolume", "WindDirectionalSource"):
                self.air[kind] = self.put(kind, f"sky {kind}")
        part = {k: a.root_component if k in ("DirectionalLight", "SkyLight") else a.get_component_by_class(getattr(unreal, k + "Component")) for k, a in self.air.items() if k != "PostProcessVolume"}
        for each in part.values():
            each.set_mobility(unreal.ComponentMobility.MOVABLE)
        high, turn = data["sun_height"], data["sun_bearing"]
        day = min(1.0, max(0.0, (high + 6) / 12))  # 0 at night, 1 once the sun is up
        # The sun goes on under the horizon: what is left of it in the sky is the dusk. The air itself keeps it off the ground then.
        self.air["DirectionalLight"].set_actor_rotation(unreal.Rotator(pitch=-high, yaw=turn, roll=0), False)
        part["DirectionalLight"].set_visibility(high > -18)
        # The moon is high on the other side, and nearly half a million times weaker.
        moon = self.moon.root_component
        moon.set_mobility(unreal.ComponentMobility.MOVABLE)
        self.moon.set_actor_rotation(unreal.Rotator(pitch=-38, yaw=turn + 160, roll=0), False)
        moon.set_visibility(high < 0)
        clouds, fog, rain = data["clouds"], data["fog"], data["rain"]
        light = data.get("lighting", {})
        apply(part["DirectionalLight"], {
            "intensity": light.get("sun_lux", 110000 * (1 - 0.9 * max(0, clouds - 0.6) / 0.4)),
            "use_temperature": True,
            "temperature": light.get("sun_kelvin", 5800),
            "atmosphere_sun_light": True,
            "light_source_angle": 0.53 + 6 * max(0, clouds - 0.5),
            "cast_cloud_shadows": True,
            "volumetric_scattering_intensity": 1.0,
        })
        apply(moon, {
            "intensity": light.get("moon_lux", 0.6 * min(1.0, max(0.0, -high / 6))),
            "use_temperature": True,
            "temperature": 8200,
            "atmosphere_sun_light": True,
            "atmosphere_sun_light_index": 1,
            "light_source_angle": 0.53 + 6 * max(0, clouds - 0.5),
            "cast_cloud_shadows": True,
            "volumetric_scattering_intensity": 1.0,
        })
        apply(part["SkyLight"], {"real_time_capture": True, "intensity": light.get("sky_gain", 1.0)})
        apply(part["ExponentialHeightFog"], {
            "fog_density": 0.004 + 0.12 * fog * fog,
            "fog_height_falloff": 0.2 - 0.12 * fog,
            "enable_volumetric_fog": True,
            "volumetric_fog_extinction_scale": 1 + 3 * fog,
            "volumetric_fog_distance": 9000,
        })
        self.air["VolumetricCloud"].set_actor_hidden_in_game(clouds < 0.03)
        self.air["VolumetricCloud"].set_is_temporarily_hidden_in_editor(clouds < 0.03)
        apply(part["VolumetricCloud"], {"layer_bottom_altitude": 5 - 3.5 * max(0, clouds - 0.5), "layer_height": 4 + 8 * clouds})
        self.air["WindDirectionalSource"].set_actor_rotation(unreal.Rotator(yaw=data["wind_bearing"]), False)
        apply(part["WindDirectionalSource"], {"speed": data["wind"], "strength": data["wind"] / 10})
        self.air["PostProcessVolume"].set_editor_property("unbound", True)
        grade = self.air["PostProcessVolume"].get_editor_property("settings")
        look = {
            "auto_exposure_method": "AEM_HISTOGRAM",
            "auto_exposure_min_brightness": -4.0,
            "auto_exposure_max_brightness": 11.4,  # beyond this white sand would turn a noon sky to dusk
            "auto_exposure_bias": light.get("exposure_bias", data["exposure"] - 0.3 - 2.2 * (1 - day)),
            # An eye sees the sky and the shade under a tree at once. One exposure for the whole picture does not.
            "local_exposure_highlight_contrast_scale": 0.6,
            "local_exposure_shadow_contrast_scale": 0.8,
            "local_exposure_detail_strength": 1.1,
            "auto_exposure_speed_up": 20.0,
            "auto_exposure_speed_down": 20.0,
            "white_temp": data["warmth"],
            "motion_blur_amount": 0.25,
            "bloom_intensity": 0.5,
            "vignette_intensity": 0.3,
            "film_grain_intensity": 0.12,
            **data.get("grade", {}),
        }
        for name, value in look.items():
            try:
                grade.set_editor_property(name, desk.worth(grade.get_editor_property(name), value))
                grade.set_editor_property(f"override_{name}", True)
            except (AttributeError, KeyError, TypeError, ValueError, RuntimeError) as error:
                unreal.log_warning(f"Sky grade {name}: {error}")
        self.air["PostProcessVolume"].set_editor_property("settings", grade)
        rules = weather()
        level = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
        unreal.MaterialLibrary.set_scalar_parameter_value(level, rules, "wet", max(data["wet"], rain))
        for kind, more in data.get("set", {}).items():
            apply(part[kind], more)

    # ---- the pieces

    def place(self, piece):
        """A generator: makes a piece, or brings the one that stands there in line."""
        name, what = piece["id"], piece["what"]
        before = self.done.get(name)
        if before == piece:
            return
        moves = ("name",) if what in LAID else ("at", "turn", "size", "name")
        if before and {k: v for k, v in piece.items() if k not in moves} != {k: v for k, v in before.items() if k not in moves}:
            self.drop(name)
        actor = self.actors.get(name)
        whole = True
        if not actor:
            self.spawning = []
        try:
            if not actor:
                made = getattr(self, "make_" + what)(piece)
                actor, whole = (yield from made) if inspect.isgenerator(made) else made
                if actor:
                    actor.set_actor_label(name)
            if actor and what not in LAID and time.time() - self.held.get(name, 0) > 1:
                self.stand(actor, piece)
        except BaseException:
            if self.spawning is not None:
                self.parts[name] = self.spawning
                self.drop(name)
            raise
        finally:
            self.spawning = None
        if actor:
            self.actors[name] = actor
        self.owed.discard(name)
        if whole:
            self.done[name] = piece
        else:
            self.owed.add(name)
            self.done[name] = {**piece, "waits": True}

    def drop(self, name):
        actor = self.actors.pop(name, None)
        self.done.pop(name, None)
        self.owed.discard(name)
        for each in [*self.parts.pop(name, []), actor]:
            if each and unreal.SystemLibrary.is_valid(each):
                self.stage.destroy_actor(each)
        for sort in self.grown.pop(name, []):
            unreal.InstancedFoliageActor.remove_all_instances(self.level(), sort)

    def stand(self, actor, piece):
        """At its place: the middle of its underside, for a thing that has one."""
        pitch, yaw, roll = piece.get("turn", [0, 0, 0])
        turn = unreal.Rotator(pitch=pitch, yaw=yaw, roll=roll)
        x, y, z = piece["at"]
        mesh = getattr(actor, "static_mesh_component", None)
        thing = mesh and mesh.get_editor_property("static_mesh")
        if thing:
            box = thing.get_bounding_box()
            low, high = box.min, box.max
            size = piece.get("size", 1)
            if isinstance(size, list):
                scale = [s / max(1e-3, h - l) if h - l > 1e-3 else 1 for s, l, h in zip(size, (low.x, low.y, low.z), (high.x, high.y, high.z))]
            else:
                scale = [size] * 3
            foot = unreal.Vector((low.x + high.x) / 2 * scale[0], (low.y + high.y) / 2 * scale[1], low.z * scale[2])
            back = unreal.MathLibrary.greater_greater_vector_rotator(foot, turn)
            actor.set_actor_scale3d(unreal.Vector(*scale))
            x, y, z = x - back.x, y - back.y, z - back.z
        actor.set_actor_location_and_rotation(unreal.Vector(x, y, z), turn, False, True)

    def foot(self, actor, piece):
        """The other way: the place, turn and size of something that a hand has moved."""
        at, turn, scale = actor.get_actor_location(), actor.get_actor_rotation(), actor.get_actor_scale3d()
        found = {"turn": [round(turn.pitch, 2), round(turn.yaw, 2), round(turn.roll, 2)]}
        mesh = getattr(actor, "static_mesh_component", None)
        thing = mesh and mesh.get_editor_property("static_mesh")
        if thing:
            box = thing.get_bounding_box()
            low, high = box.min, box.max
            foot = unreal.Vector((low.x + high.x) / 2 * scale.x, (low.y + high.y) / 2 * scale.y, low.z * scale.z)
            back = unreal.MathLibrary.greater_greater_vector_rotator(foot, turn)
            at = unreal.Vector(at.x + back.x, at.y + back.y, at.z + back.z)
            if isinstance(piece.get("size", 1), list):
                sides = zip((scale.x, scale.y, scale.z), (low.x, low.y, low.z), (high.x, high.y, high.z), piece["size"])
                found["size"] = [round(s * (h - l), 1) if h - l > 1e-3 else old for s, l, h, old in sides]
            else:
                found["size"] = round((scale.x + scale.y + scale.z) / 3, 3)
        found["at"] = [round(at.x, 1), round(at.y, 1), round(at.z, 1)]
        return found

    def thing(self, piece, mesh):
        actor = self.put("StaticMeshActor", piece["id"])
        body = actor.static_mesh_component
        body.set_mobility(unreal.ComponentMobility.MOVABLE)
        body.set_static_mesh(mesh)
        if piece.get("loose"):
            body.set_simulate_physics(True)
        elif not piece.get("solid", True):
            body.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
        return actor

    def make_shape(self, piece):
        actor = self.thing(piece, unreal.load_asset(f"/Engine/BasicShapes/{SHAPES[piece['shape']]}"))
        surface = piece.get("surface")
        look = scan_surface(self.folder, surface, piece.get("tile", 200)) if surface else None
        actor.static_mesh_component.set_material(0, look or plain())
        return actor, bool(look) or not surface

    def make_scan(self, piece):
        mesh = scan_mesh(self.folder, piece["scan"])
        actor = self.thing(piece, mesh)
        return actor, bool(mesh)

    def make_asset(self, piece):
        try:
            mesh = unreal.load_asset(piece["asset"])
        except (TypeError, RuntimeError):
            mesh = None
        if not isinstance(mesh, unreal.StaticMesh):
            unreal.log_warning(f"{piece['id']}: no static mesh at {piece['asset']}")
            return None, False
        dense(mesh)
        return self.thing(piece, mesh), True

    def make_light(self, piece):
        """A lamp by what it is to the eye: how bright, how warm, how wide its cone, how large its face."""
        kind = {"bulb": "PointLight", "spot": "SpotLight", "panel": "RectLight"}[piece["light"]]
        actor = self.put(kind, piece["id"])
        lamp = actor.root_component
        lamp.set_mobility(unreal.ComponentMobility.MOVABLE)
        facts = {"intensity_units": "LUMENS", "intensity": piece["lumens"], "attenuation_radius": piece.get("reach", 1500), "volumetric_scattering_intensity": 1.0, "cast_shadows": True}
        colour = piece.get("colour")
        facts.update({"light_color": [round(c * 255) for c in colour]} if colour else {"use_temperature": True, "temperature": piece.get("kelvin", 3200)})
        if kind == "SpotLight":
            wide = piece.get("cone", 45)
            facts.update({"outer_cone_angle": wide, "inner_cone_angle": wide * 0.5})
        if kind == "RectLight":
            facts.update({"source_width": piece.get("wide", 100), "source_height": piece.get("tall", 30)})
        apply(lamp, {**facts, **piece.get("set", {})})
        return actor, True

    def make_land(self, piece):
        mesh = yield from nature.land_mesh(piece, f"{HOME}/Land/L")
        look = nature.ground_look(self.folder, piece)
        actor = self.put("StaticMeshActor", piece["id"])
        actor.set_actor_location(unreal.Vector(*piece["at"]), False, True)
        actor.static_mesh_component.set_static_mesh(mesh)
        actor.static_mesh_component.set_material(0, look or plain())
        nature.wet_ground(actor)
        return actor, bool(look)

    def make_sea(self, piece):
        zone, sea = nature.sea_actors(self.put, piece)
        self.parts[piece["id"]] = [zone]
        return sea, True

    def make_grow(self, piece):
        mark = self.put("TargetPoint", piece["id"])
        ground = self.wanted.get(piece["on"])
        planted = (yield from nature.grow(self, HOME, piece, nature.Land(ground), self.folder)) if ground else None
        self.grown[piece["id"]] = planted or []
        return mark, bool(planted)

    def make_wares(self, piece):
        """What lies on the furniture of a room: one actor, and one draw for all that are of a kind. The furniture is solid, they are not."""
        meshes = []
        for kind in piece["kinds"]:
            mesh = unreal.load_asset(kind["asset"]) if "asset" in kind else scan_mesh(self.folder, kind["scan"])
            meshes.append(mesh)
            yield
        actor = self.thing({**piece, "solid": False}, None)
        parts = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem)
        root = parts.k2_gather_subobject_data_for_instance(actor)[0]
        for index, mesh in enumerate(meshes):
            if not mesh:
                continue
            dense(mesh)
            box = mesh.get_bounding_box()
            foot = unreal.Vector((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.min.z)
            handle, _ = parts.add_new_subobject(unreal.AddNewSubobjectParams(parent_handle=root, new_class=unreal.InstancedStaticMeshComponent))
            body = unreal.SubobjectDataBlueprintFunctionLibrary.get_object(unreal.SubobjectDataBlueprintFunctionLibrary.get_data(handle))
            body.set_mobility(unreal.ComponentMobility.MOVABLE)
            body.set_static_mesh(mesh)
            body.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
            spots = []
            for kind, x, y, z, yaw in piece["set"]:
                if kind == index:
                    turn = unreal.Rotator(pitch=0, yaw=yaw, roll=0)
                    back = unreal.MathLibrary.greater_greater_vector_rotator(foot, turn)
                    spots.append(unreal.Transform(unreal.Vector(x - back.x, y - back.y, z - back.z), turn, unreal.Vector(1, 1, 1)))
            body.add_instances(spots, False)
        return actor, all(meshes)

    def make_house(self, piece):
        """A mesh for each thing it is made of, all held by one that has none and is moved in their place."""
        root = self.thing({**piece, "solid": False}, None)
        whole = house.leaf(self.folder, HOME)
        parts = self.parts.setdefault(piece["id"], [])
        for stuff, mesh in (yield from house.meshes(piece, HOME)).items():
            part = self.thing({"id": f"{piece['id']} {stuff}", "solid": stuff != "water"}, mesh)
            body, slope = part.static_mesh_component, stuff == house.SLOPE
            if slope:
                # Only bodies know of it: no eye, no shot and no foot.
                body.set_visibility(False)
                body.set_collision_object_type(unreal.CollisionChannel.ECC_VEHICLE)
                body.set_collision_response_to_all_channels(unreal.CollisionResponseType.ECR_IGNORE)
            if slope or stuff.endswith(house.STEPS):
                for who in (unreal.CollisionChannel.ECC_PAWN, unreal.CollisionChannel.ECC_VEHICLE):
                    body.set_collision_response_to_channel(who, unreal.CollisionResponseType.ECR_BLOCK if slope else unreal.CollisionResponseType.ECR_IGNORE)
            look = slope or house.look(self.folder, stuff, (piece.get("of") or {}).get(stuff.removesuffix(house.STEPS)))
            body.set_material(0, plain() if slope or not look else look)
            part.attach_to_actor(root, "", unreal.AttachmentRule.KEEP_RELATIVE, unreal.AttachmentRule.KEEP_RELATIVE, unreal.AttachmentRule.KEEP_RELATIVE, False)
            parts.append(part)
            whole = whole and bool(look)
        return root, whole

    def make_start(self, piece):
        return self.put("PlayerStart", piece["id"]), True

    def build(self, recipe):
        """The recipe, step by step: gives the number and the name of what is being made. What is not there yet is owed."""
        old, self.wanted = self.wanted, {p["id"]: p for p in recipe["pieces"]}
        wanted = self.wanted
        for name, piece in wanted.items():
            if piece["what"] == "grow" and old.get(piece["on"]) != wanted.get(piece["on"]):
                self.drop(name)  # what grows stands on the ground as it is now
        for name in [n for n in self.done if n not in wanted]:
            self.drop(name)
        for n, piece in enumerate(recipe["pieces"]):
            if self.done.get(piece["id"]) != piece:
                with closing(self.place(piece)) as placing:
                    for _ in placing:
                        yield n, piece["id"]
                yield n, piece["id"]

    def boxes(self):
        """Every solid thing that is there: its name, its middle and half its size."""
        for name, actor in self.actors.items():
            piece = self.done[name]
            if piece["what"] in ("scan", "asset") and piece.get("solid", True) and "waits" not in piece:
                centre, half = actor.get_actor_bounds(False)
                yield name, (centre.x, centre.y, centre.z), (half.x, half.y, half.z)

    def clashes(self):
        """Pairs of solid things that stand in each other by more than a thumb, each with how deep."""
        boxes = list(self.boxes())
        found = []
        for i, (a, ca, ha) in enumerate(boxes):
            for b, cb, hb in boxes[i + 1:]:
                deep = overlap(ca, ha, cb, hb)
                if deep > THUMB:
                    found.append([a, b, round(deep)])
        return sorted(found, key=lambda c: -c[2])[:20]

    def trace(self, start, end, without=()):
        """How far, where, which way the face looks, and whose it is."""
        hit = unreal.SystemLibrary.line_trace_single(self.level(), start, end, unreal.TraceTypeQuery.TRACE_TYPE_QUERY1, True, list(without), unreal.DrawDebugTrace.NONE, True)
        if not hit:
            return None
        facts = hit.to_tuple()
        return facts[3], facts[5], facts[7], facts[9]

    def blocked(self, actor, foot, yaw):
        """Would it stand in something? Asked with a box a little smaller than the thing, turned as it is."""
        mesh = getattr(actor, "static_mesh_component", None) and actor.static_mesh_component.get_editor_property("static_mesh")
        if not mesh:
            return False
        box, scale = mesh.get_bounding_box(), actor.get_actor_scale3d()
        half = (box.max - box.min) / 2
        half = unreal.Vector(max(1, half.x * scale.x * 0.92), max(1, half.y * scale.y * 0.92), max(1, half.z * scale.z - 3))
        middle = foot + unreal.Vector(0, 0, half.z + 5)
        turn = unreal.Rotator(pitch=0, yaw=yaw, roll=0)
        return bool(unreal.SystemLibrary.box_trace_single(self.level(), middle, middle + unreal.Vector(0, 0, 0.5), half, turn, unreal.TraceTypeQuery.TRACE_TYPE_QUERY1, True, [actor], unreal.DrawDebugTrace.NONE, True))

    def level(self):
        return unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()

    def step_aside(self, name):
        """Something new that came to stand in another thing on the same floor goes to the nearest free place beside it. Says where, or nothing."""
        actor, piece = self.actors[name], self.done[name]
        boxes = {n: (c, h) for n, c, h in self.boxes()}
        if name not in boxes or piece.get("loose"):
            return None
        centre, half = boxes.pop(name)
        beside = [n for n, (c, h) in boxes.items() if overlap(centre, half, c, h) > THUMB and abs((c[2] - h[2]) - (centre[2] - half[2])) < 5]
        if not beside:
            return None
        found = self.foot(actor, piece)
        foot = unreal.Vector(*found["at"])
        up = unreal.Vector(0, 0, 15)
        past = [actor, *(self.actors[n] for n in beside)]
        for far in range(10, 310, 10):
            for way in range(16):
                step = unreal.Vector(math.cos(way * math.pi / 8) * far, math.sin(way * math.pi / 8) * far, 0)
                spot = foot + step
                there = (centre[0] + step.x, centre[1] + step.y, centre[2])
                if any(overlap(there, half, c, h) > 0 for c, h in boxes.values()) or self.blocked(actor, spot, found["turn"][1]):
                    continue
                floor = self.trace(spot + up, spot - up, [actor])
                if floor and abs(floor[1].z - foot.z) < 5 and not self.trace(foot + up, spot + up, past):
                    self.stand(actor, {**piece, "at": [spot.x, spot.y, spot.z]})
                    return self.foot(actor, piece)
        return None


THUMB = 8  # cm


def overlap(ca, ha, cb, hb):
    return min(x + y - abs(p - q) for x, y, p, q in zip(ha, hb, ca, cb))


# ---------------------------------------------------------------- the hand


class Hand:
    """Carries one thing the way a hand would: it stands on what is under it, and does not go into what is beside it."""

    LARGE = 800  # cm: walls and floors are picked, but a finger does not drag them away

    def __init__(self, world, view, finger):
        self.world, self.view = world, view
        self.actor = self.name = None
        start, ray = self.ray(finger["x"], finger["y"])
        hit = world.trace(start, start + ray * 200000)
        by_path = {a.get_path_name(): n for n, a in world.actors.items()}
        far = hit[0] if hit else 200000
        # Lamps and the start have no body. The nearest to the finger counts, when nothing stands in front of it.
        near = 0.02
        for name, actor in world.actors.items():
            if world.done[name]["what"] in ("light", "start"):
                to = actor.get_actor_location() - start
                off = (to / max(1.0, to.length()) - ray).length()
                if off < near and to.length() < far + 60:
                    near, self.name = off, name
        self.name = self.name or (by_path.get(hit[3].get_path_name()) if hit and hit[3] else None)
        if not self.name:
            return
        self.actor, self.piece = world.actors[self.name], world.done[self.name]
        foot = world.foot(self.actor, self.piece)
        self.at, self.yaw = unreal.Vector(*foot["at"]), foot["turn"][1]
        self.turn = foot["turn"]
        self.floats = self.piece["what"] == "light"
        self.above = 0.0 if self.floats else self.at.z - self.under(self.at)
        if abs(self.above) < 3:
            self.above = 0.0
        self.half = self.actor.get_actor_bounds(False)[1]
        self.fixed = max(self.half.x, self.half.y) * 2 > self.LARGE
        on = self.screen(self.at)
        self.off = (on[0] - finger["x"], on[1] - finger["y"]) if on else (0, 0)
        self.first = (finger["x"], finger["y"])
        self.moved = False
        self.stuck = self.blocked(self.at)

    def eye(self):
        at, turn = self.view.get_level_viewport_camera_info()
        return at, turn.get_forward_vector(), turn.get_right_vector(), turn.get_up_vector()

    # The picture is 16:9 and as wide as the viewport's angle of 90 degrees.
    def ray(self, x, y):
        at, ahead, right, up = self.eye()
        way = ahead + right * (2 * x - 1) + up * ((1 - 2 * y) * 9 / 16)
        return at, way / way.length()

    def screen(self, point):
        at, ahead, right, up = self.eye()
        to = point - at
        deep = to.dot(ahead)
        return ((to.dot(right) / deep + 1) / 2, (1 - to.dot(up) / deep * 16 / 9) / 2) if deep > 1 else None

    def under(self, point):
        hit = self.world.trace(point + unreal.Vector(0, 0, 20), point - unreal.Vector(0, 0, 100000), [self.actor])
        return hit[1].z if hit else point.z

    def blocked(self, foot):
        return self.world.blocked(self.actor, foot, self.yaw)

    def carry(self, finger):
        turned, lift = finger.get("turn", 0), finger.get("lift", 0)
        self.moved = self.moved or math.dist(self.first, (finger["x"], finger["y"])) > 0.004
        if not (self.moved or turned or lift):
            return  # a click is no move
        spot = self.at
        if self.moved and not self.fixed:
            start, ray = self.ray(finger["x"] + self.off[0], finger["y"] + self.off[1])
            hit = None if self.floats else self.world.trace(start, start + ray * 20000, [self.actor])
            if hit:
                spot, face = hit[1], hit[2]
                if face.z < 0.5:  # a wall: in front of it, down on the floor
                    spot = spot + face * (min(self.half.x, self.half.y) + 1)
                spot = unreal.Vector(spot.x, spot.y, self.under(spot))
            elif abs(ray.z) > 0.02 and 0 < (self.at.z - start.z) / ray.z < 20000:
                spot = start + ray * ((self.at.z - start.z) / ray.z)
            else:
                return
            spot.z += self.above
        spot = unreal.Vector(spot.x, spot.y, spot.z + lift)
        yaw = self.turn[1] + turned
        self.yaw = yaw
        if not self.stuck and self.blocked(spot):
            return  # it waits where there was room last
        piece = {**self.piece, "at": [spot.x, spot.y, spot.z], "turn": [self.turn[0], yaw, self.turn[2]]}
        self.world.stand(self.actor, piece)


# ---------------------------------------------------------------- the desk


class Desk(desk.Desk):
    def __init__(self, room):
        super().__init__(room)
        self.name = os.path.basename(self.out)
        self.levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        self.view = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
        self.world = self.camera = None
        self.picked, self.hands, self.turned = None, 0, {}
        self.hand, self.finger, self.asked = None, 0, None
        self.looked, self.filled, self.looking_for = None, {}, 0
        self.unsaved = False
        self.playing, self.before_play = False, None
        self.played, self.ways = False, None  # a mission is played here, and where people can walk
        self.ways_pending = False
        self.ready_after_save = None
        self.missing_exhausted = set()
        self.new = set()  # what came since the place was opened, and has not found its place yet

    def work(self):
        self.say("working", "stage")
        eye = yield from enter(self.name)
        try:
            self.let_somebody_walk()
            self.world = World(os.path.join(os.path.dirname(os.path.dirname(self.recipe_path)), "Scans"))
            yield from self.turns()
            if self.levels.is_in_play_in_editor():
                self.levels.editor_request_end_play()
                while self.levels.is_in_play_in_editor():
                    yield
            self.keep()
        finally:
            if self.levels.is_in_play_in_editor():
                self.levels.editor_request_end_play()
            see(eye)

    def lay_ways(self):
        """A generator: where a mission is played in this place, people have to find their way in it."""
        land = next((p for p in self.recipe["pieces"] if p["what"] == "land"), None)
        half = [land["size"][0] / 2 + 6000, land["size"][1] / 2 + 6000] if land else [10_000, 10_000]
        middle = land["at"] if land else [0, 0, 0]
        if self.ways:
            self.world.stage.destroy_actor(self.ways)
        ground = self.ways = self.world.put("NavMeshBoundsVolume", "ways")
        ground.set_actor_location(unreal.Vector(middle[0], middle[1], middle[2] + 600), False, True)
        ground.set_actor_scale3d(unreal.Vector(half[0] / 100, half[1] / 100, 12))
        world, ways = self.view.get_editor_world(), unreal.NavigationSystemV1
        # The engine makes the map of the ways in its own time, and a new place has none yet: without one, the order to lay the ways does nothing and says nothing.
        maps = unreal.GameplayStatics.get_all_actors_of_class
        until, asked = time.time() + WAYS_S, 0
        while not maps(world, unreal.RecastNavMesh) or ways.is_navigation_being_built_or_locked(world):  # it is locked for a while after a level was opened
            if time.time() > until:
                raise RuntimeError("Unreal made no map of the ways people walk.")
            if time.time() > asked:
                ways.get_navigation_system(world).on_navigation_bounds_updated(ground)
                asked = time.time() + 2
            yield from wait(5)
        unreal.SystemLibrary.execute_console_command(world, "RebuildNavigation")
        yield from wait(10)
        while ways.is_navigation_being_built_or_locked(world):
            yield
        self.walk_through(world)

    def walk_through(self, world):
        """A place where nobody can walk is told of now, and not after an hour of trials."""
        start = next((p for p in self.recipe["pieces"] if p["what"] == "start"), None)
        houses = [p for p in self.recipe["pieces"] if p["what"] == "house" and p["drawing"]["floors"]]
        if not start or not houses:
            return
        # A bed or a pool may fill the middle of a floor: a house is reached where any part of it is.
        def parts(house):
            turn = unreal.Rotator(yaw=house["turn"][1])
            for floor in house["drawing"]["floors"]:
                for x, y in ((0, 0), (0.35, 0.35), (-0.35, 0.35), (0.35, -0.35), (-0.35, -0.35)):
                    at = unreal.MathLibrary.greater_greater_vector_rotator(unreal.Vector(floor["at"][0] + x * floor["size"][0], floor["at"][1] + y * floor["size"][1], floor["top"]), turn)
                    yield [house["at"][0] + at.x, house["at"][1] + at.y, house["at"][2] + at.z]
        missed = [p["id"] for p in houses if not any(self.on_foot(world, start["at"], at) for at in parts(p))]
        self.log.append(f"on foot from the start: {len(houses) - len(missed)} of {len(houses)} houses" + (f", not {', '.join(missed)}" if missed else ""))
        if len(missed) == len(houses):
            raise RuntimeError("Nobody can walk from the start to any house.")

    def on_foot(self, world, here, there):
        path = unreal.NavigationSystemV1.find_path_to_location_synchronously(world, unreal.Vector(*here), unreal.Vector(*there))
        points = path.path_points if path and path.is_valid() else []
        # What the engine calls a part of a way is not always one: what counts is where it ends.
        return bool(points) and not path.is_partial() and math.hypot(points[-1].x - there[0], points[-1].y - there[1]) < 120

    def let_somebody_walk(self):
        unreal.AssetRegistryHelpers.get_asset_registry().scan_paths_synchronous(["/Game/ThirdPerson", "/Game/Characters", "/Game/Input"])
        unreal.get_default_object(unreal.LevelEditorPlaySettings).set_editor_property("game_gets_mouse_control", True)  # keys go to the game from the start
        settings = self.view.get_editor_world().get_world_settings()
        self.played = os.path.exists(os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_content_dir()), "Zoawu", "Play", self.name + ".json"))
        mission = unreal.load_class(None, "/Script/ZoawuPlay.ZwGame") if self.played else None
        if mission:
            settings.set_editor_property("default_game_mode", mission)
            return
        player = unreal.EditorAssetLibrary.load_blueprint_class(PLAYER) if unreal.EditorAssetLibrary.does_asset_exist(PLAYER) else None
        if player and not settings.get_editor_property("default_game_mode"):
            settings.set_editor_property("default_game_mode", player)

    def turn(self):
        recipe = self.news(self.recipe_path)
        if recipe:
            yield from self.build(recipe)
        elif (self.ways_pending and not self.levels.is_in_play_in_editor()) or ((self.world.owed - self.missing_exhausted) and time.time() > self.looking_for):
            yield from self.build(self.recipe)
            self.looking_for = time.time() + 0.5
        elif self.ready_after_save and not self.levels.is_in_play_in_editor():
            self.keep()
        if not self.wanted():
            return
        asked = self.news(self.asks)
        if asked:
            yield from self.answer(asked)
        played, self.playing = self.playing, self.levels.is_in_play_in_editor()
        if self.before_play and played and not self.playing:
            self.view.set_level_viewport_camera_info(*self.before_play)  # the game leaves the camera where the player was
        if self.card.get("playing") != self.playing:
            self.say(self.card.get("status", "ready"), playing=self.playing)
        if not self.playing:
            self.watch_hands()
        if self.unsaved and not self.playing and (played or time.time() - self.quiet > 20):
            self.keep()

    def build(self, recipe):
        started, first, same = time.time(), self.recipe is None, recipe == self.recipe
        self.ways_pending = False
        self.ready_after_save = None
        if not same:
            self.missing_exhausted = set()
            self.card.pop("missing", None)
            self.card.pop("missing_retries", None)
        if first or recipe["sky"] != self.recipe["sky"]:
            self.world.sky(recipe["sky"])
        count = len(recipe["pieces"])
        if not first:
            self.new |= {p["id"] for p in recipe["pieces"]} - {p["id"] for p in self.recipe["pieces"]}
        self.recipe = recipe
        shown = time.time()
        with closing(self.world.build(recipe)) as building:
            for n, name in building:
                if time.time() - shown > 0.05:
                    self.say("working", name, built=[n + 1, count], owed=sorted(self.world.owed))
                    yield
                    shown = time.time()
                    if self.stirred() and self.changed(self.recipe_path):
                        return  # something newer is wanted already
        self.unsaved = True
        if first:
            self.look(recipe.get("view") or {"at": [-600, -600, 260], "to": [0, 0, 120]})
        self.turned = {}
        self.log.append(f"built {count} pieces: {time.time() - started:.2f} s")
        moved = {}
        for name in sorted(self.new - self.world.owed):
            self.new.discard(name)
            place = name in self.world.actors and self.world.step_aside(name)
            if place:
                moved[name] = place
        missing = sorted(p["id"] for p in recipe["pieces"] if p["what"] == "asset" and p["id"] not in self.world.actors)
        missing_retries = self.card.get("missing_retries", 0) + 1 if missing and same and missing == self.card.get("missing") else 0
        self.missing_exhausted = set(missing) if missing and missing_retries >= MESH_RETRIES else set()
        ways = self.played and not self.world.owed and not missing
        hands = self.by_hand(moved, [])
        ready = dict(ways=ways, owed=sorted(self.world.owed), missing=missing, missing_retries=missing_retries, clashes=self.world.clashes(), built=[count, count], **hands)
        if ways:
            self.say("working", "ways", ways=False, missing=missing, **hands)
            if self.levels.is_in_play_in_editor():
                self.ways_pending = True
                return
            yield from self.lay_ways()
            self.log.append(f"ways laid: {time.time() - started:.2f} s")
            self.ready_after_save = ready
            self.keep()
        else:
            self.looking_for = time.time() + 0.5
            self.say("ready", **ready)

    def look(self, view):
        at, to = unreal.Vector(*view["at"]), unreal.Vector(*view["to"])
        self.levels.eject_pilot_level_actor()
        self.view.set_level_viewport_camera_info(at, unreal.MathLibrary.find_look_at_rotation(at, to))

    def answer(self, asked):
        before, self.desk = self.desk or {}, asked
        select = asked.get("select")
        if select is not None and select != self.picked:
            actors = [self.world.actors[n] for n in select if n in self.world.actors]
            self.world.stage.set_selected_level_actors(actors)
            self.picked = select
        finger = asked.get("hand")
        if finger and finger["number"] != self.finger and not self.playing:
            self.finger = finger["number"]
            self.touch(finger)
        look = asked.get("look")
        if look and look != self.looked:
            self.looked = look
            actor = self.world.actors.get(look.get("piece"))
            if actor:
                centre, half = actor.get_actor_bounds(False)
                here, turn = self.view.get_level_viewport_camera_info()
                far = max(120, 2.6 * math.sqrt(half.x**2 + half.y**2 + half.z**2))
                ahead = turn.get_forward_vector()
                at = [centre.x - ahead.x * far, centre.y - ahead.y * far, max(centre.z - ahead.z * far, 20)]
                self.look({"at": at, "to": [centre.x, centre.y, centre.z]})
            elif "at" in look:
                self.look(look)
        if asked.get("apart", 0) != before.get("apart", 0):
            self.move_apart()
        if asked.get("play", False) != before.get("play", False):
            if asked.get("play"):
                self.before_play = self.view.get_level_viewport_camera_info()
                self.levels.editor_request_begin_play()
            else:
                self.levels.editor_request_end_play()
            yield from wait(3)
        for name, number in asked.get("make", {}).items():
            if self.filled.get(name) != number:
                self.filled[name] = number
                shot = next((s for s in self.recipe.get("shots", []) if s["name"] == name), None)
                if shot:
                    yield from self.shoot(shot)

    def move_apart(self):
        moved = {}
        for a, b, _ in self.world.clashes():
            # The smaller one makes way, and the other when there is no room for it.
            for name in sorted((a, b), key=lambda n: math.prod(self.world.actors[n].get_actor_bounds(False)[1].to_tuple())):
                place = self.world.step_aside(name)
                if place:
                    moved[name] = place
                    break
        self.say("ready", clashes=self.world.clashes(), **self.by_hand(moved, []))

    def shoot(self, shot):
        self.say("working", shot["name"])
        back = self.view.get_level_viewport_camera_info()
        camera = self.world.put("CineCameraActor", "camera")
        at, to = unreal.Vector(*shot["at"]), unreal.Vector(*shot["to"])
        camera.set_actor_location_and_rotation(at, unreal.MathLibrary.find_look_at_rotation(at, to), False, True)
        lens = camera.get_cine_camera_component()
        lens.current_focal_length = shot.get("lens", 35.0)
        lens.current_aperture = shot.get("aperture", 5.6)
        focus = lens.focus_settings
        focus.focus_method = unreal.CameraFocusMethod.MANUAL
        focus.manual_focus_distance = math.dist(shot["at"], shot["to"])
        lens.focus_settings = focus
        try:
            yield from self.photograph(camera, os.path.join(self.out, shot["name"] + ".png"), shot.get("size", [1920, 1080]))
        finally:
            self.levels.eject_pilot_level_actor()
            self.world.stage.destroy_actor(camera)
            self.view.set_level_viewport_camera_info(*back)
        self.say("ready")

    # ---- a finger in the picture

    def touch(self, finger):
        """Press takes hold of what is under the finger, a move carries it along over whatever is there, up lets go.
        Ask only picks it, for the menu: one of several that are picked leaves them picked."""
        if finger["phase"] == "ask":
            under = Hand(self.world, self.view, finger).actor
            if not under or under not in self.world.stage.get_selected_level_actors():
                self.world.stage.set_selected_level_actors([under] if under else [])
            self.asked = finger["number"]
            return
        if finger["phase"] == "down" or not self.hand:
            if finger["phase"] != "up":
                self.hand = Hand(self.world, self.view, finger)
                self.world.stage.set_selected_level_actors([self.hand.actor] if self.hand.actor else [])
        if self.hand and self.hand.actor and finger["phase"] != "down":
            self.hand.carry(finger)
        if finger["phase"] == "up":
            self.hand = None

    def watch_hands(self):
        """What the person did in the picture itself: picked something, moved it, or took it away."""
        by_actor = {a.get_path_name(): n for n, a in self.world.actors.items() if unreal.SystemLibrary.is_valid(a)}
        picked = sorted(by_actor[a.get_path_name()] for a in self.world.stage.get_selected_level_actors() if a.get_path_name() in by_actor)
        facts = {}
        if picked != sorted(self.picked or []) or self.picked is None:
            self.picked = picked
            facts["picked"] = picked
        moved, gone = {}, [n for n, a in self.world.actors.items() if not unreal.SystemLibrary.is_valid(a)]
        for name in picked:
            piece = self.world.done.get(name)
            if not piece or "waits" in piece:
                continue
            now = self.world.foot(self.world.actors[name], piece)
            was = self.turned.setdefault(name, now)
            if now != was:
                self.turned[name] = now
                moved[name] = now
        for name in gone:
            self.world.drop(name)
        facts.update(self.by_hand(moved, gone))
        here, turn = self.view.get_level_viewport_camera_info()
        ahead = turn.get_forward_vector()
        eye = {"at": [round(here.x), round(here.y), round(here.z)], "to": [round(here.x + 300 * ahead.x), round(here.y + 300 * ahead.y), round(here.z + 300 * ahead.z)]}
        if eye != self.card.get("view"):
            facts["view"] = eye
        if self.asked != self.card.get("asked"):
            facts["asked"] = self.asked
        if facts:
            self.say(self.card.get("status") or "ready", **facts)

    def by_hand(self, moved, gone):
        """What the recipe has to hear of: it was done here, and not there."""
        if not (moved or gone):
            return {}
        self.world.held.update(dict.fromkeys(moved, time.time()))
        self.hands += 1
        self.quiet = time.time()
        self.unsaved = True
        return {"hands": {"number": self.hands, "moved": {**self.card.get("hands", {}).get("moved", {}), **moved} if self.fresh() else moved, "gone": gone}}

    def fresh(self):
        """Moves of the last moments travel together, so that none is lost between two looks of the Studio."""
        now, before = time.time(), getattr(self, "moved_at", 0)
        self.moved_at = now
        return now - before < 2

    def keep(self):
        if self.unsaved and not self.levels.is_in_play_in_editor():
            if not self.levels.save_current_level():
                raise RuntimeError(f"Unreal could not save the level {self.name}.")
            self.unsaved = False
        if self.ready_after_save and not self.unsaved:
            self.say("ready", **self.ready_after_save)
            self.ready_after_save = None
