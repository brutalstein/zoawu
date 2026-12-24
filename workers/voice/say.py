"""Records the lines of a recipe: python say.py cast/agent.json

  ZOAWU_VOICE_CLI    audiocpp_server of audio.cpp with VoxCPM2, or breeze-cli of Breeze-TTS-2.cpp
  ZOAWU_VOICE_MODEL  its model (.gguf). Breeze's license allows no commercial use, of recordings neither.
  ZOAWU_VOICE_LICENSE  what its owner says of that. It goes into the slip next to a recording, for the release.

A line says what is said (`says`) and who says it and how (`voice`: the options of breeze-cli). With VoxCPM2
everybody keeps one voice: `person` is how they sound in every line, `how` the manner of this one. Only a line
that changed, or whose license did, is recorded again. The recording is not touched afterwards: moving its pitch makes it a robot.
"""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time

import lines


class Voices:
    """Speaks the lines of a recipe with VoxCPM2. It starts with the first line that is owed."""

    def __init__(self, folder):
        self.folder, self.speaker = folder, None

    def record(self, speech, out):
        if not self.speaker:
            os.makedirs(self.folder, exist_ok=True)
            self.speaker = lines.speaker_of(self.folder)
            self.speaker.ready()
        person = speech.get("person", speech["voice"])
        name = lines.named(person, self.speaker.kind)
        lines.cast(self.speaker, self.folder, name, person)
        _, sound = lines.best(self.speaker, self.folder, speech["says"], person["seed"], voice_id=name, instruction=speech.get("how", ""))
        if sound is None:
            raise RuntimeError("The voice program could not speak this line: " + speech["says"])
        lines.store(out, sound)

    def end(self):
        if self.speaker:
            self.speaker.end()


def replace(source, target):
    for attempt in range(50):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if attempt == 49:
                raise
            time.sleep(0.01)


def main(path):
    voices = Voices(os.path.join(os.path.dirname(os.path.abspath(path)), "voices"))
    try:
        record(path, voices)
    finally:
        voices.end()


def record(path, voices):
    with open(path, encoding="utf-8") as f:
        motions = json.load(f).get("motions", {})
    until = time.monotonic() + 540
    for name, motion in motions.items():
        speech = motion.get("speech")
        if not speech or "voice" not in speech:
            continue
        out = os.path.join(os.path.dirname(os.path.abspath(path)), speech["file"])
        order = {"says": speech["says"], "voice": speech["voice"], "license": os.environ.get("ZOAWU_VOICE_LICENSE", "unknown")}
        slip = out + ".json"  # what the recording on disk was made from
        if os.path.exists(out) and os.path.exists(slip):
            try:
                with open(slip, encoding="utf-8") as f:
                    made = json.load(f)
                    if {key: made.get(key) for key in order} == order:
                        print(f"{name}: as it was")
                        continue
            except (FileNotFoundError, json.JSONDecodeError, UnicodeDecodeError):
                pass
        os.makedirs(os.path.dirname(out), exist_ok=True)
        options = [part for key, value in speech["voice"].items() for part in (f"--{key}", str(value))]
        with tempfile.TemporaryDirectory(dir=os.path.dirname(out)) as folder:
            pending, receipt = os.path.join(folder, "voice.wav"), os.path.join(folder, "voice.json")
            if os.path.basename(os.environ["ZOAWU_VOICE_CLI"]).startswith("audiocpp"):
                voices.record(speech, pending)
            else:
                command = [os.environ["ZOAWU_VOICE_CLI"], os.environ["ZOAWU_VOICE_MODEL"], "--text", speech["says"], *options, "--output", pending]
                subprocess.run(command, check=True, capture_output=True, timeout=max(0, until - time.monotonic()))
            with open(pending, "rb") as audio:
                order["sha256"] = hashlib.sha256(audio.read()).hexdigest()
            with open(receipt, "w", encoding="utf-8") as f:
                json.dump(order, f, indent=1, ensure_ascii=False)
            before = os.path.join(folder, "before.json")
            if os.path.exists(slip):
                # Move the old receipt aside before anyone can mistake the new take for it.
                replace(slip, before)
            try:
                replace(pending, out)
            except OSError:
                if os.path.exists(before):
                    replace(before, slip)
                raise
            replace(receipt, slip)
        print(f"{name}: recorded")


if __name__ == "__main__":
    main(sys.argv[1])
