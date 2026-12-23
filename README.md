# Zoawu

**Local-first, open-source, provider-independent AI game-production operating system.**

Zoawu coordinates virtual studio workflows to turn a brief into editable, playable, tested, native 3D game projects — while preserving 100% local source ownership, deterministic tooling around probabilistic generation, strict budget/rights enforcement, and offline capability.

## What works today

| Department | What it does | Built on |
|---|---|---|
| Game and script | Reads a brief, draws a plan that you edit and approve, writes the script in English and Turkish | rules in the core, or a mind you already have (Claude, Ollama) |
| Unity game | Builds, plays and packages a one-room game from the plan | Unity 6, Blender |
| Cast | People, their clothes and crowds, changed live | Unreal 5.9, MetaHuman, Fab |
| World | Places that you walk through, and change by hand or in words | Unreal 5.9, Poly Haven |
| Film | Scenes with direction, a solved camera, voices and a critic | Unreal 5.9 |
| Play | Missions from data: disguises, suspicion, routines, traps, exits | the ZoawuPlay plugin for Unreal |

**Not finished**: the way from one prompt to a whole Unreal game. The site compiler and the play department are being joined to the Studio. Unreal games cannot be released from the Studio yet. The Unity path, its proofs and its gaps are described in [docs/status.md](docs/status.md).

![Studio Create view](docs/images/studio.webp)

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
pnpm t2:signal-below   # run the whole pipeline on the sample project, write evidence
```

## Layout

```text
apps/       studio-ui (the Studio), cli
services/   local-daemon: runs the work, serves the Studio on 127.0.0.1
packages/   contracts, core, provider-sdk, providers, engine-adapters
workers/    Python inside Unreal, Blender and the voice program
tests/      by department, offline and without keys
samples/    small projects that prove a part of Zoawu
docs/       layout, decisions, evidence
roadmap/    research and specifications
```

Each layer is divided into the same departments: [how the repository is laid out](docs/architecture.md). To work on it, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Original Zoawu core is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) for third-party provenance and explicit license exclusions.
