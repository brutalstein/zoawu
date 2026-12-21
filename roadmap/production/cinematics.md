# Cinematic production and video models

## Two distinct outputs

Native realtime sequence: actual engine actors, same rig/materials/location as game, controllable camera, timeline, dialogue, events and playable transitions. Primary product. Pre-rendered video: optional trailer, memory sequence, stylized opening or background; not a substitute for interactive gameplay. Generated videos may drift in identity; use exact native renders as references and review continuity.

| Tool | Access candidate | Role / reference |
|---|---|---|
| Unreal Sequencer / Movie Render Queue | Engine-native | Native shots and offline render; https://dev.epicgames.com/documentation/en-us/unreal-engine/cinematics-and-movie-making-in-unreal-engine |
| Unity Timeline / Cinemachine | Engine-native | Timeline and camera |
| Godot AnimationPlayer / Camera3D | Engine-native | Native camera and animation |
| Blender Cycles / Eevee | Local | Render and previs |
| Higgsfield | Paid web subscription and separately funded API | Camera/video generation; verify API catalog and terms; https://higgsfield.ai/ |
| Kling | F/P candidate | Image/text-to-video via official or licensed reseller; https://klingai.com/ |
| Google Veo | Paid API, account access varies | Video with/without audio; https://ai.google.dev/ |
| Seedance | Paid candidate | Official region-specific or licensed gateway; verify model rights |
| Runway | F/P candidate | Video generation/edit; https://docs.dev.runwayml.com/ |
| Luma Dream Machine | F/P candidate | Video; https://lumalabs.ai/ |
| PixVerse / Hailuo / Pika / Vidu / HunyuanVideo | F/P/L depending model | Verify official API, model license and output rights individually |
| Wan / LTX-Video / CogVideoX / Mochi | Downloadable model candidates | Local text/image-to-video; https://github.com/Wan-Video ; https://github.com/Lightricks/LTX-Video ; https://github.com/THUDM/CogVideo ; https://github.com/genmoai/models |
| fal / Replicate | Paid aggregator candidates | Use exact per-model pricing/license; https://fal.ai/models ; https://replicate.com/ |
| FFmpeg / DaVinci Resolve / Kdenlive / OpenTimelineIO | Local/paid variants | Transcode, editing, timeline interchange; FFmpeg build license varies |

## Shot pipeline

The target style, the handover to play and the measured limits are in [07](../07-cinematic-studio.md).

Story beats -> shot list (ID, duration, FPS, aspect ratio, focal length, framing, actor IDs, location, dialogue cue, transition) -> storyboard/previs -> native timeline -> lighting/camera -> animation/audio -> review -> render optional. Track timecode, subtitle timing, audio sample rate and shot transitions. Keep exposure, costume, props and world state consistent. Implement sequence triggers, input lock, skip, pause, subtitles, camera blend back to gameplay, persistence and re-entry rules. Test before/after scene state and packaged build.

Render budget: preview 720p low samples; final target 1080p/4K only when requested and hardware permits. Use render queue, resumable image sequences and checksum. Preserve HDR/SDR color space and audio loudness. Avoid arbitrary AI video shots when a native shot is cheaper and consistent. Video generations charged by duration/resolution/audio/model; retries often dominate total cost. Reserve budget per shot and ask approval before premium generation.

## Recipes

No API: native Sequencer + Blender + FFmpeg; optional local Wan/LTX if approved hardware/weight license. Hybrid: native character render reference -> authorized video model for noninteractive inserts -> editor/FFmpeg -> subtitles. Premium: multiple native takes + high-end authorized cloud video for marketing; manually approve continuity. Trial: no public release until watermark/output commercial rights verified.
