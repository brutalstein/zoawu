# ADR-0004: Script, languages and words outside the room

- **Status**: Accepted
- **Date**: 2026-12-22
- **Owner**: Lead Engineer (`zoawu`)
- **Roadmap**: S03 in [07 A studio that works like a studio](../../roadmap/07-cinematic-studio.md)
- **Builds on**: [ADR-0003](ADR-0003-production-bible.md)

## Context

After S02 a game had one intro text and one ending text, in one language, baked into the Unity scene. A second language, a new voice or a longer scene would each have needed new code and a new room.

## Decision

1. **The script is part of the plan.** It has characters and scenes. A scene says when it plays (`intro`, `goal` with a goal ID, `ending`), what it is for, where it is, and its first and last state. Its lines have IDs, a speaker and a text per language. A new kind of moment is one member of `MomentSchema` and one trigger in the game template.
2. **Every text is `Localized`.** `LanguageSchema` lists the languages. The plan's own language has to be complete. A translation ships only when it is complete; Studio names what is missing.
3. **Words live outside the room.** The subtitles department writes one file per language, `Assets/Zoawu/Resources/Words/<language>.json`, with menus, goal names and subtitle cues. The scene holds IDs only. A changed translation therefore keeps the room and the intro, and the player can change the language while a sentence is on screen.
4. **All languages share one timing sheet per scene.** A line lasts as long as its slowest translation takes to read, so cameras are staged once.
5. **One subtitle step per language.** `subtitles_en` and `subtitles_tr` read only their own lines and the timing sheets.
6. **Sync points only open the way.** A step names the steps whose output it uses in `after`, next to the sync point. A gate that is checked again does not by itself put finished work out of date. This replaces the wider rule of ADR-0003, where everything after a gate was redone.
7. **Standard text follows the plan, written text stays.** Changing a goal or the time limit rewrites the sentences Zoawu wrote about it, in every language. Text a person wrote is not touched.
8. **The game measures its own subtitles.** The packaged game plays once per language and records what was drawn and when. The build step fails when a subtitle is missing, more than 100 ms off its sheet, gone too soon, without its speaker or outside the screen. Other languages play at the largest size.

## Consequences

- Plans saved before S03 are upgraded when they are read (`withScript`). Standard goals get their translation; other text stays in its language until a person translates it.
- Adding a language means adding it to `LanguageSchema`; the compiler then lists every table that lacks it.
- Subtitle size and language are settings of the game and are kept on the player's computer.
