# ADR-0009: Libraries behind one door

- **Status**: Accepted
- **Date**: 2026-12-23
- **Owner**: Lead Engineer (`zoawu`)

## Context

Scans came from one library, and its name stood in the code of the daemon, the Studio and the release check. One library that is down, or has no fitting surface, left a place without.

## Decision

- **A library is a `ScanSource`**: its tool, its rights, a catalogue, and the files of one thing. The daemon knows a list of them and nothing else about any one.
- **The catalogue is one list.** Libraries that are switched off are not asked. One that does not answer is left out, and the others still show.
- **Names cannot clash.** Whatever is not from the first library carries a mark (`acg-`), so recipes from before stay as they are.
- **Files arrive in one shape.** A library that packs its maps another way repacks them on this computer when they arrive, so the engine has one way to read a surface.
- **Rights stay with the thing.** `source.json` names the page it came from, and the release check believes only pages it knows.

## Consequences

- A further library is one class and three lines.
- ambientCG needs FFmpeg to pack its maps, and says so in Tools when it is missing.
