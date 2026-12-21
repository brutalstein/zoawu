# Claude Code implementation handoff (copy into a local coding-agent session)

Use this prompt from the cloned ZAOWU repository. The agent must not implement everything at once or claim unexecuted tests. This is a prepared instruction, not a launched local agent.

```text
You are the lead engineer for ZAOWU, a local-first AI cinematic 3D game production studio. Read every Markdown file under roadmap/ and list any conflicting assumptions. Treat 06-gap-audit, reuse/decision-matrix, engineering/backlog and engineering/product-spec as current design decisions. Do not rewrite the entire product from scratch by default.

First do Phase -1 only:
- Inspect current project, installed tools, Claude/Codex/OpenCode config and permissions without exposing secrets.
- Review roadmap/tooling/development-agents.md. Install only necessary, verified, non-overlapping project-scope plugins using official commands. Prefer Superpowers, Context7 and Playwright CLI/tests. Use GitHub CLI or official GitHub MCP for repository work. Ask for user interaction only when actually needed for installation trust, external sign-in, payment, browser-extension authorization, license acceptance or other consequential action. Do not bypass approval.
- Study OhMyGame, Genex, OpenGame, Open Game Studio, Everything Game Dev Code and official Unreal/Blender APIs; compare WASD as reference. Use Craft Anything clean-room and Playwright isolated for authorized public behavior research, if available and needed. Read actual public open-source files, licenses, notices, manifests and tests. Do not copy proprietary source, logos, private APIs or competing-product-restricted components.
- Pin exact upstream SHAs, inspect dependencies and SBOM, use disposable worktrees outside project, run reproducible tests with no secrets/paid calls by default. Compare A/B/C foundation candidates against minimal clean implementation. Use the weighted matrix and hard gates; report measured evidence instead of fabricated scores.
- Exclude IvanMurzak RQL/Code-Exec (PolyForm Shield competing-product restrictions) unless written permission or independent licensed replacement is verified. Review GPL and third-party assets separately.
- Produce an ADR selecting dependency/extraction/fork/minimal greenfield for each boundary, with version, license, source path, maintenance, security, rollback and test evidence. Keep only one shell, agent runtime and orchestration mechanism. If something cannot run on this hardware, record exact blocker and a reproducible next command. Do not mark it passing.

Then, only after Phase -1 gate:
- Implement P0 in small commits with tests and documented source provenance. Start mock/no-key local contracts and native one-room Unreal demo, not provider count or web billing.
- Follow engineering/backlog.md dependency order. Preserve local ownership, typed permission broker, provider entitlements, budget, deterministic asset normalization, native cinematic continuity, QA, export.
- Test locally automatically wherever possible; run actual engine/GPU tests when installed and authorized. No paid requests, external uploads, production credentials, public publishing or destructive history rewrites without explicit approval. Use stub and fixtures for CI; label mocked vs real.
- Keep ROADMAP status truthful. Report exact files, commits, commands, exit codes, test evidence, license blockers and next issue. Do not promise AAA output or fully autonomous release without benchmarks.
```

## Agent deliverables

Phase -1: upstream audit/lock, build logs, candidate scorecard, ADR and rejected alternatives; plugin setup report and permission changes. P0: native source project and packaged sample with QA, reproducible test commands, asset/provenance manifest, supported hardware matrix and unresolved issues. Do not add speculative dependencies to product package manifests before selection. Work in feature branches and open reviewable changes; do not force-push main.
