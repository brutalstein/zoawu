# 01 — Studio operating model

A production company is a system of coordinated decisions, not a room full of independent chatbots. Use logical roles over the existing task DAG; staffing and tools are selected per project and can share a model. The director owns meaning, the producer owns delivery constraints, specialists own artifacts, and independent review owns acceptance.

| Authority | Work product / responsibility |
|---|---|
| User / executive producer | Creative brief, approved style, scope, platform, spend and release permission; can lock or override any creative choice |
| Creative director + game director | Game identity, intended emotion, player agency, genre rules, creative conflict arbitration |
| Producer / production coordinator | Shot and asset breakdown, resource-aware scheduling, milestones, cost/risk, change requests, dependency and revision tracking |
| Narrative + quest + dialogue leads | Story causality, player branches, objective, dramatic beat, character motivation, localization, world-state pre/postconditions |
| Art director + production designer | Visual grammar, scale, palette, costume, set dressing, material and character bible |
| Cinematic director + director of photography | Blocking, lenses, camera intent, coverage, shot duration, focus, exposure and editorial direction |
| Casting / performance / animation leads | Consent and identity, body/face acting, gaze, contact, rig, motion, performance continuity |
| Environment / props / lighting / VFX / technical art | Set, surfaces, motivated light, shared physical conditions, simulation and platform budgets |
| Editor + sound lead + composer | Rhythm, continuity, dialogue, Foley, spatial audio, music motifs, stems, subtitles and mix |
| Engine / tools / gameplay leads | Native assets, timeline compilation, interaction and save/skip/handover semantics, profiling |
| Independent QA / creative review / rights / release | Geometric/physical validation, blind human review, accessibility, provenance, package and evidence; no self-approval |

## Dynamic organization

Read a structured production brief: genre and subgenre, audience/rating, artistic references (craft only), game loop, camera/control scheme, story structure, cast profiles/rigs, asset inventory, target hardware, language, accessibility preferences, budget and privacy. Produce a capability-gap and risk list, then instantiate only required role/task templates. A dialogue drama emphasizes acting and editorial; a racer emphasizes spatial legibility, speed, engine audio and transitions; a minimalist puzzle does not need photoreal humans. Mixed genres use scene-level profiles under the global style bible.

The shared bible owns project/scene/beat/shot/take IDs, asset references with revisions, approved reference frames, cast identity and wardrobe, world clock/weather/lighting, geometry/contact points, performance and timing, state before/after, licenses and evidence. Use a scoped immutable input snapshot per task and typed artifact outputs; no independent agent memory is the authority. Merge compatible changes; resolve conflicts through the director and producer; invalidate only affected descendants. Human approval for script/look/previs/content/picture locks and spend/release, aligned with [07](../07-cinematic-studio.md). Run department-specific parallel jobs with GPU/engine locks, work queues, retry budgets and deterministic fallbacks. Use critic/repair loops with explicit stopping conditions, not agent debates.

## Industry practices worth borrowing

- [Santa Monica Studio: one-shot camera engineering](https://sms.playstation.com/stories/evolving-our-tech-building-powerful-and-unique-game-talented-creatives): integrated performance capture, gameplay animation and camera direction. Build the camera and handover together, rather than after the gameplay.
- [Naughty Dog GDC 2021](https://www.naughtydog.com/blog/naughty_dog_at_gdc_2021): animator-led motion matching with production iteration; keep technical animators and QA in the loop.
- [Pixar / OpenUSD](https://openusd.org/dev/intro.html): non-destructive layered scene composition across departments. Use the pattern even if a project's native format is not USD.
- [Mind-of-Director (2026)](https://arxiv.org/abs/2603.14790): research precedent for collaborative screenplay, virtual set, actor behavior and camera planning.
- [Academy Software Foundation](https://www.aswf.io/) and [OpenTimelineIO](https://opentimelineio.readthedocs.io/en/latest/tutorials/otio-timeline-structure.html): investigate reusable interchange, color and pipeline tooling. Proprietary DCC tools are optional adapters, never a requirement for a free project.

Public talks describe practices, not complete private AAA source code or proprietary organizational charts. Do not imply access to internal Rockstar, Sony or Naughty Dog systems.
