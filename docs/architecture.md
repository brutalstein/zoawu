# How the repository is laid out

One rule carries the layout: **code lives with its department**. The same department has the same name in every layer, so a change to the world of a game is found under `world/` in the core, the daemon, the Studio and the tests.

## Layers

A layer uses only the layers above it in this table.

| Layer | Folder | What it does |
|---|---|---|
| Contracts | `packages/contracts` | The shape of all data (Zod and JSON Schema). One file for each subject |
| Core | `packages/core` | Rules and calculations: no network, no engine. What `src/studio.ts` exports also runs in the browser |
| Provider SDK | `packages/provider-sdk` | What every provider offers |
| Adapters | `packages/providers`, `packages/engine-adapters` | Model services and libraries; engines, their templates and local programs |
| Daemon | `services/local-daemon` | Runs the work and serves the Studio on 127.0.0.1 |
| Apps | `apps/studio-ui`, `apps/cli` | What a person uses. The Studio talks to the daemon only over HTTP |
| Workers | `workers/unreal`, `workers/dcc`, `workers/voice`, `workers/music` | Python for Unreal, Blender, voice and music. `audio_worker.py` runs the voice and music programs and ends them with the daemon. The workers read recipes and share no code with TypeScript |

## Departments

| Department | Core | Daemon | Studio | Tests |
|---|---|---|---|---|
| `plan` | brief, layout, production bible | reading, drafting, the talk before a game, the tools, the making of a plan | in `game` | `tests/plan` |
| `script`, `sound` | subtitles, languages, synthesis, score | in `film` | in `game` | `tests/plan`, `tests/film` |
| `cast` | crowds, who wears what | people of the game | `cast` | `tests/cast` |
| `world` | land, `site` (plan to place and mission) | places | `world` | `tests/world` |
| `film` | camera, direction | scenes, stories, recordings | `film` | `tests/film` |
| `play` | weapons, missions, moves, sounds, music cues in `sound` | missions written, made and played | `play` | `tests/play` |
| `arcade` | which wish is a light game, in `orchestration` | light games written, played on two devices, polished and packed | `arcade` | `tests/arcade` |
| `library` | | scans, own models, objects designed by words | `create` | `tests/providers` |

What serves every department has its own folders: `storage` and `orchestration` in the core, `server` and `runtime` in the daemon, `app` and `shared` in the Studio, `tests/platform` and `tests/engines`. `season` in the Studio holds the seasonal scenery.

No code decides which tools a game needs. `plan/toolbox.ts` is the one catalogue: what each tool does, which games it is for, which it is not for, and what a step gives it. The model reads it in the talk (`plan/talk.ts`) and writes the steps of its own plan. `planFaults` only checks that the plan can be carried out, and gives what is wrong back to the model. After the person's yes, `plan/making.ts` runs the steps, side by side where none waits for another, lets the model look at what came out, and lets it plan anew when a step fails. `plan/hands.ts` joins the tools to the rooms. A new tool needs an entry in the catalogue and its hand.

The script of a light game and its player are written by a model and are not trusted. The shell, the closed frame, the player's worker and the tester are kept apart as [arcade-isolation.md](arcade-isolation.md) says.

## Where something new goes

1. New data: a schema in `packages/contracts/src`, exported and entered in `CONTRACT_REGISTRY`.
2. A rule or a calculation: the department in `packages/core/src`, exported from `index.ts` (or `studio.ts` when the browser needs it too).
3. Work that needs a file, a process or a service: the department in `services/local-daemon/src`, and its route in `routes/`.
4. A page: the department in `apps/studio-ui/src`, with its style sheet beside it, listed in `styles.css`. The order there decides which rule wins.
5. Work inside an engine: a module in `workers/`. The numbers stay apart from the engine calls, so that they can be tested without an editor.
6. What an engine project is given: `packages/engine-adapters/templates`.
7. A test: the department in `tests/`.
8. A decision that is hard to turn back: a record in `docs/adr`.

Packages are used through their entry points only. No source file lies loose beside them. `tests/platform/structure.test.ts` holds both rules.

## What does not belong here

Games that somebody makes, downloaded packs, keys and recordings stay on that person's computer. `samples/` holds only the small projects that prove a part of Zoawu.
