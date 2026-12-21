# ADR-0001: Phase -1 Foundation Selection & Target Architecture for `zoawu`

- **Status**: Accepted (Phase -1 Gate Resolved)
- **Date**: 2026-12-21
- **Owner**: Lead Engineer (`zoawu`)
- **Review Date**: Before Phase 1 (`U01` real Unreal integration)

## Context

`roadmap/reuse/decision-matrix.md` and `roadmap/engineering/backlog.md` require a binding Phase -1 decision before writing product code: compare open-source foundation candidates (`OhMyGame`, `Genex Desktop`, `Open Game Studio`, `Funplay`) against a minimal clean-room control across hard gates **G1–G5** and measured evidence on Windows.

## Hard Gate Assessment (G1–G5)

| Candidate | G1 License (Competing AI Product) | G2 Reproducible Windows Build / No Cloud Lock | G3 Isolated Security / Local Secrets | G4 Native Portability / Swappable Ports | G5 Maintainability / Complexity | Hard Gate Result |
|---|---|---|---|---|---|---|
| **A: OhMyGame** (`57eddf60b04e`) | PASS (`Apache-2.0`, notices verified) | PASS (Rust CLI 20/20 tests on Win) | **PARTIAL** (no Windows DPAPI; plaintext file fallback; in-memory jobs) | **PARTIAL** (web-game `phaser`/`three`/cloud-URL coupling) | PASS (clean modular layout) | **Does not beat clean core for full fork** — high stripping/rewrite delta to add SQLite WAL DAG, DPAPI, budget ledger, and rights gate. |
| **B: Genex Desktop** (`734d4ecfc987`) | PASS (`MIT`) | **FAIL** (macOS Apple Silicon primary dev; `@genex-ai/*` deps & `api.genex.games`) | PARTIAL | FAIL (Genex ecosystem coupling) | PARTIAL | **REJECTED (G2 fail)** |
| **C: Open Game Studio** (`041fe8e761c0`) | PASS (`MIT`) | PASS (5/5 Python tests) | PARTIAL (CLI-only, no vault/broker) | **FAIL for P0** (no Unreal, no daemon/UI) | PASS (tiny) | **REJECTED as foundation** (reference only) |
| **D: Funplay Desktop** (`ff3e9811ec84`) | PASS (`MIT`) | **PARTIAL** (POSIX `sh -c` test scripts, `better-sqlite3` native ABI friction) | PASS | **FAIL for P0** (Unreal explicitly stubbed) | PARTIAL | **REJECTED as foundation** |
| **Selected: Clean Minimal `zoawu` Core + Selective Pattern Extraction** | **PASS** (`Apache-2.0` original core + explicit `NOTICE`) | **PASS** (Windows-first `pnpm` + Node 24 built-in `node:sqlite` + zero native C++ ABI deps) | **PASS** (Windows DPAPI + canonical path broker + typed permission broker) | **PASS** (Zoawu-owned JSON Schema contracts & port interfaces) | **PASS** (minimal dependency surface, single owner per boundary) | **SELECTED** |

## Decision

1. **No blanket full-product fork.** Build a clean, minimal, **Windows-first `zoawu` monorepo** owning all core contracts, durable state, security boundaries, budget accounting, and rights enforcement.
2. **Single-owner technology stack (superseding provisional proposals in `02-architecture.md`)**:
   - **Package Manager & Workspace**: `pnpm` workspaces (`pnpm 10.x`) on **Node.js 24 LTS** (`>=24.0.0`), strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), Vitest for fast deterministic tests.
   - **Local Durable Storage**: Node 24 built-in **`node:sqlite`** in **WAL mode** with versioned SQL migrations — eliminates `better-sqlite3` native C++ compilation fragility on Windows while providing ACID transactions, lease recovery, and append-only event cursors.
   - **Local OS Secrets Vault**: Pluggable `SecretVault` port using **Windows DPAPI** (`System.Security.Cryptography.ProtectedData`, `CurrentUser`) on Windows and encrypted/restricted fallback for non-Windows/CI test profiles — zero plaintext keys on disk in production Windows installs.
   - **Contracts (`packages/contracts`)**: Canonical Draft 2020-12 JSON Schemas + TypeScript types + strict runtime validation (`zod`) for `Project`, `Task`, `Asset`, `ProviderManifest`, `Quote`, `BudgetReservation`, `UsageEvent`, `Approval`, `EngineAction`, `EvidenceRecord`.
   - **Core Engine & Orchestrator (`packages/core`)**: Durable SQLite WAL store, content-addressable artifact store (SHA-256), safe path broker (canonical path check, traversal/symlink/junction/archive-bomb rejection), DAG validator & executor with leases, heartbeats, crash recovery (`RECOVERING`), CAS `expected_project_revision`, per-project editor write lock, policy broker, rights gate, and checked integer-micros (`1 USD = 1,000,000 micros`) budget ledger.
   - **Provider SDK & Adapters (`packages/provider-sdk`, `packages/providers`)**: Provider lifecycle port (`probe -> quote -> reserve -> submit -> status -> download -> validate -> reconcile -> release`), access-mode policy (`LOCAL`, `FREE_LIBRARY`, `FREE_TIER`, `BYOK`, `BYOA`, `MANAGED_CREDITS`, `MANUAL_IMPORT`), deterministic mock provider for T0/T1.
   - **Engine & DCC Ports (`packages/engine-adapters`)**: Typed `EnginePort` & `DccPort` with deterministic mock Unreal + mock Blender adapters in Phase 0; real Unreal CLI (`CompileAllBlueprints`, `Build.bat`, `RunUAT.bat`) + Epic UE 5.8+ MCP / MIT `funplay-unreal-mcp` (UE 5.3–5.7, `execute_python` gated) + headless Blender (`--background --factory-startup --disable-autoexec`) in Phase 1.
   - **Local Loopback Daemon (`services/local-daemon`)**: Authenticated loopback HTTP/JSON server (`127.0.0.1` + per-home bearer token, zero public binding) implementing `/v1/health`, `/v1/doctor`, `/v1/projects`, `/v1/tasks`, `/v1/events?after=cursor`, `/v1/providers`, `/v1/quotes`, `/v1/approvals`, `/v1/assets`, `/v1/projects/:id/export`.
   - **CLI (`apps/cli` — `zoawu`)**: Thin local CLI (`doctor`, `project create|adopt|list`, `task`, `run`, `cancel`, `recover`, `export`, `serve`) enabling the complete Phase 0 local-only journey without any cloud account.
   - **Desktop Shell (Phase 1/2)**: Single **Tauri 2** desktop shell (`apps/desktop`) wrapping a minimal React/Vite local UI served by the daemon (avoiding Electron duplication).
3. **Selective Permissive Reuse (with provenance in `NOTICE`)**:
   - Pattern inspiration from `WhiteTowerAI/ohmygame` (`Apache-2.0`, `57eddf60b04e`): loopback token protocol, Windows `EPERM/EBUSY` atomic rename retry, Unreal `.uproject` version-matching & `CompileAllBlueprints`/`Build.bat` invocations, Blender `--factory-startup` isolated user-dir & GLB binary chunk header summary.
   - Pattern inspiration from `AkaitoAi/open-game-studio` (`MIT`, `041fe8e761c0`): Blender `use_scripts=False` + evaluated triangle budget gate.
   - Phase 1 secondary Unreal bridge candidate: `FunplayAI/funplay-unreal-mcp` (`MIT`, `688c21fe7ea0`) for UE 5.3–5.7, strictly behind Zoawu's typed permission broker with unrestricted `execute_python` disabled by default.

## Rejected Alternatives & Exclusions

- **Full fork of OhMyGame**: Rejected because core P0 differentiators (durable restartable SQLite DAG, Windows DPAPI, integer-micros ledger, rights gate, studio bibles) do not exist in OhMyGame and stripping web-game/cloud assumptions would create higher maintenance debt than a clean core.
- **Genex Desktop**: Rejected (G2 failure: macOS primary, `@genex-ai/*` backend coupling).
- **Funplay Desktop**: Rejected (Unreal stubbed, Electron + `better-sqlite3` Windows friction).
- **WASD Engine / GenieEngine**: Excluded from Apache-2.0 core due to GPL-3.0 copyleft.
- **IvanMurzak Unreal/Unity/Godot MCP & ai-game-dev-plugin**: Hard excluded due to PolyForm Shield 1.0.0 competing-product restriction.
- **chongdashu/unreal-mcp**: Rejected due to missing `LICENSE` file and inactivity.

## Rollback & Migration Plan

All subsystems communicate solely through versioned `packages/contracts` schemas and port interfaces (`EnginePort`, `DccPort`, `ProviderPort`, `SecretVault`, `ArtifactStore`). If a future Rust daemon rewrite is justified by performance profiling, the TypeScript daemon can be replaced behind the identical loopback HTTP `/v1/*` protocol and SQLite schema without changing the CLI, UI, or project files.
