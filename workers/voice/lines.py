"""Records what the people of a mission say: python lines.py <folder>/lines.json

The list names the voices (`voices`: how each sounds, in words, and between which pitches in Hz) and the lines (`lines`: file, voice, says, how).
Everybody keeps one voice: it is made once from its words, and all of their lines are spoken with it.
Every take is listened to by a program that writes down what it hears. What cannot be understood is spoken again.

  ZOAWU_VOICE_CLI      breeze-cli of Breeze-TTS-2.cpp; breeze-server lies next to it
  ZOAWU_VOICE_MODEL    its model (.gguf). The model's license allows no commercial use, of recordings neither.
  ZOAWU_VOICE_LICENSE  what its owner says of that. It goes into the slip next to a recording, for the release.
  ZOAWU_EAR_CLI        whisper-cli of whisper.cpp, and ZOAWU_EAR_MODEL its model. Without them nobody listens.

Only what changed is recorded again. A line that never came out right has no recording, and only its words are shown.
It prints one line of JSON for each line that is done.
"""

import array
import concurrent.futures
import ctypes
import difflib
import hashlib
import json
import math
import os
import re
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import wave

SAMPLE = "Morning. Yeah, same as yesterday. The boat was late again, and nobody told me anything about it."
STREAMS, TAKES, CASTING = 3, 5, 10  # how often a line is tried, and how many come to speak for somebody
CLEAR, ENOUGH = 0.93, 0.72  # how much of the words has to be heard: to stop trying, and to be used at all
ENV = os.environ


def tie(program):
    """Ends a program together with this one, also when this one is stopped from outside. Windows keeps it alive otherwise."""
    if os.name != "nt":
        return None
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = ctypes.c_void_p
    job = ctypes.c_void_p(kernel.CreateJobObjectW(None, None))
    limits = ctypes.create_string_buffer(144)  # JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    struct.pack_into("<I", limits, 16, 0x2000)  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    kernel.SetInformationJobObject(job, 9, limits, len(limits))
    kernel.AssignProcessToJobObject(job, ctypes.c_void_p(int(program._handle)))
    return job


class Speaker:
    """breeze-server, for as long as there is something to say."""

    def __init__(self, voices):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        cli = ENV["ZOAWU_VOICE_CLI"]
        server = os.path.join(os.path.dirname(cli), "breeze-server" + os.path.splitext(cli)[1])
        self.program = subprocess.Popen(
            [server, ENV["ZOAWU_VOICE_MODEL"], "--port", str(self.port), "--ws-port", "-1", "--parallel", str(STREAMS), "--voices-dir", voices],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        try:
            self.tied = tie(self.program)
        except BaseException:
            self.end()
            raise

    def ready(self):
        for _ in range(240):
            if self.program.poll() is not None:
                raise SystemExit("The voice program stopped before it could speak.")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/health", timeout=2):
                    return
            except OSError:
                time.sleep(0.5)
        raise SystemExit("The voice program did not start.")

    def say(self, **fields):
        body = urllib.parse.urlencode(fields).encode()
        for _ in range(60):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/v1/audio/speech", body, timeout=180) as answer:
                    return array.array("h", answer.read())
            except urllib.error.HTTPError as error:
                if error.code != 409:
                    raise
                time.sleep(0.5)  # every stream is taken
        raise RuntimeError("the voice program is too busy")

    def end(self):
        self.program.terminate()
        try:
            self.program.wait(20)
        except subprocess.TimeoutExpired:
            self.program.kill()
            self.program.wait(5)


def words(text):
    return re.sub(r"[^a-z0-9 ]", "", re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", text.lower().replace("-", " "))).split()


def heard(file, says):
    """How much of the words is understood, from 0 to 1. Letters count, since the ear spells names in its own way."""
    if not ENV.get("ZOAWU_EAR_CLI"):
        return 1.0
    out = subprocess.run([ENV["ZOAWU_EAR_CLI"], "-m", ENV["ZOAWU_EAR_MODEL"], "-f", file, "-nt", "-np", "-t", "4"], capture_output=True, timeout=120, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if out.returncode:
        tail = out.stderr.decode("utf-8", "replace").strip().splitlines()
        raise RuntimeError(tail[-1] if tail else f"the ear program exited with code {out.returncode}")
    return difflib.SequenceMatcher(None, " ".join(words(says)), " ".join(words(out.stdout.decode("utf-8", "replace"))), autojunk=False).ratio()


def tidy(sound, rate=24000):
    """Without the silence around it, and as loud as the others. Its pitch stays: moving it makes a robot."""
    step = rate // 100
    loud = [max((abs(v) for v in sound[i:i + step]), default=0) for i in range(0, len(sound), step)]
    top = max(loud, default=0)
    if top < 300:
        return array.array("h")
    speech = [i for i, v in enumerate(loud) if v > top * 0.02]
    sound = sound[max(0, speech[0] - 4) * step:(speech[-1] + 12) * step]
    energy = (sum(v * v for v in sound) / len(sound)) ** 0.5
    gain = min(2600 / max(energy, 1), 31000 / top)
    return array.array("h", (int(v * gain) for v in sound))


def pitch(sound, rate=24000):
    """The middle pitch of a voice in Hz, 0 when there is none. Measured where the sound repeats itself."""
    slow = [sum(sound[i:i + 6]) / 6 for i in range(0, len(sound) - 6, 6)]
    rate, found = rate // 6, []
    for i in range(0, len(slow) - 280, 160):
        part = slow[i:i + 280]
        mean = sum(part) / 280
        part = [v - mean for v in part]
        power = sum(v * v for v in part[:200])
        if power < 200 * 400 ** 2:
            continue
        like = {lag: sum(part[k] * part[k + lag] for k in range(200)) / power for lag in range(rate // 400, rate // 60)}
        top = max(like.values())
        if top > 0.5:
            found.append(rate / next(lag for lag, v in like.items() if v > top * 0.9))
    return sorted(found)[len(found) // 2] if found else 0


def store(file, sound, rate=24000):
    with wave.open(file, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(sound.tobytes())


def best(speaker, folder, says, seed, between=None, **how):
    """The clearest of a few takes. Where a voice is chosen, also one that is as high or deep as the person looks."""
    found, most = (0.0, None), -9.0
    for take in range(CASTING if between else TAKES):
        sound = tidy(speaker.say(text=says, seed=seed + take * 101, **how))
        seconds = len(sound) / 24000
        # Far too long is a voice that went on by itself.
        if not 0.2 < seconds < 2.5 + len(says) * 0.13:
            continue
        off = 0.0
        if between:
            high = pitch(sound) or 1000
            off = max(0.0, math.log2(high / between[1]), math.log2(between[0] / high))
        if 1 - 2 * off <= most:
            continue  # not even a perfect ear would choose it
        with tempfile.TemporaryDirectory(dir=folder) as here:
            file = os.path.join(here, "take.wav")
            store(file, sound)
            clear = heard(file, says)
        if clear - 2 * off > most:
            most, found = clear - 2 * off, (clear, sound)
        if clear >= CLEAR and not off:
            break
    return found


def sha256_file(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def kept(file, order):
    try:
        with open(file + ".json", encoding="utf-8") as f:
            slip = json.load(f)
        if not isinstance(slip.get("used"), bool) or os.path.exists(file) != slip["used"]:
            return None
        if not all(slip.get(k) == v for k, v in order.items()):
            return None
        if slip["used"] and slip.get("sha256") != sha256_file(file):
            return None
        return slip
    except (OSError, ValueError, KeyError, AttributeError):
        return None


def main(path):
    folder = os.path.dirname(os.path.abspath(path))
    with open(path, encoding="utf-8") as f:
        wanted = json.load(f)
    voices, license_ = os.path.join(folder, "voices"), ENV.get("ZOAWU_VOICE_LICENSE", "unknown")
    os.makedirs(voices, exist_ok=True)
    orders = [(line, os.path.join(folder, line["file"]), {"says": line["says"], "how": line["how"], "voice": wanted["voices"][line["voice"]], "license": license_}) for line in wanted["lines"]]
    owed = []
    for line, file, order in orders:
        slip = kept(file, order)
        if slip:
            print(json.dumps({"file": line["file"], "used": slip["used"], "heard": slip["heard"]}), flush=True)
        else:
            owed.append((line, file, order))
    if not owed:
        return
    names = {who: "v" + hashlib.sha256(json.dumps([wanted["voices"][who], SAMPLE]).encode()).hexdigest()[:16] for who in {line["voice"] for line, _, _ in owed}}
    speaker = Speaker(voices)
    try:
        speaker.ready()
        with concurrent.futures.ThreadPoolExecutor(STREAMS) as pool:

            def voice(who):
                name, asked = names[who], wanted["voices"][who]
                if os.path.exists(os.path.join(voices, name + ".breeze")):
                    return
                clear, sound = best(speaker, folder, SAMPLE, asked["seed"], between=asked.get("pitch"), instruction=asked["instruction"])
                if sound is None:
                    raise RuntimeError(f"no voice came for {who}")
                sample = os.path.join(voices, name + ".wav")
                store(sample, sound)
                with open(sample, "rb") as f:
                    clip = f.read()
                line = "zoawu" + name
                part = lambda key, more, data: f'--{line}\r\nContent-Disposition: form-data; name="{key}"{more}\r\n\r\n'.encode() + data + b"\r\n"
                body = part("ref_audio", '; filename="v.wav"', clip) + part("ref_text", "", SAMPLE.encode()) + part("name", "", name.encode()) + f"--{line}--\r\n".encode()
                ask = urllib.request.Request(f"http://127.0.0.1:{speaker.port}/v1/voices", body, {"Content-Type": f"multipart/form-data; boundary={line}"})
                with urllib.request.urlopen(ask, timeout=120):
                    pass

            list(pool.map(voice, {name: who for who, name in names.items()}.values()))

            def speak(job):
                line, file, order = job
                clear, sound = best(speaker, folder, line["says"], order["voice"]["seed"], voice_id=names[line["voice"]], instruction=line["how"])
                used = sound is not None and clear >= ENOUGH
                slip, said = file + ".json", {**order, "used": used, "heard": round(clear, 3)}
                with tempfile.TemporaryDirectory(dir=os.path.dirname(file)) as here:
                    pending, receipt = os.path.join(here, "voice.wav"), os.path.join(here, "voice.json")
                    if used:
                        store(pending, sound)
                        said["sha256"] = sha256_file(pending)
                    with open(receipt, "w", encoding="utf-8") as f:
                        json.dump(said, f, indent=1, ensure_ascii=False)
                    before = os.path.join(here, "before.json")
                    if os.path.exists(slip):
                        # Move the old receipt aside before anyone can mistake the new take for it.
                        os.replace(slip, before)
                    try:
                        if used:
                            os.replace(pending, file)
                        elif os.path.exists(file):
                            os.remove(file)
                    except OSError:
                        if os.path.exists(before):
                            os.replace(before, slip)
                        raise
                    os.replace(receipt, slip)
                print(json.dumps({"file": line["file"], "used": used, "heard": round(clear, 3)}), flush=True)

            list(pool.map(speak, owed))
    finally:
        speaker.end()


if __name__ == "__main__":
    main(sys.argv[1])
