# ADR-0011: What an engine can do comes before how well it suits

- **Status**: Accepted
- **Date**: 2026-12-25

## Context

The engine used to be chosen by weights alone. A wish for a game on a phone, or for playing together, could end as another kind of game without a word about it.

## Decision

`packages/core/src/orchestration/features.ts` holds the one list of things a person may ask for that not every engine route has. Each entry names its words (Turkish and English), the routes that have it, and what comes nearest.

1. `readFeatures` finds what a brief asks for. What the brief rules out ("no multiplayer", "araba yok") is not asked for. It works offline and without a model.
2. A `hard` feature removes every engine that lacks it before `chooseTools` ranks the rest. If no engine has all of them, the ranking stays and the gap is told.
3. The start page and the chat name each missing thing and the nearest alternative. The writer of the plan is told to leave it out.
4. A person's own choice of engine holds. The gap is still told.

An engine is added to an entry only together with the test that proves it.

## Consequences

Words are matched by rules, so an unusual phrase can be missed. The question step of the mission chat, which does use a model, is the second net. The single room of the Unity route keeps its own finer list in `plan/brief.ts`, because it describes what one room holds and not what an engine can do.
