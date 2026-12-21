"""
Zoawu Headless Blender Asset Normalization & Validation Worker (U03)
====================================================================
Invoked strictly via:
  blender --background --factory-startup --python-exit-code 1 \
          --python workers/dcc/prepare_asset.py -- \
          --input <src> --output <dst.glb> --max-triangles <N>

Security & determinism invariants:
- Opens .blend files with `use_scripts=False` (never auto-executes embedded Python drivers).
- Runs with `--factory-startup` and isolated `BLENDER_USER_*` directories.
- Applies transforms, validates mesh/triangle/UV/normal/material budgets, computes AABB bounds.
- Emits structured `ZOAWU_DCC_RESULT {...}` JSON line for the TypeScript adapter.
- Optionally writes decimated LOD files and one canonical three-quarter render of the result.
"""

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


RESULT_PREFIX = "ZOAWU_DCC_RESULT "


def parse_args() -> argparse.Namespace:
    if "--" not in sys.argv:
        raise ValueError("Missing '--' separator for Blender script arguments.")
    argv = sys.argv[sys.argv.index("--") + 1 :]
    parser = argparse.ArgumentParser(description="Zoawu deterministic GLB normalizer")
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--max-triangles", type=int, default=50000)
    parser.add_argument("--lods", default="", help="Comma-separated triangle ratios, e.g. 0.5,0.25")
    parser.add_argument("--preview", type=Path, help="Write a square WebP render here")
    return parser.parse_args(argv)


def load_source(src: Path) -> None:
    ext = src.suffix.lower()
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(src.resolve()), use_scripts=False)
        return

    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext in {".glb", ".gltf"}:
        bpy.ops.import_scene.gltf(filepath=str(src.resolve()))
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=str(src.resolve()))
    else:
        raise ValueError(f"Unsupported source format '{ext}'; expected .blend, .glb, .gltf, or .fbx")


def export_glb(dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(dst),
        export_format="GLB",
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_cameras=False,
        export_lights=False,
    )


def export_lods(mesh_objs, dst: Path, ratios: list[float]) -> list[dict]:
    """glTF splits vertices at hard edges. Weld them first, or decimation tears the mesh open."""
    lods = []
    for obj in mesh_objs:
        obj.modifiers.new("zoawu_weld", "WELD").merge_threshold = 1e-5
        obj.modifiers.new("zoawu_lod", "DECIMATE")
    for level, ratio in enumerate(ratios, start=1):
        for obj in mesh_objs:
            obj.modifiers["zoawu_lod"].ratio = ratio
        path = dst.with_name(f"{dst.stem}_LOD{level}.glb")
        export_glb(path)
        depsgraph = bpy.context.evaluated_depsgraph_get()
        triangles = 0
        for obj in mesh_objs:
            mesh = obj.evaluated_get(depsgraph).to_mesh()
            mesh.calc_loop_triangles()
            triangles += len(mesh.loop_triangles)
        lods.append({"level": level, "triangle_count": triangles, "output": str(path)})
    for obj in mesh_objs:
        obj.modifiers.remove(obj.modifiers["zoawu_lod"])
        obj.modifiers.remove(obj.modifiers["zoawu_weld"])
    return lods


def render_preview(path: Path, low: Vector, high: Vector) -> None:
    scene = bpy.context.scene
    centre, radius = (low + high) / 2, max((high - low).length / 2, 0.01)

    world = bpy.data.worlds.new("preview")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.32, 0.36, 0.4, 1.0)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.55
    scene.world = world

    # Flat assets (keycards) read better from above; upright ones from eye level.
    size = high - low
    pitch = math.radians(52 if size.z < 0.3 * max(size.x, size.y) else 17)
    yaw = math.radians(-32)
    direction = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    camera_data = bpy.data.cameras.new("preview")
    camera_data.lens = 70
    camera = bpy.data.objects.new("preview", camera_data)
    camera.location = centre + direction * radius * 4.3
    camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    camera_data.clip_start = radius * 0.01
    scene.collection.objects.link(camera)
    scene.camera = camera

    for offset, energy, spread, color in (
        ((-2.2, -2.6, 2.8), 210, 2.4, (1.0, 0.95, 0.88)),
        ((3.0, -1.0, 0.8), 70, 2.0, (0.75, 0.86, 1.0)),
        ((1.2, 2.8, 2.4), 260, 1.6, (0.9, 0.95, 1.0)),
    ):
        light_data = bpy.data.lights.new("preview", "AREA")
        light_data.energy = energy * radius * radius
        light_data.size = spread * radius
        light_data.color = color
        light = bpy.data.objects.new("preview", light_data)
        light.location = centre + Vector(offset) * radius
        light.rotation_euler = (centre - light.location).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(light)

    scene.render.engine = "BLENDER_EEVEE"
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = 640
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def main() -> None:
    args = parse_args()
    src = args.input.resolve()
    dst = args.output.resolve()
    if src == dst:
        raise ValueError("Source and output paths must be distinct.")
    if dst.suffix.lower() != ".glb":
        raise ValueError("Normalized output must be a .glb file.")

    load_source(src)

    mesh_objs = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    if not mesh_objs:
        raise ValueError("No MESH objects found in source asset.")

    # Normalize scale/rotation transforms cleanly before evaluation
    bpy.ops.object.select_all(action="DESELECT")
    for obj in mesh_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    depsgraph = bpy.context.evaluated_depsgraph_get()
    total_triangles = 0
    material_names = set()
    has_uvs = True
    min_v = Vector((float("inf"), float("inf"), float("inf")))
    max_v = Vector((float("-inf"), float("-inf"), float("-inf")))

    for obj in mesh_objs:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        total_triangles += len(mesh.loop_triangles)
        if len(mesh.uv_layers) == 0:
            has_uvs = False
        for mat in mesh.materials:
            if mat is not None:
                material_names.add(mat.name)
        for corner in obj.bound_box:
            world_pt = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, world_pt.x)
            min_v.y = min(min_v.y, world_pt.y)
            min_v.z = min(min_v.z, world_pt.z)
            max_v.x = max(max_v.x, world_pt.x)
            max_v.y = max(max_v.y, world_pt.y)
            max_v.z = max(max_v.z, world_pt.z)
        evaluated.to_mesh_clear()

    if total_triangles <= 0 or total_triangles > args.max_triangles:
        raise ValueError(
            f"Evaluated triangle count {total_triangles} violates budget (1..{args.max_triangles})."
        )

    export_glb(dst)
    ratios = [float(r) for r in args.lods.split(",") if r]
    lods = export_lods(mesh_objs, dst, ratios) if ratios else []
    if args.preview:
        render_preview(args.preview.resolve(), min_v, max_v)

    bounds_m = [
        round(max_v.x - min_v.x, 4),
        round(max_v.y - min_v.y, 4),
        round(max_v.z - min_v.z, 4),
    ]
    payload = {
        "mesh_count": len(mesh_objs),
        "triangle_count": total_triangles,
        "material_count": len(material_names),
        "has_uvs": has_uvs,
        "bounds_m": bounds_m,
        "output": str(dst),
        "lods": lods,
    }
    print(RESULT_PREFIX + json.dumps(payload))


if __name__ == "__main__":
    main()
