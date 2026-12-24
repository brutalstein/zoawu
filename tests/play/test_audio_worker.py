"""Exercise process cleanup with sleeping children and no audio models."""

import os
from pathlib import Path
from queue import Queue
import signal
import subprocess
import sys
import tempfile
from threading import Thread
import unittest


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


if __name__ == "__main__":
    unittest.main()
