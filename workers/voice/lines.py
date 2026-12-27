"""Records what the people of a mission say: python lines.py <folder>/lines.json

The list names the voices (`voices`: how each sounds, in words, and between which pitches in Hz) and the lines (`lines`: file, voice, says, how).
Everybody keeps one voice: it is made once from its words, and all of their lines are spoken with it.
Every take is listened to by a program that writes down what it hears. What cannot be understood is spoken again.

  ZOAWU_VOICE_CLI      audiocpp_server of audio.cpp, with VoxCPM2 as its model,
                       or breeze-cli of Breeze-TTS-2.cpp; breeze-server lies next to it
  ZOAWU_VOICE_MODEL    its model (.gguf). Breeze's license allows no commercial use, of recordings neither.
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
import io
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

    patience = 180  # seconds for one answer
    kind = None  # a voice that another program made is not taken over, since its license goes with it

    def __init__(self, voices):
        self.voices = voices
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        command = self.command(ENV["ZOAWU_VOICE_CLI"], ENV["ZOAWU_VOICE_MODEL"])
        self.program = subprocess.Popen(
            command, cwd=os.path.dirname(command[0]) or None,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        try:
            self.tied = tie(self.program)
        except BaseException:
            self.end()
            raise

    def command(self, cli, model):
        server = os.path.join(os.path.dirname(cli), "breeze-server" + os.path.splitext(cli)[1])
        return [server, model, "--port", str(self.port), "--ws-port", "-1", "--parallel", str(STREAMS), "--voices-dir", self.voices]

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

    def ask(self, body, kind, to="audio/speech"):
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}/v1/{to}", body, {"Content-Type": kind})
        for _ in range(60):
            try:
                with urllib.request.urlopen(request, timeout=self.patience) as answer:
                    return answer.read()
            except urllib.error.HTTPError as error:
                if error.code not in (409, 503):
                    raise
                time.sleep(0.5)  # every stream is taken
        raise RuntimeError("the voice program is too busy")

    def say(self, **fields):
        return array.array("h", self.ask(urllib.parse.urlencode(fields).encode(), "application/x-www-form-urlencoded"))

    def knows(self, name):
        return os.path.exists(os.path.join(self.voices, name + ".breeze"))

    def learn(self, name, sound):
        """From now on `voice_id=name` speaks like this recording of SAMPLE."""
        sample = os.path.join(self.voices, name + ".wav")
        store(sample, sound)
        with open(sample, "rb") as f:
            clip = f.read()
        line = "zoawu" + name
        part = lambda key, more, data: f'--{line}\r\nContent-Disposition: form-data; name="{key}"{more}\r\n\r\n'.encode() + data + b"\r\n"
        body = part("ref_audio", '; filename="v.wav"', clip) + part("ref_text", "", SAMPLE.encode()) + part("name", "", name.encode()) + f"--{line}--\r\n".encode()
        ask = urllib.request.Request(f"http://127.0.0.1:{self.port}/v1/voices", body, {"Content-Type": f"multipart/form-data; boundary={line}"})
        with urllib.request.urlopen(ask, timeout=120):
            pass

    def end(self):
        self.program.terminate()
        try:
            self.program.wait(20)
        except subprocess.TimeoutExpired:
            self.program.kill()
            self.program.wait(5)


class Vox(Speaker):
    """audiocpp_server with VoxCPM2. It takes the manner in brackets before the words, and a recording as the voice."""

    kind = "voxcpm2"
    family, task = "voxcpm2", "tts"

    def command(self, cli, model):
        plan = os.path.join(self.voices, "server.json")
        with open(plan, "w", encoding="utf-8") as f:
            json.dump({"host": "127.0.0.1", "port": self.port, "backend": "vulkan", "models": [{"id": "voice", "family": self.family, "path": model, "task": self.task, "mode": "offline"}]}, f)
        return [cli, "--config", plan, "--no-ui"]

    def say(self, text, seed, instruction="", voice_id=None):
        # Its brackets are ours alone: a "(sigh)" in the words would be read as a manner or out loud.
        plain = lambda s: " ".join(re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", s).split())
        manner = plain(instruction)
        order = {"model": "voice", "input": f"({manner}){plain(text)}" if manner else plain(text), "seed": seed}
        if voice_id:
            order["voice_ref"] = {"type": "path", "path": os.path.join(self.voices, voice_id + ".wav")}
        with wave.open(io.BytesIO(self.ask(json.dumps(order).encode(), "application/json"))) as w:
            if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, 48000):
                raise RuntimeError("the voice program answered with an unknown kind of sound")
            return halved(array.array("h", w.readframes(w.getnframes())))

    def knows(self, name):
        return os.path.exists(os.path.join(self.voices, name + ".wav"))

    def learn(self, name, sound):
        with tempfile.TemporaryDirectory(dir=self.voices) as here:
            store(os.path.join(here, "v.wav"), sound)
            os.replace(os.path.join(here, "v.wav"), os.path.join(self.voices, name + ".wav"))


def speaker_of(voices):
    """The program that this computer has, started."""
    return (Vox if os.path.basename(ENV.get("ZOAWU_VOICE_CLI", "")).startswith("audiocpp") else Speaker)(voices)


def halved(sound):
    """From 48000 to 24000 samples a second. What is too high for that is taken out first, or it would hiss."""
    s = array.array("h", [0] * 3) + sound + array.array("h", [0] * 4)
    return array.array("h", (max(-32768, min(32767, (16 * s[i] + 9 * (s[i - 1] + s[i + 1]) - s[i - 3] - s[i + 3]) >> 5)) for i in range(3, len(s) - 4, 2)))


def named(asked, kind):
    """The file name of a voice. It changes with how the voice should sound and with the program that makes it."""
    return "v" + hashlib.sha256(json.dumps([asked, SAMPLE, *([kind] if kind else [])]).encode()).hexdigest()[:16]


def cast(speaker, folder, name, asked):
    """Finds the voice of somebody, unless it is there."""
    if speaker.knows(name):
        return
    _, sound = best(speaker, folder, SAMPLE, asked["seed"], between=asked.get("pitch"), instruction=asked["instruction"])
    if sound is None:
        raise RuntimeError("no voice came for: " + asked["instruction"])
    speaker.learn(name, sound)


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
    speaker = speaker_of(voices)
    names = {who: named(wanted["voices"][who], speaker.kind) for who in {line["voice"] for line, _, _ in owed}}
    try:
        speaker.ready()
        with concurrent.futures.ThreadPoolExecutor(STREAMS) as pool:
            list(pool.map(lambda of: cast(speaker, folder, of[0], wanted["voices"][of[1]]), {name: who for who, name in names.items()}.items()))

            def speak(job):
                line, file, order = job
                clear, sound = best(speaker, folder, line["says"], order["voice"]["seed"], voice_id=names[line["voice"]], instruction=line["how"])
                used = sound is not None and clear >= ENOUGH
                slip, said = file + ".json", {**order, "used": used, "heard": round(clear, 3), "model": os.path.basename(ENV.get("ZOAWU_VOICE_MODEL", "")) or "unknown"}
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
