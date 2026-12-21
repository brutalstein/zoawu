# Development-agent stack and safe installation plan

Updated 2026-12-21. Target: Claude Code on Windows, with Codex/OpenCode alternatives. Choose one owner per task to avoid conflicting instructions. Official plugin catalog: https://github.com/anthropics/claude-plugins-official ; live marketplace: https://claude.com/marketplace/plugins ; installation docs: https://code.claude.com/docs/en/plugins/install-plugins . Third-party listings can move; resolve exact plugin ID and marketplace from current Discover before installation. These commands are proposed, not executed.

## Recommended minimal stack

| Priority | Plugin/tool | Responsibility | Conflict and security rules |
|---|---|---|---|
| P0 | Superpowers (obra/superpowers) | Plan, TDD, debugging, evidence and code review discipline | Single primary workflow; do not activate another all-in-one orchestration pack simultaneously |
| P0 | Context7 (Upstash) | Current version-specific library documentation | Use for APIs rather than guesswork; cross-check exact installed engine versions and terms |
| P0 | GitHub CLI / official GitHub MCP plugin | Read upstream sources, issues, PRs, releases; own repo changes | Choose one interface for mutations, read-only upstream; repo-scoped authorization; no token in project |
| P0 | Playwright CLI and test runner | Repeatable browser E2E, screenshots and interaction tests | Use isolated browser context; no personal session needed; not a native engine test |
| P0 optional | Playwright MCP / official extension | Interactive public competitor research and web debugging | Select MCP instead of CLI for exploratory session, never two simultaneous controllers of same profile; extension opt-in only |
| P0 optional | Craft Anything | Authorized research, clean-room feature spec and comparison | Separate audited workstation/project; never clone competitor branding or proprietary source |
| P1 | Frontend Design (Anthropic) | Original desktop/web visual system and polished accessible components | Use on UI tasks only; not overall architecture orchestrator |
| P1 | Code Review (Anthropic) | Independent PR review after tests | Not a second planner; review only; tests remain authoritative |
| P1 optional | Figma / Design | Design handoff only if user has approved design workspace | No mandatory cloud account; don't auto-install both design suites |
| P1 optional | TypeScript/Python/Rust LSP | Symbol diagnostics and language intelligence | Install only for actual adopted stack; no unused language plugins |
| P1 selective | Everything Game Dev Code | Game-specific role, rules, native engine skill and QA/release workflow | Extract only needed MIT-licensed skills after audit; don't import competing planner/hooks or all 86 skills |
| P2 conditional | Supabase | Inspect development DB and migration if selected | Use test/staging project only, never production schema or data; not required for local core |
| P2 conditional | Sentry | Debug hosted beta after consent | No local source/prompt/secret leakage; optional telemetry |
| P2 conditional | Stripe/Paddle official tooling | Billing sandbox only after provider choice and eligibility | No real checkout, live secrets or account changes during prototype |

Native engine and DCC: install user-owned engine/tool and official API first. Unreal MCP official if supported, Blender background scripts, ComfyUI local API. Candidate chongdashu/unreal-mcp and Coding-Solo/godot-mcp in disposable projects after review. IvanMurzak/ai-game-dev-plugin is **blocked for ZAOWU development until competing-product-restricted RQL/Code-Exec terms are resolved**; the wrapper is Apache but underlying restrictions matter. Do not install arbitrary engine plugins or ComfyUI nodes just because an agent suggested them.

Sources: https://github.com/obra/superpowers ; https://github.com/upstash/context7 ; https://github.com/anthropics/claude-plugins-official ; https://github.com/microsoft/playwright ; https://github.com/microsoft/playwright-cli ; https://github.com/storytold/craft-anything ; https://github.com/MRCalderon3D/everything-game-dev-code ; https://github.com/github/github-mcp-server .

## Windows preflight

From a normal user PowerShell, in a fresh ZAOWU working tree:
```powershell
git --version
gh --version
claude --version
node --version
npm --version
python --version
claude plugin --help
claude mcp --help
```
Check Node requirements in current Playwright docs (20+ at baseline); verify engine-specific C++/.NET toolchain. Do not install global runtimes silently or use elevated privileges. Save local existing plugin/MCP settings before edits; do not copy secrets into backup committed to Git. List existing plugins and MCP connections; avoid duplicates. Review official marketplace sources/manifest, dependencies, hooks, MCP permissions and resolved revision. Prefer signed releases and a recorded version. Do not use blanket --yes or bypass permissions.

## Claude Code plugin setup

Inside Claude Code use `/plugin` Discover and inspect source first. Common identifiers at baseline (resolve live catalog if migrated):

```text
/plugin install superpowers@claude-plugins-official
/plugin install context7@claude-plugins-official
/plugin install frontend-design@claude-plugins-official
/plugin install code-review@claude-plugins-official
```

Only install P0 at start; activate design/review when work reaches those stages. GitHub MCP is optional when gh is sufficient. Shell equivalent for a reviewed plugin:

```powershell
claude plugin marketplace add anthropics/claude-plugins-official
claude plugin install superpowers@claude-plugins-official --scope project
claude plugin install context7@claude-plugins-official --scope project
```

If third-party plugin was migrated from official Git marketplace, resolve live ID through Discover; do not guess source or fall back to similarly named unofficial repo. Some installers prompt because they run commands. User reviews prompts. Restart/reload after installation. `claude plugin list`, `claude mcp list` and live tool probe verify actual setup. Record plugin name, source, resolved version/SHA, scope, capabilities, status and smoke result in a local tooling lock/report. Project scope may update shared settings; review diff before commit. Local scope for credentials and personal preferences.

## Playwright setup

Use the official coding-agent CLI guide https://playwright.dev/agent-cli/introduction and test runner docs https://playwright.dev/docs/intro ; install pinned compatible versions as dev dependencies when web app exists. Example exploratory MCP registration from official docs (replace latest with reviewed pinned version in production tooling):

```powershell
claude mcp add playwright -- npx @playwright/mcp@latest --isolated
claude mcp list
```

Verify exact CLI syntax against `claude mcp add --help` on installed version. Use either existing official plugin or explicit MCP registration, not both. For extension workflow, install official Chrome/Edge extension from https://playwright.dev/mcp/configuration/browser-extension and approve selected research tabs. Separate named MCP entry only when necessary, with `--extension` rather than `--isolated`; do not expose personal browser by default. Use separate research profile. Revoke access after session. Playwright does not drive native Unreal/Blender by itself; native tests required.

## Craft Anything setup

Canonical https://github.com/storytold/craft-anything/releases ; review source and release checksum, install locally if authorized. Use clean-room mode and explicit research scope; use open-source repos through Git source review. Use official Claude Code local executable as supported, not consumer token capture. Follow reuse/research-protocol.md. Do not run its deeper inspection on unauthorized targets. No required dependency for runtime.

## Non-overlapping operating profiles

Research: Context7 + GitHub read + Playwright isolated, Craft Anything as separate app. Architecture: Superpowers + Context7; no auto UI or engine install. Implementation: Superpowers + selected language tooling + native engine adapter; one primary agent. UI: Frontend Design + Playwright tests. Review: Code Review + deterministic CI. Release: native build and staging tools, explicit approvals. Agent roles do not acquire credentials automatically; use one permission broker.

Codex/OpenCode: use their documented MCP and skills configuration, versioned AGENTS.md rules and relevant approved skill packs, not Claude-specific plugin commands. Standard project contracts stay agent-neutral. Never install redundant agents or hook frameworks merely because a list is popular.

## Verification and rollback

Smoke each plugin on a throwaway fixture: docs lookup, local dummy browser test, read-only GitHub query, TDD workflow, no unintended write/egress. Check conflict with existing global settings. Disable/uninstall failing plugin using official CLI; restore project-local config diff. Report installed/already present/skipped/blocked/failed with exact evidence; do not claim the browser extension or local plugin is installed from a remote repository edit.
