# Zoawu

**Local-first, open-source, provider-independent AI game-production operating system.**

Zoawu coordinates virtual studio workflows to turn a brief into editable, playable, tested, native 3D game projects — while preserving 100% local source ownership, deterministic tooling around probabilistic generation, strict budget/rights enforcement, and offline capability.

## Current Status (Honest Baseline)

- **Phase -1 (Foundation Selection — R01–R07)**: **COMPLETED** — see [ADR-0001](docs/adr/ADR-0001-foundation-and-architecture.md) and [Phase -1 Reports](docs/phase-minus-1/R01-doctor-report.md).
- **Phase 0 (Core No-Key Infrastructure — C01–C07)**: **COMPLETED & VERIFIED** — contracts, SQLite WAL durable DAG + crash recovery, safe path broker, Windows DPAPI vault, integer-micros budget ledger, mock adapters, authenticated loopback daemon, and `zoawu` CLI.
- **Phase 1 (vertical proof on Unity 6, per [ADR-0002](docs/adr/ADR-0002-primary-live-engine-unity6-and-blender5.md))**: working end to end, with gaps listed below.
  - **Forge**: eight parametric prop kits built by local Blender (`workers/dcc/forge.py`), with baked PBR textures, two LODs, a preview render, and GLB validation. No model service, no credits, CC0 output.
  - **Studio**: Create (describe or configure a prop, generate, inspect in 3D), Library, Pipeline, Providers, System.
  - **Live T2 proof** (`pnpm t2:signal-below`, evidence in [phase-1-t2-evidence.json](docs/phase-1-t2-evidence.json)): Blender 5.3.1 generates the eight props, Unity `6000.4.8f1` places them in the scene and packages `SignalBelow.exe`, and the packaged game then plays itself from intro to ending. The run fails if the ending is not reached or a captured frame is blank.

![Studio Create view](docs/images/studio.webp)

![Signal Below, frame captured from the packaged build](docs/images/signal-below.webp)

### Known gaps

- Earlier evidence for this proof covered a scene that used primitive cubes. The generated props are in the scene as of the current evidence file.
- In the Studio pipeline, "Style bible", "Graybox room" and "Intro sequence" are recorded in the audit log but produce no files. "Compile check" is simulated unless the project folder is a real Unity project. The playable level comes from `pnpm t2:signal-below`, not from the pipeline button.
- The prompt box matches words to a kit, colors, wear and size. It is not a text-to-3D model.
- Poly Haven, Ollama and Meshy adapters exist and are tested offline, but Create does not use them yet, and Meshy has never run against a real account here.
- Unreal is a secondary adapter with no live proof.

## Quick Start (Windows / Node 24+, Zero Credentials Required)

```powershell
pnpm install
pnpm build
pnpm check
pnpm zoawu doctor
pnpm zoawu serve --port 47123
# Then open http://127.0.0.1:47123/ in your browser
```

Generating props needs Blender 5.3 installed. Two more commands use the local tools:

```powershell
pnpm kits:preview      # rebuild the kit thumbnails and models shown in Studio
pnpm t2:signal-below   # generate props, build the Unity game, play it, write evidence
```

## Monorepo Layout

```text
packages/contracts/        Versioned JSON Schemas (Draft 2020-12), Zod validators & TS types
packages/core/             SQLite WAL store (migrations 0001-0002), CAS task DAG, path broker, DPAPI vault, policy, micros ledger & StudioPlanner
packages/provider-sdk/     Typed provider lifecycle contracts & entitlement routing
packages/providers/        Forge (local Blender), synthetic mock, Poly Haven CC0, local Ollama LLM, Meshy BYOK adapters
packages/engine-adapters/  EnginePort & DccPort, Unity / Unreal / Blender adapters, mock adapters, GLB validator & system doctor
workers/dcc/               Headless Blender workers: forge.py (prop kits, kits.json) and prepare_asset.py (normalize, LODs, preview)
services/local-daemon/     Authenticated 127.0.0.1 HTTP/JSON daemon + loopback Studio UI hosting
apps/cli/                  Local-only `zoawu` CLI (doctor, project, task, plan, run, recover, export, serve)
apps/studio-ui/            React 19 + Vite + three.js Studio UI (Create, Library, Pipeline, Providers, System)
samples/                   signal-below-unity, the generated Unity project
docs/                      Phase -1 audit evidence & Architecture Decision Records (ADRs)
roadmap/                   Research baseline & engineering specifications
```

## License

Original Zoawu core is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for third-party provenance and explicit license exclusions.
