# R04 & R05 — Measured Spike Benchmarks & Competitor Feature Matrix

- **Date**: 2026-12-21
- **Environment**: Windows 11 Pro x64, Ryzen 9 8945HX, 31.2 GB RAM, RTX 5070 Laptop (8 GB VRAM), Node 24.11.0, Rust 1.96.1, Python 3.12.10.
- **Note**: Unreal Engine and Blender are not currently installed on disk (see `R01-doctor-report.md`). No Unreal/Blender live execution scores are fabricated; all engine-dependent items are marked **BLOCKED / UNMEASURED** pending local install.

## R04 — Measured Build & Test Evidence (Disposable Worktrees)

| Candidate | Command Executed | Exit Code | Measured Result | Architectural Findings |
|---|---|---|---|---|
| **A: OhMyGame** (`57eddf60b04e`) | `cargo test --manifest-path crates/omg/Cargo.toml` | `0` | **20/20 tests passed** (compile 15.16s, run 0.16s) | Clean Tauri 2 + Rust CLI + loopback daemon (`127.0.0.1` + bearer token) + Apache-2.0 `plugins/unreal/entries.mjs` & `plugins/blender/entries.mjs`. **Critical gaps**: `packages/engine/src/core/jobs.ts:89` explicitly states jobs are in-memory and *"none survive an engine restart"*; `core/secrets.ts` lacks Windows DPAPI (plaintext file fallback); bundles web-game stack (`phaser`, `three`, `@ohmygame/game-sdk`) and cloud auth URLs; lacks SQLite WAL DAG, CAS revisions, integer-micros budget ledger, and rights gate. |
| **B: Genex Desktop** (`734d4ecfc987`) | Source/manifest audit (skipped `npm ci` after G2 failure) | N/A | **FAILED Hard Gate G2** | `package.json` & `README.md:91` require macOS Apple Silicon for primary development (`check-mac-tools.ts`, `vendor-git-for-mac.ts`); coupled to `@genex-ai/*` packages (`authority-dev`, `cli-demo`, `embed-sdk`, `multiplayer`) and `api.genex.games` feedback/telemetry. |
| **C: Open Game Studio** (`041fe8e761c0`) | `python -m unittest discover -s tests -v` | `0` | **5/5 tests passed** (3.26s, zero external deps) | Clean zero-dep Python workflow runner with `StudioMemory/` per-job files and `tools/prepare_model.py` (`use_scripts=False` + triangle check). Lacks Unreal support, daemon API, desktop shell, SQLite WAL, OS vault, and budget ledger. |
| **D: Funplay Desktop** (`ff3e9811ec84`) | Source/manifest audit | N/A | **Unreal unsupported (contract stub)** | `electron/main/agent-platform/engine-adapters.ts:28` returns unsupported for all 5 Unreal capabilities; `package.json` `test:runtime` uses POSIX `sh -c` + `better-sqlite3` native ABI rebuilds on Windows. |
| **D2: Funplay Unreal MCP** (`688c21fe7ea0`) | `python -m unittest discover -s tests -v` | `0` | **10/10 tests passed** (0.012s) | Pure-Python MIT Unreal Editor plugin (UE 5.3–5.8), loopback `127.0.0.1`, per-project auth token, Origin check, 32-tool `core` profile. Viable Phase 1 bridge once arbitrary `execute_python` is gated behind Zoawu policy broker. |
| **Control: Clean Minimal Core (Node 24 + TS + `node:sqlite` + DPAPI)** | `node -e "import('node:sqlite')..."` & PowerShell DPAPI probe | `0` | **SQLite WAL + Windows DPAPI verified natively** | Zero native C++ addon compilation (`better-sqlite3` avoided), zero competitor backend coupling, 100% ownership of Zoawu contracts, durable restart recovery, CAS locks, integer-micros ledger, and rights gate from commit 1. |

## R05 — Competitor Public Feature Evidence Matrix

Status legend: **Observed (source)** = verified in public open-source code; **Documented claim** = stated in official public docs/README (not hands-on validated); **Unknown / Unsupported** = not verified or explicitly absent.

| Capability | Ryuo Studio (closed) | WASD Engine (GPL-3.0) | AI Game Developer (mixed) | OhMyGame (Apache-2.0) | Genex Desktop (MIT) | Funplay (MIT) | **Zoawu P0/P1 Target** |
|---|---|---|---|---|---|---|---|
| Local-first no-account mode | Documented claim (desktop) | Observed (source) | Documented claim | Observed (source) | Partial (coupled to `@genex-ai/*`) | Observed (source) | **Mandatory P0 (enforced by tests)** |
| Windows x64 first-class | Documented claim | Documented claim | Documented claim | Observed (Tauri NSIS + Rust) | Preview only (macOS primary) | Partial (POSIX test scripts) | **Mandatory P0 (Windows-first)** |
| Unreal Engine integration | Documented claim | Unsupported (Godot focus) | Blocked (PolyForm Shield RQL) | Observed (CLI build/check + UE 5.8 MCP probe) | Documented claim | Unsupported (stub); separate MIT UE MCP | **P0 mock + P1 real UE 5.6–5.8 CLI & MCP** |
| Durable crash/restart job DAG | Unknown | Unknown | Unknown | **Unsupported** (in-memory jobs) | Unknown | Partial (SQLite sessions) | **Mandatory P0 (SQLite WAL + leases + CAS)** |
| Windows OS Secret Vault | Unknown | Unknown | Unknown | **Unsupported** (file fallback) | Unknown | Observed (main-process store) | **Mandatory P0 (Windows DPAPI)** |
| Integer-micros budget reservation & spend cap | Documented claim (credits) | Documented claim (credits) | Documented claim (trial) | Partial (chat consent preview) | Documented claim (Genex Tools) | Unknown | **Mandatory P0 (checked micros ledger)** |
| Asset rights / license release gate | Unknown | Unknown | Unknown | Absent | Absent | Absent | **Mandatory P0 (deny-by-default gate)** |
| Native cinematic continuity (shared IDs) | Documented claim | Unsupported | Unknown | Absent (web/canvas focus) | Unknown | Absent | **P1 vertical slice ("Signal Below")** |
| Open-core permissive license (no copyleft/shield) | Closed | No (GPL-3.0) | No (PolyForm Shield RQL) | Yes (Apache-2.0) | Yes (MIT, macOS/cloud coupled) | Yes (MIT) | **Yes (Apache-2.0 original core)** |
