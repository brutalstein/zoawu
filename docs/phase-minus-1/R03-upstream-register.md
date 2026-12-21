# R03 — Upstream Candidate Pinning, License Audit & Exclusion Register

- **Date**: 2026-12-21
- **Method**: Direct GitHub API metadata inspection plus shallow clones of candidates A, B, C, D, and D2 in disposable scratch directories outside `c:\Users\cenke\Desktop\zoawu` (subsequently deleted after audit).

## Pinned Candidate Register

| ID | Repository | Default Branch | Pinned Full SHA | Root License | Nested / Transitive Findings | Disposition |
|---|---|---|---|---|---|---|
| A | `WhiteTowerAI/ohmygame` | `main` | `57eddf60b04e04efb5478eee0378490e7557975b` | `Apache-2.0` | 30+ nested `NOTICE.md`/`LICENSE` files across `plugins/*/assets/`, `apps/web/src/game-icons/LICENSE`, `packages/game-server/NOTICE.md`. Name/logo excluded. Bundles web-game deps (`phaser`, `three`, `@ohmygame/game-sdk`). | **Pattern reference + selective clean extraction only** (no full fork). |
| B | `genex-games/genex-desktop` | `dev` | `734d4ecfc987555d7d4eb77c1aeb134436659d2f` | `MIT` | `THIRD-PARTY-NOTICES.md` present. Coupled to `@genex-ai/authority-dev`, `@genex-ai/cli-demo`, `@genex-ai/embed-sdk`, `@genex-ai/multiplayer`, `api.genex.games` feedback/telemetry, and macOS Apple Silicon primary dev tooling. | **REJECT as foundation** (fails G2). |
| C | `AkaitoAi/open-game-studio` | `main` | `041fe8e761c0913016f1b55101eda3b83b877131` | `MIT` | Zero external Python dependencies. Unity/Godot only, no Unreal support, no daemon/SQLite/ledger. | **REJECT as foundation**; reference `tools/prepare_model.py` (`use_scripts=False` + triangle budget) and `StudioMemory/` patterns. |
| D | `FunplayAI/Funplay` | `main` | `ff3e9811ec8459ea66d0990906748196840ee979` | `MIT` | Electron 41 + React 19 + `better-sqlite3`. Unreal adapter explicitly unimplemented stub (`electron/main/agent-platform/engine-adapters.ts`). POSIX `sh -c` test scripts. | **REJECT desktop as foundation**. |
| D2 | `FunplayAI/funplay-unreal-mcp` | `main` | `688c21fe7ea0be7c1f698f058161fef2cc659086` | `MIT` | Pure Python UE 5.3–5.8 editor plugin + tiny Node stdio bridge. Loopback `127.0.0.1`, Origin check, per-project token, 32-tool `core` profile. Includes `execute_python` (must be disabled/gated under Zoawu policy broker). | **ACCEPT as Phase 1 (`U01`/`U02`) secondary Unreal bridge candidate** (when installed UE < 5.8). |
| S1 | `nexu-io/OpenGame` | `main` | `6fc9bb32912ef714497bc98ed61ebbb5767c03ec` | `Apache-2.0` | Large web/mini-game studio & template catalog; nested asset/template licenses. | **Reference only** (wrong primary domain for native cinematic 3D). |
| S2 | `MRCalderon3D/everything-game-dev-code` | `main` | `a483ba7850f0081f0d47247e3bf67f4a3d4709c8` | `MIT` | 86 skills, hooks, schemas. | **Selective reference** for Phase 1/2 QA playbooks only; no bulk import. |
| S3 | `WASDEngine/WASD-Engine` | `main` | `03f170d7b4c3d81e13f7bd48829c42b2f70fa88d` | `GPL-3.0` | Copyleft GPL-3.0-only with `THIRD_PARTY_NOTICES.md`. | **EXCLUDED from Apache-2.0 core**; public behavioral reference only. |
| S4 | `chongdashu/unreal-mcp` | `main` | `4e5f00da50733190481311e254d16d137a84ef33` | **NONE** (no `LICENSE` file in repo; only README badge) | Last pushed 2025-04-22; missing formal `LICENSE` file. | **REJECT** (legal ambiguity + unmaintained + superseded by Epic UE 5.8+ MCP and MIT `funplay-unreal-mcp`). |
| S5 | `Coding-Solo/godot-mcp` | `main` | `1209744fad78f3998f98c7394fd0f6ef50da5281` | `MIT` | Active Godot MCP bridge. | **DEFER to Phase 2 (P1 Godot)**. |
| X1 | `IvanMurzak/Unreal-MCP`, `Unity-MCP`, `Godot-MCP`, `ai-game-dev-plugin` | — | Not cloned | Mixed (`Apache-2.0` root + **PolyForm Shield 1.0.0** on RQL/Code-Exec) | Competing AI game-development product restriction. | **HARD EXCLUDED** (fails G1). |
