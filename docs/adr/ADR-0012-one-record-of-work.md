# ADR-0012: One record of work for every way of making a game

- **Status**: Accepted
- **Date**: 2026-12-25

## Context

The Unity path kept its steps as tasks in SQLite, with evidence and events. Missions and light games kept theirs only in files of the project. The audit report of a project therefore knew nothing of how a mission was made, and nothing marked a trial as out of date after an earlier step was done again.

## Decision

Every step of a mission (`play.*`) and of a light game (`arcade.*`) is a task in the same table. No column was added, so there is nothing to migrate.

1. `ZoawuEngine.beginRun` and `endRun` write such a step, through `runtime/runs.ts`. A step of a game has one task. Doing it again counts up its attempts, and each end that was reached adds an evidence record.
2. A step names the one before it. Beginning a step again marks what was built on it as stale.
3. Such a task has the contract `run.v1`. Whoever began it carries it out, so no worker leases it, and it cannot be paused, stopped or repeated through the task routes. Play and the light game have their own buttons for that.
4. It has no lease. A daemon that starts closes what the one before it left open, as `INTERRUPTED`.
5. The files stay. `Saved/Play/<id>.json` and `arcade/state.json` are what Play shows, and they go along when a project is taken to another computer. The database is the history on this computer.

`Saved/Play/<id>.record.json` keeps two things apart: `inputs`, on which a trial depends, and `made_with`, which only tells who wrote the plan, which models made the recordings and which version of each pack was used. A change of the second does not ask for a new trial.

## Alternatives weighed

| Alternative | Why not |
|---|---|
| Run missions through the workers of the Unity path | It would rewrite working code: missions hand live words, queued wishes and a self-player from step to step |
| Drop the files and keep only the database | A project taken to another computer would lose the state of its missions |

## Consequences

Work done before this decision has no tasks. They come with the next run of each step.
