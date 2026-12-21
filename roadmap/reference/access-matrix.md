# Free, trial, subscription, paid and managed access matrix

## Entitlement model

A user can mix access modes per task, not per entire project. Preserve who pays, credential owner, data destination and commercial rights. Local/open model availability is not the same as free commercial use. Freemium website and trial API credits differ. A subscription's consumer usage cannot be automatically pooled, proxied or resold.

| Category | No external API spend | Free-tier/trial investigation | Own paid account/API | Managed service candidate |
|---|---|---|---|---|
| Director/coding | Ollama + approved Qwen/DeepSeek/Mistral weights; Aider/OpenCode | Gemini/Groq/OpenRouter free endpoints where quota exists; verify privacy | OpenAI/Anthropic/Gemini/DeepSeek/OpenRouter; official Codex/Claude Code locally where permitted | Contracted API gateway |
| Concept/image | ComfyUI + commercially permitted local checkpoint, Krita | provider web plans, selected image API trial if available | OpenAI image, BFL, Gemini, Firefly, Ideogram, Recraft | authorized model endpoints, fal/Replicate |
| 3D assets | Blender procedural, CC0, TRELLIS/TripoSR approved weights | Meshy/Tripo/Rodin/Sloyd account tiers; do not assume API | Meshy/Tripo/Rodin authorized API | contractually permitted model API |
| Materials | Poly Haven/ambientCG, Material Maker | marketplace free packs, Substance evaluation if available | Substance, Fab/BlenderKit licensed content | approved asset retrieval; no automatic purchase |
| Character/motion | Rigify, local motion model, free licensed animations | Mixamo manual, DeepMotion/Rokoko trial candidate | motion API or desktop subscription | authorized motion endpoints only |
| World | PCG, Geometry Nodes, licensed terrain data | Gaea/Houdini evaluation; non-commercial limits | Houdini commercial, authorized world model/terrain | contracted API and compute |
| Cinematic | Sequencer/Blender/FFmpeg, local approved Wan/LTX | Kling/Runway/PixVerse/Luma/Higgsfield plan evaluation if offered | authorized API or independent licensed export | permitted video APIs / fal / Replicate |
| Audio | local TTS, approved music, CC0 SFX, native audio | TTS trial/free plan and license check | ElevenLabs/Cloud TTS; music scope verified | authorized metered audio endpoints |
| Engine/build | Godot; Unreal within relevant license; user hardware | Unity Personal eligibility, professional software trials | engine seats/royalties and tool licenses as applicable | optional remote build/render, engine license review |
| Publishing | native export, itch.io user upload | platform onboarding not equivalent to trial | Steam Direct fee, store agreements | paid release preparation, explicit user approval |

## Known documented examples in research baseline

- Meshy developer docs: API access requires qualifying plan (Pro or above in the inspected docs); free account access does not establish free API. See https://docs.meshy.ai/en/api/developer-platform and https://docs.meshy.ai/en/api/pricing .
- Higgsfield: API prepaid USD separate from web subscription credits; no shared pool. https://higgsfield.ai/creator-hub/help-center/integrations/what-is-the-higgsfield-api .
- Claude Code: subscription login and third-party integration rules are distinct. Do not implement custom Claude.ai login/token collection; approved native client or API. https://code.claude.com/docs/en/legal-and-compliance .
- Codex: supported local ChatGPT/API-key login modes; automation API-key mode per docs. https://learn.chatgpt.com/docs/auth .
- Poly Haven: assets CC0; inspect API terms including attribution requirements separately. https://polyhaven.com/our-api .
- Unity: Personal eligibility and AI CLI/MCP offering subject to terms; verify user's eligibility. https://unity.com/products/unity-personal ; https://unity.com/features/ai .
- Houdini Apprentice: non-commercial evaluation, not a commercial game-production license. https://www.sidefx.com/products/houdini-apprentice/ .
- Steam Direct: $100 per app per official fee page, not a ZAOWU credit expense. https://partner.steamgames.com/doc/gettingstarted/appfee .

Other candidate free quotas, promotional trials, seat prices and card requirements are intentionally unknown until exact official plan is checked. Do not claim fixed free credits for Tripo, Kling, ElevenLabs or other mutable tiers from memory.

## Trial onboarding acceptance

1. User selects provider and account region. Show official plan/API link, checked date and entitlement requirements.
2. Verify trial actually permits API or official local adapter; otherwise manual import only.
3. Check card/autorenewal, expiry, free quota units, commercial export, watermark, resolution, attribution, output ownership, data retention and concurrency.
4. Run one approved tiny canary with max cost zero if provider supports hard cap; if not, user approves possible charge or skip.
5. Show remaining balance only from supported endpoint/user-entered record. No fake quota inference.
6. On expiry, pause; offer local/library/authorized paid mode with new quote. Never create additional accounts or evade limits.

## Subscription connectors

BYOA: launch/connect to user-installed official Codex/Claude Code/OpenCode etc. where terms permit. User authenticates using official flow and sees original provider usage. ZAOWU does not take custody of consumer tokens. Supported MCP tools may be offered to agent without replacing official app. If provider forbids third-party embedding, use official API or manual flow. BYOK is API credentials, not a subscription. Managed gateway uses ZAOWU's own authorized commercial contract; user pays transparent credits. Enterprise agreements may alter rights; store contractual entitlement metadata privately.
