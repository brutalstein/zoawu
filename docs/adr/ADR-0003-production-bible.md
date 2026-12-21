# ADR-0003: Production bible, declared reads and sync points

- **Status**: Accepted, points 3 and 6 narrowed by [ADR-0004](ADR-0004-script-and-languages.md): a sync point opens the way but does not pass staleness on
- **Date**: 2026-12-22
- **Owner**: Lead Engineer (`zoawu`)
- **Roadmap**: S02 in [07 A studio that works like a studio](../../roadmap/07-cinematic-studio.md)

## Context

Until S02 every step carried its own copy of the plan in its payload: the room its layout, the style step its colors, each prop its look. A changed plan therefore replaced every step except props whose look was unchanged, and a changed line of text rebuilt the room. Departments will be added one roadmap step at a time (script, camera, voice, music, characters), so the rule for "what is out of date" has to follow from data, not from a list in the planner.

## Decision

1. **One production bible per project.** It holds entries with an ID and a revision: script lines, shots, the timing sheet, the look, the background sound, the room and every prop. Entries are append-only. Writing an unchanged body creates no revision. Each kind has a schema in `@zoawu/contracts` (`BibleEntryBodySchema`); a new kind is a new schema, nothing else.
2. **Steps declare what they read.** A task has `reads` (entry IDs). When it is leased, the current revision of each is recorded in `read_revisions`, and the step works with exactly those. Nobody works from a copy.
3. **Revisions invalidate exactly their readers.** Writing a new revision marks every finished or running reader out of date, together with everything downstream of it. Nothing else changes.
4. **A new plan keeps every step that is still current.** The plan is written to the bible first. A step of the new plan reuses the step of the same name when that one finished, is not out of date and has the same definition (capability, inputs, reads, payload, policy). So a new intro line redoes the subtitles, the intro sequence and what follows them, and keeps the props, the look and the room.
5. **The pipeline is data.** `planSteps` returns step definitions (name, capability, department, after, reads, payload, policy). Adding a department means adding definitions and an executor for its capability.
6. **Sync points are steps.** A `sync.check` step depends on the deliverables of a sync point and passes only when each of them finished and is current, every entry it requires exists, and every timing sheet reference resolves. It fails with the list of what is missing or out of date. Script lock and look lock follow the plan approval, previs lock and content lock are automatic, and picture lock is the release approval.

## Consequences

- The timing sheet drives the intro: the shots and the subtitle cues come from it, and Unity builds the Timeline from it. The packaged playthrough photographs every shot on the sheet.
- The subtitles step fails instead of writing a subtitle longer than 42 characters a line, more than two lines, or faster than 17 characters a second.
- Props made in Create stay one-off jobs with their look in the payload. They are not part of a plan.
- `saveGddRevision` keeps marking every earlier step out of date for a hand-written GDD. A plan approved in Studio uses the precise rule above.
- Existing projects keep their old steps. Their next plan approval writes the bible and builds the new graph.
