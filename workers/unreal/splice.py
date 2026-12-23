"""Pictures, voices and a scene score become a film: ffmpeg, no engine."""

import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import time


RATE = 48_000
LOOP_S = 12  # SCENE_LOOP_S in core/sound.ts
TARGET = -16
LANES = {"voice", "ambience", "steps", "movement", "breath", "tension", "transition"}


def run(ffmpeg, *args, graph=None, limit=900):
    """A generator, a step for every look at whether ffmpeg is done: the editor goes on meanwhile. Whoever drops it ends ffmpeg."""
    with tempfile.TemporaryFile() as said, tempfile.TemporaryFile() as told:
        told.write((graph or "").encode("utf-8"))
        told.seek(0)
        until = time.monotonic() + limit
        with subprocess.Popen([ffmpeg, "-hide_banner", *([] if graph else ["-nostdin"]), "-y", *args], stdin=told, stdout=subprocess.DEVNULL,
                              stderr=said, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as job:
            try:
                while job.poll() is None:
                    if time.monotonic() >= until:
                        raise TimeoutError("ffmpeg did not finish the film")
                    yield
            finally:
                if job.poll() is None:
                    job.kill()
        said.seek(0)
        words = said.read().decode("utf-8", errors="replace")
        if job.returncode:
            raise RuntimeError(words[-4096:])
        return words


def number(item, name, low, high):
    value = item[name]
    if type(value) not in (float, int) or not low <= value <= high:
        raise ValueError(f"Invalid sound score field: {name}")
    return value


def sum_bus(chains, names, label, effects=""):
    inputs = "".join(names)
    mixing = f"amix=inputs={len(names)}:normalize=0:dropout_transition=0" if len(names) > 1 else "anull"
    chains.append(f"{inputs}{mixing}{effects}[{label}]")
    return f"[{label}]"


def mix(ffmpeg, tracks, room, seconds, mixed):
    files, chains, buses = {}, [], {"voice": [], "foley": [], "bed": []}
    for i, (file, cue) in enumerate(tracks):
        at = number(cue, "at", 0, math.inf)
        start = number(cue, "from", 0, math.inf)
        length = number(cue, "length", 0, math.inf)
        if not all(math.isfinite(n) for n in (at, start, length)):
            raise ValueError("Sound cue times must be finite")
        end = min(length, seconds - at)
        if end <= 0:
            continue
        enter = min(number(cue, "fadeIn", 0, length), end)
        leave = min(number(cue, "fadeOut", 0, length), end)
        if end < length:
            leave = max(leave, min(0.01, end / 2))
        level = number(cue, "gainDb", -60, 0)
        pan = number(cue, "pan", -1, 1)
        lane = cue["lane"]
        if lane not in LANES:
            raise ValueError("Unknown sound lane")
        source, out = f"[source{i}]", f"[cue{i}]"
        legacy = cue.get("legacy", False)
        files.setdefault((os.path.abspath(file), legacy), []).append(source)
        filters = []
        if cue.get("loop") is True and start + end > LOOP_S:
            filters.append(f"aloop=loop=-1:size={LOOP_S * RATE}")
        filters.extend([f"atrim=start={start:.9f}:duration={end:.9f}", "asetpts=PTS-STARTPTS"])
        if not legacy:
            angle = (1 + pan) * math.pi / 4
            filters += [f"pan=stereo|c0={math.cos(angle):.8f}*c0|c1={math.sin(angle):.8f}*c0", f"volume={level:.6f}dB"]
        if enter > 0:
            filters.append(f"afade=t=in:d={enter:.9f}")
        if legacy and leave > 0:
            filters.extend(["areverse", f"afade=t=in:d={leave:.9f}", "areverse"])
        elif leave > 0:
            filters.append(f"afade=t=out:st={end - leave:.9f}:d={leave:.9f}")
        filters.append(f"adelay={round(at * RATE)}S:all=1")
        chains.append(f"{source}{','.join(filters)}{out}")
        buses["voice" if lane == "voice" else "foley" if lane in {"steps", "movement", "breath"} else "bed"].append(out)

    if not chains:
        return False

    # Reuse each WAV decoder. Pass the graph over stdin so long walks fit on Windows.
    inputs = []
    for i, ((file, legacy), sources) in enumerate(files.items()):
        inputs.extend(["-protocol_whitelist", "file", "-i", file])
        layout = "stereo" if legacy else "mono"
        split = f",asplit={len(sources)}" if len(sources) > 1 else ""
        chains.insert(i, f"[{i}:a:0]aresample={RATE},aformat=sample_fmts=fltp:channel_layouts={layout}{split}{''.join(sources)}")

    reverb = ""
    if room > 0:
        # A few damped reflections approximate the room without a recorded impulse response.
        delay = 12 + 48 * room / (room + 12)
        decay = 0.12 + 0.09 * room / (room + 12)
        taps = "|".join(f"{factor * delay:.2f}" for factor in (1, 1.61, 2.35, 3.2))
        gains = "|".join(f"{decay ** (1 + 0.3 * i):.4f}" for i in range(4))
        reverb = f",aecho=0.95:0.92:{taps}:{gains}"

    voice = sum_bus(chains, buses["voice"], "voice", reverb) if buses["voice"] else ""
    foley = sum_bus(chains, buses["foley"], "foley", reverb) if buses["foley"] else ""
    beds = ([foley] if foley else []) + buses["bed"]
    bed = sum_bus(chains, beds, "bed") if beds else ""
    if voice and bed:
        chains.append(f"{voice}apad=whole_dur={seconds:.9f},asplit[dry][key]")
        chains.append(f"{bed}[key]sidechaincompress=threshold=0.035:ratio=5:attack=12:release=260[ducked]")
        voice, bed = "[dry]", "[ducked]"
    fade = min(0.02, seconds / 2)
    effects = (f",apad=whole_dur={seconds:.9f},atrim=duration={seconds:.9f}"
               f",afade=t=out:st={seconds - fade:.9f}:d={fade:.9f},apad=whole_dur=0.5")
    output = sum_bus(chains, [bus for bus in (voice, bed) if bus], "mix", effects)
    yield from run(ffmpeg, "-v", "error", *inputs, "-filter_complex_threads", "1", "-filter_complex_script", "pipe:0",
        "-map", output, "-c:a", "pcm_f32le", "-rf64", "auto", mixed, graph=";".join(chains))
    return True


def measure(ffmpeg, file):
    log = yield from run(ffmpeg, "-i", file, "-af", "ebur128=peak=true", "-f", "null", "-")
    summary = log.rsplit("Summary:", 1)[-1]
    integrated = re.search(r"\bI:\s+(-?[\d.]+) LUFS", summary)
    peak = re.search(r"\bPeak:\s+(-?(?:[\d.]+|inf)) dBFS", summary)
    if not integrated or not peak:
        raise RuntimeError("ffmpeg did not report film loudness and true peak")
    return float(integrated[1]), float(peak[1])


def master(ffmpeg, mixed, audio, seconds):
    def loudnorm(peak):
        return f"loudnorm=I={TARGET}:TP={peak}:LRA=11"

    log = yield from run(ffmpeg, "-i", mixed, "-af", loudnorm(-2) + ":print_format=json", "-f", "null", "-")
    stats = json.loads(log[log.rfind("{"):log.rfind("}") + 1])
    fields = {"I": "input_i", "TP": "input_tp", "LRA": "input_lra", "thresh": "input_thresh"}
    measured = {name: float(stats[source]) for name, source in fields.items()}
    offset = float(stats["target_offset"])
    for peak in (-2, -3.5):
        if all(math.isfinite(value) for value in (*measured.values(), offset)):
            analysis = ":".join(f"measured_{name}={value}" for name, value in measured.items())
            normal = f"{loudnorm(peak)}:{analysis}:offset={offset}:linear=true"
        elif math.isfinite(measured["TP"]):
            # An ungated impulse has no integrated LUFS. Keep its peak within the delivery limit.
            normal = f"volume={min(0, peak - measured['TP'])}dB"
        else:
            normal = "anull"
        yield from run(ffmpeg, "-v", "error", "-i", mixed, "-af", normal, "-ar", str(RATE), "-t", str(seconds),
            "-c:a", "aac", "-b:a", "192k", audio)
        if (yield from measure(ffmpeg, audio))[1] < -1:
            return
    raise RuntimeError("Encoded film audio exceeds the true-peak limit")


def splice(folder, rate, count, voices, film, stopped=lambda: False, *, score=None, sounds=None, subtitles=None):
    """Join numbered pictures with a score and an optional SRT or VTT path.

    `sounds` maps score source IDs to broker-resolved WAV paths, including recorded speech.
    `voices` keeps the older (file, start seconds) input, including voices begun before the picture.
    The caller supplies a broker-resolved output path. A generator: False means ffmpeg is absent, None that it was stopped.
    """
    steps = join(folder, rate, count, voices, film, score, sounds, subtitles)
    try:
        while not stopped():
            next(steps)
            yield
        return None
    except StopIteration as end:
        return end.value
    finally:
        steps.close()


def join(folder, rate, count, voices, film, score, sounds, subtitles):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return False
    if count <= 0 or rate <= 0:
        raise ValueError("A film needs at least one picture and a positive frame rate")
    seconds = count / rate
    score = {"room": 0, "cues": []} if score is None else score
    room = number(score, "room", 0, 100)
    tracks = [((sounds or {})[cue["sound"]], cue) for cue in score["cues"]]
    for file, late in voices:
        length = seconds - max(0, late)
        if length > 0:
            tracks.append((file, {"lane": "voice", "at": max(0, late), "from": max(0, -late), "length": length,
                                  "fadeIn": 0.01, "fadeOut": 0.01, "gainDb": 0, "pan": 0, "legacy": True}))

    film = os.path.abspath(film)
    # Work next to the final file so the replace is atomic on the same filesystem.
    with tempfile.TemporaryDirectory(dir=os.path.dirname(film), prefix=".splice-") as temp:
        mixed, audio, picture = (os.path.join(temp, name) for name in ("mix.wav", "mix.m4a", "film.mp4"))
        inputs = ["-framerate", str(rate), "-start_number", "0", "-start_number_range", "1",
                  "-i", os.path.join(os.path.abspath(folder), "%04d.png")]
        maps = ["-map", "0:v:0"]
        if (yield from mix(ffmpeg, tracks, room, seconds, mixed)):
            yield from master(ffmpeg, mixed, audio, seconds)
            inputs += ["-i", audio]
            maps += ["-map", "1:a:0", "-c:a", "copy"]
        if subtitles is not None:
            suffix = os.path.splitext(subtitles)[1].lower()
            if suffix not in {".srt", ".vtt"}:
                raise ValueError("Expected an SRT or VTT subtitle track")
            index = 2 if "-c:a" in maps else 1
            inputs += ["-f", "srt" if suffix == ".srt" else "webvtt", "-i", os.path.abspath(subtitles)]
            maps += ["-map", f"{index}:s:0", "-c:s", "mov_text", "-disposition:s:0", "0"]
        progress = yield from run(ffmpeg, "-v", "error", "-progress", "pipe:2", *inputs, *maps, "-c:v", "libx264",
                       "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-t", str(seconds), picture)
        frames = re.findall(r"^frame=(\d+)$", progress, re.MULTILINE)
        if not frames or int(frames[-1]) != count:
            raise RuntimeError(f"ffmpeg did not write all {count} film pictures")
        for attempt in range(50):
            try:
                os.replace(picture, film)
                return True
            except PermissionError:  # somebody is watching the last one
                if attempt == 49:
                    raise
                yield
