# Comparable products and reusable open-source code

Baseline: 2026-12-21. Sources are public repository/readme/docs inspected during this revision. Feature statements below are project claims, not our own test results. License labels reflect top-level declarations at inspection; every imported file, dependency, asset and pinned revision needs separate verification. Do not interpret a source link as permission to copy hosted services, private code or brand identity.

## Direct foundation candidates

| Project / source | Declared code license | Useful parts to inspect | Proposed disposition |
|---|---|---|---|
| [OhMyGame](https://github.com/WhiteTowerAI/ohmygame) | Apache-2.0; name/logo excluded | Local engine/CLI, plugin contract, model gateway via Pi, canvas/artifact UI, BYOK, external agents, game preview and playtest, Godot/Unity/Unreal/Blender plugin pattern | A: strongest first modular-base spike; extract independently useful components rather than assume full fork |
| [Genex Desktop](https://github.com/genex-games/genex-desktop) | MIT; review third-party notices | Multi-engine desktop shell, agent process management, local LLM/BYOA, multi-agent coordination, tool catalog and sandbox design | B: second foundation spike; Windows installer described as early preview at baseline, build/test/signing mandatory |
| [OpenGame](https://github.com/nexu-io/OpenGame) | Apache-2.0 at root, nested provenance/asset licenses | Multi-agent integrations, MCP skills, web game starter kits, model gateway, template catalog, trailer workflow, packaging/publishing manifests | Select modules; web/mini-game monetization scope is not our native cinematic target |
| [Open Game Studio](https://github.com/AkaitoAi/open-game-studio) | MIT | Lightweight Python runner, project doctor, roles.json, asset manifests, Blender prep, smoke scripts, Unity/Godot templates | C: low-complexity reference/baseline, useful if A/B are too heavy; small/young project, not a proven full platform |
| [Everything Game Dev Code](https://github.com/MRCalderon3D/everything-game-dev-code) | MIT | Agent roles, skill packs, rules, schemas, hooks, engine/harness registry, reusable QA/release playbooks | Select development workflows, keep engine layers isolated, do not blindly install all 86 skills or duplicate Superpowers |
| [Awesome GameDev Agent Skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) | Apache-2.0, read at 2edd54a and 07bce98 | 82 skills for 12 engines; six were read: physics, performance, level design, game AI, game visuals, Unreal C++ | Its files are not bundled: most are for other engines, and advice in a prompt can be ignored. Ten were rewritten for the shell of light games and can be turned on and off under Tools (`arcade/skills.ts`). Three rules became checks that a game must pass: fixed physics steps in every Unreal project, the seven laws of a trial (`ZwLaws`), and no key behind its own door (`checkSite`). Still open: a rest before the climax of a mission |
| [Unreal Engine Skills for Claude Code](https://github.com/EpicGames/unreal-engine-skills-for-claude-code-plugin) | MIT | Epic's own skills to drive an open editor through its MCP server | Not bundled: Zoawu drives the editor through its own worker, and the skills hold no rules of physics or speed |
| [WASD Engine](https://github.com/WASDEngine/WASD-Engine) | GPL-3.0-only; upstream harness reportedly MIT | Godot runtime playtest, headless Blender/GIMP/SuperCollider tools, project lifecycle, addon catalog, local/desktop/web/CLI design | Evaluate as standalone/reference; no code transplant into Apache-only distribution without copyleft review. Inspect independently MIT upstream instead of assuming all WASD modifications MIT |
| [GenieEngine / GamifyDesktop](https://github.com/GamifyEngine/GamifyDesktop) | GPLv3 per README | Bundled Godot and agent/editor workflow | Reference/standalone test; not a permissive fork candidate |
| [AI Game Studio](https://github.com/fl0wsam/ai-game-studio) | Verify exact LICENSE | Multi-agent state blackboard, role division, validation | Candidate research only; no code reuse before license and tests |
| [Craft Anything](https://github.com/storytold/craft-anything) | MIT OR Apache-2.0; brands/assets separate | Inspection, evidence capture, clean-room specification, comparison loop, native Rust tooling, official agent integration | Development/research tool first; selectively evaluate evidence/approval components; not a game-engine replacement |

### Why the market is not empty

OhMyGame and Genex already advertise much of the multi-engine, BYOK, external-agent and local workflow vision. WASD additionally demonstrates a bundled Godot/DCC/audio harness and playtesting. OpenGame targets end-to-end agent-driven creation and distribution. Ryuo and AI Game Developer also offer closely overlapping products. ZAOWU must differentiate empirically through cinematic continuity, deterministic native asset validation, reliable packaged builds, budget/rights enforcement, provider choice and local privacy. Do not claim first-of-kind or guarantee superiority.

## Commercial/closed products to benchmark behavior, not copy

[Ryuo](https://www.ryuo.ai/) — role-based studio, desktop engines and web studio. [AI Game Developer](https://ai-game.dev/) — engine plugins, local/cloud tooling, CLI/extensions; see engine-bridges.md for competing-product restrictions. [Meshy](https://www.meshy.ai/), [Higgsfield](https://higgsfield.ai/), [Rosebud](https://rosebud.ai/), [Scenario](https://www.scenario.com/) — catalog UX, generation and workflows. Study only public or explicitly authorized interfaces and outputs. No proprietary binaries/code extraction, private endpoint automation, copying branding/assets, or quota circumvention.

## Secondary building blocks to audit

| Layer | Existing candidate (source) | Reuse plan |
|---|---|---|
| Agent harness | [Pi](https://pi.dev/), [OpenCode](https://github.com/anomalyco/opencode), [Aider](https://github.com/Aider-AI/aider) | Existing official agent clients/SDK or subprocess with structured streams, session and tool adapters; exact version license required |
| Protocols | [MCP SDKs](https://github.com/modelcontextprotocol), [Agent Client Protocol](https://agentclientprotocol.com/) | Standard transport/agent interfaces; use version negotiation and our own policy broker |
| Orchestration | [LangGraph](https://github.com/langchain-ai/langgraph), [Temporal](https://github.com/temporalio/temporal) | Reuse durable workflow if existing base lacks it; local SQLite job state first, managed orchestrator when justified |
| Provider routing | [LiteLLM](https://github.com/BerriAI/litellm), [Vercel AI SDK](https://github.com/vercel/ai) | Reuse supported API normalization; audit enterprise-only modules and terms; implement ZAOWU-specific entitlements separately |
| Creative gateway / UI | [OpenDesign](https://github.com/nexu-io/open-design), OpenMotion (follow upstream acknowledgement links in OpenGame) | Inspect design-system/workspace and gateway patterns; verify repo identity/license before import |
| Trailer and timeline | [Hyperframes](https://github.com/heygen-com/hyperframes) (follow current canonical upstream), [OpenTimelineIO](https://github.com/AcademySoftwareFoundation/OpenTimelineIO), FFmpeg | Offline trailer assembly, not engine timeline replacement; license-specific FFmpeg builds |
| Media workflows | [ComfyUI](https://github.com/Comfy-Org/ComfyUI), [Blender](https://projects.blender.org/blender/blender), [Krita](https://invent.kde.org/graphics/krita) | Use supported process/API; no reimplementation of DCC, model node graph or image editor |
| Geometry | [meshoptimizer](https://github.com/zeux/meshoptimizer), [xatlas](https://github.com/jpcy/xatlas), [Assimp](https://github.com/assimp/assimp), [Khronos glTF Validator](https://github.com/KhronosGroup/glTF-Validator) | Existing simplification, UV, parsing, conformance; isolate untrusted assets; benchmark fidelity |
| 3D scene standard | [OpenUSD](https://github.com/PixarAnimationStudios/OpenUSD), [glTF](https://github.com/KhronosGroup/glTF) | Interchange where engine supports it; no new universal scene file format |
| Web/desktop | [Tauri](https://github.com/tauri-apps/tauri), [Electron](https://github.com/electron/electron), [Next.js](https://github.com/vercel/next.js), [Radix Primitives](https://github.com/radix-ui/primitives) | Keep chosen upstream shell if passes spike; use established accessible UI primitives, original visual system |
| Local state / secrets | SQLite, OS keychain, [SQLCipher](https://github.com/sqlcipher/sqlcipher) candidate | Use tested storage/vault, do not invent crypto |
| Test | [Playwright](https://github.com/microsoft/playwright), [GameDevBench](https://github.com/waynchi/gamedevbench), engine tests | Browser UI E2E plus native engine acceptance; benchmark licenses/data separate |
| Build/dev tooling | [uv](https://github.com/astral-sh/uv), [pnpm](https://github.com/pnpm/pnpm), [Git LFS](https://github.com/git-lfs/git-lfs), [Trivy](https://github.com/aquasecurity/trivy), [Syft](https://github.com/anchore/syft) | Pin tools, lock deps, scan SBOM, select package manager of adopted base; do not mandate duplicate tooling |
| Commercial platform | PostgreSQL, [Supabase](https://github.com/supabase/supabase), [Keycloak](https://github.com/keycloak/keycloak), Stripe/Paddle candidates | Use managed or self-hosted identity/storage/payment APIs where suitable, not custom auth/payment collection; verify jurisdiction/provider rights |

These are leads, not a dependency lockfile. OpenGame upstream acknowledgements provide additional templates and references (including GameFactory-3A, Higgsfield AI Skills, OpenDesign/OpenMotion, KayKit). Follow canonical source, notices and per-asset licenses instead of importing the whole vendor tree. All claimed upstream URLs should be resolved at the spike before use.

## Reuse output

For every selected item produce a component record: upstream URL, pinned commit/tag, exact file/module paths, license and dependency graph, build evidence, Windows/engine support, security review, customization delta, replacement cost, update strategy, removal test and owner. Preserve required NOTICE/copyright and do not use upstream product marks. Prefer dependency/API, then minimal extracted adapter, then maintainable fork only if objectively justified.

## Additional mandatory competitor review

See [competitor dossier](competitor-dossier.md) for detailed Ryuo, WASD, AI Game Developer and the newly identified MIT Funplay candidate. Include Funplay in the Phase -1 shortlist; its current Unreal desktop adapter is a stub, not a working integration. XEngine is a later research candidate only.
