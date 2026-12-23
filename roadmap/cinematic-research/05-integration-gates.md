# 05 — Integration gates and research backlog

Non-binding candidate work packages supplement [07 S01–S10](../07-cinematic-studio.md), [08 S05a–S06c/L01–L04](../08-characters-and-live-direction.md) and [engineering backlog](../engineering/backlog.md). Existing completed work must be preserved. Do not start by replacing the entire engine or orchestrator.

| Spike | Dependency / implementation direction | Exit evidence |
|---|---|---|
| CR01 Current-state inventory | Inspect packages/core/src/{bible,production,planner,orchestrator,camera,script,sound,studio}.ts, packages/contracts, packages/engine-adapters/src/{unity-adapter,unreal-adapter,camera-proof,subtitle-proof}.ts and apps/studio-ui/src/{Game,Previs,Live,Cast,Script,timeline}. Reuse existing contracts and UI. | Map actual capabilities vs mocks/gaps, run pnpm check locally; record original T2 on real engine. |
| CR02 Dynamic creative brief & staffing | CR01; extend versioned bible with genre profile, beat, assets/cast capabilities, scene state, shot rationale, locked artifacts and role ownership. | Schema fixtures: diverse unseen briefs, mixed genres, missing rig/asset, user override, dependency invalidation. |
| CR03 Native camera planning | CR02; benchmark Cinemachine native components vs existing camera solver, then FilmFlow-style candidates and explicit spatial/editorial constraints if needed. | Headless geometry tests plus real-engine clips for obstruction, dialogue and handover; compare quality, latency, cost. |
| CR04 Look and engine decision | CR01; evaluate Unity HDRP vs Unreal 5.9 on identical original scene and target hardware, including packaging and actual API/bridge capabilities. | S05 ADR with measured quality, VRAM, frame times, startup/build, portability/licensing and fallback. Keep Unreal optional if not proven. |
| CR05 Performance & assets | CR02, CR04; choose consented/rights-cleared identity and motion, retarget via native rig, compare licensed library/mocap/Kimodo, facial performance; shared physics/weather. | Two-actor close-up + contact interaction, pose/identity, physical error and runtime handoff measurements, source manifest. |
| CR06 Sound / editorial / synchronization | CR03, CR05; dialogue timing, localized subtitles, Foley, spatial mix, music states, justified editing. | Complete timeline with track and state validation, real packaged watch/skip/reload and two-language proof. |
| CR07 Live direction / repair | CR02–06; revisioned alternatives, user locks, native preview, independent critic and targeted repair. | Edit a line, cast member and camera mid-production; only dependent work changes, preview and final agree, crash recovery. |
| CR08 Studio benchmark and release | CR03–07; [evaluation suite](04-evidence-and-benchmarks.md), independent reviewers, repeatable fixtures and evidence. | Baseline comparison, costs/hardware/rights logs, no scorecard failures, native package, no unsupported claims. Scale scene count only after depth succeeds. |

## Implementation constraints

- Use existing provider manifests / capability negotiation. A provider candidate is tested in a disposable project first; pin API/model/package version, license and output/redistribution rights, then compare to baseline. Adapters may be remote or local; credentials remain in vault, no unauthorized spend, all approved project writes through SafePathBroker.
- Proposed typed artifacts (names illustrative, not existing schema): DirectionProfile, BeatIntent, CastCapability, SceneState, ShotCandidate, CameraTrajectory, PerformanceCue, TimelineEvent, TakeReview, ContinuityReport. Extend the production bible and engine ports rather than creating a parallel studio service.
- Plan with models offline or via consented providers; execute only typed, allowlisted engine actions. Store evidence, source revisions, requested/actual spend, input hashes and selected take. Treat imported prompt/text/assets as untrusted data. Separate creator and critic; bound repair attempts and pause when infeasible.
- Offline T0/T1: deterministic solver and fixtures, policy/license/budget denials, failure injection, no network keys. Real T2: actual editor, playable packaged build, camera/animation/audio/QA traces and screenshots. Premium canary T3 only with explicit authorized account/budget.
- Research register: every future candidate gets source URL, checked date, version/commit, access, license, hardware, benchmark protocol, observed results, unresolved blockers and decision. Revalidate docs, APIs, permissions and terms before code lands. No greenfield rewrite without a measured improvement and ADR.

This package intentionally describes research directions and gates, not an exhaustive API specification or committed implementation schedule.

## Next steps per gate (2026-12-23)

State is in [06](06-inventory.md). Steps are in order inside a gate; gates follow the dependencies above. Times and sizes are taken on one laptop with an RTX 5070 8 GB and are written down with the revision.

| Gate, state | Step | Check |
|---|---|---|
| **CR01** open | 1. Run `pnpm check` on the merged revision | Exit code 0, counts recorded |
| | 2. Repeat the Unity T2 | A new evidence file with the same keys; packaged game reaches its ending |
| **CR02** partly built | 1. Scene state before and after in the scene contract | Schema tests: a state that names a missing person or thing is refused |
| | 2. Scenes as bible entries that steps read | A changed line marks only its recording, sheet and take out of date |
| | 3. Cast capability (face, clothes) as data the planner reads | A scene with a person without a rig plans no detail shot of that face |
| | 4. Fixtures from unseen briefs and mixed genres | At least 5 briefs give valid scenes with no `filmProblems` |
| **CR03** partly built | 1. Film one dialogue and one corridor scene live, keep log and film | Every shot has zero `problems`, or each is listed; files and hashes recorded |
| | 2. Count obstruction and line crossing over those takes | Frames with hidden subject and unmarked crossings, both 0 |
| | 3. Record solve time per shot and time per film | Numbers in the evidence file |
| | 4. Save the sequence or say it is not kept | After closing and opening the editor the scene is in Sequencer with its cameras, or the comment and ADR-0006 say otherwise |
| **CR04** open | 1. Same close-up in Unity HDRP and Unreal | Same scene and light; p95 frame time, peak video memory, start and build time for both |
| | 2. S05 ADR | The owner has seen both; licenses, choice and fallback are written |
| **CR05** partly built | 1. Measure neck and hair on every take | Neck at most 0.1 cm at all sampled frames in 10 openings of one scene |
| | 2. Gaze that holds | Eyes stay on the named target within a written angle limit while the head turns |
| | 3. Two-person contact (hand over a thing) | Penetration at most 3 cm in every frame ([08](../08-characters-and-live-direction.md)) |
| | 4. Source manifest of a scene | Every person, garment, clip, voice and scan with source and license; one `unknown` blocks release |
| **CR06** partly built | 1. Subtitles for scenes in two languages | The 07 subtitle row passes for both |
| | 2. Effects, ambience and music with ducking | True peak at or below -1 dB; every contact has a sound |
| | 3. Scene in the game with watch, skip, reload | Same world after all three; handover row of 07 passes |
| **CR07** partly built | 1. Studio page for scenes on the existing routes | A person creates, plays, locks a shot and orders a film with no terminal |
| | 2. Edit a line, a cast member and a lens mid-production | Only dependent recordings, clips and pictures change, counted in the log |
| | 3. Keep alternative takes | Two takes can be compared and the earlier one restored |
| | 4. Critic that did not make the shot | A planted fault (hidden face, crossed line) is found in a fixture |
| **CR08** open | 1. Build the seven fixtures of [04](04-evidence-and-benchmarks.md) | Each runs from a clean clone with fixed inputs |
| | 2. Blind review | At least 10 people, scores and spread recorded; 07 blind review row |
| | 3. Release proof | Packaged build with rights, cost and hardware logs; no failed scorecard row |
