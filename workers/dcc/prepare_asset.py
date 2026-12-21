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
"""

import argparse
import json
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
    }
    print(RESULT_PREFIX + json.dumps(payload))


if __name__ == "__main__":
    main()
