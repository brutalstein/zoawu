# 3D generation, processing and optimization

## Candidate catalog

Access labels: L = local downloadable candidate, F = limited free web tier or trial candidate (verify), P = paid API candidate, M = manual/desktop workflow. These are not confirmed entitlements. Do not assume free website credits apply to API.

| Provider/model | Mode candidates | Role / integration source |
|---|---|---|
| Meshy | F/P | Text/image-to-3D, texture, rig/animation; https://docs.meshy.ai/en/api/pricing |
| Tripo | F/P | Text/image/multiview, PBR, retopo, rig; https://www.tripo3d.ai/ |
| Hyper3D Rodin | F/P | Detailed multi-view geometry/materials; https://hyper3d.ai/ |
| Microsoft TRELLIS / TRELLIS.2 | L | Image-conditioned 3D; inspect code and checkpoint license and GPU; https://github.com/microsoft/TRELLIS.2 |
| Tencent Hunyuan3D 2/2.1 | L/P candidate | Geometry + PBR; custom weight license, verify regional restrictions; https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1 |
| TripoSR | L | Fast single-image reconstruction, inspect weight rights; https://github.com/VAST-AI-Research/TripoSR |
| Stable Fast 3D / SPAR3D | L/P candidate | Fast reconstruction, Stability model terms; https://github.com/Stability-AI/stable-fast-3d |
| InstantMesh | L | Multi-view reconstruction; https://github.com/TencentARC/InstantMesh |
| Wonder3D | L | Multi-view normal/color reconstruction; https://github.com/xxlong0/Wonder3D |
| OpenLRM | L | Research image-to-3D; https://github.com/3DTopia/OpenLRM |
| Shap-E | L | Research text/image-to-3D baseline; https://github.com/openai/shap-e |
| Kaedim | P/M | Human-assisted/automated production services; https://www.kaedim3d.com/ |
| Sloyd | F/P/M | Parametric and AI asset creation; https://www.sloyd.ai/ |
| 3DFY.ai / 3DGenStudio / AssetFurnace | F/P/M candidates | Investigate current availability, official API and terms before shipping |
| Blender | L | GPL DCC, background Python processing; https://docs.blender.org/api/current/ |
| Houdini | F/P/M | Procedural geometry; Apprentice non-commercial restrictions, Indie/FX/Engine separate; https://www.sidefx.com/ |
| Maya / 3ds Max / ZBrush | P/M | Production DCC; official automation and license where supported; https://www.autodesk.com/ ; https://www.maxon.net/ |
| FreeCAD / OpenSCAD | L | Hard-surface parametric assets; https://www.freecad.org/ ; https://openscad.org/ |
| RealityCapture/RealityScan / Meshroom / COLMAP | L/P/M | Photogrammetry; verify commercial terms and camera data; https://www.realityscan.com/ ; https://alicevision.org/ ; https://colmap.github.io/ |

Prioritize primitives and approved library assets over generation. Use cloud for hero assets only if quality and budget justify it. For local models, pin model hash; TRELLIS.2 official requirements may be around 24 GB NVIDIA VRAM, but test the exact checkpoint, OS and optimized runner. Research models are not automatically commercially usable.

## Asset specification

Each asset request includes stable ID, semantic description, references, scale/dimensions, engine, static/skeletal type, silhouette, style, material regions, UV needs, collision mode, target triangle count, LOD strategy, texture size, animation requirements, license/commercial scope, budget and acceptance. Example: prop-door-A, 0.9 x 2.1 m, separate handle/hinge pivots, opaque worn metal PBR, collision convex, target 5k triangles LOD0 and 2k LOD1. These are example budgets, not universal constraints.

## Deterministic pipeline

1. Discover authorized asset; if absent generate multiview reference and raw mesh. Save source and provider response.
2. Quarantine; check MIME, archive size/path, checksum, parse mesh without executable content. Normalize axes, scale, origin and pivots.
3. Inspect manifoldness, loose geometry, degenerate faces, inverted normals, disconnected pieces, duplicate vertices, non-finite coordinates and boundary count. Repair only within spec; intentional open planes allowed.
4. Retopology: Blender modifiers, remesh/decimate with silhouette metrics; consider QuadriFlow/Instant Meshes or licensed professional tools. Preserve seams, skeleton weights and deformation topology. Do not decimate skeletal characters blindly.
5. UV unwrap and pack, check overlap except intentional mirrored/tiling zones, texel density, padding and lightmap channel when required. xatlas candidate (verify license) and Blender unwrap.
6. Bake high-to-low normal/AO, set PBR channels, resize textures, validate sRGB vs linear, opacity, normals and roughness/metalness. Generate mips/compression in engine.
7. LOD/mesh simplification, collision primitives/convex/complex where appropriate, socket/anchor metadata, semantic segmentation. Use meshoptimizer or engine-native tools after license review.
8. For skeletal assets: skeleton mapping, rigging, weights, deformation test and animation import.
9. Render canonical front/side/three-quarter thumbnails and compare to approved reference. Test import and actual appearance in target engine lighting. Validate dimensions and bounds.
10. Publish source mesh, processed mesh, PBR maps, asset report, license metadata, native asset references and version. Cache by source hash + pipeline version.

## Quality thresholds

Per-platform profiles rather than absolute limits: sample prop budgets 2k–20k triangles, hero character 30k–100k, texture 1k–4k based on distance, memory and renderer. These are design starting points, not tested requirements. Validate silhouette deviation, UV occupancy, material slots, draw calls, memory, skeletal influence caps, LOD popping, collision and frame time. Reject missing geometry, unlicensed source and corrupted formats. Use GPU rendering and human review for hero characters; AI similarity score only advisory.

## Cost / fallback recipe

Local-only: approved model or Blender procedural kit -> Blender cleanup -> CC0 textures -> native import. Trial: verify account/API and output commercial rights before one canary job; otherwise manual licensed export. BYOK: Meshy/Tripo/Rodin adapter -> local cleanup; no double charge on retry. Premium: approved multi-view reference -> high-quality mesh -> professional DCC/retopo where necessary -> engine test. If raw generation repeatedly fails, switch to licensed library or manual artist rather than unbounded spend.
