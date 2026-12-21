# 02 — Reference architecture

## Design decisions (proposed)

Windows-first with a cross-platform Rust/Tauri 2 desktop shell and local daemon, Python isolated workers for ML/DCC tasks, TypeScript/React web studio, PostgreSQL for managed metadata and SQLite WAL for local state. Use JSON Schema contracts and a small durable local job engine first; add Temporal or equivalent managed workflow only when multi-machine needs justify it. FastAPI/NestJS are alternatives, not two mandatory backends. Keep engine plugins thin. Use Git plus LFS or another versioned large-file solution; do not put generated GB of content in source repo.

```mermaid
flowchart TD
 U[User / desktop / web] --> CP[Optional web control plane]
 U --> LA[Local daemon + UI]
 CP <-->|Paired authenticated outbound channel| LA
 LA --> OR[Project graph and job executor]
 OR --> PR[Provider router]
 OR --> AS[Asset store and provenance]
 OR --> ENG[Engine adapters]
 PR --> LOCAL[Local workers: Ollama / ComfyUI / Blender]
 PR --> BYOK[Approved user APIs / local agents]
 PR --> GW[Optional managed gateway]
 GW --> SaaS[Licensed commercial APIs]
 ENG --> UE[Unreal]
 ENG --> GO[Godot / Unity later]
 AS --> ART[Native projects / builds / reports]
 UE --> ART
 GO --> ART
```

The local daemon is authoritative for local file paths, engine commands and private assets. Web is not a remote shell. No inbound public engine/ComfyUI ports. Web sends signed typed jobs over a user-paired outbound TLS channel; local permission broker verifies identity, capability, project, paths, expiry, nonce and spend before work. A local-only installation can run without account or telemetry. Cloud failure must not prevent reopening/exporting the native project.

## Proposed monorepo (not created yet)

```text
apps/desktop/             Tauri UI and installer
apps/web/                 Next.js dashboard and billing
services/local-daemon/    Rust job/permission/runtime supervisor
services/control-plane/   Managed identity, pairing, metadata
services/gateway/         Metered cloud provider calls
workers/dcc/              Blender subprocess tasks
workers/ml/               Isolated local model runtimes
packages/contracts/       JSON Schema, versioned events and SDK types
packages/orchestrator/    Task DAG and project graph
packages/provider-sdk/    Typed provider contracts
packages/providers/       Versioned isolated adapters
packages/asset-pipeline/  Import, normalization and validation
integrations/unreal/      Editor plugin + automation harness
integrations/unity/       Editor package
integrations/godot/       EditorPlugin + headless tests
integrations/blender/     Python addon and background scripts
tests/{contract,e2e,fixtures,security,benchmarks}/
docs/                     User/developer instructions later
roadmap/                  Research and decisions
```

Choose one language per responsibility. Avoid microservices until boundaries, security and load require them. Use dependency inversion: engine, storage, payment and providers are ports with implementations. API contracts versioned separately from implementations.

## Data model

Project(id, owner, engine/version, target platform, quality profile, budget, local root ID); GDD revision; StyleBible; WorldBible; Entity(id, stable semantic identifier); Asset(id, revision, sha256, source URL, license snapshot, origin model/seed/prompt, source/export format, dependencies, validation report); Scene/Level graph; Character and Skeleton; Sequence/Shot; Task(id, capability, input/output references, dependency graph, lease, deadline, retry budget, cost ceiling, state); ProviderManifest; BudgetReservation; UsageEvent; TestRun; BuildArtifact; Approval; ChangeSet. Store secret handles only, not tokens. Keep user/private reference images out of hosted telemetry by default.

Contracts: typed discriminated payloads for generation, import, edit, test, export, render. Every mutation has expected project revision, idempotency key and rollback checkpoint. Every output has checksum, MIME, bytes, source/provider/model/version, license metadata and validation. Use a content-addressable cache for immutable intermediate files; user-visible engine asset paths remain stable.

Job states: CREATED -> PLANNED -> APPROVAL_REQUIRED/READY -> RUNNING -> VALIDATING -> SUCCEEDED/FAILED/PAUSED/CANCELED -> optional retry. Recover expired leases, reconcile uncertain remote jobs before retrying, never silently charge twice. Local workers use per-GPU queue and memory reservations. Run editor mutations serially per project unless safe parallelism is demonstrated. Use OS job/process limits and terminate entire subprocess groups safely.

## Integration contracts

Engine port: probe, open/create project, inspect scene, import asset, place actor, edit material, compile scripts, author timeline, playtest, capture logs/screens, profile, package, rollback. Capability negotiation, version gates and read-only probes first. Prefer documented MCP/CLI/editor APIs with structured results; no unrestricted AI-generated Python/PowerShell on a production project.

Asset port: discover, download authorized asset, process, verify, import and register license. Provider port: capabilities, estimate, submit, status, cancel, download, usage, health. Storage port: put/get by checksum, explicit deletion and garbage collection. Payment port: quote, reserve, settle, refund, reconcile. Publishing port: prepare package, validate, upload to user-authorized staging only, approval before public release.

## Reliability and data portability

Use stable IDs and migrations. Pin engine/plugin versions and model hashes where license allows. Record machine info and exact command arguments without secrets. Checkpoint both source and large assets before risky edits. Never assume Git alone can revert engine-side changes. Export complete playable native project, dependency manifest, assets manifest, credits/cost report and tests. Document offline caches and restore from backup. Provide --dry-run, --resume, --cancel and --export CLI. Avoid irreversible actions in automatic flows.


## Architecture decision gate (superseding unconditional stack choice)

The reference stack above is provisional. Phase -1 compares existing OhMyGame/Genex foundations and minimal control before selecting desktop/runtime technology. Prefer their maintainable components if they pass licensing, no-account local build, security, native ownership and measured quality gates. See [reuse/decision-matrix.md](reuse/decision-matrix.md) and [engineering/contracts.md](engineering/contracts.md). Do not implement a full greenfield shell if a suitable base passes.
