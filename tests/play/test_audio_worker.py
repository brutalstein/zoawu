"""Exercise process cleanup with sleeping children and no audio models."""

import array
import base64
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
from queue import Queue
import signal
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
import unittest
from unittest import mock
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "workers" / "voice"))
import effects
import lines
import say


WRAPPER = Path(__file__).resolve().parents[2] / "workers" / "audio_worker.py"
WORKER = """
import subprocess, sys, time
child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'])
print(child.pid, flush=True)
time.sleep(60)
"""
# A program of a model starts others, which get the same input. Loading numpy waits for the same thing.
STARTER = """
import subprocess, sys, time
time.sleep(0.5)
print(subprocess.run([sys.executable, '-c', 'print(1)'], capture_output=True, text=True).stdout.strip(), flush=True)
"""
PARENT = """
import subprocess, sys, time
worker = subprocess.Popen(sys.argv[1:], stdin=subprocess.PIPE)
print(worker.pid, flush=True)
time.sleep(60)
"""


class AudioWorkerTest(unittest.TestCase):
    def test_a_worker_may_start_other_programs(self):
        with tempfile.TemporaryDirectory() as folder:
            script = Path(folder) / "starter.py"
            script.write_text(STARTER, encoding="utf-8")
            with subprocess.Popen([sys.executable, "-B", str(WRAPPER), str(script)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
                try:
                    process.wait(timeout=8)
                    self.assertEqual(process.stdout.read().strip(), "1")
                finally:
                    process.kill()

    def test_stop_and_parent_exit_close_the_process_tree(self):
        with tempfile.TemporaryDirectory() as folder:
            script = Path(folder) / "worker.py"
            script.write_text(WORKER, encoding="utf-8")
            worker = [sys.executable, "-B", str(WRAPPER), str(script)]
            for parent_exits in (False, True):
                with self.subTest(parent_exits=parent_exits):
                    command = [sys.executable, "-c", PARENT, *worker] if parent_exits else worker
                    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
                        lines = Queue()

                        def read():
                            for line in process.stdout:
                                lines.put(line.strip())
                            lines.put(None)

                        Thread(target=read, daemon=True).start()
                        pids = []
                        try:
                            for _ in range(2 if parent_exits else 1):
                                pids.append(int(lines.get(timeout=5)))
                            if parent_exits:
                                process.kill()
                            else:
                                process.stdin.close()
                            # The grandchild inherits stdout and keeps this pipe open until it exits.
                            self.assertIsNone(lines.get(timeout=5))
                            process.wait(timeout=5)
                        except BaseException:
                            for pid in reversed(pids):
                                try:
                                    os.kill(pid, signal.SIGTERM)
                                except OSError:
                                    pass
                            if process.poll() is None:
                                process.kill()
                            raise


class FakeSpeaker(lines.Speaker):
    port = 12345

    def __init__(self, voices):
        self.voices = voices

    def ready(self):
        pass

    def say(self, **fields):
        return array.array("h", [1000] * 12000)

    def end(self):
        pass


class FakeVox:
    """Answers as audiocpp_server does, on the port of the plan that it is started with. The first request finds it busy."""

    def __init__(self, command, **_):
        plan = json.loads(Path(command[command.index("--config") + 1]).read_text(encoding="utf-8"))
        asked = self.asked = []

        class Answer(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()

            def do_POST(self):
                asked.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                self.send_response(503 if len(asked) == 1 else 200)
                self.end_headers()
                if len(asked) > 1:
                    with io.BytesIO() as out:
                        with wave.open(out, "wb") as w:
                            w.setnchannels(1)
                            w.setsampwidth(2)
                            w.setframerate(48000)
                            w.writeframes(array.array("h", [1000, 1000, -900, -900] * 24000).tobytes())
                        self.wfile.write(out.getvalue())

            def log_message(self, *_):
                pass

        self.server = ThreadingHTTPServer((plan["host"], plan["port"]), Answer)
        Thread(target=self.server.serve_forever, daemon=True).start()
        FakeVox.last = self

    def poll(self):
        return None

    def terminate(self):
        self.server.shutdown()
        self.server.server_close()

    def wait(self, *_):
        return 0


VOX = {"ZOAWU_VOICE_CLI": "audiocpp_server.exe", "ZOAWU_VOICE_MODEL": "voxcpm2.gguf", "ZOAWU_VOICE_LICENSE": "apache_2_0", "ZOAWU_EAR_CLI": ""}


class VoxTest(unittest.TestCase):
    def test_a_mission_keeps_each_voice_and_gets_the_manner_in_brackets(self):
        with tempfile.TemporaryDirectory() as raw, mock.patch.dict(lines.ENV, VOX), mock.patch.object(lines, "tie"), mock.patch.object(lines.subprocess, "Popen", FakeVox), redirect_stdout(io.StringIO()):
            folder = Path(raw).resolve()
            (folder / "lines.json").write_text(json.dumps({
                "voices": {"ada": {"instruction": "A woman (tall) with a low voice", "seed": 5}},
                "lines": [{"file": "a.wav", "voice": "ada", "says": "(sigh) Who is there?", "how": "tense"}],
            }), encoding="utf-8")
            lines.main(str(folder / "lines.json"))
            sample, line = FakeVox.last.asked[1:]
            self.assertEqual(sample, {"model": "voice", "input": "(A woman with a low voice)" + lines.SAMPLE, "seed": 5})
            self.assertEqual((line["input"], line["seed"]), ("(tense)Who is there?", 5))
            self.assertTrue(Path(line["voice_ref"]["path"]).is_file())
            with wave.open(str(folder / "a.wav")) as w:
                self.assertEqual((w.getframerate(), round(w.getnframes() / 24000)), (24000, 2))
            self.assertEqual(json.loads((folder / "a.wav.json").read_text(encoding="utf-8"))["license"], "apache_2_0")

    def test_somebody_in_a_film_sounds_the_same_in_every_line(self):
        with tempfile.TemporaryDirectory() as raw, mock.patch.dict(lines.ENV, VOX), mock.patch.object(lines, "tie"), mock.patch.object(lines.subprocess, "Popen", FakeVox), redirect_stdout(io.StringIO()):
            folder = Path(raw).resolve()
            person = {"instruction": "A man", "seed": 3}
            speech = lambda n, how: {"speech": {"file": f"{n}.wav", "says": f"This is line {n}.", "voice": {**person, "instruction": f"A man Here: {how}."}, "person": person, "how": how}}
            (folder / "recipe.json").write_text(json.dumps({"motions": {"one": speech(1, "angry"), "two": speech(2, "afraid")}}), encoding="utf-8")
            say.main(str(folder / "recipe.json"))
            asked = FakeVox.last.asked[1:]
            self.assertEqual([a["input"] for a in asked], ["(A man)" + lines.SAMPLE, "(angry)This is line 1.", "(afraid)This is line 2."])
            self.assertEqual(asked[1]["voice_ref"], asked[2]["voice_ref"])
            before = FakeVox.last
            say.main(str(folder / "recipe.json"))
            self.assertIs(FakeVox.last, before)

    def test_a_voice_of_another_program_is_not_taken_over(self):
        asked = {"instruction": "A man", "seed": 3}
        self.assertNotEqual(lines.named(asked, lines.Speaker.kind), lines.named(asked, lines.Vox.kind))

    def test_half_the_samples_keep_a_low_tone_and_lose_a_hiss(self):
        self.assertEqual(set(lines.halved(array.array("h", [1000] * 400))[4:-4]), {1000})
        self.assertLess(max(map(abs, lines.halved(array.array("h", [1000, -1000] * 200))[4:-4])), 40)


class EffectsTest(unittest.TestCase):
    def make(self, folder, orders, sounds):
        """Runs the worker against a server that answers with these sounds, and returns what it was asked."""
        asked, plans = [], []
        sounds = iter(sounds)

        class Server(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()

            def do_POST(self):
                asked.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                clip = io.BytesIO()
                with wave.open(clip, "wb") as w:
                    w.setparams((1, 2, 48000, 0, "NONE", ""))
                    w.writeframes(next(sounds).tobytes())
                body = json.dumps({"audio": base64.b64encode(clip.getvalue()).decode(), "timing": None}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_):
                pass

        class Program:
            def __init__(self, command, **_):
                plans.append(json.loads(Path(command[command.index("--config") + 1]).read_text(encoding="utf-8")))
                self.server = ThreadingHTTPServer(("127.0.0.1", plans[-1]["port"]), Server)
                Thread(target=self.server.serve_forever, daemon=True).start()

            def poll(self):
                return None

            def terminate(self):
                self.server.shutdown()
                self.server.server_close()

            def wait(self, *_):
                return 0

        listing = Path(folder) / "orders.json"
        listing.write_text(json.dumps(orders), encoding="utf-8")
        env = {"ZOAWU_VOICE_CLI": "audiocpp_server.exe", "ZOAWU_VOICE_MODEL": os.path.join("somewhere", "moss.gguf"), "ZOAWU_VOICE_LICENSE": "apache_2_0"}
        with mock.patch.dict(os.environ, env), mock.patch.object(lines.subprocess, "Popen", Program), mock.patch.object(lines, "tie"), redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            return effects.main(str(listing)), asked, plans

    def test_a_sound_begins_at_once_ends_softly_and_is_made_only_once(self):
        orders = [{"id": "winch-use", "caption": "A winch.", "seconds": 2, "seed": 7}, {"id": "lamp-use", "caption": "A lamp.", "seconds": 2, "seed": 8}]
        late = array.array("h", [0] * 24000 + [9000, -9000] * 24000)
        with tempfile.TemporaryDirectory() as folder:
            # The second one is silent, which does not cost the first one.
            code, asked, plans = self.make(folder, orders, [late, array.array("h", [0] * 9600)])
            self.assertEqual(code, 1)
            self.assertEqual(asked[0], ("/v1/tasks/run", {"model": "voice", "request": {"text": "A winch.", "seed": 7, "duration_sec": 2}}))
            self.assertEqual((plans[0]["host"], plans[0]["models"][0]["family"], plans[0]["models"][0]["task"]), ("127.0.0.1", "moss_soundeffect", "gen"))
            file = Path(folder) / "winch-use.wav"
            with wave.open(str(file)) as w:
                self.assertEqual((w.getnchannels(), w.getframerate()), (1, 48000))
                sound = array.array("h", w.readframes(w.getnframes()))
            self.assertLess(next(i for i, v in enumerate(sound) if v), 48000 * 0.05)
            self.assertEqual(sound[-1], 0)
            slip = json.loads(Path(str(file) + ".json").read_text(encoding="utf-8"))
            self.assertEqual({k: slip[k] for k in ("id", "model", "license", "sha256")}, {"id": "winch-use", "model": "moss.gguf", "license": "apache_2_0", "sha256": hashlib.sha256(file.read_bytes()).hexdigest()})
            self.assertEqual(sorted(p.name for p in Path(folder).iterdir()), ["orders.json", "winch-use.wav", "winch-use.wav.json"])
            code, asked, _ = self.make(folder, orders, [late])
            self.assertEqual((code, [a[1]["request"]["text"] for a in asked]), (0, ["A lamp."]))
            self.assertEqual(self.make(folder, orders, [])[1:], ([], []))


class VoiceLinesTest(unittest.TestCase):
    def test_ear_failure_raises_and_keeps_existing_recording(self):
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw).resolve()
            spec = {"instruction": "Calm", "seed": 1}
            listing = folder / "lines.json"
            listing.write_text(json.dumps({
                "voices": {"ada": spec},
                "lines": [{"file": "ada-hi.wav", "voice": "ada", "says": "Hello there", "how": "calm"}],
            }), encoding="utf-8")
            name = "v" + hashlib.sha256(json.dumps([spec, lines.SAMPLE]).encode()).hexdigest()[:16]
            (folder / "voices").mkdir()
            (folder / "voices" / f"{name}.breeze").write_bytes(b"")
            wav = folder / "ada-hi.wav"
            slip = folder / "ada-hi.wav.json"
            wav.write_bytes(b"OLDWAV")
            old_slip = {"says": "Old line", "how": "calm", "voice": spec, "license": "mit", "used": True, "heard": 1.0}
            slip.write_text(json.dumps(old_slip), encoding="utf-8")

            env = {"ZOAWU_EAR_CLI": "whisper-cli", "ZOAWU_EAR_MODEL": "ear.bin", "ZOAWU_VOICE_LICENSE": "mit"}
            failed = subprocess.CompletedProcess(["whisper-cli"], 1, stdout=b"", stderr=b"line 1\nfailed to load model\n")
            with mock.patch.dict(lines.ENV, env), mock.patch.object(lines, "Speaker", FakeSpeaker), mock.patch.object(lines.subprocess, "run", return_value=failed):
                with self.assertRaisesRegex(RuntimeError, "failed to load model"):
                    lines.main(str(listing))
            self.assertEqual(wav.read_bytes(), b"OLDWAV")
            self.assertEqual(json.loads(slip.read_text(encoding="utf-8")), old_slip)

            silent_fail = subprocess.CompletedProcess(["whisper-cli"], 2, stdout=b"", stderr=b"")
            with mock.patch.dict(lines.ENV, env), mock.patch.object(lines.subprocess, "run", return_value=silent_fail):
                with self.assertRaisesRegex(RuntimeError, "code 2"):
                    lines.heard(str(wav), "Hello there")

    def test_speak_moves_old_receipt_aside_and_replaces_receipt_atomically(self):
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw).resolve()
            spec = {"instruction": "Calm", "seed": 1}
            listing = folder / "lines.json"
            listing.write_text(json.dumps({
                "voices": {"ada": spec},
                "lines": [{"file": "ada-hi.wav", "voice": "ada", "says": "New line", "how": "calm"}],
            }), encoding="utf-8")
            name = "v" + hashlib.sha256(json.dumps([spec, lines.SAMPLE]).encode()).hexdigest()[:16]
            (folder / "voices").mkdir()
            (folder / "voices" / f"{name}.breeze").write_bytes(b"")
            wav = str(folder / "ada-hi.wav")
            slip = wav + ".json"
            Path(wav).write_bytes(b"OLD")
            Path(slip).write_text(json.dumps({"says": "Old line", "how": "calm", "voice": spec, "license": "mit", "used": True, "heard": 1.0}), encoding="utf-8")

            real_replace = os.replace
            replaced = []
            slip_present_during_wav_replace = None

            def spy_replace(src, dst):
                nonlocal slip_present_during_wav_replace
                if dst == wav:
                    slip_present_during_wav_replace = os.path.exists(slip)
                replaced.append(dst)
                return real_replace(src, dst)

            env = {"ZOAWU_EAR_CLI": "", "ZOAWU_VOICE_LICENSE": "mit", "ZOAWU_VOICE_MODEL": "/models/calm-2.gguf"}
            with mock.patch.dict(lines.ENV, env), mock.patch.object(lines, "Speaker", FakeSpeaker), mock.patch.object(lines.os, "replace", side_effect=spy_replace), redirect_stdout(io.StringIO()):
                lines.main(str(listing))

            self.assertFalse(slip_present_during_wav_replace)
            self.assertIn(slip, replaced)
            self.assertEqual(json.loads(Path(slip).read_text(encoding="utf-8"))["says"], "New line")
            self.assertEqual(json.loads(Path(slip).read_text(encoding="utf-8"))["model"], "calm-2.gguf")

            listing.write_text(json.dumps({
                "voices": {"ada": spec},
                "lines": [{"file": "ada-hi.wav", "voice": "ada", "says": "Third line", "how": "calm"}],
            }), encoding="utf-8")

            def fail_wav_replace(src, dst):
                if dst == wav:
                    raise OSError("disk full")
                return real_replace(src, dst)

            with mock.patch.dict(lines.ENV, env), mock.patch.object(lines, "Speaker", FakeSpeaker), mock.patch.object(lines.os, "replace", side_effect=fail_wav_replace), redirect_stdout(io.StringIO()):
                with self.assertRaises(OSError):
                    lines.main(str(listing))
            self.assertEqual(json.loads(Path(slip).read_text(encoding="utf-8"))["says"], "New line")

    def test_duplicate_voice_specs_are_cast_once(self):
        with tempfile.TemporaryDirectory() as raw:
            folder = Path(raw).resolve()
            spec = {"instruction": "Low calm voice", "seed": 7}
            listing = folder / "lines.json"
            listing.write_text(json.dumps({
                "voices": {"guard-a": spec, "guard-b": dict(spec)},
                "lines": [
                    {"file": "a.wav", "voice": "guard-a", "says": "Who goes there?", "how": "tense"},
                    {"file": "b.wav", "voice": "guard-b", "says": "Stay back.", "how": "tense"},
                ],
            }), encoding="utf-8")

            spoken = []

            class RecordingSpeaker(FakeSpeaker):
                def say(self, **fields):
                    spoken.append(fields)
                    return super().say(**fields)

            env = {"ZOAWU_EAR_CLI": "", "ZOAWU_VOICE_LICENSE": "mit"}
            with mock.patch.dict(lines.ENV, env), mock.patch.object(lines, "Speaker", RecordingSpeaker), mock.patch.object(lines.urllib.request, "urlopen") as urlopen, redirect_stdout(io.StringIO()):
                lines.main(str(listing))

            self.assertEqual(urlopen.call_count, 1)
            self.assertEqual(sum(1 for call in spoken if call.get("text") == lines.SAMPLE), 1)
            self.assertTrue((folder / "a.wav").exists())
            self.assertTrue((folder / "b.wav").exists())

    def test_speaker_kills_hung_process_and_cleans_up_if_tie_fails(self):
        with tempfile.TemporaryDirectory() as folder:
            fake_proc = mock.MagicMock()
            with mock.patch.dict(lines.ENV, {"ZOAWU_VOICE_CLI": "breeze-cli", "ZOAWU_VOICE_MODEL": "model.gguf"}), mock.patch.object(lines.subprocess, "Popen", return_value=fake_proc), mock.patch.object(lines, "tie", side_effect=OSError("job failed")):
                with self.assertRaises(OSError):
                    lines.Speaker(folder)
            fake_proc.terminate.assert_called_once()
            fake_proc.wait.assert_called_once_with(20)

        hung_proc = mock.MagicMock()
        hung_proc.wait.side_effect = [subprocess.TimeoutExpired("breeze-server", 20), 0]
        speaker = object.__new__(lines.Speaker)
        speaker.program = hung_proc
        speaker.end()
        hung_proc.terminate.assert_called_once()
        hung_proc.kill.assert_called_once()
        self.assertEqual(hung_proc.wait.call_args_list, [mock.call(20), mock.call(5)])


if __name__ == "__main__":
    unittest.main()
