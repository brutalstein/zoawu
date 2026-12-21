"""
Zoawu Forge: parametric, game-ready prop generator for headless Blender 5.x.

  blender --background --factory-startup --python-exit-code 1 \
          --python workers/dcc/forge.py -- --spec spec.json --output model.glb

Every prop is original geometry assembled from `workers/dcc/kits.json`, shaded with procedural
edge wear and grime, then baked to one PBR atlas (base color, normal, occlusion/roughness/metal,
emission) so the engine receives a single mesh with a single material.
"""

import argparse
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

RESULT_PREFIX = "ZOAWU_FORGE_RESULT "
FRONT = -1.0  # props face Blender -Y, which glTF exports as +Z


def linear(hex_color: str) -> tuple[float, float, float, float]:
    channels = [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*[c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels], 1.0)


# ---------------------------------------------------------------- materials

BAKE_SOCKETS: dict[str, dict[str, bpy.types.NodeSocket]] = {}


def surface(name, color, metallic, rough, wear, seed, edge=0.012, stripes=None, emission=0.0):
    """Painted surface with chipped edges, cavity grime and roughness breakup."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    nodes, links = tree.nodes, tree.links
    bsdf = nodes["Principled BSDF"]

    def node(kind, **props):
        created = nodes.new(kind)
        for key, value in props.items():
            setattr(created, key, value)
        return created

    def math_node(op, a, b=None, clamp=False):
        created = node("ShaderNodeMath", operation=op, use_clamp=clamp)
        for index, value in enumerate((a, b)):
            if value is None:
                continue
            if isinstance(value, (int, float)):
                created.inputs[index].default_value = value
            else:
                links.new(value, created.inputs[index])
        return created.outputs[0]

    def mix(factor, a, b):
        created = node("ShaderNodeMix", data_type="RGBA")
        links.new(factor, created.inputs[0])
        for socket, value in ((created.inputs[6], a), (created.inputs[7], b)):
            if isinstance(value, tuple):
                socket.default_value = value
            else:
                links.new(value, socket)
        return created.outputs[2]

    def noise(scale, detail=6.0):
        created = node("ShaderNodeTexNoise", noise_dimensions="4D")
        created.inputs["W"].default_value = seed * 7.31
        created.inputs["Scale"].default_value = scale
        created.inputs["Detail"].default_value = detail
        links.new(coords.outputs["Object"], created.inputs["Vector"])
        return created.outputs[0]

    coords = node("ShaderNodeTexCoord")
    geometry = node("ShaderNodeNewGeometry")
    bevel = node("ShaderNodeBevel", samples=8)
    bevel.inputs["Radius"].default_value = edge
    links.new(bevel.outputs[0], bsdf.inputs["Normal"])

    # Edge mask: where the rounded normal leaves the face normal.
    facing = node("ShaderNodeVectorMath", operation="DOT_PRODUCT")
    links.new(bevel.outputs[0], facing.inputs[0])
    links.new(geometry.outputs["Normal"], facing.inputs[1])
    edge_mask = math_node("MULTIPLY", math_node("SUBTRACT", 1.0, facing.outputs["Value"]), 9.0, True)

    broad, fine = noise(3.2), noise(38.0, 3.0)
    chips = math_node("ADD", math_node("MULTIPLY", broad, 0.65), math_node("MULTIPLY", fine, 0.35))
    edge_wear = math_node(
        "MULTIPLY", math_node("SUBTRACT", math_node("ADD", edge_mask, chips), 1.32 - wear * 0.62), 7.0, True
    )
    patch_wear = math_node("MULTIPLY", math_node("SUBTRACT", chips, 0.70 - wear * 0.15), 16.0, True)
    wear_mask = math_node("MULTIPLY", math_node("MAXIMUM", edge_wear, patch_wear), 1.0 if wear > 0 else 0.0)

    cavity = node("ShaderNodeAmbientOcclusion", samples=16)
    cavity.inputs["Distance"].default_value = max(edge * 6, 0.02)
    grime = math_node(
        "MULTIPLY",
        math_node("ADD", math_node("MULTIPLY", math_node("SUBTRACT", 1.0, cavity.outputs["AO"]), 1.5), math_node("MULTIPLY", broad, 0.3)),
        0.25 + wear * 0.6,
        True,
    )

    paint = linear(color)
    if stripes:
        axes = node("ShaderNodeSeparateXYZ")
        links.new(coords.outputs["Object"], axes.inputs[0])
        phase = math_node("MULTIPLY", math_node("ADD", axes.outputs["X"], axes.outputs["Z"]), stripes)
        band = math_node("GREATER_THAN", math_node("FRACT", phase), 0.5)
        paint = mix(band, paint, (0.018, 0.02, 0.022, 1.0))

    tinted = mix(math_node("MULTIPLY", broad, 0.35), paint, tuple(c * 0.55 for c in linear(color)[:3]) + (1.0,))
    dirty = mix(grime, tinted, (0.022, 0.018, 0.014, 1.0))
    base = mix(wear_mask, dirty, (0.36, 0.35, 0.33, 1.0))
    rough_socket = math_node(
        "ADD", math_node("SUBTRACT", rough, math_node("MULTIPLY", wear_mask, 0.18)), math_node("MULTIPLY", math_node("SUBTRACT", fine, 0.5), 0.3), True
    )
    metal_socket = math_node("MAXIMUM", wear_mask, metallic)

    glow = node("ShaderNodeRGB")
    glow.outputs[0].default_value = tuple(c * emission for c in linear(color)[:3]) + (1.0,)

    links.new(base, bsdf.inputs["Base Color"])
    links.new(rough_socket, bsdf.inputs["Roughness"])
    links.new(metal_socket, bsdf.inputs["Metallic"])
    BAKE_SOCKETS[mat.name] = {
        "base": base if emission == 0 else glow.outputs[0],
        "rough": rough_socket,
        "metal": metal_socket if emission == 0 else math_node("ADD", 0.0, 0.0),
        "emit": glow.outputs[0],
    }
    return mat


# ----------------------------------------------------------------- geometry


class Builder:
    def __init__(self, size):
        self.size = size
        self.parts = []

    def add(self, mesh_fn, material, smooth=False):
        bm = bmesh.new()
        mesh_fn(bm)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new("part")
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(material)
        obj = bpy.data.objects.new("part", mesh)
        bpy.context.collection.objects.link(obj)
        if smooth:
            mesh.shade_smooth()
            mesh.set_sharp_from_angle(angle=math.radians(35))
        self.parts.append(obj)
        return obj

    def box(self, center, dims, material, chamfer=0.0, tilt=0.0):
        chamfer = min(chamfer, min(dims) * 0.4)

        def make(bm):
            bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=dims, verts=bm.verts)
            if chamfer > 0:
                bmesh.ops.bevel(bm, geom=bm.edges[:], offset=chamfer, segments=1, affect="EDGES")
            bmesh.ops.rotate(bm, matrix=Matrix.Rotation(tilt, 3, "X"), verts=bm.verts)
            bmesh.ops.translate(bm, vec=center, verts=bm.verts)

        return self.add(make, material)

    def cylinder(self, center, radius, length, material, axis="Z", sides=24, radius2=None):
        def make(bm):
            bmesh.ops.create_cone(
                bm, cap_ends=True, segments=sides, radius1=radius, radius2=radius if radius2 is None else radius2, depth=length
            )
            turn = {"X": Matrix.Rotation(math.pi / 2, 3, "Y"), "Y": Matrix.Rotation(math.pi / 2, 3, "X"), "Z": Matrix.Identity(3)}
            bmesh.ops.rotate(bm, matrix=turn[axis], verts=bm.verts)
            bmesh.ops.translate(bm, vec=center, verts=bm.verts)

        return self.add(make, material, smooth=True)

    def torus(self, center, major, minor, material, axis="Z", segments=28, ring=8):
        turn = {"X": Matrix.Rotation(math.pi / 2, 3, "Y"), "Y": Matrix.Rotation(math.pi / 2, 3, "X"), "Z": Matrix.Identity(3)}[axis]

        def make(bm):
            loops = []
            for i in range(segments):
                a = i / segments * math.tau
                loop = []
                for j in range(ring):
                    b = j / ring * math.tau
                    r = major + minor * math.cos(b)
                    point = Vector((r * math.cos(a), r * math.sin(a), minor * math.sin(b)))
                    loop.append(bm.verts.new(turn @ point + Vector(center)))
                loops.append(loop)
            for i in range(segments):
                here, after = loops[i], loops[(i + 1) % segments]
                for j in range(ring):
                    bm.faces.new((here[j], after[j], after[(j + 1) % ring], here[(j + 1) % ring]))

        return self.add(make, material, smooth=True)

    def extrude(self, profile, width, material):
        """Extrude a closed (y, z) profile along X, centred on x=0."""

        def make(bm):
            left = [bm.verts.new((-width / 2, y, z)) for y, z in profile]
            right = [bm.verts.new((width / 2, y, z)) for y, z in profile]
            bm.faces.new(left)
            bm.faces.new(right[::-1])
            for i in range(len(profile)):
                j = (i + 1) % len(profile)
                bm.faces.new((left[i], left[j], right[j], right[i]))

        return self.add(make, material)

    def bolts(self, points, radius, depth, material):
        for point in points:
            self.cylinder(point, radius, depth, material, axis="Y", sides=6)


def security_door(b, m):
    w, d, h = b.size
    f = FRONT * d / 2
    b.box((0, 0, h / 2), (w, d * 0.62, h), m["paint"], chamfer=min(w, h) * 0.012)
    rail = w * 0.1
    for side in (-1, 1):
        b.box((side * (w - rail) / 2, 0, h / 2), (rail, d, h), m["dark"], chamfer=0.012)
    for z in (rail / 2, h - rail / 2):
        b.box((0, 0, z), (w - 2 * rail, d, rail), m["dark"], chamfer=0.012)
    for face in (-1, 1):
        y = face * d * 0.31
        for z, height in ((h * 0.235, h * 0.24), (h * 0.80, h * 0.2)):
            b.box((0, y + face * 0.008, z), (w * 0.66, 0.03, height), m["paint"], chamfer=0.012)
            for k in (-1, 0, 1):
                b.box((k * w * 0.19, y + face * 0.026, z), (w * 0.035, 0.02, height * 0.78), m["dark"], chamfer=0.006)
        b.box((0, y + face * 0.012, h * 0.425), (w * 0.78, 0.03, h * 0.075), m["stripe"], chamfer=0.004)
        b.box((0, y + face * 0.012, h * 0.595), (w * 0.5, 0.05, h * 0.11), m["dark"], chamfer=0.014)
        b.box((0, y + face * 0.034, h * 0.595), (w * 0.4, 0.012, h * 0.055), m["glow"])
        b.bolts(
            [(sx * (w - rail) / 2, face * d / 2, h * t) for sx in (-1, 1) for t in (0.08, 0.29, 0.5, 0.71, 0.92)],
            0.018, 0.016, m["metal"],
        )
    b.torus((0, f - 0.02, h * 0.5), w * 0.085, 0.012, m["metal"], axis="Y", segments=20, ring=6)
    for turn in range(3):
        a = turn / 3 * math.pi
        bar = b.box((0, 0, 0), (w * 0.16, 0.014, 0.018), m["metal"])
        bar.data.transform(Matrix.Translation((0, f - 0.02, h * 0.5)) @ Matrix.Rotation(a, 4, "Y"))
    b.cylinder((0, f + 0.0, h * 0.5), 0.028, 0.06, m["metal"], axis="Y", sides=12)


def power_terminal(b, m):
    w, d, h = b.size
    back, front = d / 2, -d / 2
    b.extrude(
        [(back, 0), (front * 0.7, 0), (front * 0.7, h * 0.50), (front, h * 0.56), (front, h * 0.60), (front * 0.3, h * 0.70), (front * 0.05, h), (back, h)],
        w * 0.92, m["paint"],
    )
    for side in (-1, 1):
        b.extrude(
            [(back, 0), (front * 0.78, 0), (front * 0.78, h * 0.50), (front, h * 0.55), (front, h * 0.62), (front * 0.36, h * 0.72), (front * 0.12, h), (back, h)],
            w * 0.05, m["dark"],
        ).data.transform(Matrix.Translation((side * w * 0.475, 0, 0)))
    # Screen sits on the sloped back panel.
    lower, upper = Vector((0, front * 0.3, h * 0.70)), Vector((0, front * 0.05, h))
    slope, middle = upper - lower, (upper + lower) / 2
    tilt = math.atan2(slope.y, slope.z) * -1
    normal = Vector((0, -slope.z, slope.y)).normalized()
    b.box(middle + normal * 0.006, (w * 0.78, 0.03, slope.length * 0.82), m["dark"], chamfer=0.01, tilt=tilt)
    b.box(middle + normal * 0.024, (w * 0.68, 0.008, slope.length * 0.64), m["screen"], tilt=tilt)
    for row in range(4):
        offset = (0.24 - row * 0.15) * slope.length
        length = (0.5, 0.34, 0.44, 0.22)[row]
        at = middle + slope.normalized() * offset + normal * 0.03
        b.box((-(0.56 - length) * w / 2, at.y, at.z), (w * length, 0.004, 0.014), m["glow"], tilt=tilt)
    # Keyboard shelf.
    shelf_a, shelf_b = Vector((0, front, h * 0.60)), Vector((0, front * 0.3, h * 0.70))
    run = shelf_b - shelf_a
    shelf_tilt = math.atan2(run.z, run.y)
    up = Vector((0, -run.z, run.y)).normalized()
    for row in range(3):
        for col in range(9):
            at = shelf_a + run * (0.25 + row * 0.2) + up * 0.008
            key = m["accent"] if (row, col) == (0, 8) else m["dark"]
            b.box(((col - 4) * w * 0.066 - w * 0.08, at.y, at.z), (w * 0.052, run.length * 0.15, 0.016), key, tilt=shelf_tilt)
    knob = shelf_a + run * 0.45 + up * 0.012
    b.cylinder((w * 0.36, knob.y, knob.z), 0.034, 0.03, m["accent"], sides=16)
    # Service hatch, vents and cable run.
    hatch_y = front * 0.7
    b.box((0, hatch_y - 0.008, h * 0.27), (w * 0.62, 0.024, h * 0.36), m["paint"], chamfer=0.01)
    for k in range(6):
        b.box((0, hatch_y - 0.024, h * (0.17 + k * 0.032)), (w * 0.42, 0.014, h * 0.014), m["dark"])
    b.box((0, hatch_y - 0.022, h * 0.405), (w * 0.42, 0.01, h * 0.03), m["stripe"])
    b.bolts([(sx * w * 0.27, hatch_y - 0.024, h * z) for sx in (-1, 1) for z in (0.115, 0.425)], 0.014, 0.012, m["metal"])
    b.box((0, hatch_y * 0.55, 0.02), (w, d * 0.62, 0.04), m["dark"], chamfer=0.008)
    for side in (-1, 1):
        b.cylinder((side * w * 0.3, back - 0.03, h * 0.5), 0.022, h * 0.96, m["metal"], sides=10)


def access_keycard(b, m):
    w, d, h = b.size  # lies flat: width, depth, thickness
    corner = d * 0.11

    def slab(bm):
        points = []
        for cx, cy, start in ((1, 1, 0), (-1, 1, 1), (-1, -1, 2), (1, -1, 3)):
            for step in range(4):
                a = (start + step / 3) * math.pi / 2
                points.append((cx * (w / 2 - corner) + corner * math.cos(a), cy * (d / 2 - corner) + corner * math.sin(a)))
        low = [bm.verts.new((x, y, 0)) for x, y in points]
        high = [bm.verts.new((x, y, h * 0.7)) for x, y in points]
        bm.faces.new(low[::-1])
        bm.faces.new(high)
        for i in range(len(points)):
            j = (i + 1) % len(points)
            bm.faces.new((low[i], low[j], high[j], high[i]))

    b.add(slab, m["paint"], smooth=True)
    top = h * 0.7
    b.box((0, d * 0.33, top), (w * 0.97, d * 0.16, h * 0.12), m["accent"])
    b.box((-w * 0.28, -d * 0.08, top), (w * 0.2, d * 0.24, h * 0.22), m["metal"], chamfer=h * 0.05)
    for k in (-1, 0, 1):
        b.box((-w * 0.28, -d * 0.08 + k * d * 0.07, top + h * 0.11), (w * 0.17, d * 0.012, h * 0.06), m["dark"])
    b.box((w * 0.14, d * 0.06, top), (w * 0.42, d * 0.05, h * 0.1), m["dark"])
    b.box((w * 0.07, -d * 0.06, top), (w * 0.28, d * 0.03, h * 0.1), m["dark"])
    b.box((w * 0.03, -d * 0.14, top), (w * 0.2, d * 0.03, h * 0.1), m["dark"])
    b.box((0, -d * 0.36, top), (w * 0.88, d * 0.05, h * 0.25), m["glow"])
    b.torus((w * 0.4, d * 0.33, top + h * 0.05), d * 0.05, h * 0.16, m["metal"], segments=14, ring=6)


def supply_crate(b, m):
    w, d, h = b.size
    edge = min(w, d, h) * 0.12
    b.box((0, 0, h * 0.42), (w * 0.94, d * 0.92, h * 0.74), m["paint"], chamfer=0.012)
    b.box((0, 0, h * 0.89), (w, d, h * 0.16), m["paint"], chamfer=0.022)
    b.box((0, 0, h * 0.80), (w * 0.97, d * 0.96, h * 0.03), m["dark"])
    for sx in (-1, 1):
        for sy in (-1, 1):
            b.box((sx * (w - edge) / 2, sy * (d - edge) / 2, h * 0.40), (edge, edge, h * 0.78), m["dark"], chamfer=0.012)
            b.box((sx * (w - edge) / 2, sy * (d - edge) / 2, h * 0.92), (edge * 1.04, edge * 1.04, h * 0.17), m["metal"], chamfer=0.012)
    for sx in (-1, 1):
        b.box((sx * w * 0.3, 0, 0.02), (w * 0.12, d * 0.9, 0.05), m["dark"], chamfer=0.006)
    for face in (-1, 1):
        y = face * d * 0.46
        for k in (-1, 0, 1):
            b.box((k * w * 0.25, y, h * 0.42), (w * 0.035, 0.03, h * 0.6), m["paint"], chamfer=0.006)
        for sx in (-1, 1):
            b.box((sx * w * 0.25, face * d * 0.5, h * 0.79), (w * 0.1, 0.03, h * 0.17), m["metal"], chamfer=0.006)
            b.box((sx * w * 0.25, face * (d * 0.5 + 0.018), h * 0.75), (w * 0.05, 0.02, h * 0.06), m["accent"], chamfer=0.004)
        b.box((w * 0.125, y + face * 0.006, h * 0.44), (w * 0.17, 0.012, h * 0.2), m["accent"])
        b.box((-w * 0.125, y + face * 0.006, h * 0.44), (w * 0.17, 0.012, h * 0.1), m["stripe"])
        x = face * w * 0.47
        b.box((x, 0, h * 0.5), (0.03, d * 0.42, h * 0.2), m["dark"], chamfer=0.01)
        b.cylinder((x + face * 0.028, 0, h * 0.53), 0.014, d * 0.3, m["metal"], axis="Y", sides=10)


def fuel_barrel(b, m):
    w, d, h = b.size
    r = min(w, d) / 2
    # Two bodies, none under the bands: hidden faces bake black and poke through in low LODs.
    for low, high in ((0.015, 0.4), (0.55, 0.985)):
        b.cylinder((0, 0, h * (low + high) / 2), r * 0.93, h * (high - low), m["paint"], sides=32)
    for z in (0.015, 0.985):
        b.torus((0, 0, h * z), r * 0.95, r * 0.045, m["dark"], segments=32, ring=6)
    for z in (0.335, 0.665):
        b.torus((0, 0, h * z), r * 0.93, r * 0.055, m["paint"], segments=32, ring=6)
    b.cylinder((0, 0, h * 0.5), r * 0.95, h * 0.11, m["accent"], sides=32)
    b.cylinder((0, 0, h * 0.42), r * 0.95, h * 0.045, m["stripe"], sides=32)
    b.cylinder((r * 0.5, 0, h * 0.99), r * 0.15, h * 0.03, m["metal"], sides=12)
    b.box((r * 0.5, 0, h * 1.005), (r * 0.22, r * 0.05, h * 0.02), m["metal"])
    b.cylinder((-r * 0.55, r * 0.1, h * 0.985), r * 0.08, h * 0.02, m["metal"], sides=10)


def bulkhead_light(b, m):
    w, d, h = b.size
    b.box((0, d * 0.42, h / 2), (w, d * 0.16, h), m["paint"], chamfer=0.014)
    b.box((0, d * 0.2, h / 2), (w * 0.86, d * 0.32, h * 0.8), m["dark"], chamfer=0.016)
    b.cylinder((0, -d * 0.08, h / 2), h * 0.29, w * 0.68, m["glow"], axis="X", sides=20)
    for side in (-1, 1):
        b.cylinder((side * w * 0.37, -d * 0.08, h / 2), h * 0.34, w * 0.07, m["paint"], axis="X", sides=20)
    for k in (-1, 0, 1):
        b.torus((k * w * 0.17, -d * 0.08, h / 2), h * 0.37, 0.006, m["metal"], axis="X", segments=20, ring=6)
    for z in (-1, 1):
        b.cylinder((0, -d * 0.08 - h * 0.26, h / 2 + z * h * 0.26), 0.006, w * 0.72, m["metal"], axis="X", sides=6)
    b.bolts([(sx * w * 0.44, d * 0.335, h * z) for sx in (-1, 1) for z in (0.14, 0.86)], 0.013, 0.014, m["metal"])
    b.cylinder((0, d * 0.42, h * 1.06), 0.02, h * 0.16, m["metal"], sides=10)


def valve_pipe(b, m):
    w, d, h = b.size
    r, y, z = h * 0.2, d * 0.18, h * 0.3
    b.cylinder((0, y, z), r, w, m["paint"], axis="X", sides=28)
    for t in (-0.485, -0.17, 0.17, 0.485):
        b.cylinder((t * w, y, z), r * 1.42, 0.035, m["dark"], axis="X", sides=28)
        for k in range(6):
            a = k / 6 * math.tau
            b.cylinder((t * w, y + math.cos(a) * r * 1.2, z + math.sin(a) * r * 1.2), 0.011, 0.062, m["metal"], axis="X", sides=6)
    b.cylinder((0, y, z), r * 1.3, w * 0.18, m["dark"], axis="X", sides=28)
    b.cylinder((0, y - r * 1.5, z), r * 0.42, r * 1.4, m["metal"], axis="Y", sides=16)
    hub = y - r * 2.2
    b.torus((0, hub, z), h * 0.27, 0.016, m["accent"], axis="Y", segments=28, ring=8)
    b.cylinder((0, hub, z), 0.03, 0.05, m["accent"], axis="Y", sides=12)
    for k in range(3):
        spoke = b.box((0, 0, 0), (h * 0.54, 0.014, 0.022), m["accent"])
        spoke.data.transform(Matrix.Translation((0, hub, z)) @ Matrix.Rotation(k / 3 * math.pi, 4, "Y"))
    b.cylinder((0, y, z + r * 1.7), 0.018, r * 1.2, m["metal"], sides=10)
    b.cylinder((0, y, z + r * 2.6), h * 0.12, 0.05, m["dark"], axis="Y", sides=20)
    b.cylinder((0, y - 0.03, z + r * 2.6), h * 0.095, 0.012, m["label"], axis="Y", sides=20)
    for side in (-1, 1):
        b.box((side * w * 0.33, y, z), (0.05, r * 2.5, r * 2.5), m["dark"], chamfer=0.01)
        b.box((side * w * 0.33, d * 0.47, z), (0.14, 0.03, h * 0.5), m["dark"], chamfer=0.008)
        b.box((side * w * 0.33, d * 0.4, z), (0.05, d * 0.14, r), m["dark"])


def wall_panel(b, m):
    w, d, h = b.size
    b.box((0, d * 0.2, h / 2), (w, d * 0.6, h), m["dark"])
    gap = 0.02
    y = -d * 0.18
    b.box((0, y, h * 0.15), (w - gap, d * 0.34, h * 0.28), m["paint"], chamfer=0.016)
    for side in (-1, 1):
        b.box((side * w * 0.25, y, h * 0.52), (w * 0.5 - gap, d * 0.3, h * 0.42), m["paint"], chamfer=0.016)
        b.box((side * w * 0.25, y - d * 0.13, h * 0.52), (w * 0.38, d * 0.12, h * 0.34), m["paint"], chamfer=0.012)
        b.bolts([(side * w * 0.25 + sx * w * 0.215, y - d * 0.15, h * z) for sx in (-1, 1) for z in (0.335, 0.705)], 0.016, 0.014, m["metal"])
    b.box((0, y, h * 0.885), (w - gap, d * 0.34, h * 0.21), m["paint"], chamfer=0.016)
    b.box((0, y - d * 0.1, h * 0.755), (w - gap, d * 0.18, 0.05), m["dark"])
    b.box((0, y - d * 0.17, h * 0.755), (w * 0.94, d * 0.06, 0.016), m["glow"])
    b.box((0, y - d * 0.17, h * 0.285), (w - gap, d * 0.03, 0.05), m["stripe"])
    for k in range(7):
        b.box((-w * 0.25, y - d * 0.17, h * (0.07 + k * 0.022)), (w * 0.34, d * 0.06, h * 0.009), m["dark"])
    b.cylinder((w * 0.3, y - d * 0.2, h * 0.885), 0.03, w * 0.34, m["metal"], axis="X", sides=12)
    b.box((0, y - d * 0.12, 0.05), (w - gap, d * 0.14, 0.1), m["dark"], chamfer=0.01)


KIT_BUILDERS = {
    fn.__name__: fn
    for fn in (security_door, power_terminal, access_keycard, supply_crate, fuel_barrel, bulkhead_light, valve_pipe, wall_panel)
}


# ------------------------------------------------------------------ baking


def use_gpu() -> str:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for backend in ("OPTIX", "CUDA", "HIP", "ONEAPI"):
        try:
            prefs.compute_device_type = backend
        except TypeError:
            continue
        prefs.get_devices()
        gpus = [d for d in prefs.devices if d.type == backend]
        if gpus:
            for device in prefs.devices:
                device.use = device.type == backend
            bpy.context.scene.cycles.device = "GPU"
            return backend
    return "CPU"


def bake_atlas(obj, px: int) -> bpy.types.Material:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    device = use_gpu()
    scene.cycles.use_denoising = False
    margin = max(4, px // 128)

    materials = list(obj.data.materials)
    targets, emitters = {}, {}
    for mat in materials:
        nodes = mat.node_tree.nodes
        targets[mat.name] = nodes.new("ShaderNodeTexImage")
        nodes.active = targets[mat.name]
        emitters[mat.name] = nodes.new("ShaderNodeEmission")

    def bake(channel, kind, samples, color=False):
        image = bpy.data.images.new(channel, px, px, float_buffer=False)
        image.colorspace_settings.name = "sRGB" if color else "Non-Color"
        for mat in materials:
            tree = mat.node_tree
            targets[mat.name].image = image
            output = tree.nodes["Material Output"].inputs["Surface"]
            if kind == "EMIT":
                tree.links.new(BAKE_SOCKETS[mat.name][channel], emitters[mat.name].inputs["Color"])
                tree.links.new(emitters[mat.name].outputs[0], output)
            else:
                tree.links.new(tree.nodes["Principled BSDF"].outputs[0], output)
        scene.cycles.samples = samples
        bpy.ops.object.bake(type=kind, margin=margin, use_clear=True)
        return image

    base = bake("base", "EMIT", 12, color=True)
    rough = bake("rough", "EMIT", 6)
    metal = bake("metal", "EMIT", 6)
    emit = bake("emit", "EMIT", 1, color=True)
    normal = bake("normal", "NORMAL", 12)
    occlusion = bake("occlusion", "AO", 32)

    def pixels(image):
        data = np.empty(px * px * 4, dtype=np.float32)
        image.pixels.foreach_get(data)
        return data.reshape(-1, 4)

    packed = pixels(occlusion)
    packed[:, 1] = pixels(rough)[:, 0]
    packed[:, 2] = pixels(metal)[:, 0]
    packed[:, 3] = 1.0
    orm = bpy.data.images.new("orm", px, px)
    orm.colorspace_settings.name = "Non-Color"
    orm.pixels.foreach_set(packed.ravel())
    orm.update()

    atlas = bpy.data.materials.new(f"M_{obj.name}")
    atlas.use_nodes = True
    nodes, links = atlas.node_tree.nodes, atlas.node_tree.links
    bsdf = nodes["Principled BSDF"]

    def texture(image):
        image.pack()
        created = nodes.new("ShaderNodeTexImage")
        created.image = image
        return created.outputs["Color"]

    links.new(texture(base), bsdf.inputs["Base Color"])
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(texture(orm), split.inputs[0])
    links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
    links.new(split.outputs["Blue"], bsdf.inputs["Metallic"])
    normal_map = nodes.new("ShaderNodeNormalMap")
    links.new(texture(normal), normal_map.inputs["Color"])
    links.new(normal_map.outputs[0], bsdf.inputs["Normal"])
    links.new(texture(emit), bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 1.0

    # The exporter reads occlusion from a node group with this exact name.
    group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
    group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    holder = nodes.new("ShaderNodeGroup")
    holder.node_tree = group
    links.new(split.outputs["Red"], holder.inputs["Occlusion"])

    obj.data.materials.clear()
    obj.data.materials.append(atlas)
    print(f"ZOAWU_FORGE_BAKED {px}px device={device}")
    return atlas


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--spec", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    spec = json.loads(args.spec.read_text(encoding="utf-8"))

    catalog = json.loads((Path(__file__).parent / "kits.json").read_text(encoding="utf-8"))
    kit = next(k for k in catalog["kits"] if k["id"] == spec["kit"])
    look = {**kit["defaults"], **spec}
    size = tuple(look.get("size_m", kit["size_m"]))
    wear, seed, px = float(look["wear"]), int(look.get("seed", 1)), int(look.get("texture_px", 1024))

    bpy.ops.wm.read_factory_settings(use_empty=True)
    edge = min(0.012, min(size) * 0.09)
    materials = {
        "paint": surface("paint", look["paint"], 0.0, 0.52, wear, seed, edge),
        "accent": surface("accent", look["accent"], 0.0, 0.5, wear, seed + 1, edge),
        "stripe": surface("stripe", look["accent"], 0.0, 0.55, wear, seed + 2, edge, stripes=9.0),
        "dark": surface("dark", "#2A2E31", 0.0, 0.62, wear * 0.8, seed + 3, edge),
        "metal": surface("metal", "#A9ABA8", 1.0, 0.38, wear * 0.4, seed + 4, edge),
        "label": surface("label", "#D8D6CC", 0.0, 0.5, wear * 0.5, seed + 5, edge),
        "screen": surface("screen", "#0E1614", 0.0, 0.2, 0.0, seed + 6, edge),
        "glow": surface("glow", look["glow"], 0.0, 0.4, 0.0, seed + 7, edge, emission=1.0),
    }

    builder = Builder(size)
    KIT_BUILDERS[kit["id"]](builder, materials)

    bpy.ops.object.select_all(action="DESELECT")
    for part in builder.parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = builder.parts[0]
    bpy.ops.object.join()
    obj = bpy.context.active_object
    obj.name = obj.data.name = f"SM_{kit['id']}"

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.003, correct_aspect=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    bake_atlas(obj, px)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(args.output.resolve()), export_format="GLB", export_image_format="JPEG", export_image_quality=90
    )
    print(RESULT_PREFIX + json.dumps({"kit": kit["id"], "triangle_count": len(obj.data.polygons), "texture_px": px}))


if __name__ == "__main__":
    main()
