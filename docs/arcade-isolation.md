# How a light game is kept apart, played and judged

The script of a light game is written by a model. So is the player that tries it. Neither is trusted. This page says where each of them runs, what may pass between them, and what a passed trial proves.

## The parts

| Part | Code | Where it runs | Trusted |
|---|---|---|:--:|
| Shell: screens, hands, sound, score, storage, end of a round | `templates/web-game/shell.js` | the page of the game | yes |
| The mouse of a game in first person | `shell.js`; the Studio gives `allow-pointer-lock` to the page of such a game alone, and never to the frame of the script | the page of the game | yes |
| Runtime and the script of the game, with Phaser or three.js | `templates/web-game/runtime.js`, `game.js` | `<iframe sandbox="allow-scripts">` in that page: an origin of its own that nobody shares | no |
| Room of the player | `templates/web-game/bot-room.js` | an empty page in another browser context, open only during a trial | yes |
| Player: `bot(look, memory)` | `templates/web-game/bot.js` and the script again | a worker in that room, one for each game that is played | no |
| Tester | `services/local-daemon/src/arcade/tester.ts`, `player.ts` | the daemon, with Chrome or Edge | yes |

The templates are in `packages/engine-adapters`. An exported game holds the first two parts. The player's room is never in it.

The browser itself holds the border between the shell and the game: their origins differ, so the script cannot read the page, its storage or its variables, cannot send it events and cannot leave for another address. The content security policy forbids connections and `eval` on top of that. A 3D game that names Jolt, Recast or Effekseer may also start WebAssembly (`'wasm-unsafe-eval'`), and its code lies in the page; `eval` of a script stays forbidden, and a page without these engines does not have that right. It is a second lock and not the border.

## Between the shell and the game

One `MessageChannel`. The shell makes it, and sends one end into the frame together with the script. Before that message nothing of the script exists in the frame, so nothing can stand there and take the port. The runtime takes the functions that it speaks with before the script starts. A message by any other way (`window.postMessage`, a second channel) is heard by nobody.

- **The shell orders:** begin, hold, go on, press, move, release, key, size, calm, beat, seed, and asks `alive`, `see` and `mark`.
- **The game says:** ready, fault, news (pace and number of things), save, and for the round that is played: tell, win, lose, line, sound, buzz, streak, count, flash, pad. Each has a form that is checked. Anything else is refused and counted, and so is what comes after 5,000 messages in one second. What concerns another round is dropped, and a marked place counts only after somebody pointed.

What the game says is a **claim**. A message that has the right form can still be a lie: the script may call `Z.win()` whenever it likes. That is why the trial does not believe it by itself.

When the frame loads anything else, the port closes and the shell reports a fault.

Whoever tries a game asks the shell for its controls with an event in the shell's own page (`zoawu:try`). Another origin cannot send one there. The controls begin a round and read what the shell knows. None of them plays, scores or ends a round. `window.__zw` and `window.__test` are gone.

The Studio shows the game in one more closed frame and hears only that frame: the source and the origin of each message are checked.

## Between the tester and the player

Version 1, `BotObservationSchema` and `BotActionSchema` in `packages/contracts/src/arcade.ts`. Raise `ARCADE_PLAYER_VERSION` when a field changes its meaning.

1. The tester asks the shell what is seen. The shell asks the game for `observe(Z)`, which answers with plain data as text, at most 20,000 letters.
2. The tester checks the whole and sends a copy to the worker. There it is frozen: `{ v, W, H, round, stage, time, score, best, level, lives, goals, keys, pointer, seen }`.
3. `bot(look, memory)` answers `{ tap, press, move, drag, swipe, key, hold }`, any of them or none. `memory` is an object that lasts for one round.
4. The tester checks the answer. A field too many, a word for a number or an unknown key ends the trial with a fault. A point outside the picture is moved to its edge.
5. The tester does it with mouse, touch and key events of the browser. They go through the shell exactly as those of a person.

The player is asked at most every 80 ms. It has five seconds for an answer (a minute for the first, while the worker starts). Too late, more than 2,000 letters, or more than 20 messages that nobody asked for: the worker is ended and stays so. In it are no `Z`, no document, no page above it, no storage and no network. When a trial stops, the browser that belongs to it is closed, with everything in it.

## What counts as played

The shell counts what hands do, and the game cannot raise that number. Beside each game stands the same game that nobody touches. A win or a point counts only when hands came before it **and** when it does not come without them:

- a win before any hand is a fault;
- when the untouched game wins too, up to a fifth and one second later than the played one, it is a fault. Each level that is tried has an untouched one next to it;
- nine tenths of the player's points without a hand is a fault;
- a game in which the player gets no point, level or end is a fault, and so is one that draws nothing, freezes, breaks or slows down.

Two pages never run equally fast, least of all on a computer without a graphics card. So the two are compared at the same second of the game's own clock, not of the clock on the wall. When that clock hardly ran, nothing is known, and that is a fault too.

A script that hangs never answers again, however long one waits. So a question may stay open for a whole minute before the game counts as frozen: a computer without a graphics card, busy with three games, was seen to need more than ten seconds. A phone is a computer slowed four times, and less where the computer is slow itself. The whole trial has a limit as well. Then its pages are ended by their process numbers before the browser closes: a script that never rests would otherwise outlive the browser and keep a processor busy until the computer is turned off.

The untouched game is asked for `observe(Z)` as well, or a script could tell from that question whether it is being played. There is no shortest time: a puzzle that one right tap solves passes.

`ArcadeTrial.proof` keeps four things apart:

| Field | Says |
|---|---|
| `runs` | it started, drew and did not break on a phone and a computer, however it was played |
| `playedItself`, `hands`, `devices`, `idle` | its own player reached with so many moves what doing nothing did not reach |
| `levels`, `goals` | the levels that were won and not won by themselves, and how far the goals came as the game counts them |
| `playedByPerson` | always `false`. Whether a person can play it and likes it is not found out here |

### What is written down

After a trial `arcade/evidence.json` in the folder of the project holds all of that, with the faults, the pace on each device, the version of the browser and the time (`ArcadeEvidenceSchema`, version 1). It names the game by a hash of its design and script, and the page by `arcadeRuntime()`. It counts only while both are the same. After a change of one letter or one colour, or after an update of the page, the game was not tried: the Studio says so, and nothing is packed before it was played again.

## Files that were taken along

`arcadeRuntime()` is a number that is raised by hand and a hash of the files of the page and the versions of the engines. It stands in each page as `<meta name="zoawu-runtime">`. `arcade/out/made.json` (`ArcadeExportsSchema`) names the runtime, the game and the hash of each file.

- A file that is not in that list, or that belongs to another game or runtime, is not given out. The answer is `ARCADE_OUTDATED`, and the Studio offers to pack the game again. That holds for everything from before the closed frame.
- *Pack the game* plays the game first if its trial does not count any more. If its player is of the old kind, the model rewrites it now. When that does not hold, the game and the old files stay as they were.
- Old files are deleted only after the new ones are there.
- What a person reached stays. It hangs on the `id` of the design, which no change touches, and on the address of the page: the same file name, the same profile of the Windows game, the same package and key of the Android app. The Windows programs from before 28 December 2026 opened the browser: what was reached there is not in the new window.
- The Windows program gives the shell one way out of the page, for three words: `quit`, `full` and `window`. Frames are not listened to, the page cannot leave its address, and downloads, new windows and permissions are refused.

These two files lie in the folder of the project. They show an honest mistake, such as an old file or a change by hand. They are not signed: whoever can write there can also write a new list.

## Games from before

A game that is already made still opens, plays and exports: `Z` and `Zoawu.game` are the same, and what it saved is still there. Its old `bot(Z)` is never called. There is no way back to the old player. When such a game is changed or tried again, the check says that `observe(Z)` is missing, and the model rewrites that part as it repairs any other fault.

## What is tested

`tests/arcade/isolation.test.ts` tries to break each of these rules in a real Chrome or Edge.

| Attack | Test |
|---|---|
| the player calls `win()` or `lose()`, changes what it sees, looks for `window.__zw`, a page, a disk, a network | *the script of the player finds no game, no page, no disk and no network* |
| answers of the wrong form, too long, too late, too many | *a player that … is stopped*, *refuses …* |
| points outside the picture | *hands stay inside the picture wherever they are sent* |
| the game calls `window.__zw.over()` or `begin()`, reaches for the page, the disk, the network, sends `zoawu:try` | *the script of a game finds no controls …* |
| forged messages, to the shell and past it to the Studio | *messages that the game sends past its port change nothing*, `tests/studio/studio-in-browser.test.ts`, and *gives a game back what it kept …* in `arcade.test.ts` |
| made-up touches, keys and numbers | *hands are counted by the shell …* |
| a flood of messages, another page in the frame | *a game that never stops talking …*, *a game that loads something else …* |
| a script that hangs in its game or in `observe(Z)` | *a trial ends and closes everything when the script hangs …* |
| evidence and files of another game, runtime or version | *files and trials of another time* in `arcade.test.ts`, `downloads.test.ts` |
| wins and points without play, a win when it is watched, spoiled answers | *a trial is not fooled by …* |
| something left running or growing | *stopping a trial ends every page, frame and worker of it*, *rounds and players leave nothing behind …* |

That honest games in 2D and 3D pass is tested in the same file (one tap, exported pages from the disk) and in `page.test.ts`. The trials in `page.test.ts` need a graphics card and do not run in the CI.

## What stays open

- **A cunning script can still fool a trial.** One that counts touches and wins after ten of them looks like a very easy game. The tester sees that hands were needed, not that they were needed for something sensible.
- **The clock of the game runs in its frame.** The runtime keeps it out of reach of the script, but both stand in the same frame.
- **Pace and number of things are the game's own words.** A script could make them look better. The pictures and the check that something is drawn come from the browser.
- **WebRTC.** No rule of a page switches it off in Chrome 159. During a trial the browser is started so that it finds no way out. In an exported game a script could open such a connection. It can reach nothing there but the game's own data.
- **Time.** A script can keep its own frame busy. The shell stays awake where the browser gives the frame a process of its own (measured in Chrome 159 on Windows); on a device that does not, the page stands still with it.
- The border is as good as the sandbox of the browser. No outside review has looked at it.
- The phone of a trial has a screen of single density. Chrome only plays at a dense one, and drew the closed frame at half its size there; with a true density of two it was seen to be whole.
- Not tried on a real phone. The page was tried from the disk in Chrome or Edge; inside the Android app only the packing is tested.
