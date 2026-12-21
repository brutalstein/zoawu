"""
Generates a clean, deterministic, game-ready 3D security door fixture (.blend)
inside headless Blender 5.x for live T2 DCC verification (zero external assets).

Usage:
  blender --background --factory-startup --python-exit-code 1 \
          --python workers/dcc/generate_fixture.py -- --output <out.blend>
"""

import argparse
import sys
from pathlib import Path

import bpy


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :]
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args(argv)

    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Build a meter-scale bulkhead door (1.1m wide, 0.14m thick, 2.2m tall)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 1.1))
    door = bpy.context.active_object
    door.name = "SM_Door_Security_01"
    door.scale = (1.1, 0.14, 2.2)

    # Create a clean PBR Principled BSDF material
    mat = bpy.data.materials.new(name="M_SecuritySteel")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (0.18, 0.22, 0.27, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.75
        bsdf.inputs["Roughness"].default_value = 0.42
    door.data.materials.append(mat)

    out = args.output.resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(out))
    print(f"ZOAWU_FIXTURE_CREATED {out}")


if __name__ == "__main__":
    main()
