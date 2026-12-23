"""Records the lines of a recipe: python say.py cast/agent.json

  ZOAWU_VOICE_CLI    breeze-cli of Breeze-TTS-2.cpp
  ZOAWU_VOICE_MODEL  its model (.gguf). The model's license allows no commercial use, of recordings neither.

A line says what is said (`says`) and who says it and how (`voice`: the options of breeze-cli). Only a line
that changed is recorded again. The recording is not touched afterwards: moving its pitch makes it a robot.
"""

import hashlib
import json
import os
import subprocess
import sys


def main(path):
    with open(path, encoding="utf-8") as f:
        motions = json.load(f).get("motions", {})
    for name, motion in motions.items():
        speech = motion.get("speech")
        if not speech or "voice" not in speech:
            continue
        out = os.path.join(os.path.dirname(os.path.abspath(path)), speech["file"])
        order = {"says": speech["says"], "voice": speech["voice"], "license": os.environ.get("ZOAWU_VOICE_LICENSE", "unknown")}
        slip = out + ".json"  # what the recording on disk was made from
        if os.path.exists(out) and os.path.exists(slip):
            with open(slip, encoding="utf-8") as f, open(out, "rb") as audio:
                if json.load(f) == {**order, "sha256": hashlib.file_digest(audio, "sha256").hexdigest()}:
                    print(f"{name}: as it was")
                    continue
        os.makedirs(os.path.dirname(out), exist_ok=True)
        options = [part for key, value in speech["voice"].items() for part in (f"--{key}", str(value))]
        command = [os.environ["ZOAWU_VOICE_CLI"], os.environ["ZOAWU_VOICE_MODEL"], "--text", speech["says"], *options, "--output", out]
        subprocess.run(command, check=True, capture_output=True)
        with open(out, "rb") as audio:
            order["sha256"] = hashlib.file_digest(audio, "sha256").hexdigest()
        with open(slip, "w", encoding="utf-8") as f:
            json.dump(order, f, indent=1, ensure_ascii=False)
        print(f"{name}: recorded")


if __name__ == "__main__":
    main(sys.argv[1])
