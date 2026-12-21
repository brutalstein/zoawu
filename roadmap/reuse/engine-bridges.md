# Existing engine adapters, DCC bridges and game starter systems

## Engine bridge shortlist (public docs checked 2026-12-21)

| Candidate | License / status reported | Decision |
|---|---|---|
| Epic official Unreal editor MCP and Python/C++/UAT | Engine EULA; exact installed version/capabilities; experimental tools may vary | P0 primary, no competing-product-restricted third-party code; prove installed version |
| [chongdashu/unreal-mcp](https://github.com/chongdashu/unreal-mcp) | MIT; README explicitly experimental | Evaluate minimal actor/level/Blueprint bridge in test project; not production-ready claim |
| [IvanMurzak/Unreal-MCP](https://github.com/IvanMurzak/Unreal-MCP), [Unity-MCP](https://github.com/IvanMurzak/Unity-MCP), [Godot-MCP](https://github.com/IvanMurzak/Godot-MCP) | Apache root for Unreal/Unity, RQL and Code-Exec PolyForm Shield restrictions; verify each sibling's dependency tree | Reference only until rights resolved; do not ship competitor-restricted extensions or use them to develop competing product without permission |
| [Coplay Unity MCP](https://github.com/CoplayDev/unity-mcp) | MIT license seen on beta branch; pin exact selected branch and audit dependencies | Unity alternate P2; evaluate native editor tools and local mode |
| [Coding-Solo Godot MCP](https://github.com/Coding-Solo/godot-mcp) | MIT | Godot P1 alternate; probe CLI/editor/debug output, extend gaps using native APIs |
| [MCP for Blender](https://github.com/ahujasid/mcp-for-blender) | GPL-3.0-or-later since v2.4.0; earlier <=2.3.4 MIT per upstream | Optional standalone after review; default background Blender Python scripts with explicit operations |
| [AI Game Dev plugin](https://github.com/IvanMurzak/ai-game-dev-plugin) | Apache-2.0 scaffolding, invokes above engine ecosystem and account | Development plugin blocked pending competing-product scope review; installing Apache wrapper does not grant underlying rights |

Sources: https://ai-game.dev/docs/ecosystem ; https://github.com/IvanMurzak/Unreal-MCP ; https://github.com/mcp/IvanMurzak/Unity-MCP ; https://github.com/CoplayDev/unity-mcp/blob/beta/LICENSE ; https://github.com/Coding-Solo/godot-mcp ; https://github.com/ahujasid/mcp-for-blender ; https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor .

## Ready-made gameplay and art infrastructure

Native templates and sample projects: Unreal First/Third Person template, Lyra sample (Epic license and project scope), CommonUI, Enhanced Input, Gameplay Ability System, Behavior Trees/StateTree, Control Rig, PCG, Niagara, Sequencer. Reuse only systems needed; Lyra is complex for a single-room horror slice. Unity Starter Assets, Cinemachine, Timeline, Input System and NavMesh under their specific package/asset terms. Godot official demo projects, CharacterBody3D, Navigation, AnimationPlayer/Tree, Dialogic/Behavior tree or Terrain3D candidates (check per-project license). OpenGame starter web kits, Kenney/KayKit CC0 assets where verified, procedural kits. No porting web template mechanics into Unreal without testing; no copied game IP or marketplace content.

Sources: https://dev.epicgames.com/documentation/en-us/unreal-engine/lyra-sample-game-in-unreal-engine ; https://github.com/godotengine/godot-demo-projects ; https://github.com/dialogic-godot/dialogic ; https://github.com/TokisanGames/Terrain3D ; https://github.com/nexu-io/OpenGame ; https://kenney.nl/assets .

## Conformance and capability mapping

For each bridge declare exact read/write capabilities, runtime/editor scope, OS/engine versions, authentication and transport, project install/uninstall/upgrade procedure. Probe read-only; reject unsupported operations. Test create/open/adopt, import, actor query, typed scene mutation, save/rollback, compile, sequence, playtest, logs, package, smoke launch. Prefer official engine functionality; wrapper must translate to structured evidence. One bridge per engine/project unless explicit non-overlapping capability split; do not run two competing writers. Gate raw script execution separately and avoid exposing arbitrary eval to a remote agent.

Existing-project safeguards: require backup/checkpoint, detect plugins and conflicts, preserve UUID/GUID/.meta/.uasset references, do not migrate renderer or engine version silently. Save and reopen after mutation. Upgrade test uses disposable copy, pinned prior version, reversible migration. Uninstall removes only ZAOWU-owned plugin files/config, never user's project. Never bundle Unreal source or paid marketplace assets outside permitted license.

## P0 selection

Unreal official adapter + Blender background subprocess + library assets and a single 3D API. If official MCP cannot perform needed task, implement the smallest native typed operation or evaluate permissive bridge. Godot alternative for no-royalty/open engine and lower hardware. Unity later. Browser games via Three.js/Phaser only after native proof, not a substitute for the cinematic target.
