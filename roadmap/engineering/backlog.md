# Dependency-ordered implementation backlog and release gates

The sequence supersedes any unconditional greenfield choice in earlier documents. A complete design does not remove the need for measured technical spikes. Each issue has a result, owner, dependency, acceptance test and rollback; no unbounded "build all providers" task.

## Phase -1 — foundation selection (before implementation)

| ID | Deliverable | Depends on | Acceptance |
|---|---|---|---|
| R01 | Inventory installed Windows tools, engine versions, CPU/GPU, disk and existing agent plugins | none | Read-only doctor report, no secrets |
| R02 | Audit/install minimal reviewed development plugins | R01 | Actual plugin/CLI smoke, conflict and scope report; blocked tools explicitly skipped |
| R03 | Pin OhMyGame, Genex, Open Game Studio and inspect OpenGame, Everything Game Dev Code, WASD | R01 | Upstream SHA, LICENSE/NOTICE, nested license register, dependency/script review |
| R04 | Source build and benchmark A/B/C vs minimal control in disposable worktrees | R03 | Measured evidence, native engine supported/unsupported noted |
| R05 | Authorized public feature research using Craft Anything/Playwright where useful | R02 | Evidence matrix, independent requirements, no private assets copied |
| R06 | Choose foundation and components; legal/security gate | R03,R04,R05 | Signed-off ADR, scorecard, selected versions, rejected alternatives, rollback |
| R07 | Update architecture to selected stack and lock dependencies | R06 | One desktop shell/runtime/orchestrator, explicit component ports |

No product implementation before R06. If neither foundation passes, extract only verified components or use minimal greenfield control. Do not force the initial Tauri/Rust stack on an adopted Electron/Bun foundation. No legal blocker bypass by renaming components.

## Phase 0 — core no-key infrastructure

| ID | Deliverable | Dependencies | Test |
|---|---|---|---|
| C01 | Repo structure and pinned toolchain, CI, license/NOTICE and provenance register | R07 | fresh clone build and T0 suite |
| C02 | Versioned project/task/asset/provider/approval schemas and fixtures | C01 | schema/compatibility tests |
| C03 | Local DB, artifact storage, project root and safe path broker | C02 | migration, archive/path negative cases |
| C04 | Durable task queue, state machine, CAS/locks, cancel/recovery | C03 | restart, lease, stale revision tests |
| C05 | Local secrets/vault, policy and budget caps | C03,C04 | unauthorized write/upload/spend rejected |
| C06 | Mock provider, engine and DCC; typed API and event stream | C02,C04,C05 | deterministic end-to-end simulated job |
| C07 | Minimal local UI/CLI doctor, project setup and status | C06 | local-only journey no cloud account |

Gate: no credentials or GPU required for core tests, actual restart recovery, offline mode and project root security.

## Phase 1 — real Unreal vertical proof

| ID | Deliverable | Dependencies | Test |
|---|---|---|---|
| U01 | Detect installed Unreal and supported official bridge; read-only probe | C07 | exact version capability matrix |
| U02 | Create/adopt project; typed scene operation and checkpoint | U01,C05 | actual editor save/reopen/rollback |
| U03 | Blender background processor and CC0/procedural fixture | C06 | scale/PBR/geometry/manifest validated |
| U04 | Import normalized asset with collision/reference | U02,U03 | actual engine import and bounds |
| U05 | One LLM/BYOA candidate plus one 3D BYOK or local adapter | C05,C06,U03 | documented entitlement, mock and optional real canary |
| U06 | Approved brief, GDD, basic plan DAG and task evidence | U02,U05 | scope changes invalidate dependents |
| U07 | Native graybox and interactable door/key | U04,U06 | compile, playable controls, interaction |
| U08 | Native camera cuts/sequence, skip and resume | U07 | shared actors, timeline handoff |
| U09 | Package Windows build and deterministic replay | U08 | packaged smoke, logs, checksum |
| U10 | Local user review and export source/build/notices | U09 | independently reopen/rebuild |

Gate: real installed Unreal + Blender, not a mock-only result. One-room proof first. If Unreal unavailable, record blocker and use independent Godot fixture for architecture test, not Unreal proof.

Status, 2026-12-22. The live engine is Unity 6 per ADR-0002, so the Unreal rows were proved on Unity instead.

- Proved live: U03, U04, U06, U07, U08, U09, U10 (`docs/evidence/phase-1-t2-evidence.json`).
- U06 now plans from any brief: reader (rules, or a local Ollama model), editable plan, checked room layout, GDD revision, DAG. One closed room with one to five goals; the rest of a brief is listed as not buildable.
- Software done, live proof open: U01 and U02 on Unreal, U05 (Ollama ran live, Meshy did not).
- U10: after approval the release step packs the source with its notices, unpacks it in an empty folder, builds it there with Unity alone and plays that build to its ending. It was not tried on a second computer.

## Phase 2 — local community MVP

Status, 2026-12-22. Started: audio. Every game gets background sound and effects synthesized locally (CC0), and the packaged game's own sound is recorded and checked. Music, voices and the other domains are open.

S01 to S04 of [07 A studio that works like a studio](../07-cinematic-studio.md) are done: departments work at the same time, from one production bible with sync points, every game has a script and checked subtitles in English and Turkish, and one unbroken camera that hands over to play. Next: S05 to S10, in that order; [08](../08-characters-and-live-direction.md) refines S05 and S06 and adds the live Studio. They cover the character, animation, world, audio, cinematic and game QA items below and set the quality they are measured against. The remaining items (model manager, installer, provider conformance and so on) follow or are pulled in when a step needs them.

Add local model manager and ComfyUI runner, provider registry conformance, 3D retopology/LOD/PBR improvements, character rig and animation, world/PCG, TTS/audio, 10–15 min Signal Below, two native cinematics, game QA and performance profiles. Add project resume, native import/export, signed desktop installer, diagnostics, uninstall and rollback. P1 Godot path only after independent capability test. Each domain uses its production module and engineering/validation acceptance cases. User remains in control of cloud spend and license.

Gate: two representative supported machines, deterministic critical path, provenance complete, no critical security failures, no unsupported engine/AI claims. Human playtest and test evidence required.

Status, 2026-12-23. Added since the lines above: people (MetaHuman), places and scenes are made in Unreal 5.9 from recipes while the Studio shows them; scenes are written, voiced in English, planned and filmed ([ADR-0006](../../docs/adr/ADR-0006-film-department.md)). The live proof of these is not recorded in the repository, and scenes have no Studio page and are not part of a packaged game. State and next steps per gate: [inventory](../cinematic-research/06-inventory.md), [gates](../cinematic-research/05-integration-gates.md).

## Phase 3 — optional managed web beta

W01 auth/tenant/RBAC; W02 device pairing and revocation; W03 signed task transport; W04 provider gateway and permitted contracts; W05 versioned prices/quotes/ledger; W06 sandbox checkout/webhooks; W07 dashboard/catalog/wallet; W08 optional sync/storage; W09 security/privacy and restore drill; W10 closed beta support and economics. Dependencies: W01 -> W02 -> W03; W04+W01 -> W05 -> W06; W03+W05 -> W07; W08 after privacy review; W09 before beta. No production payment until region, provider contract, tax/refund policy and staging gates pass.

## Phase 4 — expansion and distribution

Unity and additional engines only after independent conformance. Add approved model families and providers by actual demand; no untested 350-provider claim. Steam release preparation, test depot upload with user authorization, accurate AI survey and final owner approval. Advanced animation/worlds, team, remote GPU, marketplace and mobile/console later. Maintain open-core functionality and native source portability.

## Issue and ADR templates

Issue: ID, user outcome, scope/non-goals, dependencies, files/interfaces, reused component provenance, threat/rights implications, maximum spend, acceptance tests, rollback, actual evidence and status. ADR: context, candidates, hard gates, scorecard evidence, decision, alternatives/rejections, impact, migration, owner, review date. Do not leave contradictory architectural decisions; update dependent docs.

## Risk register

| Risk | Impact | Mitigation / gate |
|---|---|---|
| Reused base coupled to proprietary backend | High | no-account build, egress tests, extraction or reject R06 |
| Competing-product-restricted/GPL dependencies | High | per-file/license/SBOM review, written permission or independently licensed substitute |
| Native engine versions drift | High | pin supported versions; adapter matrix and real CI |
| Generated assets attractive but unusable | High | deterministic normalize/import/QA; approved library fallback |
| GPU OOM or slow render | High | scheduler, profiles, user-approved fallback |
| Agent destructive or uncontrolled action | High | typed permission broker, rollback, least privilege |
| Trial/price/terms change | High | dated registry, quote caps, disable unsupported |
| Credit double-charge or provider retry ambiguity | High | reservation/idempotency/reconciliation |
| Native game not fun or cohesive | High | authored requirements, human review and benchmark |
| Payment unavailable in founder's jurisdiction | High | verified merchant/legal setup before W06 production |
| Publishing rejected | Medium/high | rights and disclosure review, user approval, no guarantee |
| Scope creep and plugin duplication | High | one P0 proof, phased backlog, one tool owner per boundary |

Estimated timeline from original roadmap remains illustrative, not a commitment; reuse may accelerate some tasks and add integration/maintenance burden. Re-estimate after R06 with measured evidence.

## R03–R06 shortlist extension

Include Funplay as an additional source/extraction candidate in R03/R04 and explicitly benchmark Ryuo, WASD and AI Game Developer's authorized observable workflows in R05. See [competitor dossier](../reuse/competitor-dossier.md). Do not equate Funplay's separate Unreal MCP with a functioning desktop adapter. Existing license hard gates remain binding.
