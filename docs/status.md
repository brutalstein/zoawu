# Status of the first phases

This is the state of the Unity path, which was built first. For the Unreal departments see [ADR-0006](adr/ADR-0006-film-department.md) and the [inventory](../roadmap/cinematic-research/06-inventory.md).

- **Phase -1 (Foundation Selection — R01–R07)**: **COMPLETED** — see [ADR-0001](adr/ADR-0001-foundation-and-architecture.md) and [Phase -1 Reports](evidence/phase-minus-1/R01-doctor-report.md).
- **Phase 0 (Core No-Key Infrastructure — C01–C07)**: **COMPLETED & VERIFIED** — contracts, SQLite WAL durable DAG + crash recovery, safe path broker, Windows DPAPI vault, integer-micros budget ledger, mock adapters, authenticated loopback daemon, and `zoawu` CLI.
- **Phase 1 (vertical proof on Unity 6, per [ADR-0002](adr/ADR-0002-primary-live-engine-unity6-and-blender5.md))**: working end to end, with gaps listed below.
  - **Forge**: eight parametric prop kits built by local Blender (`workers/dcc/forge.py`), with baked PBR textures, two LODs, a preview render, and GLB validation. No model service, no credits, CC0 output.
  - **Game plan from your brief**: write what the game is, in English or Turkish. Zoawu reads the place, goals, counts, colors, room size and time limit, draws the floor plan with the path the player walks, and lists what it cannot build. You edit and approve the plan before anything runs. The built-in reader is rule-based and offline; an installed Ollama model with an Apache 2.0 or MIT license can read the brief instead.
  - **Pipeline**: the approved plan becomes the steps that turn a new, empty folder into a playable Unity game: style bible, sounds, game code, props, room, Timeline intro, Windows build played to its ending, and a release behind an approval. Every plan is kept as a production bible: script lines, shots, timing sheets, look, sound, room and props, each with revisions. Approve a changed plan and only the steps that read a changed entry are done again: change the opening line and the props, room and code stay, while the subtitles, the camera and the steps after them are redone. Sync points (script, look, previs and content lock) stop work that was built on out-of-date entries. Change a prop in Create and the steps built on it are marked out of date, with one button to rebuild them. Departments work at the same time: several props are modeled at once while Unity prepares the project, and a timeline shows who worked when. After a crash the daemon goes on where it stopped.
  - **Script and subtitles**: every plan has a script in English and Turkish with an opening, an answer to every goal and an ending. You edit both languages side by side. The player changes language and subtitle size in the game with Esc, in the middle of a sentence too. The packaged game checks that every subtitle was on screen, in time, complete and with its speaker.
  - **Camera**: each line can say what the camera shows, how close, with which move, lens and focus. Zoawu computes one unbroken path through the room and plays it in Studio before anything is built. In the game one camera goes from the scene into the player's eyes without a cut. The packaged game measures that camera in every frame and checks that watching, reloading and skipping the opening leave the same world.
  - **Sound**: background sound, footsteps, props, door, timer and ending are synthesized by Zoawu from formulas (`packages/core/src/sound/sound.ts`), so they need no samples or model and are CC0. The plan picks the background sound from the brief, and you can listen and change it.
  - **Release**: after your approval you get `Release/<Game>-Source.zip`, a normal Unity project with its notices, and `Release/<Game>-Win64.zip`. The source is unpacked in an empty folder, built there and played to its ending; the game you ship is that build. If it fails, no archive is left.
  - **Studio**: Game (brief, floor plan, plan editor), Create (describe or configure a prop, generate, inspect in 3D), Library, Pipeline and Tools.
  - **Live T2 proof** (`pnpm t2:signal-below`, evidence in [phase-1-t2-evidence.json](evidence/phase-1-t2-evidence.json)): the same pipeline on the sample project with Blender 5.3.1 and Unity `6000.4.8f1`. The packaged `Game.exe` plays itself from intro to ending. The run fails if any step leaves no real output, the ending is not reached, a captured frame is blank, or the game made no sound.

![Studio Game view: brief, floor plan and plan editor](images/game-plan.webp)

![Studio Create view](images/studio-create.webp)

![Signal Below, frame captured from the packaged build](images/signal-below.webp)

## Known gaps

- Every game is one closed first-person room: up to five goals (restart terminals, turn valves, collect keycards, crates or barrels), then the exit door. Enemies, weapons, characters, music, voices, several rooms and other camera views in play are not built. The Game screen says so when a brief asks for them.
- The built-in reader matches words, so it can miss goals that are phrased in unusual ways. Check the plan before you approve it.
- The room, cinematics and build steps need a Unity project. In other folders and for other engines they are only recorded or simulated, and Studio says so.
- Subtitles have no voice yet.
- Rebuilding the room replaces the generated scene and scripts under `Assets/Zoawu`. The previous version is kept in `.zoawu-checkpoints`.
- Close the project in the Unity Editor before running these steps. Unity allows one instance per project.
- The prompt box of **A kit** matches words to a kit, colors, wear and size. A model straight from words is made under **Your words**, with the kits Pictures and Shapes or a subscription that draws.
- Meshy has never run against a real account here.
