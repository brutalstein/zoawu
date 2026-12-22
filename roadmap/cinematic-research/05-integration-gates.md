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
