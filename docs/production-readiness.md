# Production readiness

State of 27 December 2026, branch `feat/production-grade-studio`. A status says what was proven and nothing more.

| Status | Meaning |
| --- | --- |
| NOT IMPLEMENTED | There is no code for it |
| PARTIAL | A part of the requirement works; the gap is named |
| IMPLEMENTED | The code is there, without a test of its own |
| AUTOMATED TEST VERIFIED | Tests prove it, partly with stand-ins for engines and models |
| LIVE VERIFIED | Real programs did it on one computer, and the record is kept |
| RELEASE VERIFIED | A finished game passed it as it is handed on. **Nothing has this status yet** |
| BLOCKED | It waits for something outside the code |

**Zoawu is not production ready as a whole.** What was verified live is one kind of cinematic mission (third-person stealth on a tropical island), one closed first-person room, and four light games (2D and 3D).

## Scorecard

| # | Category | It is met when | Status | Evidence and tests | What is left |
| --: | --- | --- | --- | --- | --- |
| 1 | Architecture correctness | Layers use only what is below them, and all work is in one record | AUTOMATED TEST VERIFIED | `tests/platform/structure.test.ts`, `orchestrator-durability.test.ts`, [ADR-0012](adr/ADR-0012-one-record-of-work.md) | Missions still run their steps themselves; only the record is shared |
| 2 | Extensibility | A new tool or ability is one entry and a test | AUTOMATED TEST VERIFIED | `features.ts`, `toolset.ts`, `tests/platform/features.test.ts` | Rules of play are one plugin, not modules to combine |
| 3 | Maintainability | Types, lint and all tests clean | AUTOMATED TEST VERIFIED | `pnpm check`, CI on Windows and Linux; routes in `routes/`, the self-player in `play/trial.ts` | The class of missions in `play.ts` is still 650 lines |
| 4 | Production reliability | A stop, a crash or a broken file loses no work | AUTOMATED TEST VERIFIED | `plays.test.ts`, `orchestrator-durability.test.ts`, `removal.test.ts`, `security-and-storage.test.ts` (a newer database is refused, an older one is copied before it changes) | A full graphics card was tried with stand-in messages only, never by really filling it |
| 5 | Reproducibility | What a trial depended on is recorded, and unchanged work is not repeated | AUTOMATED TEST VERIFIED | `play/record.ts`, `plays.test.ts` | A model is known by its file name, not by its content; lines recorded before 2026-12-25 name no model |
| 6 | AI efficiency | Only decisions cost tokens; a repair sends differences | AUTOMATED TEST VERIFIED | `writer.test.ts`, `talk.test.ts` | Every question is counted from 2026-12-25 on; no whole game was made since, so there is no figure for a mission yet |
| 7 | Provider independence | Every provider keeps the same rules; never local to paid in silence | AUTOMATED TEST VERIFIED | `conformance.test.ts` runs over all that the daemon registers, `tools.test.ts` | The paid services were never used with a real account |
| 8 | Gameplay flexibility | What is asked for is made or named as missing before work begins | PARTIAL | `features.test.ts`, [ADR-0011](adr/ADR-0011-capabilities-before-ranking.md) | One cinematic genre. No vehicles, melee, building or saving in missions |
| 9 | World generation | Different lands, each played to its end | PARTIAL | `site.test.ts`, [gallery](evidence/gallery/README.md) | Three coasts by the sea; only the tropical one was played |
| 10 | Asset quality | Right size, right place, known license | PARTIAL | `site.test.ts`, `forge.test.ts`, `designs.test.ts`; [models made with the true programs](evidence/gallery/README.md#create-by-words) | Models by words (Create, *Your words*) were judged by eye on five objects only, one of which failed (a tilted car), and none has stood in an Unreal mission. The sides that a picture does not show are made up, and coloured glass turned black |
| 11 | Character consistency | One identity in every scene and outfit | LIVE VERIFIED | `dress.test.ts`, [gallery](evidence/gallery/README.md) | Heads and haircuts repeat in a crowd, clothes are few |
| 12 | Animation quality | Feet stand, hands hold; limits measured in each trial | LIVE VERIFIED | `handling.test.ts`, [mission-ways.json](evidence/mission-ways.json) | No independent person has judged it |
| 13 | Cinematic quality | Path of the camera measured, no blank picture | PARTIAL | `camera.test.ts`, `film-service.test.ts` | No finished film is kept as evidence; the camera of play gets too close in narrow rooms |
| 14 | Audio quality | Every line understood, music looped, rights known | PARTIAL | `voices.test.ts`, `music.test.ts`, [packed-mission.json](evidence/packed-mission.json) | The voice used live is not for sale; the one that may be sold was never run here |
| 15 | Runtime performance | 95 of 100 pictures within 16.7 ms, Full HD, normal speed | PARTIAL | `plays.test.ts`; earlier figures in [mission-ways.json](evidence/mission-ways.json) | The new measurement has not run on a real build |
| 16 | Production performance | Times of all steps kept; heavy work in one line | LIVE VERIFIED | [one-description-mission.json](evidence/one-description-mission.json) | A build needs 21 GiB of free disk |
| 17 | User experience | Every state shown is real; the way of making a game works in a browser test | AUTOMATED TEST VERIFIED | `studio-in-browser.test.ts` | No outside user has tried it |
| 18 | Privacy and safety | Loopback only, a token, the page only for an admitted browser, writing only in the project | AUTOMATED TEST VERIFIED | `security-and-storage.test.ts`, `phase1-adapters-and-planner.test.ts`; scripts of light games run apart from the page and from their tester, `isolation.test.ts` ([how](arcade-isolation.md)); `pnpm audit` finds nothing and runs in CI | No outside security review. WebRTC cannot be switched off inside an exported light game |
| 19 | Licensing and provenance | Unknown rights block a release | AUTOMATED TEST VERIFIED | `release-and-sound.test.ts`, `plays.test.ts` | A mission without all rights gets only a private test build with a log; that was not yet tried with the real packer |
| 20 | Test coverage and evidence | Tests, live records and pictures for each claim | AUTOMATED TEST VERIFIED | 684 tests pass; they reach 92 % of the lines and 80 % of the branches, and CI stops below 85 % and 75 %; [evidence](evidence) | The pages of the Studio run in a browser and are not counted |
| 21 | Native project ownership | The project opens and builds without Zoawu | PARTIAL | [phase-1-t2-evidence.json](evidence/phase-1-t2-evidence.json) (Unity) | Not checked for an Unreal mission on a clean computer |
| 22 | Packaging and release | A build runs on another computer, with a report of rights | PARTIAL | [packed-mission.json](evidence/packed-mission.json), `downloads.test.ts` | Builds ran only on the computer that made them, unsigned |

## Benchmark scenarios

| Scenario | State |
| --- | --- |
| Cinematic stealth mission | Live. First run needed repairs of Zoawu itself; later runs went through alone |
| Closed first-person room (Signal Below) | Live, `pnpm t2:signal-below` |
| Other land than the island | Built and looked at, not played |
| 2D and light 3D game | Live: four games written by models, two of them new for the closed frame and two brought over from before it with their saves. Every level was won by their own players from outside, and all were packed for web, Windows and Android ([record](evidence/light-games-isolated/README.md)). Not run on a real phone, not judged by an outside player |
| Editing one part and making only that again | Automated tests |
| Going on after a stop | Automated tests |
| Work without any online model | Automated tests |
| Asking for what cannot be made | Automated tests |
| Several rooms in first person, exploration in third person | Not implemented |
| A build on another computer | Not done |

## Checkpoint

Start `af8811e`. Done on this branch: engine choice by ability with the gaps told (ADR-0011); a packed game tried at normal speed against a budget; one set of rules that every provider is tested by; no version for players of a mission without all rights; a record of inputs with trials that go on after a stop; the Studio page only for an admitted browser; the gallery; models and packs in the record of a mission; one record of work for all kinds of games (ADR-0012); downloads that end with a removed project; a full memory and a lost line said in plain words, with free downloads asked for again; the tokens of each game counted; objects made and changed by words in Create; unreadable files that no longer stop the daemon; coverage measured; `server.ts` and `play.ts` split along their subjects.

By the owner's wish of 25 December, no live trials and no changes inside the game for now. That holds back:

1. Compile the plugin (one more number in its pace line), pack a mission and read `pace.json`.
2. Play a mission on northern and Mediterranean land.
3. First real runs of VoxCPM2 and MOSS-SoundEffect 2, and a model made by words in an Unreal mission.
