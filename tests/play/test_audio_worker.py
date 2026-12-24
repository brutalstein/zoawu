"""Exercise process cleanup with sleeping children and no audio models."""

import array
from contextlib import redirect_stdout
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
from threading import Thread
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "workers" / "voice"))
import lines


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


class FakeSpeaker:
    port = 12345

    def __init__(self, voices):
        self.voices = voices

    def ready(self):
        pass

    def say(self, **fields):
        return array.array("h", [1000] * 12000)

    def end(self):
        pass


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

            env = {"ZOAWU_EAR_CLI": "", "ZOAWU_VOICE_LICENSE": "mit"}
            with mock.patch.dict(lines.ENV, env), mock.patch.object(lines, "Speaker", FakeSpeaker), mock.patch.object(lines.os, "replace", side_effect=spy_replace), redirect_stdout(io.StringIO()):
                lines.main(str(listing))

            self.assertFalse(slip_present_during_wav_replace)
            self.assertIn(slip, replaced)
            self.assertEqual(json.loads(Path(slip).read_text(encoding="utf-8"))["says"], "New line")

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
