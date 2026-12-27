# Free sources, and what they are worth

What each department uses, checked on 2026-12-23. Everything here costs nothing; nothing here can start to cost something without a key that the user gives and a budget that the user sets.

| Department | Used now | Rights | Enough? |
|---|---|---|---|
| Thinking | Claude or Codex by the user's own subscription, Ollama on the computer | The user's own | Yes. Ollama keeps a private project on the computer, with weaker plans |
| Surfaces | Poly Haven, ambientCG (about 1,900 with all maps) | CC0 | Yes |
| Objects, skies | Poly Haven, Blender | CC0, own work | Skies yes. Objects only for common things |
| Plants, buildings, furniture | Free packs from Fab and Epic's samples | Epic's terms, per listing | Yes for a warm coast. Each other climate needs its packs named in `goods.json` |
| People, clothes | MetaHuman, Epic's crowd sample, free clothes from Fab | Epic's terms | Good, but suits and shirts are few |
| Movement | Epic's samples, free motion packs from Fab (standing: Kalungis Arcana, Gamma Studio) | Epic's terms, per listing | Yes for standing, walking, sitting, fighting. Few gestures for talk. Mixamo is left out: no public API, and its files may not be handed on with a tool |
| Sounds | CC0 packs, Epic's samples | CC0, Epic's terms | Yes |
| Sounds of traps and switches | MOSS-SoundEffect 2 on the computer (kit *Sound effects*) | Apache-2.0 | Written, not yet tried with the true program |
| Skills for light games | Eleven texts of our own, drawn from Awesome GameDev Agent Skills and Claude Code Game Studios. Each can be turned off under Tools; those that are on go to whoever writes the game, and the page of a game names those that went into it | Apache-2.0, MIT | They advise. What a game must hold to is what the trial checks |
| Voices | VoxCPM2 on the computer (kit *Voices*) | Apache-2.0 | Written, not yet tried with the true program |
| Voices | An older voice program on the computer | **Non-commercial** | For trials only: the release check refuses it |
| Music | ACE-Step 1.5 on the computer | **MIT** (code and turbo model) | Instrumental mission cues. For setup and release rights, see [ADR-0010](adr/ADR-0010-mission-music.md) |
| Music | Made by Zoawu itself | Own work | The weakest part |
| Objects from a sentence or a picture | Z-Image Turbo draws, FLUX.2 klein 4B changes the drawing, TRELLIS.2 shapes it, all on the computer (kits *Pictures* and *Shapes*) | Apache-2.0, Apache-2.0 and MIT | Tried on 26 and 27 December on a laptop with 8 GB of graphics memory: a drawing takes 24 seconds, a change 18, a model eight to fourteen minutes, or 32 at the highest detail |
| Objects from a sentence | Meshy, with the user's key | By plan | Never tried on a real account |

A subscription can draw as well: with *ChatGPT* (Codex) or *Antigravity* picked in Create, the drawing comes from there and only the model is made on the computer. Tried on 27 December: ChatGPT took 41 seconds, Antigravity 92 seconds at the third try, after its servers were full once. Who holds the rights in such a picture depends on the terms of the plan, which Zoawu cannot read. So a model made from one counts as `unknown` and the release check refuses it until somebody has settled its rights.

## Engines and models inside light games

| What | Where it works | What it gives |
|---|---|---|
| [Jolt Physics](https://github.com/jrouwe/JoltPhysics) | in the page of every new 3D game | bodies, walkers, joints, rays |
| [Recast Navigation](https://github.com/recastnavigation/recastnavigation) | in the page of a 3D game that names it | ways around whatever stands still in Jolt, and crowds |
| [Effekseer](https://github.com/effekseer/Effekseer) | in the page of a 3D game that names it | 21 finished effects |
| [Claude Code Game Studios](https://github.com/Donchitos/Claude-Code-Game-Studios) | with the model that writes the game | the sheet of the genre and the specialists that fit the wish |
| [Mesh2Motion](https://github.com/Mesh2Motion/mesh2motion-app) | *Create*, on the processor | bones and moves for a model that is built like one of nine bodies, in two to six seconds. What has no limbs does not get good ones |
| [Poly Haven](https://polyhaven.com) and [ambientCG](https://ambientcg.com), both CC0 | in the page of every new 3D game | the things, ground, walls and sky that the place is built of: 518 things, 2737 surfaces and 1087 skies on 28 December. A game names at least six things, one surface and a sky |

The first four are switches under *Tools*. Poly Haven and ambientCG are switched on there as well; without them, or in a project that stays on this computer, a 3D game is built of simple shapes. A model from *Create* and every scan go into a game as a light copy: at most 12,000 triangles near and a tenth of that far away, pictures of 1024 points, or 2048 for what is larger than two metres. Phones take pictures of half that width. What is still open: a page with fifteen kinds of things weighs 30 to 40 MB, four trees of more than a hundred megabytes are left out, and neither library has people or animals.

UniRig was tried for the bones as well and left out: it wants a graphics card and gigabytes of weights for what the nine bodies do on the processor.

MapAnything built places from photos for a while and was left out too: what the photos do not show stays empty, and a place of ready scans looks better and can be played in everywhere.

## Looked at and left out

| What | Why not |
|---|---|
| DLSS for Unreal 5.9 | Only a beta for the second preview of 5.9, marked as not for shipping. The engine's own upscaler does the work |
| TRELLIS.2 as its makers publish it | It wants Linux and 24 GB of graphics memory. The kit uses a smaller copy that [trellis.cpp](https://github.com/pwilkin/trellis.cpp) runs on Windows |
| Hunyuan3D | The license leaves out the EU, the United Kingdom and South Korea |
| Step1X-3D | Free license, but about 27 GB of graphics memory |
| TripoSR | Would run on 8 GB, with a free license. The quality is under that of a scan. Worth having for things that no library holds |
| Freesound | The interface for programs is free for non-commercial use only |
| Jolt Physics (MIT) | Unreal moves bodies, cloth and falling things with its own Chaos. A second world of physics beside it would have to be kept in step with the first, for nothing that a mission lacks. Looked at on 2026-12-24 |
| Recast Navigation as a library of our own (zlib) | It is in Unreal already, and everybody in a mission walks by it. As a check of a plan before the engine starts, it was tried on 1,500 rooms with furniture at random (2026-12-24): it refused none that our own check lets through, and took twelve times as long |

## Adding a library of scans

Write one class that implements `ScanSource` (`packages/providers/src/scan-source.ts`), add it to the list in `services/local-daemon/src/library/library.ts`, to the tools in `packages/engine-adapters/src/tools.ts`, and its pages to `release-rights.ts`. The Studio, the planner and the release check then treat it like the others. The decision is in [ADR-0009](adr/ADR-0009-libraries-behind-one-door.md).
