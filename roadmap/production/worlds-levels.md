# Worlds, procedural terrain and level design

| Candidate | Mode | Purpose |
|---|---|---|
| Unreal PCG / Landscape | Engine-native | Deterministic modular worlds, vegetation and terrain |
| Blender Geometry Nodes | Local | Procedural kit generation |
| Houdini / Houdini Engine | Free non-commercial trial or paid licenses | Procedural terrain, buildings, scattering; verify actual commercial/engine license |
| World Labs Atlas / world-generation products | Paid/API candidate | Image-to-world, Gaussian splat / mesh capabilities; verify current endpoints, formats and product sunsets at https://www.worldlabs.ai/ |
| Gaea / World Machine | Free-limited/paid desktop candidates | Terrain heightfields; commercial tier constraints |
| QGIS / GDAL | Local open-source tools | Terrain/geospatial preprocessing; source dataset license separate |
| Cesium for Unreal | Open plugin + optional paid ion services | Geospatial streaming; https://cesium.com/ |
| OpenStreetMap | ODbL data | Attribution/database share-alike considerations; https://www.openstreetmap.org/copyright |
| OpenTopography / USGS / Copernicus DEM | Dataset-specific | Elevation; verify geography, redistribution and access |
| Open3D / Nerfstudio / COLMAP | Local | Reconstruction/point clouds/NeRF/mesh candidate pipelines |

Gaussian splats and NeRF renderable scenes are not automatically editable game geometry, collision meshes or navmesh. Use them for references or supported backgrounds; convert/rebuild gameplay surfaces and validate physics/performance.

## Level production

Start from GDD gameplay graph and level constraints, not attractive screenshots. Build graybox with metric units, spawn/goal/interactable positions, sightlines, traversal, camera bounds, navmesh and accessible routes. Test reachability and critical path before art. Then generate modular kit: wall/floor/corner/door/stairs, connectors, scale and material variants. Place via rules and seeded procedural steps; collision clearances and occlusion. Preserve semantic IDs for interactions. Use LOD/streaming/occlusion and target renderer lighting. Add sound zones, environmental storytelling, pickups and scripted events. Validate navmesh, bounds, impossible stairs, deadlocks, duplicate items, trigger ordering, checkpoint restore and performance.

World bible stores geography, coordinates, zone IDs, lighting/time, lore, weather, scale and material language. Large world support later: partitioning, level streaming, deterministic chunks, memory budgets, multiplayer authority not initial scope. No cloud-only assets without an offline fallback or disclosed dependency.

## Recipes

Free: primitives -> Blender kit -> CC0 PBR -> Unreal PCG or Godot procedural placement. Budget: licensed modular marketplace kit + a few custom AI props. Premium: Houdini/terrain tool + photogrammetry or authorized world model + engine-specific cleanup. Trial: use a non-production evaluation scene until rights/export confirmed.
