# R02 — Development Plugins & Agent Tooling Audit

- **Date**: 2026-12-21
- **Policy**: Follow `roadmap/tooling/development-agents.md` — minimal, non-overlapping, official tools only; zero secret exposure; strict license exclusions.

## Audited Existing Setup (Read-Only)

| Tool / Plugin | Scope | Status | Role in `zoawu` |
|---|---|---|---|
| `superpowers` (`7.0.1`) | Global / Antigravity skills | Present & enabled | Primary engineering discipline (TDD, systematic debugging, verification) |
| `context7` MCP | Global MCP | Present | Up-to-date version-specific library documentation |
| `playwright` MCP + CLI | Global MCP & Python CLI | Present | Isolated browser E2E and UI verification (Phase 0/2/3) |
| `chrome-devtools` MCP | Global MCP | Present | Accessibility & performance inspection |
| `shadcn` MCP | Global MCP | Present | Accessible UI component discovery |
| `codebase-memory` MCP | Global MCP | Present | Codebase architecture indexing |
| `gh` CLI (`2.97.0`) | User shell | Authenticated | Primary GitHub interface (single owner; no redundant GitHub MCP mutation server needed) |
| `craft-anything` | Local install | Present | Authorized clean-room research if needed; not a runtime dependency |
| `trivy` | Local install | Present | Vulnerability, secret, and license scanning |
| `rust-analyzer-lsp` / `clangd-lsp` | Claude user plugins | Present | Language intelligence for Rust / Unreal C++ when needed |
| Claude Code (`2.1.348`), Codex (`0.179.0`), OpenCode (`2.4.5`) | Local CLIs | Present | Candidate BYOA user-operated agents in Phase 1+ (never proxy subscription tokens) |

## Explicitly Blocked / Skipped Tools

| Tool / Package | Decision | Reason |
|---|---|---|
| `IvanMurzak/ai-game-dev-plugin`, `IvanMurzak/Unreal-MCP`, `Unity-MCP`, `Godot-MCP` (`RQL` / `Code-Exec`) | **BLOCKED** | PolyForm Shield 1.0.0 competing-product restriction on RQL/Code-Exec; Apache wrapper does not grant underlying commercial competing-product rights. |
| Full bulk import of `everything-game-dev-code` (86 skills) | **SKIPPED** | Would duplicate `superpowers` workflow and create conflicting hooks/planners. |
| Playwright browser extension mode | **SKIPPED** | Not required; isolated browser contexts suffice and protect personal browser sessions. |
| Paid/hosted MCPs (`supabase`, `stripe`, `sentry`, `higgsfield`) | **SKIPPED for Phase 0** | Deferred to Phase 3 managed web beta per `engineering/backlog.md`. |

## Conflict & Hygiene Conclusion

- Zero new global plugins required for Phase 0.
- Project-local agent instructions will live in agent-neutral `AGENTS.md` and standard `package.json` / `pnpm` scripts so Claude Code, Codex, OpenCode, and Antigravity all run identical deterministic checks.
