# 01 — Product thesis, positioning and competition

## Vision and target customers

A user provides a brief, genre, platform, art direction, budget, references and optional assets. ZAOWU produces a persistent game design document (GDD), tasks, versioned assets and native engine scenes, gameplay, sound, cutscenes, tests, packaged build and optional store materials. The user can direct any department, edit results in the engine and stop or resume work.

Primary initial market: solo/indie developers who can run Unreal on Windows but lack a full art/engineering team. Secondary: existing studios prototyping levels, cinematics, training simulations, machinima and technical artists. Later: small teams and commercial production. Do not target large multiplayer AAA productions before single-player quality is established.

User outcomes: time to first playable, percentage of generated assets accepted without repair, reliable rebuild, total cost per playable minute, editability, consistent characters, and target-machine frame time. Measure against manual and competitor workflows; never infer TAM or revenue from the existence of competitors.

## Competitive intelligence (public product claims, not hands-on validation)

| Product | Overlap | ZAOWU response | Source |
|---|---|---|---|
| Ryuo Studio | Direct rival: role-based AI studio, native engine projects, Unreal/Unity/Godot/Roblox/web, local desktop, Claude/Codex connection | Open local core, auditable provenance, reproducible acceptance tests, interchangeable providers and distribution | https://www.ryuo.ai/docs |
| AI Game Developer | Editor/agent integrations; local generation and own agent are potential differentiators already shared | Compare actual editor tools, execution guarantees, licenses and open components before claiming novelty | https://ai-game.dev/ |
| Meshy AI Game Maker | 3D generation, asset pipeline and AI coding-agent workflow | Engine-independent asset graph; independent optimization, license gate, native cinematics | https://docs.meshy.ai/en |
| Rosebud AI | Prompt-to-playable creation, low-friction workflow | Target editable native projects and cinematic scenes; verify export and plan availability | https://rosebud.ai/ |
| Higgsfield | Multi-model creator platform, subscriptions and prepaid API | Borrow unified catalog UX, not billing assumptions; focus on game-ready 3D and native timelines | https://higgsfield.ai/ |
| Unity AI / Unreal Assistant | Native engine automation, first-party integration | Coordinate multiple tools/engines; avoid rebuilding already maintained capabilities | https://unity.com/features/ai ; https://dev.epicgames.com/documentation/unreal-engine/unreal-mcp-in-unreal-editor |
| Coplay / Unity MCP, Blender MCP, Godot MCP projects | Open editor adapters | Prefer tested open adapters or upstream contributions; verify each repository and license | https://github.com/CoplayDev/unity-mcp |
| Inworld, Convai, Scenario, Ludo.ai, Promethean AI, Spline | NPCs, art consistency, ideation, scene assembly or 3D workflow | Optional specialized integrations; candidate only | https://inworld.ai/ ; https://www.convai.com/ ; https://www.scenario.com/ ; https://ludo.ai/ ; https://www.prometheanai.com/ ; https://spline.design/ |

## Differentiation to prove

1. Provider-neutral routing with strict hard budget, quality requirements, license restrictions and local fallback.
2. Game-ready assets rather than attractive but unusable raw mesh outputs.
3. Engine-native cinematic continuity: same character, rig, location and world state as gameplay.
4. Testable workflow with deterministic engine calls, build artifacts, logs, replay and review.
5. Offline/air-gapped mode when models and dependencies already exist locally; no forced cloud account.
6. Portable projects, documented formats, no revenue share on games from the open core (subject to third-party engine/asset rights).
7. Community adapters with signed manifests, compatibility tests and explicit provenance.

## Scope ladder and acceptance

Prototype: user brief -> one room -> player movement -> interactable door -> camera sequence -> Windows build. MVP: original compact horror/adventure vertical slice, 10–15 minutes of tested play, a small number of custom props, one consistent character, subtitles, save/checkpoint, menu and two native cinematic sequences. Later: multiple levels and genres, controller support, accessibility, Unity/Godot, cloud team features, opt-in distribution. Out of scope initially: open-world AAA, competitive multiplayer, full motion-capture studio replacement, console certification, live generative NPCs without moderation, paid asset purchase and unsupervised public release.

## Market validation

Recruit 10–20 indie/technical artists (proposed, not existing users). Give all the same small scene and build brief. Track task completion and actual spend, compare a manual baseline and at least two current competitor workflows, interview on failure recovery and willingness to pay. Publish reproducible examples with permissions. Stop expanding providers if core asset/import/build pass rate remains low. Pricing hypotheses are not proven demand.

## Open-core boundary

Proposed Apache-2.0 core and SDK, pending license review. Open: local app/daemon, engine adapters, workflow schemas, provider SDK, BYOK, local models, validation and project portability. Commercial service: managed API billing, collaboration, optional cloud sync/storage/render, support, approved publishing assistance. Do not make existing user projects dependent on an active subscription. Do not imply all external software or weights inherit the project's license.


## Reuse-first competitive analysis addendum

See [open-source foundation candidates](reuse/projects.md) for OhMyGame, Genex, OpenGame, WASD, Open Game Studio and other comparable projects. Benchmark their actual features rather than relying on marketing. Native cinematic continuity, rights enforcement and reliable packaging must be demonstrated as meaningful differentiation.
