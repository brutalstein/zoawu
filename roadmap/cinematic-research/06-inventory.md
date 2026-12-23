# 06 — CR01 inventory: what is there for gates CR01–CR08

Taken on 2026-12-23 from the code of this repository. Gates are in [05](05-integration-gates.md); the film department is described in [ADR-0006](../../docs/adr/ADR-0006-film-department.md).

**States.** *Done*: a file has it and a test or recorded trial shows it. *Partial*: some of it, or code without proof. *Missing*: not found. *Seen live, no record*: seen in the running editor or only named in a commit message, with no evidence file.

**What was run for this inventory.** `vitest` on `direction`, `film-service`, `cast-recipe`, `cast-service`, `person-clothes`, `world-service`, `production-bible`, `script`, `camera`, `release-and-sound` and `departments`: 11 files, 83 tests passed. `pnpm check` was not run, and no engine was started. Other tests named below were not run. Film tests use a stand-in editor and recorder, so they show the daemon, not Unreal.

Short paths: `core` = `packages/core/src`, `daemon` = `services/local-daemon/src`, `ue` = `workers/unreal`.

## CR01 — current state

| Capability | State | File | Shown by |
|---|---|---|---|
| Production bible with revisions | Done | `core/bible.ts`, `core/production.ts` | `tests/plan/production-bible.test.ts` |
| Planner, DAG, parallel departments, crash recovery | Done | `core/planner.ts`, `core/orchestrator.ts` | `tests/platform/departments.test.ts` |
| Script, subtitles, sound synthesis (Unity game) | Done | `core/src/script/`, `core/src/sound/` | `tests/plan/script.test.ts`, `release-and-sound.test.ts`; [T2 evidence](../../docs/evidence/phase-1-t2-evidence.json) |
| One-take camera (Unity game) | Done | `core/camera.ts`, `engine-adapters/src/camera-proof.ts` | `tests/film/camera.test.ts`; T2 evidence, [07](../07-cinematic-studio.md) S04 |
| Unity adapter, real engine | Done | `engine-adapters/src/unity-adapter.ts` | T2 evidence, recorded 2026-12-21; `tests/engines/live-blender-and-unity.test.ts` |
| Unreal adapter, real engine | Partial: no live proof of U01/U02 | `engine-adapters/src/unreal-adapter.ts` | `tests/engines/phase1-adapters-and-planner.test.ts` |
| Studio pages for game, cast, world | Partial: screens not tested in a browser here | `apps/studio-ui/src/{Game,Previs,Script,Cast,World,Live}.tsx` | `tests/studio-*.test.ts` cover helpers only |
| Studio page for scenes | Missing | — | no call to `/film` in `apps/studio-ui` |
| `pnpm check` on this revision | Missing here | — | not run |
| Original T2 on a real engine | Done for 2026-12-21, not repeated | `docs/evidence/phase-1-t2-evidence.json` | the file |

## CR02 — creative brief and staffing

| Capability | State | File | Shown by |
|---|---|---|---|
| Genre profile with mixed genres | Done | `packages/contracts/src/film.ts`, `core/direction.ts` | `tests/film/direction.test.ts` |
| Beats with meaning, feeling, tension | Done | `contracts/src/film.ts` | `direction.test.ts`, `film-service.test.ts` |
| Shot rationale | Done | `FilmShot.why`, `direction.ts` | `direction.test.ts` |
| Cast and asset capability (can the face move, what clothes are here) | Partial: state of the editor, not a contract | `ue/film.py` (`known`), `daemon/person.ts` | `tests/cast/person-clothes.test.ts`; face state seen live, no record |
| Scene state before and after | Partial: in the game script only, not in scenes | `packages/contracts/src/plan.ts` | `tests/plan/script.test.ts` |
| Locked artifacts | Partial: shots only | `direction.ts`, `daemon/film.ts` | `direction.test.ts`, `film-service.test.ts` |
| Role ownership | Missing | — | — |
| Scenes in the versioned bible | Missing | — | — |
| Fixture: unseen briefs | Partial: game plans, not scenes | `core/brief.ts`, `script.ts` | `tests/plan/game-plan.test.ts`, `script.test.ts` |
| Fixture: mixed genres | Done | `direction.ts` | `direction.test.ts` |
| Fixture: missing rig or asset | Partial: missing person or place, unknown cast; not a missing rig | `daemon/film.ts`, `scene.ts` | `film-service.test.ts` |
| Fixture: user override | Done | `direction.ts` | `direction.test.ts`, `film-service.test.ts` |
| Fixture: dependency invalidation | Partial: bible yes, scenes no | `core/bible.ts` | `production-bible.test.ts` |

## CR03 — native camera planning

| Capability | State | File | Shown by |
|---|---|---|---|
| Camera solved against walls and people | Done offline, live seen, no record | `ue/framing.py`, `film.py` (`Ground`) | self-check in `framing.py` |
| Headless test: obstruction | Done | `framing.py` | wall, walled-in and shelf cases of the self-check |
| Headless test: dialogue (line between two, shoulder) | Done | `framing.py` | self-check |
| Headless test: handover | Partial: Unity game only | `engine-adapters/src/camera-proof.ts` | `release-and-sound.test.ts` |
| Real-engine clips: obstruction, dialogue | Seen live, no record (commit `1444f87`) | `ue/film.py` | no clip or log in the repository |
| Real-engine proof: handover | Partial: Unity opening only | — | 07 S04 |
| Comparison with Cinemachine or other planners | Missing | — | — |
| Quality, latency, cost of scene cameras | Missing | — | — |

## CR04 — look and engine decision

| Capability | State | File | Shown by |
|---|---|---|---|
| Unity HDRP and Unreal on the same scene | Missing | — | — |
| Packaging of an Unreal scene | Missing | — | — |
| Bridge and API capability | Partial: Unreal Python workers in use; engine table of ADR-0002 predates them | `ue/`, `daemon/room.ts` | `cast-service.test.ts`, `world-service.test.ts` (stand-in editor) |
| Video memory, frame times, startup | Partial: editor 5.4 GB on one laptop with an RTX 5070 8 GB; frame time not measured | — | [08](../08-characters-and-live-direction.md) checkpoint |
| S05 ADR with licenses and fallback | Missing | — | ADR-0006 does not decide it |

## CR05 — performance and assets

| Capability | State | File | Shown by |
|---|---|---|---|
| Person from a recipe (face, body, skin, hair, rig) | Partial: live only | `ue/person.py`, `making.py` | 08 checkpoint; `cast-service.test.ts` covers the daemon |
| Ready clothes, recoloured | Partial: choice tested, wearing live only | `ue/fab.py`, `daemon/person.ts` | `person-clothes.test.ts` |
| Face from a recorded line | Partial: blend tested, solver live only | `ue/score.py`, `blend.py` | self-check in `blend.py`; 08 checkpoint |
| Body motion | Partial: ready idle, walk and feeling loops | `ue/film.py`, `acting.py` | self-check in `acting.py` |
| Head and body stay joined, hair follows | Seen live, no record | `ue/film.py` (`join`), `desk.py` | no log in the repository |
| Gaze that holds a point | Missing | — | 08 lists it as a fault |
| Two-person contact interaction | Missing | — | — |
| Mocap, library and generated motion compared | Missing | — | — |
| Shared wind, weather, cloth simulation | Partial: wind and wetness of a place; cloth not shown to follow | `ue/world.py` | no test |
| Identity, pose, contact and handoff measurements | Missing (neck distance only) | `ue/person.py` (`torn`) | — |
| Source manifest of a scene's assets | Missing | — | — |

## CR06 — sound, editorial, synchronization

| Capability | State | File | Shown by |
|---|---|---|---|
| Dialogue timing from recordings | Done | `direction.ts` (`cutSheet`), `daemon/film.ts`, `recordings.ts` | `direction.test.ts`, `film-service.test.ts` |
| Voice recording, only changed lines again | Partial: recorder itself not tested | `workers/voice/say.py` | `cast-service.test.ts`, `film-service.test.ts` |
| Localized subtitles | Partial: Unity game yes, scenes no | `core/subtitles.ts`, `engine-adapters/src/subtitle-proof.ts` | `script.test.ts`, 07 S03 |
| Foley, spatial mix, music states | Missing (scenes mix voices only) | `ue/splice.py` | — |
| Background sound and effects (Unity game) | Done | `core/sound.ts` | `release-and-sound.test.ts` |
| Justified editing | Done | `direction.ts` (`planShots`, `filmProblems`) | `direction.test.ts` |
| Track and state validation of the timeline | Partial: recipe schema, shot notes, neck check | `contracts/src/film.ts`, `ue/film.py` | `direction.test.ts` |
| Film of a scene with voices | Seen live, no record | `ue/film.py` (`shoot`), `splice.py` | order and take-back only in `film-service.test.ts` |
| Packaged watch, skip, reload | Partial: Unity opening only | `engine-adapters/src/camera-proof.ts` | 07 S04 |
| Two-language proof | Partial: Unity game only | — | 07 S03 |

## CR07 — live direction and repair

| Capability | State | File | Shown by |
|---|---|---|---|
| Change is refused on an old revision | Done | `daemon/room.ts` | `cast-service.test.ts` |
| User locks | Partial: shots only | `direction.ts` | `direction.test.ts` |
| Revisioned alternatives of a take | Missing | — | — |
| Native preview (second, play, free camera) | Partial: daemon and editor; no page | `daemon/film.ts`, `ue/film.py` | `film-service.test.ts` passes the desk |
| Independent critic | Missing (`filmProblems` is a rule check) | — | — |
| Only dependent work changes | Partial: lines recorded and line clips made only when changed; the whole reel is laid again | `say.py`, `ue/score.py`, `film.py` (`lay`) | no test |
| Preview and film agree | Partial: same sequence; not compared | `ue/film.py` | — |
| Crash recovery | Partial: a fallen editor is reported; scenes are not DAG tasks | `daemon/room.ts` | `cast-service.test.ts` |

## CR08 — benchmark and release

| Capability | State | File | Shown by |
|---|---|---|---|
| The seven fixtures of [04](04-evidence-and-benchmarks.md) | Missing | — | — |
| Independent reviewers, blind comparison | Missing | — | — |
| Baseline for comparison | Partial: T2 timings of the Unity game | `docs/evidence/phase-1-t2-evidence.json` | the file |
| Cost, hardware and rights logs | Partial: rights gate and ledger in core; no scene logs | `core/policy-and-ledger.ts` | not run here |
| Scorecard of [07](../07-cinematic-studio.md) | Partial: handover, subtitles, story state for Unity; none for scenes | `engine-adapters/src/*-proof.ts` | `release-and-sound.test.ts` |
| Native package of a scene | Missing | — | — |
