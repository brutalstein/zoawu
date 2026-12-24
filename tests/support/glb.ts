/** Two cubes of a metre, three metres apart, as one .glb. */
export const twoCubes = () => cubesGlb([{ mesh: 0 }, { mesh: 0, translation: [3, 0, 0] }]);
export const cubeGlb = () => cubesGlb([{ mesh: 0 }]);

function cubesGlb(nodes: object[]): Buffer {
  const points = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((c) => [0, 1, 2].map((i) => ((c >> i) & 1 ? 0.5 : -0.5)));
  const bin = Buffer.alloc(96);
  points.forEach((n, i) => bin.writeFloatLE(n, i * 4));
  const text = JSON.stringify({
    asset: { version: "2.0" },
    scenes: [{ nodes: nodes.map((_, n) => n) }],
    nodes,
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }],
    bufferViews: [{ buffer: 0, byteLength: 96 }],
    buffers: [{ byteLength: 96 }],
  });
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const head = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
  return Buffer.concat([head(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), json, head(bin.length, 0x004e4942), bin]);
}
