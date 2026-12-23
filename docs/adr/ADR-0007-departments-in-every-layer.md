# ADR-0007: The same departments in every layer

- **Status**: Accepted
- **Date**: 2026-12-23
- **Owner**: Lead Engineer (`zoawu`)

## Context

Every package kept its files side by side in one folder: 52 in the Studio, 33 in the core, 31 in the daemon, 38 tests, and one style sheet of 4,317 lines. What belongs together was only known to those who had written it.

## Decision

Files are grouped by department, with the same names in every layer. See [How the repository is laid out](../architecture.md). Packages keep their boundaries and their entry points. Files whose folder is already one subject stay flat: contracts, providers, engine adapters, and the workers, which the engine loads by module name.

## Consequences

- Nothing that a package offers has changed. The built Studio was compared before and after: the same files, byte for byte.
- `tests/platform/structure.test.ts` fails when a file is put down loose, or when a layer reaches into one that is not its own.
- Branches from before the move meet it once when they are merged. Git follows the renamed files.

## Alternatives weighed

| Alternative | Why not |
|---|---|
| One package for each department | More builds and versions to keep, and no second user of any of them |
| Folders by kind (components, hooks, utilities) | A change to one department would touch all of them |
