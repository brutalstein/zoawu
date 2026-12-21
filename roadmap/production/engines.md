# Engines and editor integrations

| Engine | Priority | Free/paid and access | Technical integration |
|---|---|---|---|
| Unreal Engine | P0 | Source-available proprietary EULA; game royalty thresholds and seat exceptions vary | Official editor MCP where supported, editor C++ plugin, Python editor scripting, commandlets, UAT, Automation Framework, Gauntlet |
| Godot | P1/P2 | MIT engine, no engine royalty | GDScript/C#, EditorPlugin, headless CLI, ResourceSaver, PackedScene, import/export; evaluate community MCP |
| Unity | P2 | Personal eligibility and paid plans subject to current terms | Unity AI CLI/MCP, official packages, C# Editor scripts, AssetDatabase, PrefabUtility, Timeline, BuildPipeline, Test Framework |
| O3DE | P3 | Apache/MIT components; audit dependencies | Gems, Python editor tooling, Asset Processor |
| Bevy | P3 | MIT/Apache-2.0 | Rust ECS, glTF, custom build/test harness |
| Stride | P3 | MIT | C# scene/assets, build tools |
| PlayCanvas | P3 | Open engine; managed editor terms separate | JS/TS, glTF, export |
| Three.js / Babylon.js | P3 | MIT / Apache-2.0 respectively | Web-native runtime and browser automated tests |
| Roblox | P3 | Proprietary platform and distribution terms | Official Studio APIs, Open Cloud where applicable; restricted portability |
| Flax / CryEngine | Research only | Review custom current licenses | Native editor tools, no promise of support |

Primary references: https://www.unrealengine.com/en-US/license ; https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-engine-python-api-documentation ; https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor ; https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html ; https://unity.com/products/unity-personal ; https://unity.com/features/ai ; https://o3de.org/ ; https://bevy.org/ ; https://www.stride3d.net/ ; https://playcanvas.com/ ; https://developer.babylonjs.com/ ; https://create.roblox.com/docs

## Unreal-first strategy

Use Epic's supported editor MCP capabilities only if available in the installed engine version; experimental tools are not production promises. Fall back to versioned native C++/Python adapters, not undocumented private APIs. Python is editor automation, not packaged gameplay. Use C++ or Blueprint assets through supported operations for runtime behavior. Keep user engine installation separate; do not redistribute Unreal source/editor outside license permissions.

Version probe: engine path/version, platform, installed plugins, project .uproject, renderer capabilities. Explicit capability matrix for create/read/update actor, component, material, asset import, PCG, Blueprint, sequence, playtest, package. Unsupported operations return a structured error.

Use Unreal centimeters/Z-up conventions and explicitly convert coordinates from source; track handedness, units and orientation for every import. Import GLB/FBX through supported version-specific importer; check materials, normal convention, collision, LOD and skeletal data. Nanite/Lumen/Virtual Shadow Maps are opt-in by target hardware; use fallback LOD and baked/dynamic lighting profiles. Use Asset Registry for stable references; save packages; test references after rename or move. Compile shaders and Blueprints; capture editor warnings.

Sequencer: create Level Sequence, bind stable actor IDs to tracks, camera cuts, animation, audio and events. Use playback range in frames with fixed frame rate, test cutscene skip and return to gameplay. Movie Render Queue for optional trailer; render only approved shots. Use PCG for deterministic modular placements with seeds and navigation clearance.

Packaging: run version-matched Unreal Automation Tool BuildCookRun with explicit platform/configuration; collect logs, staged artifacts, required dependencies, crash dumps. Smoke launch packaged executable under target Windows profile. Do not assume editor play equals packaged success.

## Unity and Godot specifics

Unity: user-installed supported editor via Hub; use batchmode/executeMethod for deterministic imports/build/tests, Editor-only APIs isolated, assembly compilation and domain reload handling. Use URP/HDRP profiles, not interchangeable shaders without migration. Timeline/Cinemachine and Animator contracts. Explicit Unity package versions and project manifests. Unity Personal eligibility and asset store redistribution rules separate from tool cost.

Godot: MIT engine provides valuable fully open stack; use headless --editor --import and --export-release with installed templates. Native .tscn/.tres, GDScript/C# and AnimationPlayer/AnimationTree; use GDExtension only when necessary. Validate Forward+/Mobile/Compatibility renderer constraints, coordinate transforms and import profiles. Maintain independent engine conformance tests.

## Exit criteria per engine

Create project -> import known fixture -> scene with collision and camera -> script compile -> playable interaction -> native cinematic -> package -> smoke launch. Record engine version, plugin version, commands, diagnostics, checksum, source files and expected scene assertions. No engine listed as supported until this passes on a real installation. Never promise parity across engines.
