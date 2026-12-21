# Product requirements and P0 definition

## Personas and jobs

Solo developer: owns local game project and optional AI subscriptions; wants brief -> native playable build without being locked into cloud. Technical artist: approves assets, manages revisions and edits native tools; wants stable character identity and game-ready outputs. Studio producer (later): directs departments, reviews budgets and evidence, collaborates. Nontechnical creator: guided onboarding and meaningful errors, not an illusion of instant AAA production.

P0 platform: Windows x64, installed supported Unreal version, local Blender, supported CPU/GPU, one local or authorized language provider, one 3D API candidate plus CC0/procedural offline baseline. Godot fallback/proof only where Unreal unavailable; don't claim Unreal support from Godot results. No web account for local-only. Optional network for approved provider and library downloads. Target hardware baseline proposed: 32GB RAM, NVIDIA 12GB VRAM class, sufficient SSD; verify exact engine/workflow, do not require this for every profile.

## P0 end-to-end benchmark: original cinematic horror/adventure

Original neutral placeholder project "Signal Below" (not final brand or copied game). Player explores a compact abandoned research facility, restores power, finds a key, opens locked door and reaches exit. 10–15 minute target after polish; P0 technical slice can be one room and 2–3 minute path. Scope: one first-person controller, one small indoor level, three interactables, key/inventory/checkpoint, one simple NPC or environmental threat optional for P0, opening and closing native camera sequences, subtitles and ambient audio. Use CC0 or original fixtures; no real-person voice/likeness required. Original design bible, shared asset IDs, native source and packaged Windows build.

Acceptance path: launch packaged build -> settings/menu -> intro sequence or skip -> player control -> inspect item -> collect key -> door state changes correctly -> reach exit -> final sequence -> restart -> checkpoint reload. No softlock, missing refs, collision blocker or broken camera transition. Test keyboard/mouse; controller later unless selected. Require asset licensing and source manifest, screenshots and replay. User can open same project in Unreal, edit light, rebuild and rerun. No generated video required to prove native cinema.

## Requirements matrix

| ID | Requirement | Priority / acceptance |
|---|---|---|
| F01 | Create/adopt native project; no proprietary lock | P0 reopen independently in engine, edit and rebuild |
| F02 | Hardware and dependency doctor | P0 detect paths/version/GPU/disk; report missing; explicit install consent |
| F03 | Project brief, versioned GDD/style and task DAG | P0 approved scope and dependency order; user changes invalidate affected tasks only |
| F04 | Provider mode and cost selection | P0 mock/local/BYOK, no paid fallback without permission; P1 official BYOA; P2 managed |
| F05 | Model/library discovery and generation | P0 approved library + one 3D adapter/mock; license and format filters; cache |
| F06 | Asset processing and engine import | P0 known fixture validated scale, material, collision and reference; deterministic report |
| F07 | Scene and gameplay mutation | P0 typed commands, compile/save/reopen, rollback; no arbitrary cloud shell |
| F08 | Native cinematic timeline | P0 same actor IDs, camera cuts, skip and return to gameplay; audio cue optional |
| F09 | Automated QA and repair | P0 actual engine test and packaged smoke, logs; bounded retries; manual fun review |
| F10 | Resume/cancel/recover | P0 kill process mid-task, recover lease, no duplicate paid job; safe cleanup |
| F11 | Export and provenance | P0 source/build/manifest/notices/logs; unknown rights block public release |
| F12 | User interface | P0 local project/task/asset/review/budget views; P2 web and team controls |
| F13 | Local-first privacy and permission broker | P0 isolated root, secrets vault, upload consent, offline mode test |
| F14 | Billing and account pairing | P2 quotes/reserve/settle, webhook idempotency, tenant isolation |
| F15 | Steam staging and publishing | P3 prepare release pack and authorized test branch upload; user legal/release approval |
| F16 | Multi-engine and adapters | P1 Godot, P3 Unity after independent real conformance; no fake parity |
| F17 | Accessibility and localization | P0 subtitles, UI readable, keyboard use; P1 controller, localization and content settings |

## Nonfunctional requirements

- Source ownership: local project's native files remain accessible if app/website removed.
- Reliability: deterministic job state and idempotency; atomic durable metadata, backups, no silent partial success.
- Security: least privilege, pinned approved dependencies, separate test profiles and tenant boundaries.
- Performance: report target packaged p95 frame time and peak VRAM/RAM/disk; initial goal 1080p/60fps or explicit lower profile. Benchmark, don't advertise until measured.
- Usability: understandable plan, cost, progress and recovery; clear mock vs real output; inspect/change approvals. Never pretend an engine preview is live when it is not.
- Maintainability: minimal dependency surface, one owner per subsystem, semantic versioning and migration tests.
- Legal: release blocked for unresolved rights, restricted dependencies, unapproved external uploads or inaccurate AI disclosure.

## Scope and final deliverables

P0 does not require 350 providers, full automatic rigging, complex motion capture, multiplayer, marketplace, remote billing, 4K video or Steam account. P1 improves visual quality and 10–15 minute playable slice; P2 adds optional managed web; P3 expands engines/publishing. Preserve all broader research as later options. This product spec is a testable minimum, not a ceiling.
