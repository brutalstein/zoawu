# 07 — A studio that works like a studio

Owner requirement, 2026-12-22. This document says what it means and in which order it is built.

- Departments work on their own tasks at the same time and stay in step: one writes the subtitles, another designs the look, another models.
- Cinematics feel like a film, in the way God of War Ragnarök does it, and pass into play without a visible seam.
- Every detail is considered. The minimum bar is the level of Red Dead Redemption 2 and 007 First Light.

## What the bar means

Those games were made by very large teams over many years. Zoawu makes one room today. The bar is therefore the target every department is measured against, not a description of the product. Two rules follow:

- Reach it in depth before breadth: a few minutes at that level come before an hour below it.
- No text in the product, README or marketing says a game has reached the bar until the blind review in the scorecard passes. This is the existing rule in the [master roadmap](README.md).

The games are references for craft only. No assets, characters, story, music or recognizable shots are copied from them.

## Departments that work at the same time

Roles and their gates are in [03 Virtual studio](03-studio-orchestration.md). The planner names the department of every step, and steps of different departments run at the same time (S01).

Wanted behavior, of which the first point works today:

1. Every step whose inputs are ready may start. Limits are the real resources: one Unity editor per project, GPU memory, processor cores, the money the user approved.
2. All departments read one **production bible**: script, style, characters, world, shot list and timing sheet. Each entry has an ID and a revision. Nobody works from a copy.
3. When an entry changes, exactly the work that used the old revision becomes out of date. The rest is kept.
4. Departments meet at fixed **sync points**. Nothing passes one with a missing or outdated part.

| Sync point | Who delivers | Passes when |
|---|---|---|
| Script lock | Narrative, Game Design | Every scene has a purpose, a place, characters and a first and last state |
| Look lock | Art Direction, Concept, Lighting | One approved picture per scene and character, and the values to rebuild it |
| Previs lock | Cinematics, Level Design, Sound | The whole scene runs in the engine with placeholders, final timing and spoken placeholder lines |
| Content lock | Modeling, Characters, Animation, Voice, Music, Subtitles | Every ID in the timing sheet points to an approved, current file |
| Picture lock | Direction, Lighting, Mix, QA | The scorecard is measured on the packaged game |

The Studio Director compares the parts at each point and sends work back with a reason. The department that made a part never approves it.

## Cinematics that become the game

The defining choice is one unbroken camera, rendered by the game itself. A pre-rendered video cannot hand over to play without a seam, so it is not used for story scenes.

- **Script to shots.** Each beat states what the viewer has to understand and feel. Shots follow from that: framing, lens, move, focus, light, sound, length.
- **One take.** Scenes are staged so that the camera travels between subjects. A cut needs a written reason.
- **Real actors.** The same character, outfit, place and damage as in play. Nothing is swapped for the scene.
- **Handover.** The scene ends on the play camera. Position, direction, lens, focus and exposure blend while the character moves from the acted pose into the movement system. Control returns during the blend. There is no fade, no loading and no jump, in either direction.
- **Skip.** Skipping leaves the world in the same state as watching to the end.

## Scorecard

Measured on the packaged game at 1080p on the project's target computer. A row without a measurement counts as failed.

| Area | Minimum | How |
|---|---|---|
| Frame time | p95 at or below 16.7 ms in play, 33.3 ms in cinematics, no hitch over 50 ms | Recorded playthrough |
| Handover | Between two frames the camera moves at most 5 cm and turns at most 1 degree more than in the frame before; no black or frozen frame | Camera log and frame comparison |
| Surfaces | 1024 texture pixels per meter within 3 m of the camera, no visible repeat | Asset check, screenshots |
| Light | Global illumination, contact shadows, volumetrics and one exposure plan per scene | Render settings, look review against the approved picture |
| Characters | Skin, eye and hair shading, face animation on every spoken line, feet slide at most 2 cm per step | Motion check, close-up review |
| Lip sync | Mouth and voice within 80 ms | Timing sheet against rendered frames |
| Subtitles | At most 2 lines of 42 characters, at most 17 characters per second, on screen within 100 ms of the voice, speaker named, readable size setting | Automatic check for each language |
| Sound | Dialogue understandable over the mix, music ducks under voice, true peak at or below -1 dB, every contact has a sound | Meter and playthrough recording |
| Story state | Watching, skipping and reloading give the same world | Automated comparison |
| Blind review | At least 10 players score each area from 1 to 5 next to sequences of the reference games; median no more than 0.5 lower | Human test. AI scores are advice only |

## Work order

Each step ends in something that runs. "Today" is the state on 2026-12-22. Later work in Unreal towards S05 to S07 is listed, with its proof or lack of it, in the [inventory](cinematic-research/06-inventory.md) of 2026-12-23; none of S05 to S07 has passed its "Done when".

| ID | Deliverable | Today | Depends on | Done when |
|---|---|---|---|---|
| S01 | Departments run in parallel within resource limits | **Done**, see below | U06 | Two departments overlap in the recorded times, the result equals a serial run, a crash loses no work |
| S02 | Production bible with revisions, timing sheet and sync points | **Done**, see below | S01 | Changing one line of script makes only its voice, subtitle and shots out of date |
| S03 | Script and subtitle departments: scenes, lines, subtitle files in English and Turkish | **Done**, see below | S02 | Any brief gives a script the user edits; subtitles pass the scorecard row |
| S04 | Camera department: shot list, lenses, focus, one-take staging, handover to play | **Done**, see below | S02, S03 | An unbroken 60 second scene passes the handover and story state rows |
| S05 | Refined in [08](08-characters-and-live-direction.md). Film-grade picture. First an ADR with a measured comparison of Unity HDRP and Unreal 5 | Built-in renderer, one light setup | S04 | The S04 scene passes the light and frame time rows |
| S06 | Refined in [08](08-characters-and-live-direction.md). Characters: one believable human with body and face animation | None | S05 | A 20 second close-up passes the character rows |
| S07 | Voice and lip sync, local first, licensed voices only | None | S03, S06 | Dialogue scene in both languages passes the lip sync row |
| S08 | Score and full mix with stems that follow the story | Background sound and effects | S04 | Music changes at story beats, sound row passes |
| S09 | World: connected places without loading, props and surfaces at the bar | One room, eight prop kits | S05 | Five minutes of walking and playing pass surfaces and frame time |
| S10 | One 10 minute chapter by all departments | One room, about 15 seconds of automatic play | S01 to S09 | Every scorecard row passes, blind review included |

S01, measured on 2026-12-22 with real Blender and Unity on the development computer:

- Up to four props are modeled at once, as many as free graphics memory and memory allow, while Unity opens and compiles the project next to them. One Unity runs at a time. The eight props of Signal Below took 32 seconds instead of about 92. The start and finish of every step are in [phase-1-t2-evidence.json](../docs/evidence/phase-1-t2-evidence.json).
- Compared with the serial run before it, seven of the eight models are identical to the byte. The eighth has the same triangles and differs by 12 bytes; two serial runs of the same props differed by 8 to 28 bytes too. The packaged game reached its ending, and so did the one built from the release archive.
- The daemon was killed while four props and Unity were running. Finished steps were kept. The restarted daemon took up the five interrupted steps by itself after at most 30 seconds, and the game was built and played to its ending.
- Studio shows who worked when, on the Pipeline page.

S02, measured on 2026-12-22 with real Blender and Unity, decided in [ADR-0003](../docs/adr/ADR-0003-production-bible.md):

- Every plan is written to a production bible: two script lines, two shots, the intro timing sheet, look, sound, room and eight props, each with revisions. Steps declare the entries they read and build from the revision they started with. The pipeline is a table of step definitions, so a new department adds rows, not planner code.
- Four sync points are steps of their own. Script and look lock follow the plan approval; previs and content lock pass only when everything before them finished on the current entries. A test shows the previs lock stopping an out-of-date intro before QA.
- Changing the opening line of Signal Below kept 13 finished steps (style, sound, game code, the eight props, look lock and room) and redid 7: script lock, subtitles, intro, previs lock, content lock, build and play, release. That took 142 seconds against 184 for the whole game. The longer line lengthened the intro from 5.6 to 6.9 seconds, both shots were retimed from the sheet, and each shot carries its own subtitle.
- Subtitles start a new cue at every sentence, keep two balanced lines of at most 42 characters, and fail the step below 5/6 of a second or above 17 characters a second.
- Studio lists the bible on the Pipeline page: every entry, its revision, and the steps that read it, with those that used an older revision marked.
- There is no voice yet. S07 adds it as steps that read the same lines.

S03, measured on 2026-12-22 with real Blender and Unity, decided in [ADR-0004](../docs/adr/ADR-0004-script-and-languages.md):

- Every brief, English or Turkish, gives a script in both languages: characters, an opening, an answer to every goal and an ending. Studio edits it side by side, with the subtitle as the game shows it, and names every text a translation still lacks.
- The packaged game played itself in both languages at the same time. All 8 subtitles of each language were on screen, at most 3 ms off the timing sheet, with their speaker, in two rows of at most 42 characters, in Turkish at the largest size. The check runs in the build step, so a game that breaks the row is not released.
- Language and subtitle size can be changed in the game with Esc, in the middle of a sentence too. No text is stored in the scene.
- Changing the opening line in both languages kept 13 of 21 steps and took 173 seconds, most of it building, playing and releasing.

S04, measured on 2026-12-22 with real Blender and Unity, decided in [ADR-0005](../docs/adr/ADR-0005-one-camera.md):

- An opening of 61.5 seconds with 8 shots plays as one take and ends in the player's eyes. The packaged game recorded 5846 frames of its own camera: 61.5 seconds without a break, the movement changes by at most 0.62 cm and the direction by at most 0.58 degrees from one frame to the next (limits 5 cm and 1 degree), no black and no frozen picture.
- Watching, reloading and skipping the opening left the same world: 97 things compared by place, state and light.
- A line of the script says what the camera shows, how close, with which move, lens and focus, and why. Studio plays the result in the browser with the real room before anything is built.
- Staging the new opening kept 13 of 22 steps and took 292 seconds, two full playthroughs and the release included.

S05 decides the engine question. Unreal has the stronger film toolset and MetaHuman; everything proved so far runs on Unity. The comparison uses the same scene on the same computer and checks the license of every character tool. Until then S01 to S04 are built so that script, timing sheet and shot list do not depend on an engine.

## Honest limits

- The development computer has 8 GB of graphics memory. That is enough to build and measure S01 to S05. Large local models for characters or music may not fit, and the target frame time may need a lower resolution with upscaling. The scorecard records which.
- Performance of real actors is what the reference games are built on. Generated voice and motion may miss the bar in S06 and S07. Recording a person, or a paid service the user picks and approves, are the alternatives. Zoawu never switches to a paid one by itself.
- Taste cannot be measured fully. The user approves script lock, look lock and picture lock.
