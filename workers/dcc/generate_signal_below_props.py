"""
Generates three distinct, game-ready 3D props (.blend) for the "Signal Below — Sector 01"
vertical slice inside headless Blender 5.x (zero external copyrighted assets):
  - door_security_01.blend    (1.2m x 0.16m x 2.3m bulkhead door)
  - power_terminal_01.blend   (0.8m x 0.5m x 1.5m control console)
  - keycard_access_01.blend   (0.18m x 0.12m x 0.02m glowing keycard)
"""

import argparse
import sys
from pathlib import Path

import bpy


def make_material(name: str, color: tuple[float, float, float, float], metallic: float, roughness: float):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
    return mat


def build_prop(kind: str, out_path: Path) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)

    if kind == "door_security_01":
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 1.15))
        obj = bpy.context.active_object
        obj.name = "SM_Door_Security_01"
        obj.scale = (1.2, 0.16, 2.3)
        obj.data.materials.append(make_material("M_BulkheadSteel", (0.16, 0.20, 0.25, 1.0), 0.8, 0.4))
    elif kind == "power_terminal_01":
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.75))
        obj = bpy.context.active_object
        obj.name = "SM_Power_Terminal_01"
        obj.scale = (0.8, 0.5, 1.5)
        obj.data.materials.append(make_material("M_TerminalChassis", (0.12, 0.14, 0.18, 1.0), 0.5, 0.55))
    elif kind == "keycard_access_01":
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.01))
        obj = bpy.context.active_object
        obj.name = "SM_Keycard_Access_01"
        obj.scale = (0.18, 0.12, 0.02)
        obj.data.materials.append(make_material("M_KeycardAccent", (0.95, 0.62, 0.12, 1.0), 0.2, 0.3))
    else:
        raise ValueError(f"Unknown prop kind: {kind}")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(out_path.resolve()))
    print(f"ZOAWU_PROP_GENERATED {kind} {out_path.resolve()}")


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :]
    parser = argparse.ArgumentParser()
    parser.add_argument("--prop", required=True)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args(argv)
    build_prop(args.prop, args.output)


if __name__ == "__main__":
    main()
