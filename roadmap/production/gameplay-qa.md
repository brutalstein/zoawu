# Gameplay engineering, automated playtesting and release gates

## Gameplay construction

Define game loop, input actions, player state, interactions, inventory, AI behavior, dialogue, win/lose, checkpoints, camera, UI, audio and difficulty. Graybox first. Prefer engine-native patterns and small typed code patches. Agents read exact installed API/version and compile immediately after edits. Avoid generated monolithic scripts and unverified plugins. Use deterministic IDs and seeded RNG in tests. Multiplayer, netcode and authoritative backend separate future scope.

Unreal: Enhanced Input, character controller, components, Gameplay Tags, behavior trees/state trees when appropriate, UMG, SaveGame, Automation/Functional Tests, Gauntlet. Unity: Input System, MonoBehaviour/components, NavMesh, Animator, Test Framework. Godot: InputMap, scenes/signals, NavigationServer, AnimationTree and headless test harness. Select only required systems; do not install everything.

## Test pyramid

- Unit: pure game state, inventory, dialogue branching, save schema, budget/asset rules.
- Integration: engine asset import, missing refs, collisions, scripts, shader/Blueprint compilation, level triggers, cinematic handoff, audio and save/load.
- Functional playtest: deterministic player actions from spawn to ending, interactables, pause, restart, skip cutscene, controller/keyboard, death/checkpoint. Record input replay, events, screenshots and logs.
- Exploration: bounded state/action fuzzing, unreachable areas, softlocks, collision, adversarial UI input, save corruption and performance spikes. Visual agent can suggest paths/bugs but assertions remain deterministic.
- Packaged smoke: actual shipped executable, launch/exit, missing DLL, content cooking, graphics settings and crash logs.
- Human playtest: fun, pacing, readability, accessibility, motion sickness, narrative quality and balance. Do not claim these are reliably solved by AI scoring.

Tools: Unreal Automation/Gauntlet, Unity Test Framework, Godot GUT/GdUnit4 candidates, Playwright for web, RenderDoc/PIX/Unreal Insights/profile tools where appropriate, open-source game-testing agents such as Aura Autopilot candidate pending license/repository validation. Use licensed test devices and games only.

## Example performance gate

Set target machine before work: Windows x64, 1080p, desired 60 FPS (16.7 ms frame target), documented GPU/CPU/RAM/VRAM. Measure packaged build p50/p95 frame time, 1% lows, peak memory, VRAM, load time and crashes. Thresholds agreed per project. Do not hide poor performance behind a single average FPS. Measure visual quality with renderer profiles; report fallback settings. A 30 FPS cinematic profile can be separately specified.

## Artifact acceptance

No compile errors, no unexpected missing assets, licensed provenance on all shipped assets, end-to-end critical path passes, packaged executable runs, input and accessibility controls documented, no critical/high unresolved blockers, cost within approved limit, native project reopen/rebuild instructions, user review. Store test report with engine version, target machine, seed, build hash, failures and evidence. Failed gates quarantine artifacts; bounded retries; approval for scope changes.

## Repair algorithm

Classify failure -> collect exact logs/repro -> isolate minimal patch -> checkpoint -> apply -> rerun failing test -> rerun regression subset -> accept or revert. Cap attempts and money; escalate persistent failures. A second model can review a patch but cannot substitute for actual engine execution. Never publish a failing build or claim tests ran when only mocks passed.
