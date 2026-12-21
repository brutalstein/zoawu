# ADR-0002: Primary Verified Live Engine Selection — Unity 6 (`6000.4.8f1`) + `CoplayDev/unity-mcp` + Blender 5.3.1

- **Status**: Accepted (Supersedes provisional Unreal-first live engine priority for Phase 1; preserves multi-engine `EnginePort` architecture)
- **Date**: 2026-12-21
- **Owner**: Lead Engineer (`zoawu`)

## Context

Following Phase 0 & Phase 1 software implementation, the user requested a single verified primary game engine with the broadest, battle-tested, legally clean AI tool ecosystem so agents can author scenes, scripts, materials, animations, cameras, tests, and packaged builds end-to-end on this Windows workstation (RTX 5070 Laptop 8 GB VRAM).

## Empirical Workstation & Ecosystem Comparison (2026-12-21)

| Engine | Installed Locally | Verified Permissive MCP Bridge | Tool Breadth | Disk & 8 GB VRAM Fit | Blockers |
|---|---|---|---|---|---|
| **Unity 6 (`6000.4.8f1`)** | **YES** (`19.35 GB`, with `windowsstandalonesupport`, `AndroidPlayer`, `iOSSupport`) | **`CoplayDev/unity-mcp`** (`MIT`, `v10.3.0`, SHA `81542a7e8629`, **16,869★**, active Dec 2026) | **151 Editor tool files** (GameObjects, Scenes, Prefabs, C# Scripts, Materials/Shaders, Animation/BlendTrees, Cameras, Graphics/LightBaking, AssetGen, BlenderBridge, TestRunner, BuildPipeline) | Excellent on 8 GB VRAM | Needs 10-second free Personal license activation in Unity Hub (observed `exit 198` before sign-in). |
| **Godot 4.8** | Available via `winget` (~150 MB) | `Coding-Solo/godot-mcp` (`MIT`, **7,225★**) | Smaller prebuilt MCP toolset (~15 tools); plain-text `.tscn`/`.gd` editable | Excellent | Smaller prebuilt MCP/cinematics/VFX tool ecosystem than Unity. |
| **Unreal Engine 5.6–5.8** | NOT installed (stale registry only) | `FunplayAI/funplay-unreal-mcp` (`MIT`, **14★**, 97 tools); Epic official MCP experimental 5.8+; `IvanMurzak/Unreal-MCP` **BLOCKED (PolyForm Shield)** | High native cinematics, low mature permissive MCP adoption | Heavy (45–65 GB disk; Lumen/shader stress on 8 GB VRAM) | Requires manual Epic Launcher download + ~55 GB install. |

## Decision

1. Select **Unity 6 (`6000.4.8f1`) + `CoplayDev/unity-mcp` (`MIT`, pinned `v10.3.0`) + Blender 5.3.1 (`installed & T2 verified`)** as Zoawu's primary live Phase 1 engine & DCC stack.
2. Implement `RealUnityEngineAdapter` behind the existing `EnginePort` contract:
   - Exact `ProjectSettings/ProjectVersion.txt` version matching (never silently upgrades user projects).
   - Declarative UPM injection of pinned `com.coplaydev.unity-mcp` (`#v10.3.0`), `com.unity.cloud.gltfast`, `com.unity.cinemachine`, `com.unity.timeline`, and `com.unity.test-framework`.
   - Headless `-batchmode -nographics -quit` compilation, EditMode/PlayMode test execution, and Windows standalone build runner with explicit Unity license detection (`exit 198`).
   - Loopback MCP probe keeping raw `execute_code` blocked by default behind Zoawu's policy broker.
3. Retain `RealUnrealEngineAdapter` intact behind `EnginePort` so Unreal remains a clean first-class swap whenever installed; keep Godot 4.8 for Phase 2.
4. Preserve strict Apache-2.0 core boundaries and record `CoplayDev/unity-mcp` MIT provenance in `NOTICE`.
