# R01 — Local Windows Hardware, Engine, and Toolchain Doctor Report

- **Date**: 2026-12-21
- **Project**: `zoawu` (`c:\Users\cenke\Desktop\zoawu`)
- **Mode**: Read-only inventory (zero secrets collected or stored)

## Hardware Profile

| Component | Measured Value | Notes / Profile Classification |
|---|---|---|
| OS | Microsoft Windows 11 Pro 10.0.26300 Build 26300 (x64) | Supported P0 host OS |
| CPU | AMD Ryzen 9 8945HX (16 physical cores / 32 logical threads) | Suitable for C++/Rust/shader builds |
| RAM | 31.22 GB total (18.45 GB free at probe) | Meets 32 GB baseline class |
| Discrete GPU | NVIDIA GeForce RTX 5070 Laptop GPU, 8,151 MiB VRAM, Driver 621.14 | **8–12 GB VRAM profile** (sequential local GPU jobs only; avoid concurrent UE + heavy ML) |
| Integrated GPU | AMD Radeon 610M (512 MB) | Display / secondary |
| Disk (`C:`) | 50.7 GB free / 930.3 GB total | **Warning**: Tight for full Unreal Engine (40–65 GB) + local ML model weights |

## Engines & DCC Discovery

| Software | Status | Evidence | Impact / Next Action |
|---|---|---|---|
| Unreal Engine | **UNAVAILABLE (blocker for Phase 1 U01)** | Registry key `HKLM:\SOFTWARE\EpicGames\Unreal Engine\5.6` references `C:\Program Files\Epic Games\UE_5.6`, but `C:\Program Files\Epic Games` is empty (stale registry entry) and `C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests` does not exist. | Phase 0 runs fully without Unreal via mock adapters. Before Phase 1 `U01`, free disk space and install supported UE (5.6–5.8) via Epic Games Launcher. |
| Blender | **UNAVAILABLE (blocker for Phase 1 U03)** | Not found in `PATH`, `C:\Program Files\Blender Foundation`, Steam, or WinGet packages. | Phase 0 uses mock DCC + deterministic GLB binary validator. Before Phase 1 `U03`, install Blender 4.2+ from blender.org. |
| Godot | **UNAVAILABLE** | Not found in `PATH` or standard directories. | Phase 2 (P1) scope; not required for Phase 0. |
| Unity | **INSTALLED** | `6000.4.8f1` at `C:\Program Files\Unity\Hub\Editor\6000.4.8f1`. | Phase 4 (P3) scope; detected for inventory completeness. |
| ComfyUI | **UNAVAILABLE** | Not found in standard locations. | Phase 2 scope. |

## Development Toolchains & Runtimes

| Tool | Version / Status | Notes |
|---|---|---|
| Git / Git LFS | `git 2.51.2.windows.1`, `git-lfs` installed | Ready |
| GitHub CLI (`gh`) | `2.97.0` (authenticated account: `brutalstein`) | Ready for read-only upstream audit & own repo work |
| Node.js / npm / pnpm / Bun | `node v24.11.0`, `npm 11.6.1`, `pnpm 10.15.0`, `bun 1.4.0` | `node:sqlite` (built-in WAL SQLite) verified working |
| Python / uv | `Python 3.12.10`, `uv 0.11.23` | Ready for DCC/ML workers |
| Rust / Cargo | `rustc 1.96.1`, `cargo 1.96.1` | Verified building & testing Rust crates on Windows |
| Visual Studio / MSVC | Visual Studio Community 2022 (`17.14.36623.8`), `cmake 4.1.2`, `dotnet 9.0.306` | Ready for native/Tauri/UE C++ builds |
| FFmpeg | `8.1.1-full_build` | Ready for audio/video inspection |
| Ollama | Installed (daemon not running at probe) | Candidate local LLM runtime for Phase 2 |
| Security / QA / Research | `trivy` installed, `playwright` installed, `craft-anything` installed; `syft` NOT FOUND | Install `syft` or use npm/pnpm SBOM generator before release |
| Windows DPAPI | Verified (`System.Security.Cryptography.ProtectedData`, `CurrentUser`) | Native OS secret protection available without third-party native addons |
