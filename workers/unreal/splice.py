"""Pictures and voices become a film: ffmpeg, no engine."""

import os
import shutil
import subprocess


def splice(folder, rate, count, voices, film):
    """`count` pictures 0000.png… of `folder` at `rate` a second, with `voices` as (file, second at which it begins).
    A voice that began before the film is heard from the middle. False when ffmpeg is not there: the pictures stay."""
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
    command += ["-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-t", str(count / rate), film]
    subprocess.run(command, check=True, capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return True
