"""Offline worker check: python tests/film/splice-check.py."""

import re
import shutil
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "workers" / "unreal"))
import splice as worker


def whole(steps):
    """These work in steps, so that the editor can go on. Here nobody waits."""
    try:
        while True:
            next(steps)
            time.sleep(0.005)
    except StopIteration as end:
        return end.value


measure, mix, run, splice = ((lambda *args, make=make, **more: whole(make(*args, **more))) for make in (worker.measure, worker.mix, worker.run, worker.splice))


def cue(lane, sound, at, length, gain_db=0, pan=0, **extra):
    return {"lane": lane, "sound": sound, "at": at, "length": length, "from": 0, "fadeIn": 0.015,
            "fadeOut": 0.04, "gainDb": gain_db, "pan": pan, **extra}


def check():
    ffmpeg = shutil.which("ffmpeg")
    assert ffmpeg, "ffmpeg is required for the offline splice check"
    with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parents[2]) as folder:
        work = Path(folder)
        run(ffmpeg, "-v", "error", "-f", "lavfi", "-i", "color=gray:s=64x64:r=6", "-frames:v", "36",
            "-threads", "1", "-start_number", "0", str(work / "%04d.png"))
        sounds = {name: work / f"{i}.wav" for i, name in enumerate(("room", "voice/test.wav", "step-gravel-a"))}
        for key, hz, seconds in [("room", 320, 12), ("voice/test.wav", 960, 2), ("step-gravel-a", 720, 0.22)]:
            run(ffmpeg, "-v", "error", "-f", "lavfi", "-i", f"sine=f={hz}:d={seconds}:r=48000", "-af", "volume=3", sounds[key])
        bed = cue("ambience", "room", 0, 6, -6, loop=True, **{"from": 11.5})
        speech = cue("voice", "voice/test.wav", 2, 2)
        step = cue("steps", "step-gravel-a", 1, 0.22, -4, 0.75)
        dry = work / "dry.wav"
        assert mix(ffmpeg, [(sounds[c["sound"]], c) for c in (bed, speech, step)], 0, 6, dry)

        def level(file, start, duration, frequency, channel=""):
            audio = f"bandpass=f={frequency}:width_type=h:w=20"
            if channel:
                audio += f",pan=mono|c0={channel}"
            log = run(ffmpeg, "-ss", str(start), "-i", file, "-t", str(duration), "-af", audio + ",volumedetect", "-f", "null", "-")
            return float(re.search(r"mean_volume: ([-\d.]+) dB", log)[1])

        open_bed = level(dry, 5, 0.8, 320)
        ducked = level(dry, 2.6, 0.8, 320)
        assert -45 < ducked < open_bed - 4
        assert level(dry, 1, 0.22, 720, "FR") > level(dry, 1, 0.22, 720, "FL") + 5
        wet = work / "wet.wav"
        assert mix(ffmpeg, [(sounds[step["sound"]], step)], 45, 2, wet)
        assert level(wet, 1.23, 0.1, 720) > -65

        subs = work / "captions.srt"
        subs.write_text("1\n00:00:02,000 --> 00:00:04,000\nİyi misin?\n", encoding="utf-8")
        film = work / "film.mp4"
        assert splice(work, 6, 36, [], film, score={"room": 30, "cues": [bed, speech, step]}, sounds=sounds, subtitles=subs)
        integrated, peak = measure(ffmpeg, film)
        assert abs(integrated + 16) <= 0.5 and peak < -1, (integrated, peak)
        output = work / "roundtrip.srt"
        run(ffmpeg, "-v", "error", "-i", film, "-map", "0:s:0", "-f", "srt", output)
        assert "00:00:02,000 --> 00:00:04,000" in output.read_text(encoding="utf-8")
        assert "İyi misin?" in output.read_text(encoding="utf-8")
        before = film.read_bytes()
        try:
            splice(work, 6, 37, [], film)
        except RuntimeError:
            pass
        else:
            raise AssertionError("A truncated image sequence was published")
        assert film.read_bytes() == before and not list(work.glob(".splice-*"))
        looks = iter([False, False, True])
        assert splice(work, 6, 36, [], film, lambda: next(looks)) is None  # stopped half way: the last film stays
        assert film.read_bytes() == before and not list(work.glob(".splice-*"))
        vtt = work / "captions.vtt"
        vtt.write_text("WEBVTT\n\n00:00:00.100 --> 00:00:00.800\nLegacy preview\n", encoding="utf-8")
        assert splice(work, 6, 12, [(sounds["voice/test.wav"], -0.5)], film, subtitles=vtt)
        run(ffmpeg, "-v", "error", "-i", film, "-map", "0:s:0", "-f", "srt", output)
        assert "Legacy preview" in output.read_text(encoding="utf-8")
        print(f"Encoded scene: {integrated:.1f} LUFS integrated, {peak:.1f} dBTP")


if __name__ == "__main__":
    check()
