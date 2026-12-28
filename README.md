<div align="center">

# Zoawu

**Describe a game. Get an editable Unreal or Unity project, or a light game for phone and PC, built and play-tested on your own computer.**

[![CI](https://github.com/brutalstein/zoawu/actions/workflows/ci.yml/badge.svg)](https://github.com/brutalstein/zoawu/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-2f81f7)](LICENSE)
![Unreal Engine 5.9](https://img.shields.io/badge/Unreal_Engine-5.9-0e1128)
![Unity 6](https://img.shields.io/badge/Unity-6-222)
![Node 24](https://img.shields.io/badge/Node-24-3c873a)
![Status](https://img.shields.io/badge/status-early_development-d29922)

[Gallery](#gallery) · [How it works](#how-it-works) · [Measured results](#measured-results) · [Limits](#limits) · [Quick start](#quick-start) · [Documentation](#documentation)

</div>

![A mission on a private island, seen by the self-player](docs/images/play-villas.webp)

Zoawu is a local game studio. It writes a mission from a description, lays out the place, casts and dresses the people, records their voices, builds everything in the engine, and then plays the result to its end. You keep a normal engine project that opens without Zoawu.

> [!NOTE]
> Zoawu is in early development. Every picture on this page is a real capture from the Studio or from Unreal Engine; some are cropped, none is retouched. The characters, plants and furniture are ready-made assets from Epic Games and Fab. Zoawu selects, dresses, places and directs them.

## Gallery

### The game

<table>
<tr>
<td width="50%"><img src="docs/images/play-grounds.webp" alt="The agent walks through palms and shrubs"></td>
<td width="50%"><img src="docs/images/play-aim.webp" alt="The agent aims a pistol from between the trees"></td>
</tr>
<tr>
<td>Third-person play in a planted, walkable place</td>
<td>Disguises, suspicion, routines, weapons, traps and exits</td>
</tr>
</table>

![A generated island from the air](docs/images/island.webp)

*An earlier test island from the air. Land, sea, paths, houses and planting come from one site plan.*

### The people

![Eight MetaHuman characters, most of them speaking](docs/images/people.webp)

*MetaHumans in Unreal Engine. The first two are from a film scene, the others from the crowd of the island mission. Their lips follow the recorded voice.*

### The Studio

![The Play room of the Studio](docs/images/studio-play.webp)

*Before a new game or a new mission, the writer that you picked talks with you: it asks, shows example pictures when ChatGPT, Antigravity or the Pictures kit can draw them, and says how it understood you, with the tools that it wants to take and why. No kind of game has a fixed way: the model knows what each tool is for and writes its own plan. Nothing is made before you say yes. Then a screen shows what is being done and about how far it is, and the model looks at the result and may add what is still missing. Play: a chat shows each tool while it works, beside the steps and what the self-player sees. Only the talk, the plan and the files that you attach use a language model. Pictures, PDF, Word and text can go along with the first words; they are read once, by the model that you picked.*

![The Create room of the Studio](docs/images/studio-create.webp)

*Create: props built to size by Blender on your computer. Under "Your words" you describe any object, change what you do not like by words or by painting over it, and put the model into a place of your game. Under "Your models" you give a model bones, so that it walks and fights in a light game.*

## How it works

```mermaid
flowchart LR
  A[Description] --> B[Mission plan]
  B --> C[Site layout]
  C --> D[Voices]
  D --> E[Cast and props]
  E --> F[Unreal world]
  F --> G[Play test]
  G -->|every way was won| H[Playable game]
  G -->|a way was lost| B
```

A language model writes only the plan. Fixed code measures the layout, checks the rules and builds the place, so the same plan gives the same result. The last arrow back is a step that you start yourself.

| Department | What it does | Built on |
|---|---|---|
| **Game** | Reads a description, drafts a plan that you edit and approve | Built-in rules, Claude, Codex or Ollama |
| **World** | Lays out land, buildings, rooms, planting and light, and lets you change them live | Unreal Engine, Poly Haven |
| **Cast** | Faces, bodies, clothes and crowds | MetaHuman, Fab |
| **Film** | Scenes with direction, a solved camera and voices | Unreal Engine |
| **Play** | Missions with guards, disguises, traps and several ways to finish | ZoawuPlay, an Unreal plugin in this repository |
| **Light games** | 2D and casual games, and 3D games in places built of scanned things, for phone and PC | Phaser, three.js, Poly Haven, ambientCG, Jolt Physics, Recast Navigation, Effekseer |
| **Create** | Props with textures and detail levels; bones and moves for your models | Blender, Mesh2Motion |

## Light games

2D, hypercasual, puzzle, arcade and small 3D games take another way. The model writes one script for a shell that Zoawu brings along: a title screen, a level map with stars, settings, pause and result screens, touch, keys and gamepad, physics, ready pictures and scenery, music and sounds in one key, goals, and a pace that grows. Zoawu then plays the game on a slowed phone and on a computer with the game's own player, plays every level of a game that has levels (twelve of them, spread out, when there are more), sends faults and pictures back to the model, until it holds. Each game has a way in as from a studio: a painted cover, its title in letters of its own, and a menu. When you are content, you press *Pack the game*: Zoawu writes one HTML file, a Windows program and, where the Android SDK is installed, a signed Android app and its bundle for the Play Store, lays them into the folder `Package` of the game and says which one to open. The Windows program has a window of its own over the whole screen (WebView2, a part of Windows 11) and is not signed. A game can be made for computers alone, in first person with mouse and keys. The bundle has not been through the check of the store. What is known about feel, cameras, levels, enemies, sound and balance goes along to the model as skills, together with the genre sheets of Claude Code Game Studios. Every new 3D game is built of ready scans: real things, ground and skies from Poly Haven and ambientCG, put together like the maps of large studios and drawn with fewer triangles the further away they are. Zoawu refuses one that is made of boxes and balls, unless the game has to stay on this computer. Such a game moves by Jolt Physics, and takes Recast Navigation and Effekseer when it needs them. You turn all of these on and off under *Tools*; the page of a game names those that went into it.

The script of the model runs in a closed frame, and the game's own player outside the game: it sees a copy of what the game shows and answers only with touches and keys. A win or a point counts when the same game does not reach it untouched. [How a light game is kept apart](docs/arcade-isolation.md) says what that proves and what it does not.

In the Studio the game runs in a phone or a computer frame while you talk about it. The mouse is a finger there. Press *Point*, touch a place in the game and say what should change; colours and music change by hand at once, without a model.

This way is checked by automated tests with small example games. The tests that play them for long need a graphics card, so they run on a computer and not in the CI. On 27 December 2026 four whole games were made through it, each from one description ([records](docs/evidence/light-games-isolated/README.md)):

![Last Light Home, a lighthouse game with six levels: the web page and the Studio](docs/evidence/gallery/light/last-light-home-isolated.webp)
![Powder Pass, a snowplough game in 3D with five levels: the web page and the Studio](docs/evidence/gallery/light/powder-pass-isolated.webp)

![Fox in Bloom, a platform game with ten levels](docs/evidence/gallery/light/fox-in-bloom.webp)
![Cloudglass, a marble game in 3D with eight levels](docs/evidence/gallery/light/cloudglass.webp)

| Game | Written by | Levels won by its own player | Files |
|---|---|---|---|
| *Last Light Home*, 2D | Claude, in 5 min 58 s | 6 of 6 | web page, Windows program, signed Android app and bundle |
| *Powder Pass*, 3D driving | Codex, in 2 min 15 s | 5 of 5 | web page, Windows program, signed Android app and bundle |
| *Fox in Bloom*, 2D platformer | Claude, in 7 min 27 s | 10 of 10 | web page, Windows program, signed Android app and bundle |
| *Cloudglass*, 3D marble game | Codex, in 2 min 32 s | 8 of 8, after one repair | web page, Windows program, signed Android app and bundle |

The last two were made before the closed frame. Their players were rewritten by the model when they were tried again, and what was saved in the old web page is still there in the new one. Nobody but their own player has played them to the end, and the Android files have not run on a phone yet.

## Tools you can add and remove

The *Tools* room shows each program that Zoawu works with, whether it is ready, and how much room it takes. On Windows it opens the installer of a missing program and the uninstaller of one you no longer want; you confirm in its own window. Below that stands what Zoawu keeps beside your games: ready packs, voice and music programs, local models and build leftovers. Each can be deleted after a question that says what becomes free, whether new games need it, and how to get it back. Your games are not touched.

## Measured results

Pictures and films of the tests are in the [gallery](docs/evidence/gallery/README.md).

One new project, *Low Tide at Paradise*, from one description, on one laptop (RTX 5070 Laptop 8 GB, 31 GB RAM), 23 December 2026. The record is in [docs/evidence/one-description-mission.json](docs/evidence/one-description-mission.json).

| Step | Result | Time |
|---|---|---:|
| Mission plan | 9 buildings, 34 people, 5 stories | 9 min 42 s |
| Voices | 34 voices, 269 of 269 lines passed a speech-recognition check | 20 min 11 s |
| World in Unreal | 1,160 pieces, no unreachable place among 108 spots and 97 objects | 1 min 14 s |
| Play test | 6 of 6 ways won by the self-player, 87 to 548 s of game time each, one at the second try | 19 min 48 s |

On 24 December the same mission was tested again with music and packed for Windows ([record](docs/evidence/packed-mission.json)):

| Step | Result | Time |
|---|---|---:|
| Music | 5 cues that follow what happens, made on this laptop with ACE-Step 1.5 | about 2 min |
| Play test | 6 of 6 ways won, each at the first try | 14 min 28 s |
| Windows package | 5.4 GB; the self-player won the direct way in the packed game | 4 min 10 s, with most content already cooked |

The plan was not edited. The first run was not unattended: the first builds showed faults in Zoawu, which were repaired before the steps ran again.

During each play test Zoawu also watches seven rules of the world: nobody floats, sinks through the floor, stands inside a wall or in another person, jumps from place to place, gets lost off the walkable ground, or has a body that comes apart. A way that breaks them does not count as won. Two missions of another project passed the same version: *Ouzo, No Ice* with 6 of 6 ways, one of them at the second try, and *Still Water* with 3 of 3.

The automated tests run offline, without accounts or keys, on Windows and Linux: `pnpm check`.

## Limits

- **Proven once.** One new project has gone from one description to six won ways. The self-player proves that a mission can be won, not that it is fun or looks right.
- **One kind of Unreal mission.** The Play department makes third-person stealth missions. Each stands on an island, in one of three landscape styles: tropical, northern or Mediterranean. Missions have been won only on the tropical one so far.
- **Few faces.** The crowd uses 16 heads, so faces repeat in a large cast.
- **One packaged Unreal game.** It is a Development build and was played only on the computer that made it, and only the direct way.
- **The frame rate does not hold 60.** In the editor build at 1280×720, fifteen tests of three missions averaged 51 to 75 frames per second on the laptop above, and one frame in a hundred took 23 to 33 ms or longer. The packed game averaged 70. At 2560×1600 it reached 60 only with an internal resolution of 42 %.
- **Music is not judged by ear.** Zoawu measures level, clipping and the join of a loop, not whether the music is good.
- **The recorded voices are for non-commercial use.** The model that spoke the lines above does not allow commercial releases. Zoawu blocks them in the Unity release bundle, and says so beside the Windows build of an Unreal mission. VoxCPM2 (Apache-2.0) can take its place from the *Tools* room.
- **Two makers are not proven yet.** The programs for voices (VoxCPM2) and sound effects (MOSS-SoundEffect 2) are connected and tested with stand-ins only. What they make has not been judged.
- **Models by words are tried on five objects.** A helmet, a barrel and two chests came out well on the laptop above. A cartoon car did not: its picture showed it tilted, and the model has no front wheels and unreadable lettering. A model takes eight to fourteen minutes, and about half an hour at the highest detail. It is made from one picture, so the sides that it does not show are made up, and coloured glass turned black. None of the five has stood in an Unreal mission yet.
- **Pictures from a subscription are not cleared for sale.** ChatGPT and Antigravity can draw the picture for a model. Zoawu cannot tell who holds the rights in it, so the release check refuses a model made from one.

The Unity path and its gaps are described in [docs/status.md](docs/status.md).

## Quick start

Windows and [Node.js 24](https://nodejs.org) or later. Double-click `zoawu.bat`: it gets the parts, builds them, starts Zoawu and opens the Studio in your browser. Close its window to stop. No account or key is needed.

The same by hand, with pnpm:

```powershell
pnpm install
pnpm build
pnpm zoawu doctor              # shows which tools this computer has
pnpm zoawu serve --port 47123  # then open the link it writes; "pnpm zoawu studio" shows it again
```

| To make | You also need |
|---|---|
| Props | Blender 5.3 |
| The Unity sample | Unity 6 and Blender 5.3 |
| Unreal places, people and missions | Unreal Engine 5.9 with MetaHuman, the asset packs from Fab, and Claude, Codex or Ollama for writing |

The asset packs are not in this repository, because their licenses do not allow it.

## Security and ownership

- The Studio listens on `127.0.0.1` only, asks for a token, and opens only in a browser that you let in with its link.
- Keys stay in an encrypted store on your computer.
- Files are written only inside the project folder.
- Zoawu never changes from a local tool to a paid one by itself.
- Assets with an unknown or unsuitable license are blocked from release.

## Documentation

| | |
|---|---|
| [Architecture](docs/architecture.md) | How the repository is laid out |
| [Decisions](docs/adr) | Why it is built this way |
| [Status](docs/status.md) | The Unity path, its proofs and gaps |
| [Production readiness](docs/production-readiness.md) | What was proven, how, and what is left |
| [Roadmap](roadmap/README.md) | Research and what comes next |
| [Contributing](CONTRIBUTING.md) | How to work on Zoawu |
| [Security](SECURITY.md) | How to report a weakness |

## License

The code is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for third-party work and exclusions. Unreal Engine, MetaHuman and Fab are trademarks of Epic Games. Unity and Blender belong to their owners. Zoawu is not affiliated with any of them.
