# 02 — Adaptive direction and cinematic grammar

## The director's decision loop

1. Read actual scene geometry, gameplay state, cast/rig capability, asset bounds/anchors, navmesh, room topology, available animation, lighting and audio. Reject invented assets; request an asset/rig capability upgrade or choose valid staging.
2. Turn story beats into explicit objectives: what must be understood, whose reaction matters, what information is intentionally withheld, desired tension, time budget, and control handover.
3. Select a scene grammar and coverage policy; generate multiple candidate blockings, camera/lens/focus operations, light and sound cues, and editorial alternatives. Record why a camera moves or cuts.
4. Solve the candidates against scene geometry and performance. Render cheap engine-native previs; evaluate shots from rendered frames plus depth, ID masks, skeleton/pose, audio and state telemetry. Compare independent reviewer feedback and retry only failed components.
5. Publish an editable take and native timeline; keep alternatives, reproducible parameters and a rollback. At runtime use local bounded rules/solvers, not a cloud LLM per frame.

| Scene / genre | Adaptive examples (not rigid presets) |
|---|---|
| Dialogue drama / RPG | Speaker and listener reactions, eyelines, motivated close-ups, continuity across dialogue branches; character identity and expression beat spectacle |
| Horror / thriller | Deliberate negative space, restricted information and controlled sound, subject visibility traded against suspense; user comfort and controls remain valid |
| Action / adventure | Spatial geography, anticipation, readable contact, acceleration-aware tracking and seamless handover; keep gameplay targets visible |
| Racing / sports | Follow direction and velocity, readable course/action, replay cameras independent from player control; limit disruptive camera movement during play |
| Strategy / puzzle / cozy | Stable and readable geometry/UI, selective reveals and restrained animation; optional cutaways do not obscure required information |
| Stylized / fantasy / simulation | Art-directed exaggeration or physically realistic behavior as explicitly requested; do not force photorealism or cinematic black bars |

Profile fields: shot scale, camera elevation, lens/sensor/FOV, composition targets, movement and cut policy, pacing, depth of field, light contrast/color, palette, actor expressiveness, sound density, camera comfort and information visibility. Blend profiles by beat, not arbitrary randomization. Do not equate film craft with shallow focus, LUTs or perpetual camera shake. Preserve [07](../07-cinematic-studio.md)'s one-take preference for seamless story gameplay, but allow reasoned cuts in genres/scenes where the director and user approve them; this is a proposed policy extension, not a replacement of the existing requirement.

## Algorithms / reuse candidates

| Problem | Approach |
|---|---|
| Narrative sequencing | Causal beat graph, hierarchical task network / behavior tree, pre/postconditions and branch coverage; LLM proposes typed plans, validator rejects invalid transitions |
| Staging | Navmesh, inverse kinematics (IK), reach/contact constraints, constraint satisfaction or OR-Tools CP-SAT for marks and discrete timing; reserve collision-free actor paths |
| Composition | Sample cameras on valid rails/orbits/volumes; screen-space target size, headroom, eyeline, rule-of-thirds / intentional asymmetry, focal length and occlusion via depth/raycast |
| Camera motion | A*/navigation or spline candidates around static/dynamic blockers; refine with constrained least squares / trajectory optimization. Quaternion orientation and jerk-limited translation, focus/exposure continuity and collision sweeps |
| Editorial | Shot graph + dynamic programming / beam search over duration, narrative focus, 180-degree continuity, cut-on-action, reaction and rhythm costs. Add deliberate exception markers and minimum shot dwell; use a continuous path when required |
| Runtime selection | Event-driven state tree, short-horizon replanning, hysteresis/cooldown, obstacle-aware framing, safe fallback; no cinematic interruptions during disallowed gameplay states |
| Performance | Motion matching / pose search + inertialization, retargeting, IK and contact correction; constrained generated motion only as an editable candidate |
| Visual criticism | Engine metadata hard gates first; VLM evaluates framing, emotional readability and stylistic coherence on reference/previs frames. Calibrate against blinded humans; never self-certify with the generating model |

Example objective: minimize weighted occlusion, composition error, camera jerk, discontinuity, cut frequency, semantic mismatch, collision risk and render cost. Treat forbidden state changes, penetration, missing rights/assets and unsafe player control as hard constraints rather than compensable costs. Weights and tolerances are versioned per style and scene. Use fixed seeds, input hashes, bounded iterations and report infeasibility rather than fake success.

## Game-specific continuity

A native sequence is a contract with entry/exit state, actors, transforms, animation pose, camera transform/FOV/focus/exposure, audio bus and input ownership. Test watch, skip, pause, save/reload, checkpoint, repeated trigger and every reachable branch. Apply game events once; do not duplicate rewards or despawn actors on skip. Preserve current costume, injuries, held props, weather and scene state. Return player control predictably, with motion-reduction and camera options.

Studio UI: show live engine preview, blocking and camera path, timeline lanes for actor/camera/light/audio/events, reference vs candidate, shot reasons, constraint warnings, cost and progress; let the user lock a take/asset or edit a precise moment. Three.js proxy can remain a fast planning preview but must be visibly distinguished from actual engine pixels. Recompile only dirty artifacts.

## Research

- [FilmFlow / CinemaBench (Oct 2026)](https://arxiv.org/html/2610.30753v1): concurrent camera primitives, scene-grounded interpreter/scout/director/critic, rendered feedback.
- [Mind-of-Director (Mar 2026)](https://arxiv.org/html/2603.14790v1): synchronized script, blocking, camera and previs editing.
- [CamPilot (Sep 2026)](https://arxiv.org/abs/2609.10943): multi-agent camera planning and learned cinematic preferences; video research, not an engine solver.
- [EditIQ (2025)](https://arxiv.org/abs/2502.02172): dialogue/saliency-informed editorial optimization; adapt ideas to native multi-camera coverage rather than simply cropping video.
- [Intelligent Cinematography survey](https://link.springer.com/article/10.1007/s10462-024-11089-3): formal shot language and automated camera planning.
- [Unity Cinemachine Deoccluder](https://docs.unity.cn/Packages/com.unity.cinemachine%403.1/manual/CinemachineDeoccluder.html), [ClearShot](https://docs.unity.cn/Packages/com.unity.cinemachine%403.1/api/Unity.Cinemachine.CinemachineClearShot.html): reuse before writing a camera subsystem.
- [OR-Tools](https://developers.google.com/optimization), [Recast/Detour](https://github.com/recastnavigation/recastnavigation), [SciPy optimization](https://docs.scipy.org/doc/scipy/reference/optimize.html): candidate algorithm libraries, assess overhead and licenses; don't import a second physics/nav engine when the native one suffices.
