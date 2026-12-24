"""Makes the sounds that things have of their own: python effects.py <folder>/orders.json

The list holds orders: id, caption, seconds, seed. Each becomes <id>.wav, with a slip beside it.

  ZOAWU_VOICE_CLI      audiocpp_server of audio.cpp
  ZOAWU_VOICE_MODEL    MOSS-SoundEffect 2 (.gguf)
  ZOAWU_VOICE_LICENSE  what its owner says of that. It goes into the slip, for the release.

Only what changed is made again. It prints one line of JSON for each sound that is there.
"""

import array
import base64
import io
import json
import os
import sys
import tempfile
import wave

import lines

RATE = 48000


class Effects(lines.Vox):
    """audiocpp_server with MOSS-SoundEffect."""

    family, task = "moss_soundeffect", "gen"
    patience = 900  # it thinks about thirty seconds of sound, however short the order is

    def make(self, order):
        request = {"text": order["caption"], "seed": order["seed"], "duration_sec": order["seconds"]}
        answer = json.loads(self.ask(json.dumps({"model": "voice", "request": request}).encode(), "application/json", "tasks/run"))
        with wave.open(io.BytesIO(base64.b64decode(answer["audio"]))) as w:
            if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, RATE):
                raise RuntimeError("the sound program answered with an unknown kind of sound")
            sound = lines.tidy(array.array("h", w.readframes(w.getnframes())), RATE)
        if not sound:
            raise RuntimeError("nothing can be heard")
        rate = order.get("rate", RATE)
        if rate == RATE // 2:
            sound = lines.halved(sound[:2 * int(rate * order["seconds"])])
        fade = min(len(sound), rate // 10)
        for i in range(fade):  # it may be cut off in the middle of its tail
            sound[-1 - i] = sound[-1 - i] * i // fade
        if rate != RATE and len(sound) < rate // 5:
            sound.extend([0] * (rate // 5 - len(sound)))
        return sound


def main(path):
    folder = os.path.dirname(os.path.abspath(path))
    with open(path, encoding="utf-8") as f:
        wanted = json.load(f)
    by = {"model": os.path.basename(lines.ENV["ZOAWU_VOICE_MODEL"]), "license": lines.ENV.get("ZOAWU_VOICE_LICENSE", "unknown")}
    owed = []
    for order in wanted:
        if not os.environ.get("ZOAWU_EFFECTS_AGAIN") and lines.kept(os.path.join(folder, order["id"] + ".wav"), {**order, **by}):
            print(json.dumps({"id": order["id"], "kept": True}), flush=True)
        else:
            owed.append(order)
    if not owed:
        return 0
    failed = 0
    with tempfile.TemporaryDirectory(dir=folder) as here:
        program = Effects(here)
        try:
            program.ready()
            for order in owed:
                file, wav, slip = (os.path.join(where, name) for where, name in ((folder, order["id"] + ".wav"), (here, "sound.wav"), (here, "sound.json")))
                try:
                    lines.store(wav, program.make(order), order.get("rate", RATE))
                except (OSError, RuntimeError, ValueError, KeyError) as error:
                    if program.program.poll() is not None:
                        raise RuntimeError("The sound program stopped.") from error
                    print(f"{order['id']}: {error}", file=sys.stderr)
                    failed = 1
                    continue
                with open(slip, "w", encoding="utf-8") as f:
                    json.dump({**order, **by, "used": True, "sha256": lines.sha256_file(wav)}, f, indent=1, ensure_ascii=False)
                # Between these two the slip does not fit, and the sound counts as not made.
                os.replace(wav, file)
                os.replace(slip, file + ".json")
                print(json.dumps({"id": order["id"], "kept": False}), flush=True)
        finally:
            program.end()
    return failed


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
