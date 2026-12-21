# 06 — Roadmap audit and gap closure (2026-12-21)

## Audit scope

Reviewed the 28 original documents on main (41d5a5be77201ec49b6d5cb2794e1bda60edfdfe) against the product brief: local-first cinematic 3D studio; open core; existing subscriptions; free, trial, paid, and managed access; web credit model; optional Steam delivery. All 28 files were fetched from GitHub. This revision supplements rather than deletes the original research. External projects were inspected through their public repository/documentation pages, not installed or benchmarked. Current license declarations are evidence for triage, not final legal clearance.

## Gaps identified before this revision

| Original document(s) | Gap | Closure / follow-up |
|---|---|---|
| 01-product; reference/sources | Named commercial competitors, but almost no detailed open-source candidate analysis or concrete reuse strategy | reuse/projects.md, reuse/decision-matrix.md |
| 02-architecture; platform/local-runtime | Proposed greenfield stack before measuring reusable desktops/harnesses; no migration seam or host protocol decision | reuse/decision-matrix.md, engineering/contracts.md |
| 03-studio-orchestration | Roles and workflow but no explicit development-agent configuration, prompt/tool lifecycle, versioned skill packs, or testable task handoff | tooling/development-agents.md, engineering/contracts.md |
| 04-provider-framework; reference/access-matrix | Strong entitlement model but missing onboarding UX and independent access-mode conformance cases; exact free/trial quotas remain unknown | engineering/contracts.md, engineering/validation.md; provider tests required |
| 05-implementation | Missing Phase -1 reuse spike, dependency acceptance gate, dependency risk register, issue-level implementation sequence | engineering/backlog.md, reuse/decision-matrix.md |
| production/engines | Native engine discussion but no practical adapter shortlist with transitive license pitfalls; missing existing-project and upgrade contract | reuse/engine-bridges.md, engineering/contracts.md |
| production/3d-assets; materials-and-images | No explicit interchange/asset manifest example or deterministic fixture/quality budgets | engineering/contracts.md, engineering/validation.md |
| production/characters-animation; worlds-levels; cinematics; audio | Missing standard proof scenario tying all domains, continuity and manual corrections to acceptance | engineering/product-spec.md, engineering/validation.md |
| production/gameplay-qa | No external public benchmark, repeatable evaluation suite and integration-specific pass/fail checklist | engineering/validation.md |
| platform/ux | Missing flow for crash/offline/approval/budget and original design inspiration boundaries; web and desktop distinction | engineering/product-spec.md, reuse/research-protocol.md |
| platform/web-billing; security-legal | Missing direct competitor-restricted dependency exclusion, explicit credit lifecycle and commercial launch prerequisites; Turkey availability not yet verified | reuse/decision-matrix.md, engineering/contracts.md, engineering/launch.md |
| platform/publishing | Native release covered; missing precise approval artifact and rollback proof, test matrix | engineering/validation.md, engineering/launch.md |
| platform/operations | Missing source lock/pinning, CI tiers, plugin supply-chain review, support and update gate | tooling/development-agents.md, engineering/backlog.md |
| reference/provider-inventory; recipes; costs | Broad catalog without reusable-source index, experimental access comparison and selection scorecard | reuse/projects.md, reuse/decision-matrix.md, engineering/launch.md |
| all indexes | New docs would be hard to find | Master README and relevant section indexes updated |

## Decisions taken in this revision

1. Adopt a reuse-first policy. Do not commit to a greenfield Tauri/Rust rewrite until a short comparative spike against OhMyGame and Genex (plus lightweight baseline) is completed.
2. Use permissively licensed code/packages selectively and preserve provenance; avoid blanket full-product forks. GPL references and competing-product-restricted code have separate legal gates.
3. Keep Unreal-first cinematic vertical slice and Godot as useful alternative. Reuse native engine/editor functionality before writing custom extensions. Provider/engine claims must be based on test evidence.
4. Use official development tooling, minimal non-overlapping plugins, project-local scope where supported; prefer isolated Playwright CLI/test runner or MCP, extension only when user-approved research requires existing browser session.
5. Keep documentation English, as established, for global contributors and coding agents. No dependency, external account, paid service or application code is installed by this revision.
6. Freeze a narrow P0 product contract. Everything beyond the slice has phase owner and acceptance criteria, not a promise that all vendors or engines are supported.

## Readiness levels

Documented: product, component boundaries, contracts, reuse candidates, candidate selection, security, licensing, acceptance tests, implementation sequence, commercial model, release gates. Design baseline is sufficient to start a controlled Phase -1 spike.

Still empirical / launch-blocking: pinned upstream revisions and actual license/SBOM review, clean builds in Windows, Unreal/Blender integration, GPU performance, actual paid/free entitlements, terms/resale contracts, payment availability, market demand, naming/trademark search, Steam review and packaged playtest. Mark these OPEN, not DONE. A paper roadmap can be complete as a decision framework without falsely marking untested engineering and legal work complete.

## Audit maintenance

Re-run the checklist when the architecture or provider list changes; record date, diff, source evidence, unresolved item, owner and gate. Conflicts with older proposals are resolved by the newer explicit decision in reuse/decision-matrix.md and engineering/backlog.md. Never confuse an updated Markdown file with a verified capability.
