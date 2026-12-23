# Zoawu — Agent & Contributor Guidelines

Zoawu is a local-first, open-source (Apache-2.0), provider-independent AI game-production operating system.

## Binding Architecture & Process Rules

1. Follow `docs/adr/ADR-0001-foundation-and-architecture.md` and `roadmap/engineering/backlog.md`.
2. **Evidence before assertions**: run `pnpm check` (`pnpm typecheck && pnpm test`) and observe clean exit code 0 before claiming success.
3. **Zero secrets in Git**: never commit API keys, tokens, or real user paths. All T0/T1 tests must pass offline with zero credentials.
4. **Hard security invariants**:
   - Every file write is checked by `SafePathBroker` against the project's canonical root allowlist (blocks `..`, symlink/junction escapes, and `.zoawu-secrets`).
   - All monetary values use checked integer micros (`1 USD = 1_000_000 micros`). Never use floating-point dollars for balances or reservations.
   - Rights/license gates are **deny-by-default** for release and routing (`unknown`, `non_commercial`, `polyform_shield`, `gpl_copyleft` are blocked from commercial/core paths).
   - Never silently switch from `LOCAL` or `BYOK` to paid `MANAGED_CREDITS`.
   - Loopback daemon binds strictly to `127.0.0.1` and requires a per-home bearer token.
5. **License exclusions**: never import `IvanMurzak/*` RQL/Code-Exec (PolyForm Shield), `WASD-Engine` (GPL-3.0), or `chongdashu/unreal-mcp` (missing LICENSE).
6. **Layout**: put new code with its department, as `docs/architecture.md` says. `tests/platform/structure.test.ts` checks it.
