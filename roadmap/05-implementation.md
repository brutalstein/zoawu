# 05 — Implementation roadmap, backlog and gates

No production code is implemented in this research commit. Windows-first and Unreal-first are proposed choices for cinematic capability, not irreversible product requirements. Time estimates are rough and exclude hiring/marketing and platform-review delays.

## Phase 0 — foundations (1–2 weeks target)

- ADRs: license/open-core boundary, local-first threat model, engine/OS, package manager, data contract versioning, workflow persistence, provider access modes.
- Build monorepo, format/lint/typecheck/tests, protected default branch, conventional commits, CI without paid API keys. Pin toolchains and dependency lockfiles.
- Define Project, Task, Asset, ProviderManifest, Usage, Approval schemas. Generate SDK bindings; schema compatibility test.
- Establish synthetic provider, mock engine and deterministic integration fixtures. Document exact Windows install.
- Gate: fresh clone can build/test without credentials; simulated job survives process restart, can cancel and export an audit report.

## Phase 1 — vertical technical proof (1–2 months cumulative target)

- Local daemon + minimal desktop project picker/chat, OS vault, restricted filesystem, hardware detection, job queue.
- Unreal editor integration: detect supported installation, open/create project, read actors, place primitives, import GLB/FBX using supported importer, save, play in editor, gather logs, sequence, package Windows.
- Blender background worker: import/export, scale, triangulation, UV/basic cleanup, texture mapping, mesh metrics and deterministic fixtures.
- Poly Haven retrieval with attribution; local primitive asset generator; one paid 3D API adapter (Meshy or Tripo) plus mock and BYOK.
- One approved language-model API or official user-operated agent; simple planner and typed action executor.
- Gate: one-room playable demo with movement, interaction, native cinematic and packaged executable from a fresh project. Test on actual Windows/Unreal machine; mock tests alone not accepted.

## Phase 2 — local open-core MVP (3–6 months cumulative target)

- Department roles, DAG, GDD/style/character bible, artifact graph, checkpoints, bounded repair and cost limits.
- Add ComfyUI workflow runner, local LLM endpoint, chosen local 3D candidate, PBR/LOD/collision/rigging pipelines.
- Add level grayboxing, PCG rules, one consistent rig/animation set, Sequencer, subtitles, sound import and mixing.
- End-to-end horror/adventure benchmark, 10–15 minutes; full playable path, save/checkpoint, pause/menu, quality settings, native source, playable build, attribution report.
- Installer/update/uninstall, offline mode, export, user permissions and diagnostic bundle. Document model downloads and hardware matrix.
- Gate: repeatable benchmark on at least two representative Windows configurations; no hardcoded user paths, no cloud dependency for offline profile, no unknown licensed asset in release, no high-risk uncontrolled tool calls.

## Phase 3 — managed web beta (6–12 months cumulative target)

- Auth/tenants, paired local nodes, event stream, remote job controls, encrypted transport, optional sync, privacy/export/delete.
- Provider gateway, SKU pricing versioning, credits ledger/reservation/settlement, spend caps, webhooks and reconciliation. Verify each commercial agreement before enablement.
- Web dashboard, project status, catalog, estimator, billing, review approvals, adapter health, support.
- Add authorized video and audio APIs; add representative free-tier/trial onboarding and manual import; use non-production sandbox for billing tests.
- Gate: no cross-tenant access, double charge or unauthorized spend; restore backup tested, incident response runbook, pricing margin stress test, closed beta feedback.

## Phase 4 — engine expansion and release tools (12–24+ months cumulative)

- Unity official CLI/MCP and Godot EditorPlugin/headless; reuse common asset graph, implement explicit capability matrices rather than pretend full parity.
- SteamPipe staging and store pack, content survey drafts, rights report, user's legal/onboarding and publish approval.
- Advanced animation, motion retargeting, facial/lip sync, procedural worlds, multiple genres, accessible UI, localized content.
- Community adapter SDK, conformance runner, signing/review, marketplace only after legal/security review.
- Optional cloud GPU/remote workers, collaborative asset locking, render farms and studio SSO. Console/mobile later with platform-specific certification.

## Epic priority

P0: local permission broker, durable jobs, project ownership, deterministic engine import/compile/build, asset validation, budget enforcement. P1: visual identity, cinema, audio, tests, provider health, recoverability and offline profile. P2: managed credits, teams, sync, publishing preparation. P3: more engines, catalog breadth, advanced worlds/animation, marketplace and optional cloud GPU.

## Acceptance / CI matrix

Unit: schemas, routing, license/price checks, ledger arithmetic, job states. Contract: adapter mock + recorded redacted fixtures, retry/cancel and version compatibility. Integration: Blender CLI deterministic sample, engine test plugin, ComfyUI stub and real optional runner. E2E: fresh Windows machine, local project creation, engine import, test, packaged launch; actual GPU runner separate from generic CI. Security: traversal, symlink/junction, malicious archives, prompt injection, SSRF, stale pairing, cross-tenant and unauthorized spend. Performance: peak VRAM/RAM/disk, accepted-asset cost and latency, packaged FPS/frame time. License: SBOM, notices, provenance coverage, no unsupported weight distribution.

Every task needs description, owner role, dependencies, acceptance, failure/rollback, test evidence and budget. No merge of a provider merely because its landing page exists. Mark release status honestly. Keep a decision log with rejected alternatives.


## Mandatory Phase -1 before Phase 0

Follow [engineering/backlog.md](engineering/backlog.md): audit installed development tools, compare existing foundation candidates in disposable worktrees, review exact licenses, measure real build/import/engine results, and record an ADR. The [development-agent setup](tooling/development-agents.md) and [handoff prompt](tooling/agent-handoff.md) are prepared but not executed. No product code or dependency fork until this gate is resolved.
