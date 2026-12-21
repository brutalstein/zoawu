# Concept art, textures and licensed asset libraries

## Image generation candidates

| Tool/model | Access | Use / source |
|---|---|---|
| ComfyUI | Local open-source app | Workflow graph execution, model-specific rights; https://github.com/Comfy-Org/ComfyUI |
| SDXL / Stable Diffusion | Downloadable checkpoints, model terms vary | Concept, texture, inpaint; https://huggingface.co/stabilityai |
| FLUX family | Local or paid API depending on variant | Image edit and reference; dev/schnell/pro terms differ; https://blackforestlabs.ai/ |
| Qwen Image / Image Edit | Local/hosted candidate | Reference-aware edits; https://github.com/QwenLM/Qwen-Image |
| OpenAI image API | Paid API; ChatGPT subscription separate | Concept, edits, store imagery; https://platform.openai.com/docs/guides/images |
| Google Gemini image / Imagen | Paid API, plan/free tier variable | Reference edits and concept; https://ai.google.dev/ |
| Adobe Firefly | Subscription/API separately negotiated | Commercial workflow candidate; https://developer.adobe.com/firefly-services/ |
| Ideogram | F/P candidate | Text-heavy art and logo concepts; https://ideogram.ai/ |
| Recraft | F/P candidate | Vector/art/UI concepts; https://www.recraft.ai/ |
| Leonardo / Scenario | F/P candidates | Style-specific game art; https://leonardo.ai/ ; https://www.scenario.com/ |
| Midjourney | Paid/manual unless authorized API | Concept art; no unofficial automation; https://www.midjourney.com/ |
| Krita + AI Diffusion / GIMP | Local | User-controlled edits; https://krita.org/ ; https://github.com/Acly/krita-ai-diffusion ; https://www.gimp.org/ |
| ControlNet / IP-Adapter / LoRA | Local model extensions | Composition, identity/style consistency; each weight and training dataset rights separate |

Verify seed reproducibility, reference image consent, output rights, region, max resolution, prompt/content policy and model version. Do not train on third-party references unless rights allow. Do not promise identical output from same seed across different provider versions.

## Asset libraries and materials

| Source | Cost/access | License notes |
|---|---|---|
| Poly Haven | Free CC0 assets, API terms separate | https://polyhaven.com/license ; https://polyhaven.com/our-api |
| ambientCG | CC0 assets | https://ambientcg.com/ ; https://docs.ambientcg.com/ |
| Kenney | Many CC0 assets | Verify individual pack; https://kenney.nl/assets |
| OpenGameArt | Free mixed licenses | CC0, CC-BY, CC-BY-SA, GPL etc.; https://opengameart.org/ |
| Fab / Quixel Megascans | Free/paid mix | Per-item license, acquisition terms, API and marketplace restrictions; https://www.fab.com/eula |
| Unity Asset Store | Free/paid mix | Standard or restricted license; no raw redistribution; https://unity.com/legal/as-terms |
| Sketchfab | Mixed Creative Commons / store migration | API and downloadable status per model; https://sketchfab.com/developers |
| BlenderKit | Free/paid mix | Per-asset rights and subscription access; https://www.blenderkit.com/ |
| CGTrader / TurboSquid | Free/paid mix | Royalty-free conditions and restrictions; https://www.cgtrader.com/ ; https://www.turbosquid.com/ |
| Adobe Substance 3D Assets/Designer/Painter/Sampler | Paid; trial may exist | Separate plan, API and asset rights; https://www.adobe.com/products/substance3d.html |
| Material Maker | Local open source | Procedural PBR; https://www.materialmaker.org/ |
| ArmorPaint / Quixel Mixer | Local/free/paid variants | Verify current maintenance and license; https://armorpaint.org/ |
| MaterialX / OpenColorIO | Open standards/tools | Material graph/color interchange; https://materialx.org/ ; https://opencolorio.org/ |

Do not download paid or account-gated content without explicit entitlement. Do not bundle raw marketplace assets in SDK/demo or export beyond user's license. Record exact item and license snapshot at acquisition; attribution and share-alike requirements must be satisfied.

## PBR and visual workflow

Define reference material, texture resolution and channels. Base color sRGB; metallic/roughness/AO/height linear; normal convention OpenGL vs DirectX explicit; normal baking tangent basis consistent with engine. Use tileable image generation only when needed; seamless edge check, remove baked lighting from base color, derive maps with tools or procedural graphs rather than assume a photo is a PBR material. Inspect channel ranges, mipmaps, seams, compression, texture streaming and draw calls. Document packed ORM/RMA channel order per engine. HDRI lighting source and exposure versioned; use approved color management/ACES workflow. Avoid 8K by default: use distance and memory budgets.

Concept pipeline: brief -> style bible -> reference sheet -> multiview -> approval -> mesh or environment. Keep palette, camera lens, scale, materials, costume, time-of-day consistent. UI icons/SVG fonts need separate licensing. Upscaling candidates: Real-ESRGAN, waifu2x, local diffusion upscale, commercial APIs; do not mistake upscaled detail for geometric accuracy.

## Profiles

Free: ComfyUI with approved local weights + Krita + Poly Haven/ambientCG + Material Maker. Budget cloud: approved low-cost image API for hero refs + CC0 surfaces. Premium: authorized image/edit API + Substance pipeline and licensed Fab assets. Trial: evaluate watermarks, export permissions, expiry and actual API access; manual import when necessary.
