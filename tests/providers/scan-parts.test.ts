import { describe, expect, it } from "vitest";
import { assemble, partsOf, type Gltf } from "@zoawu/providers";

/** A unit cube around zero as eight corners; the nodes set it up. */
const corners = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((c) => [0, 1, 2].map((i) => ((c >> i) & 1 ? 0.5 : -0.5)));
const bin = Buffer.alloc(corners.length * 4 * 2);
corners.forEach((n, i) => {
  bin.writeFloatLE(n, i * 4);
  bin.writeFloatLE(i % 3 === 1 ? 1 : 0, 96 + i * 4); // every normal up
});
const gltf: Gltf = {
  scenes: [{ nodes: [0, 2, 3] }],
  nodes: [
    { name: "car", mesh: 0, scale: [2, 1, 4], translation: [0, 0.8, 0], children: [1] },
    { name: "wheel", mesh: 0, scale: [0.2, 0.6, 0.15], translation: [0.5, -0.5, 0.3] },
    { name: "bin_a", mesh: 0, translation: [5, 0.5, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
    { name: "bin_b", mesh: 0, scale: [0.5, 0.5, 0.5], translation: [7, 0.25, 0] },
  ],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 0 }] }],
  accessors: [
    { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
    { bufferView: 1, componentType: 5126, count: 8, type: "VEC3" },
  ],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: 96 },
    { buffer: 0, byteOffset: 96, byteLength: 96 },
  ],
  buffers: [{ uri: "a.bin", byteLength: bin.length }],
};

describe("the things in a scan file", () => {
  it("keeps bodies that touch together, and tells what stands apart", () => {
    expect(partsOf(gltf, [840, 400, 130])).toEqual([
      { name: "car", size: [220, 400, 130] },
      { name: "bin_a", size: [100, 100, 100] },
      { name: "bin_b", size: [50, 50, 50] },
    ]);
  });

  it("brings a file that is ten times too large to its real size", () => {
    expect(partsOf(gltf, [82.5, 40, 13])[0]!.size).toEqual([22, 40, 13]);
  });

  it("makes one mesh of each, with its foot in the middle at zero", () => {
    const made = assemble("set", gltf, bin, [840, 400, 130]);
    expect(made.gltf.meshes!.map((m) => [m.name, m.primitives.length])).toEqual([["set_000", 2], ["set_001", 1], ["set_002", 1]]);
    const boxes = made.gltf.meshes!.map((m) => made.gltf.accessors![m.primitives[0]!.attributes.POSITION!]!);
    expect(boxes[1]!.min!.map((n) => +n.toFixed(3))).toEqual([-0.5, 0, -0.5]);
    expect(boxes[2]!.max!.map((n) => +n.toFixed(3))).toEqual([0.25, 0.5, 0.25]);
    // The second thing lies on its side: what pointed up points to the left now.
    const normal = made.gltf.accessors![made.gltf.meshes![1]!.primitives[0]!.attributes.NORMAL!]!;
    const at = made.gltf.bufferViews![normal.bufferView]!.byteOffset!;
    expect([0, 4, 8].map((o) => Math.round(made.bin.readFloatLE(at + o)) + 0)).toEqual([-1, 0, 0]);
    expect(made.bin.length).toBe(made.gltf.buffers![0]!.byteLength);
  });
});
