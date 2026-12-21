# Direct competitor dossier — Ryuo, WASD, AI Game Developer, Funplay and Genex

Updated 2026-12-21. Public documentation and repository evidence, not installed-product or benchmark results. This dossier is mandatory input to Phase -1. Keep product behavior research separate from source reuse.

| Product | Source / rights classification | What to investigate |
|---|---|---|
| Ryuo Studio | https://www.ryuo.ai/ ; https://www.ryuo.ai/docs ; https://www.ryuo.ai/docs/faq ; https://www.ryuo.ai/engines ; full reusable source/license not established | Direct commercial benchmark: eight studio roles, native engine projects, role routing, editor docking, Claude Code/Codex, desktop versus browser, credits and cross-device account |
| WASD Engine | https://github.com/WASDEngine/WASD-Engine ; https://wasdengine.com/ ; GPL-3.0 | Godot/Blender local harness, plugin architecture, real game runtime feedback, headless DCC, Git/worktrees, free/BYOA and managed AI, export/hosting |
| AI Game Developer | https://ai-game.dev/ ; https://ai-game.dev/docs/ecosystem ; mixed component licenses | Desktop/CLI, native MCP plugins and granular extensions, local model packages, live playtest, own agent mode and advertised 7-day Indie trial |
| Genex Desktop | https://github.com/genex-games/genex-desktop ; MIT at root, verify nested notices | Multi-engine local desktop and BYOA/local models; foundation candidate already in decision matrix |
| OhMyGame | https://github.com/WhiteTowerAI/ohmygame ; verify canonical repo and exact Apache-2.0 revision | Canvas, asset references, agent harness and local model gateway; foundation candidate |
| Funplay | https://github.com/FunplayAI/Funplay ; MIT at root | Electron/React/TypeScript, checkpointed edits, provider-neutral runtime, scoped MCP, engine onboarding, asset workflows, deterministic test harness |
| XEngine | https://github.com/FlameskyDexive/XEngine ; MIT claimed by upstream | AI-native C#/.NET 10 engine, typed risk-classified MCP; later research only, not replacement for Unreal |

## Ryuo: highest-priority product behavior benchmark

Official docs describe Game Designer, 2D Artist, 3D Artist, Animator, Cinematic Artist, Sound Designer, Programmer and QA Tester. User can address individual roles and work with native Unreal, Unity, Godot, Roblox or browser projects. Desktop supports Windows and Apple Silicon Macs; browser studio targets web games rather than running native Unreal in the browser. Public site describes free planning and credit-funded building, plus existing Claude Code/Codex integration. Research the actual entitlement and limits rather than extrapolating. Engine page describes native C++/Blueprint and Play In Editor for Unreal, GDScript and input playtests in Godot, and C#/Play Mode in Unity. These are vendor claims.

Study onboarding, role routing, guided production stages, native project persistence, editor docking, asset approval, real playtest evidence, credit quotes, error recovery and export. Compare with ZAOWU's planned 17 logical departments, typed permission broker, independent asset pipeline, native cinema, local/no-account mode and provider/license-aware routing. Do not claim those differences are absent in Ryuo until checked. Use Craft Anything clean-room and isolated Playwright only for authorized observable workflows; no copying proprietary source, private API, UI assets or credentials. No public full-source license was established in this review: do not fork or transplant code.

## WASD: open harness and business-model reference

Upstream README describes a patched LibGodot runtime in a separate process, agent screenshot/log/input feedback, headless Blender MCP and plugin-based tools/panels/providers, per-project Git and optional worktrees. Official site advertises Godot, Blender, GIMP, SuperCollider, BYOA via MCP, free credits and paid plans ($10/$40/$75 monthly at inspection), exports including Windows/Mac/web/mobile and Steam through user's account. Verify exact tiers, entitlements and platform availability; not pricing promises for ZAOWU. Compare auto setup, game runtime observability, DCC tools, asset-library integration, session isolation and hosting separately. Native Unreal remains ZAOWU P0; Godot proof is not Unreal proof. GPL review before code reuse or distribution; inspect independently permissive upstream libraries rather than assuming all changes are MIT.

## AI Game Developer: modular engine bridge reference

Official ecosystem describes desktop and CLI, Unity/Unreal/Godot editor plugins, open .NET bridge and 28 extensions at inspection. Study extension boundaries, version detection, installation, diagnostics, playtest and model integration. Existing competing-product restrictions on RQL/Code-Exec in roadmap/reuse/engine-bridges.md and decision-matrix.md remain a hard exclusion. Do not assume open wrapper licenses grant use of restricted dependencies. Official APIs or independently licensed replacement only.

## Funplay: new foundation and extraction candidate

Official repo declares MIT and documents real Unity, Cocos and Godot adapters; Unreal is explicitly a contract stub in its current desktop README. This is important: a separate Unreal MCP repository does not prove desktop Unreal integration. Review https://github.com/FunplayAI/funplay-unreal-mcp and https://github.com/FunplayAI/funplay-skill plus other engine repos linked from https://github.com/FunplayAI independently; verify each license and security. Raw code execution capabilities require strict isolation, typed allowlist and approval. Do not expose unrestricted script evaluation remotely.

Inspect electron/, shared/, src/, tests/, .harness/, scripts/ and package manifests for independently useful IPC, session/checkpoint, provider adapters, scoped tool discovery, engine doctor, fixture and test patterns. Exact reusable file paths must be identified after pinning. Upstream documents npm run build, npm run test:runtime, npm run agent:e2e, npm run ui:electron-smoke and runtime/UI maturity gates; run only after reviewing scripts and dependencies in an isolated Windows workspace. Compare against OhMyGame, Genex and minimal control using identical fixture; prioritize extraction unless full native Unreal and all hard gates pass. No current measured score.

## Required comparative evidence

For each applicable project record source URL, pinned revision, declared and nested licenses, platform, engine/version, official API/CLI, local/offline support, account modes, paid/free/trial entitlement, asset pipeline, actual native cinematic and package evidence, cost, safety, test results, unsupported features and selected disposition. Use a shared original brief and fixtures, not competitor-owned assets. For closed products test only authorized public/trial behavior; for open products inspect source and test reproducible builds. Report unknowns and do not fabricate benchmark rankings. Update the Phase -1 ADR with all candidates, including Funplay; no full-product fork before passing hard gates.
