# Zoawu

**Local-first, open-source, provider-independent AI game-production operating system.**

Zoawu coordinates virtual studio workflows to turn a brief into editable, playable, tested, native 3D game projects — while preserving 100% local source ownership, deterministic tooling around probabilistic generation, strict budget/rights enforcement, and offline capability.

## Current Status (Honest Baseline)

- **Phase -1 (Foundation Selection)**: **COMPLETED** — see [ADR-0001](docs/adr/ADR-0001-foundation-and-architecture.md) and [Phase -1 Reports](docs/phase-minus-1/R01-doctor-report.md).
- **Phase 0 (Core No-Key Infrastructure — C01–C07)**: **IMPLEMENTED & VERIFIED** (contracts, SQLite WAL durable DAG + crash recovery, safe path broker, Windows DPAPI vault, integer-micros budget ledger, mock Unreal/Blender/Provider adapters, authenticated loopback daemon, and `zoawu` CLI).
- **Phase 1 (Real Unreal + Blender Vertical Proof — U01–U10)**: **NEXT** (blocked locally until Unreal Engine 5.6–5.8 and Blender 4.2+ are installed on this workstation; see `zoawu doctor`).

## Quick Start (Windows / Node 24+, Zero Credentials Required)

```powershell
pnpm install
pnpm check
pnpm zoawu doctor
```

## Monorepo Layout

```text
packages/contracts/        Versioned JSON Schemas (Draft 2020-12), Zod validators & TS types
packages/core/             SQLite WAL store, CAS task DAG, path broker, DPAPI vault, policy & micros ledger
packages/provider-sdk/     Typed provider lifecycle contracts & entitlement policy
packages/providers/        Synthetic mock provider (T0/T1) and future versioned adapters
packages/engine-adapters/  EnginePort & DccPort, mock Unreal/Blender adapters, GLB validator
services/local-daemon/     Authenticated 127.0.0.1 HTTP/JSON daemon + SSE/cursor event log
apps/cli/                  Local-only `zoawu` CLI (doctor, project, task, run, cancel, recover, export, serve)
docs/                      Phase -1 audit evidence & Architecture Decision Records (ADRs)
roadmap/                   Research baseline & engineering specifications
```

## License

Original Zoawu core is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for third-party provenance and explicit license exclusions.
