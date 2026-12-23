# ADR-0006: Scenes as data, filmed in the real place

- **Status**: Accepted as built, open points below. It records the code as of 2026-12-23 and does not decide the engine (S05).
- **Date**: 2026-12-23
- **Owner**: Lead Engineer (`zoawu`)
- **Roadmap**: [07](../../roadmap/07-cinematic-studio.md), [08](../../roadmap/08-characters-and-live-direction.md), [CR01 inventory](../../roadmap/cinematic-research/06-inventory.md)
- **Builds on**: [ADR-0003](ADR-0003-production-bible.md), [ADR-0005](ADR-0005-one-camera.md)

## Context

The Studio could already make a person (Cast) and a place (World) in Unreal from a recipe while somebody watches. A scene needs both at once: people who stand on the floor of that place, speak, walk and are filmed. The camera path of ADR-0005 is computed for the room of a Unity game and knows nothing of an Unreal level or a MetaHuman.

## Decision

1. **A scene is a declarative recipe** (`FilmRecipeSchema`, `film/<id>.json`): place, genre shares, people with their marks, beats (who, to whom, what is said, feeling, meaning, tension, walk, rest) and shots (whom, size, height, move, lens, focus, reason). The recipe holds what somebody decided. Timing and camera places are derived and not written into it, except a camera that a person set up by hand (`eye`).
2. **The director is plain code** (`packages/core/src/film/direction.ts`). Genre shares are mixed into tendencies (dwell, closeness, stillness, withholding, height, focus, lens). `cutSheet` says when each beat and shot happens, from the recorded voice where there is one and from a word count where there is none. `planShots` gives every shot a reason and keeps what is `locked`. `filmProblems` names shots an editor would send back.
3. **A mind writes the scene, not the shots.** `scene.ts` asks for people, marks and beats in a flat schema and keeps only cast members that exist. The daemon then plans the shots again when genres, gentle mode, people or beats changed.
4. **The camera is solved against the real geometry, in the engine** (`workers/unreal/framing.py`, `film.py`). Many spots are tried with traces against the walls and people that are there. The solver is plain geometry behind three questions (`sees`, `free`, `depth`), so it is checked offline with boxes. People are moved to free floor, and every correction is reported.
5. **The take is the engine's own timeline** (`workers/unreal/reel.py`): one Level Sequence with the people, a camera per shot and the camera cuts. There is no second timeline format.
6. **One editor serves all rooms** (`room.ts`, `studio.py`). `Stage` holds the single editor of the computer. Within a project it walks from desk to desk; for another project it closes and opens again. Films are a third `Rooms` subclass next to Cast and World, with the same recipe, desk, state and revision check.
7. **What is only known by trial is measured, not assumed.**
   - Hair follows a person who is moved by a timeline only with `r.HairStrands.SwapType 1` (`desk.py`).
   - Whether a MetaHuman face follows the neck of its body differs from one timeline binding to the next. The neck is measured, and whoever is torn by more than 0.1 cm is bound again, at most 16 times (`film.py`, `join`).
   - Epic's auto rig is asked for one person at a time, because the service drops one of two that ask at once. It takes about 100 s as measured on one laptop with an RTX 5070 8 GB; [08](../../roadmap/08-characters-and-live-direction.md) recorded about 150 s on 2026-12-22.
8. **Light on faces is metered** (`meter.py`): at night the exposure of each shot follows the lamps before the faces; by day the engine's own eye is used.
9. **The film is pictures plus voices.** Each frame is photographed at 30 frames a second and 1920 x 1080, then joined with the voice lines by ffmpeg (`splice.py`). Without ffmpeg the pictures stay.

## Alternatives weighed

| Alternative | Why not, as the code shows |
|---|---|
| Store camera positions in the recipe | They are wrong as soon as a place, a person or a line changes. Only a hand-set `eye` is stored |
| Reuse the Unity camera path of `camera.ts` | It works on the Zoawu room layout, not on an Unreal level with MetaHumans |
| A preset per genre | A scene mixes genres; numbers mix, presets do not |
| An own timeline, copied into the engine | The engine's sequence is the thing the engine plays and can be edited there |
| An editor per room | Two do not fit in one graphics card, and opening one takes most of a minute |
| Give the face clip its own bones | Only without them does the face follow the body |
| Let the engine's eye expose night scenes | It burns out a lit face in a dark room and adapts anew after every cut |

## Consequences

- A new genre is one member of `GenreSchema` and one row of numbers. A changed line leads to a new cut sheet and the same recipe.
- Shots, timing and genre rules are tested offline (`tests/film/direction.test.ts`, `tests/film/film-service.test.ts`). `framing.py`, `acting.py`, `meter.py` and `blend.py` check themselves and run from `tests/cast/cast-recipe.test.ts`. `film.py`, `reel.py` and `splice.py` have no offline check; only a run in the editor tests them.
- Scenes are cut between cameras. ADR-0005 (one unbroken camera that hands over to play) still holds for the Unity game and is not met by this department.
- The department stands beside the production DAG: it writes no bible entries, has no task steps and passes no sync point.
- Who can play and where depends on what Cast and World made. A person or place that a scene uses is not removed.

## Open points

1. **The sequence is not saved.** `reel.py` and `film.py` call no save, the place is not saved, and the cameras are destroyed when the editor leaves. From reading the code, the scene does not stay in the project's Sequencer after the editor closes, although `reel.py` says it can be found there. To be tried live.
2. **No page in the Studio.** The daemon serves `/film`; `apps/studio-ui` does not call it.
3. **Not part of the game.** No trigger, skip, pause, handover to play or same-world proof for these scenes. An MP4 is not a playable cinematic ([07](../../roadmap/07-cinematic-studio.md)).
4. **Sound is voices only**, mixed flat: no effects, music, ambience, spatial mix or subtitles. Voices are English.
5. **Rights.** The voice model in use allows no commercial use. Its license is shown in the list of scenes; nothing stops a film that contains it.
6. **Engine choice.** S05 asks for a measured Unity HDRP and Unreal comparison in an ADR. There is none yet, while ADR-0002 names Unity as the verified engine.
7. **Film frame time, peak video memory and time per film** are not recorded in the repository.
