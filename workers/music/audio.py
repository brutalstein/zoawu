import numpy as np

RATE = 48_000
RMS = 10 ** (-22 / 20)
PEAK = 10 ** (-1 / 20)


def finish(samples, rate, bpm, seconds, loop):
    """Turn channels-first 48 kHz audio into stereo PCM with a common RMS target."""
    sound = np.asarray(samples, dtype=np.float32)
    if rate != RATE or sound.ndim != 2 or sound.shape[0] not in (1, 2) or not sound.size:
        raise ValueError("expected mono or stereo audio at 48 kHz")
    # ACE-Step scales the highest peak to exactly one, and half floats put a few of its neighbours there too.
    # Sound that is really clipped stands at full scale again and again.
    if not np.isfinite(sound).all() or np.max(np.abs(sound)) > 1 or np.mean(np.abs(sound) == 1) > 1e-4:
        raise ValueError("audio contains non-finite or clipped samples")
    sound = (sound - sound.mean(axis=1, keepdims=True)).T
    if loop:
        bar = round(RATE * 240 / bpm)
        end = min(round(seconds * RATE / bar), len(sound) // bar - 1) * bar
        if end < 2 * bar:
            raise ValueError("audio is too short to loop")
        # The tail begins where playback wraps, then hands over to the head.
        angle = np.linspace(0, np.pi / 2, bar, dtype=np.float32)[:, None]
        join = sound[end:end + bar] * np.cos(angle) + sound[:bar] * np.sin(angle)
        sound = np.concatenate((join, sound[bar:end]))
    else:
        sound = sound[:round(seconds * RATE)].copy()
        fade = min(len(sound), RATE // 3)
        sound[-fade:] *= np.linspace(1, 0, fade, dtype=np.float32)[:, None]
    level = np.sqrt(np.mean(np.square(sound), dtype=np.float64))
    if level < 1e-4:
        raise ValueError("audio is silent")
    sound *= min(RMS / level, PEAK / np.max(np.abs(sound)))
    if sound.shape[1] == 1:
        sound = np.repeat(sound, 2, axis=1)
    return np.rint(sound * 32767).astype("<i2")
