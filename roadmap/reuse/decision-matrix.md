# Reuse versus build: binding Phase -1 decision policy

The initial architecture is a reference target, not a mandate to write everything from scratch. Reuse before creation, but measure total ownership cost rather than lines of code copied.

## Order of preference

1. Adopt an already supported official SDK, CLI, standard or engine API.
2. Use a stable maintained library/package as an ordinary versioned dependency.
3. Integrate standalone process via typed boundary when compatible and legally appropriate.
4. Extract small permissively licensed components with provenance, tests and notices.
5. Fork only when the base already solves the majority of P0 requirements and upstream divergence is maintainable.
6. Clean-room implement only missing or legally incompatible functionality.
7. Reject anything that cannot meet security, rights, quality or portability requirements.

## Non-negotiable gates

G1: license permits ZAOWU's role as a competing AI development product, including distribution and optional hosted commercial service. Verify dependency/asset/weight rights, not only root README. G2: reproducible source build and test on target Windows machine, no hard dependency on competitor account/backend. G3: isolated permissions, user project/keys remain local, no unmanaged shell/credential exposure. G4: export/reopen standard native projects and replace provider/engine without data loss. G5: active maintainability, versioned API and reasonable transitive complexity. Any failed gate blocks direct adoption regardless of score.

## Spike scorecard (0–5 each, weighted; do not invent scores)

| Criterion | Weight | Evidence |
|---|---:|---|
| Local/native project and Unreal workflow | 25 | import/compile/cinematic/package proof |
| Provider/agent portability | 15 | local mock + one authorized real endpoint, swap with no data loss |
| Modularity and integration effort | 15 | trace components, count patch surface, actual spike hours |
| Security and privacy | 15 | threat/permission tests, egress logs, secret redaction |
| UI/workflow fit | 10 | core journey with original UX plan |
| Stability/maintenance | 10 | pinned clean build, tests, release/issue history |
| Cost and performance | 10 | CPU/RAM/VRAM, artifact cost, cold/warm launch |

Formula: sum(weight * score / 5). Provisional pass threshold 70/100 plus every hard gate; compare against minimal greenfield control. No measured score exists yet. Select A (OhMyGame) or B (Genex) only if it beats control and avoids reintroducing unsupported account/cloud dependencies. Otherwise select modular extraction plus clean minimal shell.

## Candidates and intended dispositions

| Component | First choice | Alternatives | Custom work allowed only for |
|---|---|---|---|
| Desktop/local agent | Evaluate OhMyGame + Genex as bases | Minimal Tauri/TS/Rust or existing Electron, Open Game Studio | Policy, native project ownership, durable state gaps |
| Agent runtime | Official user-operated clients + reusable agent SDK/harness | Pi, OpenCode; see terms | ZAOWU task planning, permission brokerage, memory and evidence |
| Engine | Official Unreal MCP/editor APIs, native build/test | Permissive bridge candidates in engine-bridges.md | Missing typed cinematic/asset/QA operation |
| 3D/PBR | Blender background + existing mesh/UV/bake libraries | Licensed assets and approved generation endpoints | Pipeline specification, metrics, importer integration |
| UI | Existing accessible components, one desktop framework | Upstream canvas/dock UI if legally reusable | Original design system and production workflow |
| Video/audio | Sequencer, Blender, FFmpeg, existing AI APIs | Other approved tools | Native continuity and metered workflow |
| Web/billing | Standard identity, DB, checkout and ledger primitives | Managed alternatives based on region | ZAOWU usage policy, reconciliation and approvals |
| Research/QA | Craft Anything, Playwright, engine test frameworks, GameDevBench | Manual QA | Game-specific acceptance criteria and evidence |

Do not combine two full desktop apps, two active workflow engines, three orchestration frameworks or overlapping engine bridge stacks. Pick a primary owner for each boundary. Preserve adapters as replaceable. Version and test the exact package rather than claiming compatibility of an entire upstream ecosystem.

## Legal exclusion and provenance

- OhMyGame Apache-2.0, Genex MIT, OpenGame Apache-2.0, Open Game Studio MIT and Everything Game Dev Code MIT are promising at root level, not preapproved. Preserve notices and review nested terms.
- WASD Engine GPL-3.0-only and GenieEngine GPLv3: do not copy into Apache-only modules or assume a process boundary automatically avoids obligations. Separate dependency/distribution legal review or learn from public behavior. Consider their independently licensed upstreams.
- AI Game Developer Unreal/Unity MCP includes RQL and Code-Exec under PolyForm Shield 1.0.0, expressly limiting competing AI game-development tools. **Exclude those components and any dependent distribution/feature until written permission or independently licensed replacement.** Apache root is insufficient. A dev's game license is not ZAOWU's product license.
- Current MCP for Blender versions from 2.4.0 are GPL-3.0-or-later according to upstream; old <=2.3.4 MIT is a historical option only if pinned and security/API compatibility passes. Prefer Blender's supported Python CLI for deterministic production.
- Public code without an applicable license is not reusable. No copied competitor assets/logos, private source, unauthorized API extraction or prohibited reverse engineering. Trademark and domain clearance before launch.
- Record SPDX identifier, upstream SHA, file list, copyright, modifications, notices, model/data licenses and dependency exceptions in third-party register. Use SBOM and license scan, manual review. Keep all unknown/restricted components disabled by default.

## Spike runbook (proposed 1–2 weeks, not completed)

Create isolated disposable worktrees outside product project (do not overwrite main). Fetch and pin A/B/C; inspect LICENSE, NOTICE, manifests, scripts and dependency lock; run scans before install. Build from source with credentials absent; use upstream documented command only. Test one shared fixture: open existing empty Unreal or Godot project as applicable, mock agent plan, import one CC0 fixture, one native scene change, capture evidence, package or report unsupported, cancel/restart/resume. Record cloud egress and local vault behavior; measure required changes. Compare extract-only design and greenfield control. Record ADR with accepted/rejected components, pin, benchmark, licensing decision, maintenance cost, migration plan and fallback. Keep competitor screenshots and logs private if rights require. Commit only adopted, reviewed components later.

## Architecture migration rule

Keep common project/task/asset/entitlement contracts owned by ZAOWU, independent of selected base. Wrap upstream session/agent runtime and editor tooling in ports; avoid depending on upstream backend, database schema or brand. If chosen base uses Electron/Bun instead of Tauri/pnpm, prefer proven upstream tooling initially; document ADR and update 02-architecture before implementation. No rewrite for cosmetic technology preference.
