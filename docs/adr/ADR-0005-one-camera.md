# ADR-0005: One camera, staged as data

- **Status**: Accepted
- **Date**: 2026-12-22
- **Owner**: Lead Engineer (`zoawu`)
- **Roadmap**: S04 in [07 A studio that works like a studio](../../roadmap/07-cinematic-studio.md)
- **Builds on**: [ADR-0003](ADR-0003-production-bible.md), [ADR-0004](ADR-0004-script-and-languages.md)

## Context

Until S03 an opening had two fixed camera moves on a second camera, and a hard switch to the player. A longer scene or another subject would have needed new code, and the switch could never pass the handover row of the scorecard.

## Decision

1. **A shot belongs to a line of the script.** It says what the camera shows (the room, the door or a goal), framing, move, lens, focus, a shortest length and why. A line without a shot stays with the shot before it. A scene nobody staged gets standard shots.
2. **The path is computed outside the engine.** `packages/core/src/film/camera.ts` turns the shots into one path through the real room: it goes around furniture and walls, never cuts, and keeps its speed smooth. The result is a file of camera positions, lens and focus over time. Studio plays the same file in the browser before anything is built.
3. **The game has one camera.** `CameraOperator` sits in the player's eyes and blends to a scene and back. Unity bakes the path into a Timeline, so it stays editable there. Control returns while the camera is still on its way.
4. **People move like people.** The player speeds up and slows down at 20 m/s². Without it the view jumped 7 cm in one frame whenever a scene took over from a walking player.
5. **The first picture waits.** The opening holds its first frame until the game runs smoothly, because the first frames of any game take long.
6. **The game measures its own camera.** One more run of the packaged game records every frame at 60 frames a second, goes through the opening three times (watched, reloaded, skipped) and compares the worlds they leave. The build step fails on a jump, a jerk, a black or frozen picture, an unwanted cut or a different world.

## Consequences

- The proof found four real faults before it passed: a jump after loading, tool files that shipped with the game, the sudden start and stop of the player, and an empty black space behind the exit door, which is a room now.
- The straight way back to the player can cut the corner of a tall prop when a scene is skipped. The path finder takes over when rooms get inner walls.
- Depth of field is one small shader for the built-in renderer. S05 decides the renderer and may replace it.
