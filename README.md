# Zoawu

**Local-first, open-source, provider-independent AI game-production operating system.**

Zoawu coordinates virtual studio workflows to turn a brief into editable, playable, tested, native 3D game projects — while preserving 100% local source ownership, deterministic tooling around probabilistic generation, strict budget/rights enforcement, and offline capability.

## Current Status (Honest Baseline)

- **Phase -1 (Foundation Selection — R01–R07)**: **COMPLETED** — see [ADR-0001](docs/adr/ADR-0001-foundation-and-architecture.md) and [Phase -1 Reports](docs/phase-minus-1/R01-doctor-report.md).
- **Phase 0 (Core No-Key Infrastructure — C01–C07)**: **COMPLETED & VERIFIED** — contracts, SQLite WAL durable DAG + crash recovery, safe path broker, Windows DPAPI vault, integer-micros budget ledger, mock adapters, authenticated loopback daemon, and `zoawu` CLI.
- **Phase 1 Software Layers (U01–U06 + Local Studio UI F12)**: **COMPLETED & VERIFIED (T0/T1 + Live Browser E2E)** — `RealUnityEngineAdapter` (primary live engine per [ADR-0002](docs/adr/ADR-0002-primary-live-engine-unity6-and-blender5.md), MIT `CoplayDev/unity-mcp` `#v10.3.0`, glTFast, Cinemachine, Timeline, Test Framework), `RealUnrealEngineAdapter` (secondary), `RealBlenderDccAdapter` (`workers/dcc/prepare_asset.py`), Poly Haven CC0 (`FREE_LIBRARY`), local Ollama LLM (`LOCAL`), Meshy BYOK (`BYOK`), `StudioPlanner` (8-task "Signal Below" DAG), and local React Studio UI (`apps/studio-ui`) served by `zoawu serve` on `127.0.0.1`.
- **Phase 1 Live T2 Proof**:
  - **Blender 5.3.1 Live Headless DCC (`T2`)**: **VERIFIED & PASSING** (`tests/live-blender-and-unity.test.ts` — real `.blend` generation -> `prepare_asset.py` normalization -> GLB validation -> Unity 6 import).
  - **Unity 6 (`6000.4.8f1`) Live Batchmode & Editor MCP (`T2`)**: Installed with Windows/Android/iOS support; awaiting 10-second free Personal license activation in Unity Hub (`exit 198` observed prior to activation).

## Quick Start (Windows / Node 24+, Zero Credentials Required)

```powershell
pnpm install
pnpm build
pnpm check
pnpm zoawu doctor
pnpm zoawu serve --port 47123
# Then open http://127.0.0.1:47123/ in your browser
```

## Monorepo Layout

```text
packages/contracts/        Versioned JSON Schemas (Draft 2020-12), Zod validators & TS types
packages/core/             SQLite WAL store (migrations 0001-0002), CAS task DAG, path broker, DPAPI vault, policy, micros ledger & StudioPlanner
packages/provider-sdk/     Typed provider lifecycle contracts & entitlement routing
packages/providers/        Synthetic mock, Poly Haven CC0, local Ollama LLM, Meshy BYOK adapters
packages/engine-adapters/  EnginePort & DccPort, RealUnrealEngineAdapter, RealBlenderDccAdapter, mock adapters, GLB validator & system doctor
workers/dcc/               Headless Blender Python normalization script (use_scripts=False)
services/local-daemon/     Authenticated 127.0.0.1 HTTP/JSON daemon + loopback Studio UI hosting
apps/cli/                  Local-only `zoawu` CLI (doctor, project, task, plan, run, recover, export, serve)
apps/studio-ui/            Local-first React 19 + Vite Studio UI (Production DAG, Assets & Rights, Providers & Budget, System Doctor)
docs/                      Phase -1 audit evidence & Architecture Decision Records (ADRs)
roadmap/                   Research baseline & engineering specifications
```

## License

Original Zoawu core is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for third-party provenance and explicit license exclusions.
