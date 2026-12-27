# Light games in the closed frame, 27 December 2026

Four games went through the true way of Zoawu: the daemon was asked as the Studio asks it, and a subscription (Claude or Codex) wrote the scripts. No answer of a model was replaced, no paid service was used, and nobody changed a script by hand. [How the parts are kept apart](../../arcade-isolation.md) says what a trial proves.

Laptop with Windows 11, RTX 5070 Laptop, Chrome 159.

| Game | Made by | What was done | Levels won by its own player | Record |
|---|---|---|:--:|---|
| Last Light Home, 2D | Claude | new, from one description, 15 minutes | 6 of 6 | [record](last-light-home.json) |
| Powder Pass, 3D | Codex | new, from one description, 10 minutes | 5 of 5 | [record](powder-pass.json) |
| Fox in Bloom, 2D | Claude | made before the closed frame, brought over in 8 minutes | 10 of 10 | [record](fox-in-bloom.json) |
| Cloudglass, 3D | Codex | made before the closed frame, brought over in 6 minutes | 8 of 8 | [record](cloudglass.json) |

| | |
| --- | --- |
| ![Last Light Home](../gallery/light/last-light-home-isolated.webp) | ![Powder Pass](../gallery/light/powder-pass-isolated.webp) |
| ![Fox in Bloom](../gallery/light/fox-in-bloom-isolated.webp) | ![Cloudglass](../gallery/light/cloudglass-isolated.webp) |

Left the finished web page, played from the disk by the game's own player. Right the Studio.

## What a record holds

| Part | From | Says |
|---|---|---|
| `make` | `make` | the wish, the answers, every step with its seconds, the design, the log, the evidence of the trial, the hashes of the files |
| `migrated` | `again` | the first *Make the files again* of an old game: all four files were outdated, the trial missed `observe(Z)`, the model rewrote that part, and the files were made anew |
| `again` | `again` | the same once more after the page had changed. The files counted as outdated again, the game was played again, and no model was needed |
| `check` | `check` | the hashes of the finished files, that the Windows and Android files carry exactly the web page, and one level played from the disk: no fault, no question to the network, the same save after closing and opening |
| `preview` | `preview` | the game begun in the Studio, without an error or a question to the outside |
| `saves` | by hand | two levels won with the **old** file in a profile of Chrome, then the **new** file in its place: best score, stars and counts are the same, and level 3 stands open |

Run it again after `pnpm build`:

    pnpm t2:light-games <folder> make 2d
    pnpm t2:light-games <folder> check 2d

A model writes another game each time, so the hashes will differ. The rest must hold.

## What this does not show

- That the games are fun, or that a person can play them well. No outside player tried them.
- Android on a phone. The files were built and signed; none was installed.
- The Windows file by a double click. It holds the same page, and that was played in Chrome.
- That saves survive on Android and in the Windows game. There they hang on the package, the key and the profile, which stay the same; it was tried only with the web page.
- An honest measure of speed on a phone. A slow phone is a computer slowed four times.
- Cloudglass is won in level 1 with one key held down. The trial allows that, because the same level is not won without it.
- One rerun of Powder Pass was stopped by hand and is not in its record. Other games were played at the same time, and so it seemed too slow.
