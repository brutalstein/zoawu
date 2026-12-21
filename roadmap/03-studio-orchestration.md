# 03 — Virtual game studio and autonomous production

## Departments and contracts

| Role | Inputs | Required artifacts / gate |
|---|---|---|
| Studio Director | Brief, budget, constraints | Scope, approved plan, milestone dependencies, risk register |
| Producer | Plan, task state, cost | Work breakdown, budget reservation, timeline, blockers |
| Game Designer | Genre, audience, platform | Mechanics, controls, progression, acceptance scenarios |
| Narrative Designer | GDD, world bible | Branching dialogue, story graph, character goals, localization keys |
| Art Director | References, target performance | Style bible, palette/material language, consistency rubric |
| Concept Artist | Style bible, entity specs | Approved reference sheets, orthographic views, thumbnails |
| 3D/Environment Artist | Asset specs | Raw models, normalized scene geometry, texture references |
| Character Artist | Character bible | Consistent meshes, rig, face, hair and clothing IDs |
| Technical Artist | Raw assets, target platform | UV/PBR/LOD/collision/import validation, shader budget |
| Animator | Skeleton, motion spec | Retargeted clips, blend/state machine, root motion metadata |
| Level Designer | Gameplay graph, art kit | Graybox, nav, encounter placement, accessibility checks |
| Cinematic Director | Story beats, engine scene | Shot list, native timelines, cameras, transitions, captions |
| Sound Designer / Composer | Style, dialogue, shots | Licensed stems, SFX, mixing buses, dialogue timing |
| Gameplay Engineer | Mechanics, engine APIs | Native code/Blueprints, unit/integration tests |
| QA Engineer | Build, acceptance criteria | Test replay, logs, performance report, bugs and repro steps |
| Release Manager | Passing build, rights inventory | Packaging, store materials, AI disclosure draft, signed approvals |
| Safety/License reviewer | Provenance and actions | Release allow/deny report with unresolved rights and risks |

These are logical roles, not 17 paid models or unrestricted agents. Role capabilities scoped by task. Use shared memory and model/tool policy; allow one model for multiple roles with separate prompts and structured outputs. Independent reviewer or deterministic test must verify a worker's result. How the roles work at the same time and where they meet is in [07](07-cinematic-studio.md).

## Workflow DAG

1. Clarify scope/target hardware and accept maximum spend. Generate GDD and style/world bibles. User approves.
2. Decompose into dependency DAG: core mechanics, graybox, asset specs, characters, dialogue, level and sequence graph. Establish initial Git/LFS checkpoint.
3. Implement graybox first with placeholder primitives. Compile and prove controls, navigation, interaction, win/lose, and camera switching.
4. Asset discovery before generation. Use licensed existing kit if it fits; generate only missing unique assets. Review representative models before batching.
5. Normalize/validate meshes, textures, skeletons. Import via engine adapter. Record asset revisions and references, no duplicate unmanaged imports.
6. Populate environments with modular kits/PCG, navmesh and collision; verify intended paths, lighting, performance and accessibility.
7. Add gameplay systems, dialogue, UI, save/checkpoints. Replay tests after changes; use deterministic scene edits.
8. Build native cinematics with the same asset IDs; sync audio and subtitle cues. Optional pre-rendered AI video for non-interactive trailer/cutscene only.
9. QA: unit, import, engine tests, scripted gameplay, screenshot review, performance capture, soak and packaged smoke test. Repair via bounded loops.
10. Prepare native source + packaged build + notices + AI/asset manifest + QA evidence + screenshots/trailer. Publishing is separate approval.

## Shared memory and consistency

GDD fields: genre, loop, controls, camera, levels, target hardware, accessibility, content policy, rating goals, budget, acceptance. Style bible: colors, PBR rules, scale, light temperature, reference hashes, camera language, visual negative constraints. Character bible: stable ID, anatomy/silhouette, costume variants, height, texture references, rig mapping, voice ID/consent. World bible: coordinate convention, locations, adjacency, lore facts, events. A continuity gate compares new outputs against reference IDs and approved specs. A narrative state machine tracks time, character inventory and irreversible story beats.

Use structured DB and document snapshots rather than unbounded chat logs; retrieve relevant context per task, preserve source pointers, compress old traces, expose decision rationale without hidden model reasoning. Store user-editable accepted state separately from speculative AI suggestions. Detect stale revisions and invalidate dependent tasks; do not overwrite user edits unnoticed.

## Tool execution and QA

Agent proposes typed action, validator checks schema/risk, broker enforces policy, adapter executes, evidence recorded, validator checks outcome. High-risk actions (money, external uploads, plugin installs, deletion, publishing, disclosure changes) need policy-specific user approval. Offline execution should not call remote model after a provider fails. Never allow arbitrary untrusted instructions in asset metadata to become tool calls.

Repair budget example: at most two generation retries, two deterministic fix attempts, then quarantine and return blocker. Estimate cost before each generation; reserve worst case. Failures should be explainable and recoverable. Stop when budget or quality threshold fails. Tests: compile/lint, scene invariants, asset material completeness, missing refs, playable start-to-end path, restart/save, UI navigation, accessibility, runtime FPS/frame time, memory. AI visual scoring is advisory, not sole gate. Maintain human playtesting before release.

## Evaluation benchmark

Create 20 fixed briefs later across prop, rigged character, level, gameplay bug, cinematic and packaged demo. Pin input, budget and target hardware; report cost/accepted item, latency, deterministic repeatability, first-pass success, human correction time and quality ratings. Include negative inputs: unsupported format, OOM, cancellation, revoked auth, hallucinated API, corrupted assets, invalid license. Never silently substitute a provider with lower rights/quality than requested.
