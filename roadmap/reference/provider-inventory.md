# Provider inventory and expansion plan

## Access shorthand

L = local downloadable or self-hosted candidate; F = free tier/trial candidate, account and date dependent; P = paid API candidate; A = official user-operated agent/connector candidate; M = manual/desktop import; LIB = asset library. All entries require per-version capability, license, region, commercial-use and entitlement verification. No blanket statement that a free account has API access. No undocumented endpoints. For domain-specific details see ../production/.

## Language models and code agents

| Provider | Access candidates | Integration/use | Primary starting point |
|---|---|---|---|
| OpenAI | P/A | Responses API, Codex official CLI/MCP, image/audio | https://platform.openai.com/docs/ ; https://developers.openai.com/codex/ |
| Anthropic | P/A | Messages API, Claude Code official local client; distinct auth | https://docs.anthropic.com/ ; https://code.claude.com/docs/en/ |
| Google Gemini | F/P/A | Gemini API, Gemini CLI where permitted | https://ai.google.dev/ ; https://github.com/google-gemini/gemini-cli |
| DeepSeek | P/L | Reasoning/code API and downloadable weights | https://api-docs.deepseek.com/ |
| Qwen / Alibaba Cloud | L/P | Code, vision, image, reasoning; model terms | https://qwenlm.github.io/ |
| Mistral | L/F/P | Open-weight and hosted models, coding | https://docs.mistral.ai/ |
| xAI | P | Hosted language/vision | https://docs.x.ai/ |
| Meta Llama | L/P via authorized hosts | Local reasoning, license by version | https://www.llama.com/ |
| Moonshot Kimi | P/L candidate | Long-context and agent work | https://platform.moonshot.ai/ |
| MiniMax | P/L candidate | LLM and speech/video where offered | https://www.minimax.io/ |
| Zhipu/GLM | P/L candidate | Code/reasoning, regional API terms | https://www.z.ai/ |
| Microsoft Azure AI Foundry | P | Enterprise model endpoints, region contracts | https://ai.azure.com/ |
| AWS Bedrock | P | Enterprise models, model-specific access | https://aws.amazon.com/bedrock/ |
| Google Vertex AI | P | Managed model endpoints | https://cloud.google.com/vertex-ai |
| Cohere | F/P candidate | Retrieval and text tasks | https://docs.cohere.com/ |
| IBM Granite | L/P candidate | Local and enterprise models | https://www.ibm.com/granite |
| OpenRouter | F/P | Unified model API, model-specific prices/privacy | https://openrouter.ai/docs |
| Groq | F/P | Low-latency hosted inference | https://console.groq.com/docs |
| Together AI | P | Hosted inference, models/price by endpoint | https://docs.together.ai/ |
| Fireworks AI | P | Hosted inference | https://docs.fireworks.ai/ |
| Cerebras | F/P candidate | Fast hosted inference | https://inference-docs.cerebras.ai/ |
| Hugging Face | L/F/P | Model Hub, inference providers; separate model rights | https://huggingface.co/docs |
| NVIDIA NIM | L/P | Local/hosted containers with enterprise terms | https://developer.nvidia.com/nim |
| Ollama | L | Local model server | https://ollama.com/ |
| llama.cpp | L | GGUF local inference | https://github.com/ggml-org/llama.cpp |
| LM Studio | L/M | Local API server, application terms | https://lmstudio.ai/ |
| vLLM | L | Self-hosted OpenAI-compatible inference | https://docs.vllm.ai/ |
| SGLang | L | Self-hosted inference | https://github.com/sgl-project/sglang |
| MLX | L | Apple Silicon runtime | https://github.com/ml-explore/mlx |
| OpenCode | L/A | Multi-provider agent, official supported connectors | https://opencode.ai/ |
| Aider | L | Git-aware coding agent with user model | https://aider.chat/ |
| Cline / Roo Code | L/A | Editor-based agent; per-provider terms | https://cline.bot/ ; https://roocode.com/ |
| Cursor | A/M | Official IDE/agent interfaces only | https://cursor.com/ |
| GitHub Copilot | A/M | Official CLI/editor/MCP interfaces; plan limits | https://docs.github.com/en/copilot |
| Continue | L/A | Open code assistant and own models | https://docs.continue.dev/ |

## Multimodal gateways and compute

| Service | Access | Use / source |
|---|---|---|
| fal | P | Image, 3D, video/audio model endpoints; per-model terms https://fal.ai/models |
| Replicate | P | Hosted downloadable and proprietary models https://replicate.com/docs |
| ComfyUI | L | Local workflow API, node/model-specific licensing https://github.com/Comfy-Org/ComfyUI |
| RunPod | P | Remote GPU/pods/serverless; user-authorized spend https://docs.runpod.io/ |
| Modal | F/P candidate | On-demand GPU functions; verify trial and deployment terms https://modal.com/docs |
| Vast.ai | P | GPU rental; privacy/isolation review https://vast.ai/ |
| Lambda / CoreWeave / NVIDIA cloud | P | Dedicated GPU/cloud enterprise candidates |
| AWS / Azure / GCP | P | Optional cloud GPU; no default dependency |
| Hugging Face Spaces | F/P candidate | Evaluation/demo hosting; GPU and commercial constraints https://huggingface.co/docs/hub/spaces-overview |
| ONNX Runtime / PyTorch / TensorRT | L | Local inference optimization, version/driver-specific |

## Production expansion index

Engines: Unreal, Unity, Godot, O3DE, Bevy, Stride, PlayCanvas, Three.js, Babylon.js, Roblox, Flax, CryEngine.

3D: Meshy, Tripo, Rodin, TRELLIS, Hunyuan3D, TripoSR, Stable Fast 3D, SPAR3D, InstantMesh, Wonder3D, OpenLRM, Shap-E, Kaedim, Sloyd, 3DFY, Blender, Houdini, Maya, 3ds Max, ZBrush, FreeCAD, OpenSCAD, RealityScan, Meshroom, COLMAP.

Image/materials: ComfyUI, SDXL, FLUX, Qwen Image, OpenAI, Gemini/Imagen, Firefly, Ideogram, Recraft, Leonardo, Scenario, Midjourney (manual unless official access), Krita, GIMP, ControlNet, IP-Adapter, LoRA, Real-ESRGAN, Material Maker, ArmorPaint, Substance, MaterialX.

Libraries: Poly Haven, ambientCG, Fab, Quixel, Kenney, OpenGameArt, Sketchfab, Unity Asset Store, BlenderKit, CGTrader, TurboSquid, Freesound.

Animation: MetaHuman, Rigify, MakeHuman, MB-Lab, Mixamo, Kimodo, DeepMotion, Move AI, Rokoko, RADiCAL, Plask, Kinetix, Cascadeur, ActorCore, AccuRIG, MediaPipe, OpenPose, Audio2Face, Rhubarb.

Worlds: Unreal PCG, Geometry Nodes, Houdini, World Labs, Gaea, World Machine, QGIS, GDAL, Cesium, OSM, OpenTopography, COLMAP, Nerfstudio, Open3D.

Video: Sequencer, MRQ, Blender, Higgsfield, Kling, Veo, Seedance, Runway, Luma, PixVerse, Hailuo, Pika, Vidu, Wan, LTX, CogVideoX, Mochi, HunyuanVideo, FFmpeg, Kdenlive, DaVinci Resolve.

Audio: ElevenLabs, OpenAI, Azure, Google, Polly, Piper, Kokoro, F5-TTS, XTTS, Fish Speech, Whisper, faster-whisper, ACE-Step, MusicGen, Stable Audio Open, Suno, Udio, Audacity, Ardour, REAPER, SuperCollider, FMOD, Wwise, MetaSounds.

Distribution: SteamPipe, itch.io butler, GitHub Releases, Epic, GOG, Microsoft Store. Later mobile and consoles.

## Expand systematically, not by list inflation

Registry counts distinguish unique vendor, runtime, model family, actual versioned model ID, engine and capability. A single provider supporting 100 model IDs is not 100 tested providers. P0 targets: one official LLM API, one official local-agent integration, one local LLM runtime, one local ComfyUI runner, one licensed asset library, one 3D API, one local 3D candidate, Unreal + Blender. P1 add video and audio, Godot, another paid alternative per high-demand category. P2 add Unity and broad marketplace/gateway. P3 expand to 100–350 candidates only if maintained with current metadata, licenses and tests. Adapter SDK allows community additions without changing core.

Each candidate becomes documented only after official API/CLI docs and terms; sandbox_pass after real test evidence; production_pass after conformance and reliability checks. Record disabled and manual-only adapters. Update dates and versioned pricing; avoid unverified integration claims.

## Worlds and cities, tried on 2026-12-23

| Source | Verdict | Why |
|---|---|---|
| World Labs Atlas API | In use for pictures of places (`worldlabs.atlas_byok`) | One text gave a photographic room in about 30 s and eight views of it that agree with each other in under two minutes. Such a picture is what a place is built towards and measured against. |
| Atlas splats and meshes | Not for playable places | A draft splat took 51 s. Its mesh melts close up (chairs, sofa), has the light baked in and nothing in it can be opened or used. World Labs itself names large open spaces, sky and foliage as weak. A refined splat costs 5 USD and was not tried. |
| World Labs Marble (World API) | Ruled out | Closes on 2027-01-08. No new accounts, no more credits; an Atlas key is refused there. |
| Epic City Sample with PCG | For city games, not for this computer yet | Epic recommends 64 GB of memory. It is a complete project, so the Fab tool in the editor cannot install it into a game. The engine's own PCG plugins are there without it. |

Pictures from Atlas never go into a game: on the low plans the service keeps the rights, and the API does not say which plan a key belongs to.
