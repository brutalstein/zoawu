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

## With the skills of the Tools room

In the night to 28 December Claude wrote two more games from the words of Last Light Home, with all eleven skills on: Keeper of the Small Boats, and Paper Lantern Bay after the pictures of the phone were put right. Both held in their first trial without a repair, and their own players won all six levels. Paper Lantern Bay took 14 minutes; it was then played from the disk and begun in the Studio without a fault ([record](paper-lantern-bay.json)).

![The same wish three times: without skills, and twice with them](../gallery/light/skills-off-and-on.webp)

Top: without skills. Middle and bottom: with them. The title, two moments of level 1, and level 6.

| | Last Light Home | Keeper of the Small Boats | Paper Lantern Bay |
|---|:--:|:--:|:--:|
| Skills | none | 11 | 11 |
| Minutes | 15 | 14 | 14 |
| Levels won, repairs | 6 of 6, none | 6 of 6, none | 6 of 6, none |
| Calls of sparks, sounds, shakes and the like in the script | about the same | about the same | about the same |

With the skills the way of a boat is shown by arrows, the reach of a danger by a ring, and the boats that are home by a row of signs. The scene without them is richer in light and water. That is what one can see in three games, by one look; nobody has played them side by side, and it does not show that the skills make games better.

The skill for look and light was rewritten after that, and the same wish written once more: Last Light Harbour, six of six levels won by its own player.

![Two moments of level 1 before and after the skill was rewritten](../gallery/light/look-and-light.webp)

Left two moments with the old skill, right two with the new one: a harbour, houses with lit windows, lamps, water that catches the light. One game each, judged by one look.

## Ready scans

![A tower, a brick wall, rocks, firs, ferns and a barrel under a photographed sky](../gallery/light/ready-assets.webp)

A scene written by hand on 28 December to try the parts of a 3D game: 14 kinds of things, three surfaces and a sky from Poly Haven, some 870 pieces, about 320 draws and 3.2 million triangles a picture, 60 pictures a second on a laptop with 8 GB of graphics memory. Its page weighs 39 MB. No game written by a model with these scans has been tried yet, and none on a phone.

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
- What the phone pictures of these four games looked like to the model. Until 28 December the trial drew the game in a quarter of its phone, so the model that polished them saw it too small there. The finished files are not touched by this.
- An honest measure of speed on a phone. A slow phone is a computer slowed four times.
- Cloudglass is won in level 1 with one key held down. The trial allows that, because the same level is not won without it.
- One rerun of Powder Pass was stopped by hand and is not in its record. Other games were played at the same time, and so it seemed too slow.
