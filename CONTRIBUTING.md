# Working on Zoawu

1. Read [AGENTS.md](AGENTS.md), the rules that bind, and [the layout](docs/architecture.md).
2. Set up: Node 24, pnpm 10 and Python 3.12, then `pnpm install` and `pnpm build`.
3. Before every commit: `pnpm check`. It runs offline and needs no key. Workers are also read by `ruff check --select F workers tests`.
4. Commits: `feat(world): …`, `fix(cast): …`, `docs: …`, with the department in brackets.
5. Never commit keys, real user paths, downloaded packs or games.

Tests that open Blender or Unity run with `pnpm test:live`.
