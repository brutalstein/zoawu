"""Pictures and voices become a film: ffmpeg, no engine."""

import os
import shutil
import subprocess
import tempfile
import time


def splice(folder, rate, count, voices, film, stopped=lambda: False):
    """`count` pictures 0000.png… of `folder` at `rate` a second, with `voices` as (file, second at which it begins).
    False when ffmpeg is missing, None on cancellation. A voice that began before the film is heard from the middle."""
    joiner = shutil.which("ffmpeg")
    if not joiner:
        return False
    heard = [part for file, _ in voices for part in ("-i", file)]
    chains, names = [], []
    for i, (_, late) in enumerate(voices, 1):
        place = f"adelay={round(late * 1000)}:all=1" if late >= 0 else f"atrim=start={-late},asetpts=PTS-STARTPTS"
        chains.append(f"[{i}:a]{place}[v{i}]")
        names.append(f"[v{i}]")
    if voices:
        # Nobody is made quieter because somebody else speaks later in the scene.
        chains.append(f"{''.join(names)}amix=inputs={len(voices)}:normalize=0,apad[sound]")
        heard += ["-filter_complex", ";".join(chains), "-map", "0:v", "-map", "[sound]", "-c:a", "aac", "-b:a", "192k"]
    command = [joiner, "-v", "error", "-y", "-framerate", str(rate), "-i", os.path.join(folder, "%04d.png"), *heard]
    command += ["-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-t", str(count / rate)]
    with tempfile.TemporaryDirectory(dir=os.path.dirname(film)) as work, tempfile.TemporaryFile() as errors:
        pending = os.path.join(work, "film.mp4")
        until = time.monotonic() + max(300, count / rate * 10)
        with subprocess.Popen([*command, pending], stdout=subprocess.DEVNULL, stderr=errors, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as job:
            try:
                while job.poll() is None:
                    if stopped():
                        return None
                    if time.monotonic() >= until:
                        raise TimeoutError("ffmpeg did not finish the film")
                    yield
                if job.returncode:
                    errors.seek(0)
                    raise RuntimeError(errors.read(4096).decode("utf-8", errors="replace"))
            finally:
                if job.poll() is None:
                    job.kill()
        if stopped():
            return None
        for attempt in range(50):
            if stopped():
                return None
            try:
                os.replace(pending, film)
                return True
            except PermissionError:
                if attempt == 49:
                    raise
                yield


if __name__ == "__main__":
    from pathlib import Path
    from unittest.mock import MagicMock, patch

    def finish(steps):
        try:
            while True:
                next(steps)
        except StopIteration as end:
            return end.value

    with tempfile.TemporaryDirectory() as folder, patch("shutil.which", return_value="ffmpeg"), patch("subprocess.Popen") as launch:
        film = Path(folder, "take.mp4")
        film.write_bytes(b"old take")
        job = MagicMock()
        job.__enter__.return_value = job
        launch.return_value = job
        job.poll.return_value = None
        assert finish(splice(folder, 30, 1, [], str(film), lambda: True)) is None
        job.kill.assert_called_once()
        assert film.read_bytes() == b"old take" and list(Path(folder).iterdir()) == [film]

        def encode(command, **_):
            Path(command[-1]).write_bytes(b"new take")
            job.poll.return_value = job.returncode = 0
            return job

        launch.side_effect = encode
        assert finish(splice(folder, 30, 1, [], str(film))) is True
        assert film.read_bytes() == b"new take" and list(Path(folder).iterdir()) == [film]
    print("ok")
