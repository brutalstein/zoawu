# Audio, dialogue, music, SFX and localization

| Candidate | Mode | Role / restrictions |
|---|---|---|
| ElevenLabs | F/P | Voice, dubbing, SFX, music API candidates; verify commercial rights, music/game scope and consent; https://elevenlabs.io/docs |
| OpenAI audio / speech | P | TTS, transcription; https://platform.openai.com/docs/guides/audio |
| Google Cloud TTS / Azure Speech / AWS Polly | F/P | Metered official speech APIs; https://cloud.google.com/text-to-speech ; https://azure.microsoft.com/en-us/products/ai-services/ai-speech ; https://aws.amazon.com/polly/ |
| Piper / Kokoro | L | Local TTS; voices and weights separate licenses; https://github.com/OHF-Voice/piper1-gpl ; https://huggingface.co/hexgrad/Kokoro-82M |
| F5-TTS / XTTS / StyleTTS2 / Fish Speech | L/P candidates | Verify checkpoint and voice cloning rights, language and VRAM |
| Whisper / faster-whisper | L | Transcription and subtitle timing; https://github.com/openai/whisper ; https://github.com/SYSTRAN/faster-whisper |
| ACE-Step / MusicGen / Stable Audio Open | L | Music generation candidates; MusicGen weights non-commercial restrictions may apply; https://github.com/ace-step/ACE-Step ; https://github.com/facebookresearch/audiocraft |
| Suno / Udio | F/P/manual | No assumed public authorized API or game licensing; verify official contracts and output terms |
| Freesound / OpenGameArt / Pixabay | F/P | Per-file rights, attribution and prohibited uses; https://freesound.org/ |
| Audacity / REAPER / Ardour / SuperCollider | L/P/M | Edit/mix/generate; REAPER evaluation not permanent free license |
| FMOD / Wwise | F/P depending project | Middleware and game revenue/budget terms; https://www.fmod.com/ ; https://www.audiokinetic.com/ |
| Native Unreal MetaSounds / Unity Audio / Godot AudioServer | Engine-native | Runtime buses, spatialization, triggers and mixing |

## Audio pipeline

Script with speaker IDs, consent/voice license and locale -> TTS or recorded dialogue -> WAV PCM source, normalization, trim/noise handling -> align timestamps/phonemes -> subtitles, lip sync cues -> engine import/compression -> mix buses and spatialization -> scene tests. Keep music stems (loop, combat, ambient), seamless loops, SFX variations, trigger metadata and silence/peak checks. Example source 48 kHz WAV; runtime codecs/bitrate depend on platform. Avoid clipping and excessive loudness; establish mix targets and ducking. Implement settings and captions, hearing accessibility.

Localization: stable text keys, plural/gender handling, font coverage, RTL, subtitle safe areas, separate localized voice clips and timing. Never clone real person's voice without permission; avoid trademark/copyright imitation and record licenses. User-supplied recordings remain local unless explicit upload consent.

## Recipes

Free/local: approved Kokoro/Piper voice + CC0 SFX + original/approved commercially usable local music + native mixer. Budget: paid TTS dialogue only, licensed existing music. Premium: authorized voice casting/consented professional voice generation + custom score + FMOD/Wwise when justified. Trial: account limits and commercial export checked; use mock audio in CI.
