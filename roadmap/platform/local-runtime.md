# Local execution, hardware and model management

## Hardware discovery

Probe OS/version, CPU architecture, cores, RAM, disk free space, GPU vendor/model, VRAM, driver/runtime versions, installed engine/DCC paths, model cache and current GPU usage. Use OS APIs and vendor tooling, no unnecessary telemetry. Allow users to disable hardware reporting. Report compatibility as supported, experimental or unavailable with exact reason.

| VRAM class | Proposed profile, not guarantee |
|---|---|
| No supported GPU | Cloud/BYOK inference; CPU-friendly tools, primitives and licensed libraries; engine rendering depends on machine |
| 4–6 GB | Lightweight quantized LLM or image workflow, modest texture resolution; heavy 3D/video remote |
| 8–12 GB | Selected local image and small 3D models, sequential GPU jobs |
| 16 GB | More image/3D workflows and larger models if optimized; avoid concurrent engine rendering |
| 24 GB+ | Candidate for TRELLIS.2 and heavier local image/video, still model dependent |
| Multiple GPUs / remote node | Explicit placement, secure paired compute, per-device reservations |

CPU, RAM and storage are equally important. Engine editor and shader compilation can compete with AI inference. Plan disk for source, cache, generated textures, native assets and intermediate builds. Check free space before download/render and expose cleanup controls. Do not hardcode VRAM based only on model marketing.

## Runtimes

Ollama, llama.cpp, LM Studio, vLLM, SGLang, Hugging Face Transformers, MLX (Apple), ComfyUI, ONNX Runtime and PyTorch are candidate runtimes. Pin Python virtual environments or containers where appropriate; native engine and GPU tasks may need host execution. Windows-first NVIDIA/CUDA path; evaluate AMD ROCm/DirectML, Intel, Apple Metal separately. WSL may help ML dependencies but not a universal engine integration. Keep runtime probe and actual smoke test per supported configuration.

Model manager: explicit download consent with size/license, hash verification, signed manifests, immutable cache, resume, disk quota, uninstall. Do not redistribute non-redistributable weights. Do not install arbitrary ComfyUI custom nodes from prompts; curated pinned allowlist, isolated workers, dependency scan. Workflow templates reference explicit node/model versions and input/output schemas. Use ComfyUI prompt queue/API and progress events on loopback; no public binding. Capture seed, graph hash, steps, input hashes and model IDs; reproducibility best-effort across GPU/driver changes.

## Scheduler

Queue local GPU tasks by device memory reservation, priority and estimated duration. Limit process concurrency; pause engine render or model worker only with user consent and safe recovery. Handle OOM by approved lower-res/quantization profile or request remote alternative; never silently switch to paid API. Checkpoint long jobs, use heartbeats, cancel process tree and clean temporary files. Keep machine responsive with configurable CPU/GPU limits. Suspend/resume on sleep, handle device disconnects and orphaned jobs.

## Profiles

Offline: cache all approved dependencies, no network fallback, local logs and local agent. Hybrid: local engine and DCC with remote generation only when consented; download outputs into quarantine. Premium: same local native project, cloud generation/render opt-in and budget. Low-end: use licensed assets/low-detail graybox locally, heavy generation remotely; explain whether target engine is too demanding. Team: optional designated render node connected via authenticated outbound agent, no arbitrary shared network filesystem permissions.

Hardware smoke: detect actual GPU, generate small fixture, import into engine, compile, render and package, measure memory and elapsed time. Publish supported matrix by driver, OS, runtime, model and engine; not every machine is supported.
