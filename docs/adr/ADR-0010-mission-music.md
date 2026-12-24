# ADR-0010: Music that follows a mission

- **Status**: Accepted
- **Date**: 2026-12-24

## Decision

The mission's title, place and briefing give ACE-Step the setting for five instrumental cues. The timings and captions in `music.json` give the three loops the same tempo and key. Unreal raises the music after one second of sustained danger and lowers it after six seconds of quiet. The result plays once when the mission ends. Nearby speech lowers the music.

The daemon gives one list to ACE-Step's own Python. It loads the turbo DiT once and uses the accompanying audio VAE and text encoder. The 5 Hz language model stays unloaded. CUDA cards below 12 GiB use CPU offload and INT8. The worker works from checkpoints already installed on the computer.

The worker writes 48 kHz, 16-bit stereo PCM. A loop uses one extra bar of input for an equal-power join and keeps a whole number of four-beat bars. The endings taper to silence. All takes aim for −22 dBFS RMS, with gain capped by a −1 dBFS sample peak ceiling. The model is prompted for the shared tempo and key, and the join uses that requested tempo.

## Setup

Install [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) and its `acestep-v15-turbo`, official VAE and Qwen3 embedding checkpoints. Put this file at `<home>/tools/music/music.json` in the daemon home.

```json
{
  "name": "ACE-Step 1.5",
  "python": "<ACE-Step folder>/.venv/Scripts/python.exe",
  "root": "<ACE-Step folder>",
  "model": "acestep-v15-turbo",
  "license": "mit"
}
```

Relative paths are measured from the folder containing the settings. A matching, hash-checked WAV and slip can be reused. Missing or failed takes leave the rest of the mission playable. All takes and slips live in the mission's own `Content/Zoawu/Play/<id>/music` folder, which moves with the mission on removal. A release checks the declared license and recording hash. An absent, unknown or mismatched slip blocks release.
